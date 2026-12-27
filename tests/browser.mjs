import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { chromium } from 'playwright-core'

const app = new URL('../dist/Shotloom.html', import.meta.url).href
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
const errors = []
const requests = []
const original = [27, 154, 121, 255]
const black = [0, 0, 0, 255]

async function openApp(width, height, touch = false) {
  const page = await browser.newPage({
    viewport: { width, height }, acceptDownloads: true, isMobile: touch, hasTouch: touch,
  })
  page.setDefaultTimeout(10_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route(/^https?:\/\//i, route => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.goto(app)
  await page.locator('canvas#art').waitFor({ state: 'visible' })
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#art')
    return canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0
  })
  return page
}

async function waitForCenter(page, expected) {
  await page.waitForFunction(rgba => {
    const canvas = document.querySelector('#art')
    const pixel = canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data
    return rgba.every((value, i) => value === pixel[i])
  }, expected)
}

// Use fractions of the rendered artwork so the same gestures work at any preview scale.
async function points(page, positions) {
  const { x, y, width, height } = await page.locator('#art').boundingBox()
  return positions.map(([u, v]) => [x + width * u, y + height * v])
}

async function drag(page, ...positions) {
  const [start, ...path] = await points(page, positions)
  await page.mouse.move(...start)
  await page.mouse.down()
  for (const [x, y] of path) await page.mouse.move(x, y, { steps: 6 })
  await page.mouse.up()
}

// Inspect the exported artwork layer, excluding selection borders and tool overlays.
async function expectInk(page, region, expected = true) {
  await page.waitForFunction(({ region: [u, v, w, h], original, expected }) => {
    const c = document.querySelector('#art')
    const pixels = c.getContext('2d').getImageData(
      u * c.width, v * c.height, w * c.width, h * c.height,
    ).data
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - original[0]) > 25) return expected
    }
    return !expected
  }, { region, original, expected }, { timeout: 4_000 }).catch(error => {
    throw new Error(`Expected ${expected ? 'ink' : 'no ink'} in region ${region}`, { cause: error })
  })
}

async function checkAnnotations(page) {
  const choose = tool => page.locator(`[data-tool="${tool}"]`).click()
  const empty = () => expectInk(page, [.2, .2, .6, .6], false)
  const diagonal = [[.32, .36], [.68, .64]]
  for (const [tool, path, ink, clear] of [
    ['arrow', diagonal, [.48, .48], [.48, .34]],
    ['rect', diagonal, [.48, .34], [.48, .48]],
    ['ellipse', diagonal, [.30, .48], [.31, .35]],
    ['pen', [[.32, .36], [.5, .62], [.68, .36]], [.48, .60], [.48, .34]],
    ['highlight', diagonal, [.48, .48], [.21, .22]],
  ]) {
    await choose(tool)
    await drag(page, ...path)
    await expectInk(page, [...ink, .04, .04])
    await expectInk(page, [...clear, .04, .04], false)
    await page.locator('#undo').click()
    await empty()
  }

  await choose('text')
  await page.locator('#weight').fill('18')
  const [anchor] = await points(page, [[.32, .33]])
  await page.mouse.click(...anchor)
  await page.locator('#annotation').fill('Open')
  await page.locator('#apply-text').click()
  await expectInk(page, [.32, .33, .15, .08])
  await page.locator('#edit-text').click()
  assert.equal(await page.locator('#annotation').inputValue(), 'Open')
  await page.locator('#annotation').fill('Open\nsource')
  await page.locator('#apply-text').click()
  await expectInk(page, [.32, .43, .15, .08])
  await drag(page, [.34, .37], [.58, .37])
  await expectInk(page, [.56, .33, .16, .18])
  await expectInk(page, [.32, .33, .15, .18], false)
  await page.locator('#delete').click()
  await empty()

  await choose('number')
  await page.locator('#weight').fill('5')
  const [pin] = await points(page, [[.35, .50]])
  await page.mouse.click(...pin)
  await expectInk(page, [.33, .47, .04, .06])
  await choose('select')
  await drag(page, [.35, .5], [.65, .5])
  await expectInk(page, [.63, .47, .04, .06])
  await expectInk(page, [.33, .47, .04, .06], false)
  // Number labels are automatic. Restyle the selected badge and check the new outer edge.
  await expectInk(page, [.705, .49, .012, .02], false)
  await page.locator('#weight').fill('9')
  await expectInk(page, [.705, .49, .012, .02])
  await page.locator('#delete').click()
  await empty()

  const initial = await page.locator('#art').boundingBox()
  await page.locator('#plus').click()
  await page.locator('#plus').click()
  await page.waitForFunction(width => document.querySelector('#art').getBoundingClientRect().width > width * 1.4, initial.width)
  await choose('hand')
  const zoomed = await page.locator('#art').boundingBox()
  await drag(page, [.5, .5], [.55, .5])
  await page.waitForFunction(x => document.querySelector('#art').getBoundingClientRect().x > x + 5, zoomed.x)
  await page.locator('#fit').click()
  await page.waitForFunction(x => document.querySelector('#art').getBoundingClientRect().x === x, initial.x)
}

