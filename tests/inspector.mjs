import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const app = new URL('../dist/Shotloom.html', import.meta.url).href
const storage = 'shotloom.styles.v1'
const errors = []
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})

async function open(init) {
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route(/^https?:\/\//i, route => {
    errors.push('Unexpected request to ' + route.request().url())
    return route.abort()
  })
  if (init) await page.addInitScript(init, storage)
  await page.goto(app)
  await page.locator('#gradients [aria-pressed=true]').waitFor()
  return page
}

async function save(page, name) {
  await page.locator('#save-style').click()
  assert.ok(await page.locator('#save-style-confirm').isDisabled())
  await page.locator('#style-name').fill(name)
  await page.locator('#style-name').press('Enter')
}

async function controls(page) {
  const $ = selector => page.locator(selector)
  const value = selector => $(selector).inputValue()
  // Title and annotation-only changes share the current style object. The
  // inspector should not touch its DOM for these operations.
  await page.evaluate(() => {
    window.edits = 0
    const monitor = new MutationObserver(records => { window.edits += records.length })
    monitor.observe(document.querySelector('aside'), { attributes: true, subtree: true, childList: true })
  })
  await $('#title').fill('Sensitive file name')
  await $('#title').press('Enter')
  assert.equal(await page.evaluate(() => window.edits), 0)
  const original = await value('#padding')
  await $('#padding-value').fill('99999')
  assert.equal(await value('#padding-value'), await $('#padding').getAttribute('max'))
  await $('#padding-value').fill('-1')
  assert.equal(await value('#padding'), '0')
  await $('#padding-value').press('Shift+ArrowUp')
  assert.equal(await value('#padding'), '10')
  await $('#padding').dblclick()
  assert.equal(await value('#padding'), original)
  await $('#undo').click()
  assert.equal(await value('#padding'), '10')
  await $('#redo').click()
  await $('#padding').press('ArrowRight')
  await $('#padding').press('Enter')
  assert.equal(await value('#padding'), original)

  const selected = () => $('#gradients [aria-pressed=true]').getAttribute('aria-label')
  await $('#gradients [aria-pressed=true]').press('ArrowDown')
  assert.equal(await selected(), 'Ember')
  await page.keyboard.press('End')
  assert.equal(await selected(), 'Midnight')
  await page.keyboard.press('ArrowRight')
  assert.equal(await selected(), 'Apricot')
  assert.equal(await $('#gradients .swatch').evaluateAll(nodes => nodes.filter(el => el.tabIndex === 0).length), 1)
  await $('[data-bg=solid]').click()
  await $('#colors [aria-pressed=true]').press('End')
  assert.equal(await value('#color'), '#111218')
  await $('#hex').fill('3aF')
  await $('#hex').press('Enter')
  assert.equal(await value('#color'), '#33aaff')
  await $('#hex').fill('#AABBCC')
  assert.equal(await value('#color'), '#aabbcc')
  await $('#hex').press('Escape')
  assert.equal(await value('#hex'), '#33AAFF')
  await $('#hex').fill('invalid')
  assert.equal(await $('#hex').getAttribute('aria-invalid'), 'true')
  await $('#hex').press('Enter')
  assert.equal(await value('#color'), '#33aaff')
  assert.equal(await $('#hex').getAttribute('aria-invalid'), null)
  await $('#hex').evaluate(field => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '#12345678')
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  })
  assert.equal(await value('#color'), '#33aaff')
}

