import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
const app = new URL('../dist/Shotloom.html', import.meta.url).href
const errors = []
const green = [37, 156, 97, 255], black = [0, 0, 0, 255]

async function open(width = 1366, height = 768) {
  const page = await browser.newPage({ viewport: { width, height }, offline: true, acceptDownloads: true })
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (/^https?:/i.test(r.url())) errors.push(r.url()) })
  page.setDefaultTimeout(10_000)
  await page.goto(app)
  await page.waitForFunction(() => document.getElementById('dimensions').textContent.includes('px'))
  return page
}

async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()])
  return { name: file.suggestedFilename(), buffer: await buffer(await file.createReadStream()) }
}

async function center(page, color) {
  await page.waitForFunction(rgba => {
    const canvas = document.getElementById('art')
    const pixel = canvas.getContext('2d').getImageData(canvas.width/2, canvas.height/2, 1, 1).data
    return rgba.every((v,i) => v === pixel[i])
  }, color)
}

async function draw(page, tool, from, to) {
  await page.locator('[data-tool=' + tool + ']').click()
  const b = await page.locator('#art').boundingBox()
  await page.mouse.move(b.x + from*b.width,b.y + from*b.height)
  await page.mouse.down()
  await page.mouse.move(b.x + to*b.width,b.y + to*b.height,{steps:5})
  await page.mouse.up()
}

async function create() {
  const page = await open()
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 480
    c.height = 320
    const g = c.getContext('2d')
    g.fillStyle = '#259c61'
    g.fillRect(0,0,c.width,c.height)
    return c.toDataURL().split(',')[1]
  })
  await page.locator('#image-file').setInputFiles({
    name:'sensitive-name.png', mimeType:'image/png', buffer:Buffer.from(png,'base64'),
  })
  await center(page,green)
  await page.locator('#plain').click()
  await page.waitForFunction(() => document.getElementById('dimensions').textContent === '480 × 320 px')
  await draw(page,'redact',.3,.7)
  await center(page,black)
  await draw(page,'crop',.1,.9)
  await page.waitForFunction(() => document.getElementById('dimensions').textContent !== '480 × 320 px')
  const size = await page.locator('#dimensions').textContent()
  await page.locator('#history-tab').click()
  const steps = page.locator('#snapshots button')
  assert.deepEqual(await steps.allTextContents(), [
    'Starting point','Opened file','Changed appearance','Added redaction','Cropped image',
  ])
  await steps.nth(2).click()
  await center(page,green)
  assert.equal(await page.locator('#snapshots [data-future]').count(),2)
  await page.keyboard.press('End')
  assert.equal(await steps.last().evaluate(button => document.activeElement === button),true)
  await page.keyboard.press('Enter')
  await center(page,black)
  assert.equal(await page.locator('#redo').isDisabled(),true)
  await page.keyboard.press('Control+Shift+s')
  await page.locator('#project-dialog').waitFor()
  assert.match(await page.locator('#project-warning').innerText(),/original image.*redactions/s)
  await page.locator('#project-title').fill('Resume here')
  const file = await download(page,'#project-download')
  assert.equal(file.name,'Resume here.shotloom')
  assert.equal(file.buffer.subarray(0,8).toString(),'SHOTLOOM')
  assert.equal(file.buffer.includes(Buffer.from('sensitive-name')),false)
  assert.equal(await page.locator('#title').inputValue(),'sensitive-name')
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)),[])
  await page.close()
  return { file:{ ...file,mimeType:'application/octet-stream' }, size }
}

async function restore({ file, size }) {
  const page = await open(390,844)
  const input = page.locator('#image-file')
  assert.match(await input.getAttribute('accept'),/\.shotloom/)
  await input.setInputFiles(file)
  await center(page,black)
  assert.equal(await page.locator('#title').inputValue(),'Resume here')
  assert.equal(await page.locator('#dimensions').textContent(),size)
  assert.equal(await page.locator('#layer-count').textContent(),'1')
  await page.locator('#save-project').click()
  await page.locator('#project-export').click()
  const image = await download(page,'#download')
  assert.equal(image.name,'Resume here.png')
  assert.equal(image.buffer.includes(Buffer.from('SHOTLOOM')),false)
  const exported = await page.evaluate(async data => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + data
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')
    g.drawImage(img,0,0)
    return {size: img.width + ' × ' + img.height + ' px',
      center: [...g.getImageData(img.width/2,img.height/2,1,1).data]}
  }, image.buffer.toString('base64'))
  assert.deepEqual(exported,{size,center:black})

  // A damaged backup must not replace the current work or create an undo step.
  await input.setInputFiles({...file,buffer:file.buffer.subarray(0,-1)})
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('damaged'))
  await center(page,black)
  await page.locator('#appearance-tab').press('End')
  assert.deepEqual(await page.locator('#snapshots button').allTextContents(),['Starting point','Opened file'])
  await page.keyboard.press('ArrowLeft')
  await page.locator('[data-layer-action=delete]').click()
  await center(page,green)
  await page.locator('#undo').click()
  await center(page,black)
  await page.locator('[data-tool=crop]').click()
  await page.locator('#uncrop').click()
  await page.waitForFunction(() => document.getElementById('dimensions').textContent === '480 × 320 px')
  assert.equal(await page.locator('#redo').isDisabled(),true)
  await page.locator('#history-tab').click()
  assert.deepEqual(await page.locator('#snapshots button').allTextContents(),[
    'Starting point','Opened file','Restored full image',
  ])
  await page.locator('#snapshots button').first().click()
  assert.equal(await page.locator('#title').inputValue(),'Dolomites')
  await page.waitForFunction(() => document.getElementById('dimensions').textContent === '1764 × 1209 px')
  // Drop from the OS can provide an unknown MIME type and an uppercase extension.
  await page.evaluate(data => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))],'again.SHOTLOOM'))
    document.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer}))
  },file.buffer.toString('base64'))
  await page.waitForFunction(() => document.getElementById('title').value === 'Resume here')
  await center(page,black)
  assert.equal(await page.locator('#dimensions').textContent(),size)
  assert.equal(await page.locator('#redo').isDisabled(),true)
  await page.close()
}

async function cancel() {
  const page = await open(320,568)
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function(cb,...args) {
      HTMLCanvasElement.prototype.toBlob = encode
      encode.call(this,blob => { window.finish = () => cb(blob) },...args)
    }
    HTMLAnchorElement.prototype.click = () => { window.unexpected = true }
  })
  await page.locator('#save-project').click()
  await page.locator('#project-download').click()
  await page.waitForFunction(() => window.finish)
  await page.keyboard.press('Escape')
  await page.locator('#save-project').click()
  await page.evaluate(() => window.finish())
  assert.equal(await page.locator('#project-dialog').isVisible(),true)
  assert.equal(await page.locator('#project-download').isEnabled(),true)
  assert.equal(await page.evaluate(() => !!window.unexpected),false)
  await page.keyboard.press('Escape')
  await page.locator('[data-tool=redact]').click()
  const box = await page.locator('#art').boundingBox()
  await page.mouse.move(box.x + box.width/2,box.y + box.height/2)
  await page.mouse.down()
  await page.keyboard.press('Control+Shift+s')
  assert.equal(await page.locator('#project-dialog').isVisible(),false)
  await page.mouse.up()
  await page.close()
}

try {
  await restore(await create())
  await cancel()
  assert.deepEqual(errors,[])
  console.log('Offline projects passed: save, privacy warning, mobile restore, redacted PNG, history, branching, drop and cancellation')
} finally {
  await browser.close()
}