async function checkCrop(page) {
  const dimensions = await page.locator('#dimensions').textContent()
  const [width, height] = dimensions.match(/\d+/g).map(Number)
  const padding = Number(await page.locator('#padding').inputValue())
  await page.locator('[data-tool="crop"]').click()
  await drag(page, [.25, .25], [.75, .75])
  await page.waitForFunction(before => document.querySelector('#dimensions').textContent !== before, dimensions)
  const [w, h] = (await page.locator('#dimensions').textContent()).match(/\d+/g).map(Number)
  assert.ok(Math.abs(w - width / 2 - 2 * padding) <= 1 && Math.abs(h - height / 2 - 2 * padding) <= 1)
  await waitForCenter(page, black)
  await page.locator('[data-tool="crop"]').click()
  await page.locator('#uncrop').click()
  await page.waitForFunction(before => document.querySelector('#dimensions').textContent === before, dimensions)
  await waitForCenter(page, black)
}

async function checkExport(page, format) {
  const dialog = page.locator('dialog#export-dialog')
  if (!await dialog.isVisible()) await page.locator('#export').click()
  await dialog.waitFor({ state: 'visible' })
  if (format === 'png') {
    assert.equal(await dialog.locator('#format').inputValue(), 'png')
    assert.equal(await dialog.locator('#scale').inputValue(), '1')
  } else {
    await dialog.locator('#format').selectOption(format)
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.locator('#download').click(),
  ])
  const bytes = await buffer(await download.createReadStream())
  const png = format === 'png'
  assert.equal(bytes.subarray(0, png ? 8 : 3).toString('hex'), png ? '89504e470d0a1a0a' : 'ffd8ff')
  const { width, height, center } = await page.evaluate(async base64 => {
    const data = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
    const image = await createImageBitmap(new Blob([data]))
    const { width, height } = image
    const ctx = new OffscreenCanvas(width, height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    const center = Array.from(ctx.getImageData(width / 2, height / 2, 1, 1).data)
    image.close()
    return { width, height, center }
  }, bytes.toString('base64'))
  assert.ok(width >= 320 && height >= 180, `Unexpected export dimensions ${width}×${height}`)
  assert.equal(center[3], 255)
  assert.ok(center.slice(0, 3).every(v => v <= (png ? 0 : 5)), `Unexpected ${format} center: ${center}`)
  return { width, height }
}

try {
  const page = await openApp(1440, 900)
  const slider = page.locator('#padding')
  const before = await slider.inputValue()
  await slider.press('ArrowRight')
  const after = await slider.inputValue()
  assert.ok(Number(after) > Number(before))
  await page.locator('#undo').click()
  await page.waitForFunction(value => document.querySelector('#padding').value === value, before)
  await page.locator('#redo').click()
  await page.waitForFunction(value => document.querySelector('#padding').value === value, after)

  const png = await page.evaluate(([r, g, b]) => {
    const c = document.createElement('canvas')
    c.width = 320
    c.height = 180
    const ctx = c.getContext('2d')
    ctx.fillStyle = `rgb(${r}, ${g}, ${b})`
    ctx.fillRect(0, 0, c.width, c.height)
    return c.toDataURL('image/png').split(',')[1]
  }, original)
  const fixture = { name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') }
  await page.locator('input#image-file').setInputFiles(fixture)
  await waitForCenter(page, original)
  await checkAnnotations(page)
  await page.locator('[data-tool="redact"]').click()
  const art = page.locator('canvas#art')
  await drag(page, [.4, .4], [.6, .6])
  await waitForCenter(page, black)
  await page.locator('#undo').click()
  await waitForCenter(page, original)
  await page.locator('#redo').click()
  await waitForCenter(page, black)
  await checkCrop(page)

  const size = await checkExport(page, 'png')
  const ratio = await art.evaluate(c => c.width / c.height)
  assert.ok(Math.abs(size.width - size.height * ratio) <= Math.max(2, size.width * 0.01))
  const jpeg = await page.locator('#format option').evaluateAll(options =>
    options.find(o => /^jpe?g$/i.test(o.value))?.value)
  if (jpeg) assert.deepEqual(await checkExport(page, jpeg), size)
  await page.close()

  const mobile = await openApp(390, 844, true)
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  const box = await mobile.locator('#art').boundingBox()
  assert.ok(box.y < 844 && box.y + box.height > 0, 'Mobile canvas is outside the viewport')
  await mobile.locator('#image-file').setInputFiles(fixture)
  await waitForCenter(mobile, original)
  await mobile.locator('[data-tool="number"]').tap()
  const [center] = await points(mobile, [[.5, .5]])
  await mobile.touchscreen.tap(...center)
  await expectInk(mobile, [.48, .48, .04, .04])
  await mobile.locator('#undo').tap()
  await waitForCenter(mobile, original)
  await mobile.close()
  assert.deepEqual(requests, [], 'The app tried to contact an HTTP endpoint')
  assert.deepEqual(errors, [], 'Uncaught browser errors')
  console.log(`Browser checks passed (all tools, crop, pan, touch, PNG${jpeg ? ', JPEG' : ''})`)
} finally {
  await browser.close()
}
