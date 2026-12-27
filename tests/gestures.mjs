import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, offline: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10_000)
  await page.goto(new URL('../dist/Shotloom.html', import.meta.url).href)
  await page.waitForFunction(() => document.getElementById('dimensions').textContent.length > 0)
  const green = [27,154,121,255]
  const png = await page.evaluate(([r,g,b]) => {
    const canvas = document.createElement('canvas')
    canvas.width = 500
    canvas.height = 320
    const c = canvas.getContext('2d')
    c.fillStyle = 'rgb(' + [r,g,b].join(',') + ')'
    c.fillRect(0,0,500,320)
    return canvas.toDataURL().split(',')[1]
  }, green)
  await page.locator('#image-file').setInputFiles({
    name:'gestures.png', mimeType:'image/png', buffer:Buffer.from(png,'base64'),
  })
  await page.waitForFunction(expected => {
    const c = document.getElementById('art')
    const data = c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data
    return data.every((v,i) => v === expected[i])
  },green)
  const paper = await page.locator('#art').boundingBox()
  const at = (u,v) => [paper.x + paper.width*u, paper.y + paper.height*v]
  const key = name => page.keyboard.press(name)
  const tool = name => page.locator('[data-tool="' + name + '"]').click()
  const click = id => page.locator('#' + id).click()
  const select = async point => {
    await tool('select')
    await page.mouse.click(...point)
    await page.locator('#overlay').waitFor({ state:'visible' })
  }
  const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  async function pixel(point) {
    await paint()
    return page.locator('#art').evaluate((c,[x,y]) => {
      const rect = c.getBoundingClientRect()
      return [...c.getContext('2d').getImageData((x-rect.x)*c.width/rect.width,(y-rect.y)*c.height/rect.height,1,1).data]
    },point)
  }
  // Read the displayed selection, including its grips. Exercise the same hit
  // targets a user sees without importing the editor or its geometry helpers.
  async function selection() {
    await paint()
    return page.locator('#overlay').evaluate(c => {
      const { width:w, height:h } = c
      if (c.hidden || !w || !h) throw new Error('Expected a visible selection')
      const pixels = c.getContext('2d').getImageData(0,0,w,h).data
      let left = w, top = h, right = 0, bottom = 0
      for (let i=3; i<pixels.length; i+=4) {
        if (pixels[i] < 128) continue
        const index = i >> 2, x = index % w, y = Math.floor(index / w)
        left = Math.min(left,x)
        top = Math.min(top,y)
        right = Math.max(right,x)
        bottom = Math.max(bottom,y)
      }
      if (left > right) throw new Error('Selection has no visible grips')
      const rect = c.getBoundingClientRect()
      const x = rect.x + left*rect.width/w, y = rect.y + top*rect.height/h
      const width = (right-left+1)*rect.width/w, height = (bottom-top+1)*rect.height/h
      return { x,y,width,height, se:[x+width-5,y+height-5] }
    })
  }
  async function drag(from,to,{ shift=false, cancel=false } = {}) {
    if (shift) await page.keyboard.down('Shift')
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to,{steps:5})
    if (cancel) await key('Escape')
    await page.mouse.up()
    if (shift) await page.keyboard.up('Shift')
  }

  await tool('rect')
  const start = at(.32,.33)
  await drag(start,at(.48,.43),{shift:true})
  await select([start[0]+45,start[1]])
  const square = await selection()
  assert.ok(Math.abs(square.width-square.height) <= 2, 'Shift should draw a square')
  await drag(square.se,[square.se[0]+60,square.se[1]+35])
  const wide = await selection()
  assert.ok(wide.width > square.width + 55 && wide.height > square.height + 30)

  await key('Control+d')
  const copy = await selection()
  assert.ok(copy.x > wide.x+12 && copy.y > wide.y+12)
  const front = page.locator('#front'), back = page.locator('#back')
  assert.ok(await front.isDisabled() && await back.isEnabled())
  await click('back')
  assert.ok(await back.isDisabled() && await front.isEnabled())
  await key(']')
  assert.ok(await front.isDisabled())
  await key('Shift+[')
  assert.ok(await back.isDisabled())
  await click('front')
  assert.ok(await front.isDisabled())
  await key('Shift+ArrowLeft')
  await key('ArrowDown')
  const moved = await selection()
  assert.ok(moved.x < copy.x-10 && moved.y > copy.y)
  await click('duplicate')
  assert.ok((await selection()).x > moved.x+12)
  await key('Delete')
  assert.ok(await page.locator('#delete').isHidden())

  await tool('arrow')
  const tail = at(.22,.74), tip = at(.55,.74)
  await drag(tail,tip)
  await select(at(.32,.74))
  const oldArrow = await selection()
  await drag(tip,[tip[0]+65,tip[1]+5],{shift:true})
  const arrow = await selection()
  assert.ok(arrow.width > oldArrow.width+60 && arrow.height < 13, 'Arrow endpoint did not snap horizontally')
  await drag(tail,at(.64,.66),{cancel:true})
  assert.deepEqual(await selection(),arrow)

  await tool('number')
  const pin = at(.7,.47)
  await page.mouse.click(...pin)
  await select(pin)
  await key('Enter')
  const text = page.locator('#annotation')
  await text.fill('bad')
  await key('Enter')
  assert.ok(await text.isVisible())
  await text.fill('23')
  await key('Enter')
  await key('Control+d')
  await key('Enter')
  assert.equal(await text.inputValue(),'24')
  await key('Escape')
  const badge = await selection()
  await drag(badge.se,[badge.se[0]+30,badge.se[1]+30])
  assert.ok((await selection()).width > badge.width+15)

  await tool('pen')
  const point = at(.77,.33)
  await page.mouse.click(...point)
  assert.notDeepEqual(await pixel(point),green,'A tap should draw a dot')
  await select(point)
  const dot = await selection()
  await drag(dot.se,[dot.se[0]+12,dot.se[1]+12])
  assert.ok((await selection()).width > dot.width+8)
  await tool('pen')
  await drag(at(.22,.66),at(.42,.69),{shift:true})
  assert.notDeepEqual(await pixel(at(.40,.66)),green)
  assert.deepEqual(await pixel(at(.40,.685)),green)

  await tool('redact')
  const center = at(.5,.5)
  const before = await pixel(center)
  await page.mouse.move(...at(.35,.34))
  await page.mouse.down()
  await page.mouse.move(...at(.55,.55))
  assert.deepEqual(await pixel(center),[0,0,0,255])
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  assert.deepEqual(await pixel(center),before)
  assert.deepEqual(errors,[])
  console.log('Gestures passed (resize, duplicate, layers, nudges, constraints, badge editing, pen taps and cancellation)')
} finally {
  await browser.close()
}