async function savedStyles(page) {
  const $ = selector => page.locator(selector)
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180
    return canvas.toDataURL().split(',')[1]
  })
  const fixture = { name: 'another.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }
  await $('#background-file').setInputFiles(fixture)
  await $('[data-bg=image][aria-pressed=true]').waitFor()
  await $('#save-style').click()
  assert.equal(await $('#style-dialog').isVisible(), false)
  await $('[data-bg=solid]').click()
  await $('#address').fill('private.example/hidden')
  await $('#ratio').selectOption('.8')
  await $('[data-frame=dark]').click()
  await $('#padding-value').fill('188')
  await $('#radius-value').fill('54')
  await save(page, '  Quartz  ')
  await save(page, 'quartz')
  assert.ok(await $('#style-dialog').isVisible(), 'Duplicate names should require correction')
  await page.keyboard.press('Escape')
  assert.equal(await $('.style-label').textContent(), 'Quartz')
  const entries = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), storage)
  assert.equal(entries.length, 1)
  assert.deepEqual(Object.keys(entries[0]).sort(),
    ['background', 'color', 'frame', 'name', 'padding', 'radius', 'ratio', 'shadow'])
  assert.equal(entries[0].color, '#33aaff')

  await $('[data-bg=gradient]').click()
  await save(page, '<b>Alpine</b>')
  assert.equal(await $('.style-label b').count(), 0)
  await page.reload()
  await $('.style-preview canvas').waitFor()
  assert.deepEqual(await $('.style-label').allTextContents(), ['<b>Alpine</b>', 'Quartz'])
  await $('#image-file').setInputFiles(fixture)
  await page.waitForFunction(() => document.getElementById('title').value === 'another')
  await $('#frame').click()
  await $('#address').fill('keep.example')
  await $('.style-apply').last().click()
  assert.equal(await $('#address').inputValue(), 'keep.example')
  assert.equal(await $('#ratio').inputValue(), '.8')
  assert.equal(await $('#padding').inputValue(), '42')
  assert.equal(await $('#radius').inputValue(), '12')
  assert.ok(await $('[data-frame=dark][aria-pressed=true]').isVisible())
  await $('#undo').click()
  assert.equal(await $('#padding').inputValue(), '36')
  assert.equal(await $('#ratio').inputValue(), '0')
  assert.ok(await $('[data-frame=light][aria-pressed=true]').isVisible())
  await $('.style-delete').first().click()
  await page.keyboard.press('Escape')
  assert.equal(await $('.style-label').count(), 2)
  await $('.style-delete').first().click()
  await $('#save-style-confirm').click()
  await page.reload()
  await $('.style-label').waitFor()
  assert.equal(await $('.style-label').textContent(), 'Quartz')
}

try {
  const page = await open()
  await controls(page)
  await savedStyles(page)
  await page.close()
  const fallback = await open(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled') } })
  })
  await save(fallback, 'Local')
  assert.equal(await fallback.locator('.style-label').textContent(), 'Local')
  assert.match(await fallback.locator('#toast').textContent(), /this tab only/)
  await fallback.reload()
  await fallback.locator('.style-empty').waitFor()
  await fallback.close()
  const malformed = await open(key => {
    localStorage.setItem(key, '[null,{},{"name":"bad","background":"image","photo":"bad"}]')
  })
  await malformed.locator('.style-empty').waitFor()
  await save(malformed, 'Clean')
  assert.equal(await malformed.locator('.style-label').textContent(), 'Clean')
  await malformed.evaluate(key => {
    const [valid] = JSON.parse(localStorage.getItem(key))
    const newValue = JSON.stringify([{ ...valid, name: 'Another tab' }])
    window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage, key, newValue }))
    Storage.prototype.setItem = () => { throw new DOMException('Full', 'QuotaExceededError') }
  }, storage)
  assert.equal(await malformed.locator('.style-label').textContent(), 'Another tab')
  await save(malformed, 'Still usable')
  assert.deepEqual(await malformed.locator('.style-label').allTextContents(), ['Still usable', 'Another tab'])
  assert.match(await malformed.locator('#toast').textContent(), /this tab only/)
  await malformed.close()
  assert.deepEqual(errors, [])
  console.log('Inspector checks passed (DOM updates, sliders, keyboard, hex, saved styles, privacy and fallback)')
} finally {
  await browser.close()
}
