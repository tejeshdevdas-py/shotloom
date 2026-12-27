import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const app = new URL('../dist/Shotloom.html', import.meta.url).href
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
const errors = []
const art = page => page.locator('#art').boundingBox()
const ready = page => page.waitForFunction(() => document.querySelector('#dimensions').textContent.includes('px'))

async function open(width, height, touch = false) {
  const page = await browser.newPage({
    viewport: { width, height }, offline: true, isMobile: touch, hasTouch: touch,
  })
  page.setDefaultTimeout(8_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route(/^https?:\/\//i, route => { errors.push(route.request().url()); return route.abort() })
  await page.goto(app)
  await ready(page)
  return page
}

async function restored(page, expected) {
  await page.waitForFunction(before => {
    const now = document.querySelector('#art').getBoundingClientRect()
    return ['x', 'y', 'width', 'height'].every(key => Math.abs(now[key] - before[key]) < 1)
  }, expected)
}

async function appearance(page) {
  const theme = page.locator('#theme')
  const header = () => page.locator('header').evaluate(el => getComputedStyle(el).backgroundColor)
  const light = await header()
  await theme.click()
  assert.equal(await theme.getAttribute('aria-pressed'), 'true')
  const dark = await header()
  assert.notEqual(dark, light)
  await page.reload()
  await ready(page)
  assert.equal(await theme.getAttribute('aria-pressed'), 'true', 'Theme was lost on reload')
  assert.equal(await header(), dark)
  await theme.click()
  assert.equal(await header(), light)

  const viewport = page.locator('#viewport')
  const before = await viewport.boundingBox()
  const fit = await art(page)
  await page.keyboard.press('f')
  await page.locator('aside').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#focus-mode').getAttribute('aria-pressed'), 'true')
  assert.ok((await viewport.boundingBox()).width > before.width, 'Settings still occupy layout space')
  await page.keyboard.press('f')
  await page.locator('aside').waitFor({ state: 'visible' })
  await restored(page, fit)
  await page.locator('#title').press('f')
  assert.equal(await page.locator('aside').isVisible(), true, 'Typing in a name triggered focus mode')
  await page.locator('#title').press('Escape')
}

async function unframe(page) {
  const appearance = () => page.evaluate(() => ({
    dimensions: document.querySelector('#dimensions').textContent,
    frame: document.querySelector('#frame').getAttribute('aria-checked'),
    background: document.querySelector('[data-bg][aria-pressed=true]').dataset.bg,
    fields: ['padding', 'radius', 'shadow', 'ratio'].map(id => document.getElementById(id).value),
  }))
  const before = await appearance()
  await page.locator('#plain').click()
  await page.waitForFunction(size => document.querySelector('#dimensions').textContent !== size, before.dimensions)
  assert.deepEqual(await appearance(), {
    dimensions: '1440 × 810 px', frame: 'false', background: 'transparent', fields: ['0', '0', '0', '0'],
  })
  // Reapplying an already plain style must not add another history entry.
  await page.locator('#plain').click()
  await page.locator('#undo').click()
  await page.waitForFunction(size => document.querySelector('#dimensions').textContent === size, before.dimensions)
  assert.deepEqual(await appearance(), before)
  assert.equal(await page.locator('#undo').isDisabled(), true)
}

async function mouseZoom(page) {
  const fit = await art(page)
  await page.locator('#zoom').click()
  await page.waitForFunction(() => document.querySelector('#zoom').textContent === '100%')
  const before = await art(page)
  // Start at actual size, so neither axis is pinned by the fit-to-view bounds.
  const x = Math.round(before.x + before.width * .58)
  const y = Math.round(before.y + before.height * .56)
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -100)
  await page.waitForFunction(w => document.querySelector('#art').getBoundingClientRect().width > w * 1.1, before.width)
  const after = await art(page)
  const project = (point, start, span, end, size) => end + (point - start) / span * size
  assert.ok(Math.abs(project(x, before.x, before.width, after.x, after.width) - x) < 1, 'Wheel lost its X anchor')
  assert.ok(Math.abs(project(y, before.y, before.height, after.y, after.height) - y) < 1, 'Wheel lost its Y anchor')
  await page.locator('[data-tool="hand"]').click()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 75, y + 48, { steps: 4 })
  await page.mouse.up()
  await restored(page, { ...after, x: after.x + 75, y: after.y + 48 })
  await page.locator('#fit').click()
  await restored(page, fit)
}

async function pinch(page) {
  const session = await page.context().newCDPSession(page)
  const before = await art(page)
  const center = Math.round(before.x + before.width / 2)
  const y = Math.round(before.y + before.height / 2)
  const pair = distance => [{ x: center - distance, y, id: 1 }, { x: center + distance, y, id: 2 }]
  const touch = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [pair(40)[0]])
  await touch('touchStart', pair(40))
  for (const distance of [50, 60, 70, 80]) await touch('touchMove', pair(distance))
  await touch('touchEnd', [])
  await session.detach()
  await page.waitForFunction(w => document.querySelector('#art').getBoundingClientRect().width > 1.9 * w, before.width)
  const after = await art(page)
  assert.ok(Math.abs(after.width - before.width * 2) < 2)
  assert.ok(Math.abs(after.x + after.width / 2 - center) < 2, 'Pinch shifted the image horizontally')
  assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'Browser zoomed instead of the artwork')
  assert.equal(await page.locator('#undo').isDisabled(), true, 'Pinch committed an accidental edit')
  await page.locator('#fit').tap()
  await restored(page, before)
}

async function narrow(page) {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.waitForFunction(() => document.querySelector('#art').getBoundingClientRect().width <= 320)
  const issues = await page.evaluate(() => {
    const failures = []
    if (document.documentElement.scrollWidth > innerWidth) failures.push('Horizontal overflow')
    for (const button of document.querySelectorAll('header button, #tools button, .bottom button')) {
      const { left, top, width, height } = button.getBoundingClientRect()
      const target = document.elementFromPoint(left + width / 2, top + height / 2)
      if (!width || !height || !button.contains(target)) failures.push(button.id || button.dataset.tool)
    }
    const image = document.querySelector('#art').getBoundingClientRect()
    const toolbar = document.querySelector('#tools').getBoundingClientRect()
    if (image.width < 100 || image.bottom > toolbar.top) failures.push('Unusable image area')
    return failures
  })
  assert.deepEqual(issues, [], 'Unreachable controls on a narrow phone')
}

try {
  const desktop = await open(1440, 900)
  await appearance(desktop)
  await unframe(desktop)
  await mouseZoom(desktop)
  await desktop.close()
  const mobile = await open(390, 844, true)
  await pinch(mobile)
  await narrow(mobile)
  await mobile.close()
  assert.deepEqual(errors, [])
  console.log('Workspace checks passed: theme persistence, focus, unframe, undo, wheel, pan, fit, pinch and narrow layout')
} finally {
  await browser.close()
}
