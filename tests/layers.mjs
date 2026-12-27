import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  headless:true,
  ...(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : { channel:'chrome' }),
})
const errors = []
async function open(touch = false) {
  const page = await browser.newPage({
    viewport: touch ? {width:390,height:844} : {width:1440,height:900},
    isMobile:touch, hasTouch:touch, offline:true,
  })
  page.setDefaultTimeout(10_000)
  page.on('pageerror', e => errors.push(e.message))
  await page.goto(new URL('../dist/Shotloom.html', import.meta.url).href)
  await page.waitForFunction(() => document.getElementById('dimensions').textContent.length > 0)
  return page
}

async function desktop() {
  const page = await open()
  const list = page.locator('#layers')
  const names = () => list.locator('.layer-name').allTextContents()
  const button = name => list.getByRole('button',{name,exact:true})
  const tool = name => page.locator('[data-tool="' + name + '"]').click()
  const key = name => page.keyboard.press(name)
  const art = await page.locator('#art').boundingBox()
  const at = (u,v) => [art.x+art.width*u,art.y+art.height*v]
  async function drag(from,to) {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to,{steps:5})
    await page.mouse.up()
  }
  await page.locator('#layers-tab').click()
  assert.ok(await list.getByText('No annotations yet').isVisible())
  assert.equal(await page.locator('#layer-count').textContent(),'0')
  await page.locator('#appearance-tab').click()
  await tool('text')
  await page.mouse.click(...at(.41,.39))
  const input = page.locator('#annotation')
  const privateText = 'private-test-string'
  await input.fill(privateText)
  await page.locator('#apply-text').click()
  await tool('redact')
  await drag(at(.28,.29),at(.78,.68))
  assert.equal(await page.locator('#layer-count').textContent(),'2')
  await page.locator('#layers-tab').click()
  assert.deepEqual(await names(),['Redaction 1','Text 1'])
  assert.equal(await list.evaluate((el,text) => el.outerHTML.includes(text),privateText),false)

  // The text is under the opaque rectangle. It must remain selectable by name.
  await button('Select Text 1').click()
  assert.equal(await button('Select Text 1').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('#tool-name').textContent(),'Text')
  assert.ok(await page.locator('#edit-text').isVisible())
  await button('Select Text 1').dblclick()
  assert.equal(await input.inputValue(),privateText)
  await input.fill(privateText + '-edited')
  await key('Control+Enter')
  assert.equal(await list.evaluate((el,text) => el.outerHTML.includes(text),privateText),false)
  await page.locator('#appearance-tab').click()
  await page.locator('#weight').press('ArrowRight')
  await page.locator('#layers-tab').click()
  await button('Select Text 1').click()
  await key('Control+d')
  assert.deepEqual(await names(),['Text 2','Redaction 1','Text 1'])
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')),'Select Text 2')
  await key('Delete')
  assert.deepEqual(await names(),['Redaction 1','Text 1'])
  await tool('number')
  await page.mouse.click(...at(.36,.39))
  await button('Select Number 1').dblclick()
  await input.fill('42')
  await key('Enter')
  assert.deepEqual(await names(),['Number 42','Redaction 1','Text 1'])

  assert.ok(await button('Move Number 42 up').isDisabled())
  assert.ok(await button('Move Text 1 down').isDisabled())
  await button('Move Text 1 up').click()
  assert.deepEqual(await names(),['Number 42','Text 1','Redaction 1'])
  await key('Alt+ArrowUp')
  assert.deepEqual(await names(),['Text 1','Number 42','Redaction 1'])
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')),'Select Text 1')
  await key('Control+z')
  assert.deepEqual(await names(),['Number 42','Text 1','Redaction 1'])
  await key('Control+Shift+z')
  assert.deepEqual(await names(),['Text 1','Number 42','Redaction 1'])
  await button('Select Text 1').focus()
  await key('ArrowDown')
  assert.equal(await button('Select Number 42').getAttribute('aria-pressed'),'true')
  await key('End')
  assert.equal(await button('Select Redaction 1').getAttribute('aria-pressed'),'true')
  await key('Home')
  await button('Delete Number 42').click()
  assert.deepEqual(await names(),['Text 1','Redaction 1'])
  assert.equal(await button('Select Text 1').getAttribute('aria-pressed'),'true')
  await key('Control+z')
  assert.equal(await page.locator('#layer-count').textContent(),'3')

  await tool('crop')
  await drag(at(.58,.55),at(.72,.64))
  assert.equal(await list.locator('[data-crop=outside]').count(),2)
  assert.equal(await list.locator('[data-crop=partial]').count(),1)
  await button('Select Text 1, Outside crop').click()
  await key('Delete')
  assert.deepEqual(await names(),['Number 42','Redaction 1'])
  await key('Control+z')
  await key('Control+z')
  assert.equal(await list.locator('[data-crop=inside]').count(),3)
  for (const name of ['Text 1','Number 42','Redaction 1']) await button('Delete ' + name).click()
  assert.ok(await list.getByText('No annotations yet').isVisible())
  assert.equal(await page.evaluate(() => document.activeElement.id),'layers-tab')
  await page.close()
}

async function mobile() {
  const page = await open(true)
  await page.locator('#theme').tap()
  await page.locator('#layers-tab').tap()
  await page.locator('[data-tool=number]').tap()
  const box = await page.locator('#art').boundingBox()
  for (let i=0; i<6; i++) await page.touchscreen.tap(box.x+box.width*.5,box.y+box.height*.5)
  const list = page.locator('#layers')
  await list.getByRole('button',{name:'Select Number 1',exact:true}).tap()
  await list.getByRole('button',{name:'Move Number 1 up'}).tap()
  assert.deepEqual(await list.locator('.layer-name').allTextContents(),
    ['Number 6','Number 5','Number 4','Number 3','Number 1','Number 2'])
  assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.close()
}

try {
  await desktop()
  await mobile()
  assert.deepEqual(errors,[])
  console.log('Layers passed (privacy, selection, editing, order, history, crop, keyboard and touch)')
} finally {
  await browser.close()
}
