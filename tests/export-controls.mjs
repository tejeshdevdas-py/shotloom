import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

// Use the real dialog and encoder, but only synthetic source pixels.
const dir = fileURLToPath(new URL('../src/', import.meta.url))
const [html, css, code] = await Promise.all([
  readFile(new URL('../src/index.html', import.meta.url), 'utf8'),
  build({ absWorkingDir: dir, entryPoints: ['style.css'], bundle: true, write: false, loader: { '.woff2': 'dataurl' } }),
  build({
    bundle: true, write: false, format: 'iife', globalName: 'io',
    stdin: { resolveDir: dir, contents: `
      export { connectExport } from './export-dialog.ts'
      export { ExportEncoder } from './encoding.ts'
      export { project } from './model.ts'
    ` },
  }),
])

async function setup(page) {
  await page.setContent(html.replace('/* styles */', () => css.outputFiles[0].text))
  await page.addScriptTag({ content: code.outputFiles[0].text })
  await page.evaluate(() => {
    window.fixture = (w, h) => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      const gradient = ctx.createLinearGradient(0, 0, w, h)
      gradient.addColorStop(0, '#127769')
      gradient.addColorStop(1, '#23bb80')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, w, h)
      const p = io.project(canvas, 'Original')
      Object.assign(p.style, { background: 'transparent', padding: 0, radius: 0, shadow: 0 })
      return p
    }
    window.current = fixture(640, 360)
    window.sync = io.connectExport(document.getElementById('export'), () => current, () => {})
    window.calls = 0
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      window.calls++
      return encode.apply(this, args)
    }
  })
}

const ready = page => page.waitForFunction(() => document.getElementById('file-size').title.endsWith(' bytes'))
const calls = page => page.evaluate(() => window.calls)

async function download(page, name, w, h) {
  await ready(page)
  const expected = await page.locator('#file-size').getAttribute('title')
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()])
  assert.equal(file.suggestedFilename(), name)
  const bytes = await buffer(await file.createReadStream())
  const decoded = await page.evaluate(async data => {
    const blob = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))])
    const image = await createImageBitmap(blob)
    const { width, height } = image
    const c = new OffscreenCanvas(width, height).getContext('2d')
    c.drawImage(image, 0, 0)
    const pixel = [...c.getImageData(width / 2, height / 2, 1, 1).data]
    image.close()
    return { width, height, pixel, label: blob.size.toLocaleString() + ' bytes' }
  }, bytes.toString('base64'))
  assert.equal(decoded.label, expected)
  assert.deepEqual([decoded.width, decoded.height], [w, h])
  return { bytes, pixel: decoded.pixel }
}

async function checkControls(page) {
  const $ = selector => page.locator(selector)
  const open = () => $('#export').click()
  const width = $('#pixel-width'), height = $('#pixel-height')
  const setScale = value => $('#scale').selectOption(value)
  await open()
  await setScale('custom')
  assert.equal(await width.inputValue(), '640')
  assert.equal(await height.inputValue(), '360')
  await width.fill('777')
  assert.equal(await height.inputValue(), '437')
  const original = await download(page, 'Original.png', 777, 437)
  const baseline = await calls(page)
  await page.evaluate(() => { window.current = { ...current, title: 'Renamed' }; sync() })
  await open()
  const again = await download(page, 'Renamed.png', 777, 437)
  assert.equal(await calls(page), baseline, 'Repeated download should reuse the exact bytes')
  assert.deepEqual(again.bytes, original.bytes)

  await page.evaluate(() => {
    const mark = { kind: 'redact', points: [{ x: 200, y: 120 }, { x: 440, y: 240 }], color: '#000000', size: 2 }
    window.current = { ...current, marks: [mark] }
    sync()
  })
  await open()
  const edited = await download(page, 'Renamed.png', 777, 437)
  assert.equal(await calls(page), baseline + 1)
  assert.notDeepEqual(edited.pixel, original.pixel)
  assert.deepEqual(edited.pixel, [0, 0, 0, 255])
  await open()
  await height.fill('311')
  assert.equal(await width.inputValue(), '553')
  await $('#format').selectOption('jpeg')
  await $('#quality').fill('61')
  await ready(page)
  const before = await calls(page)
  await $('#quality').fill('79')
  await ready(page)
  await $('#quality').fill('61')
  await ready(page)
  assert.equal(await calls(page), before + 1, 'Returning to an earlier quality should reuse its bytes')
  assert.ok(await $('#export-dialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth))
  await download(page, 'Renamed.jpg', 553, 311)
  await open()
  for (const [value, message] of [
    ['', /whole number/], ['0', /whole number/], ['12.5', /whole number/],
    ['-12', /whole number/], ['9000', /32 megapixels/], ['17000', /16,384/],
  ]) {
    await width.fill(value)
    assert.equal(await $('#download').isDisabled(), true)
    assert.match(await $('#export-size').textContent(), message)
    assert.equal(await $('#file-size').getAttribute('title'), '')
  }
  await $('#custom-size button[value="1080"]').click()
  assert.equal(await width.inputValue(), '1080')
  assert.equal(await height.inputValue(), '608')
  assert.equal(await $('#download').isDisabled(), false)
  await page.keyboard.press('Escape')
  await page.evaluate(() => { window.current = fixture(100, 75); sync() })
  await open()
  await width.fill('82')
  await download(page, 'Original.jpg', 82, 62)
  await page.evaluate(() => { window.current = fixture(100, 200); sync() })
  await open()
  await $('#custom-size button[value="720"]').click()
  await download(page, 'Original.jpg', 360, 720)

  await page.evaluate(() => { window.current = fixture(2048, 8); sync() })
  await open()
  await $('#format').selectOption('webp')
  await width.fill('16384')
  assert.match(await $('#export-size').textContent(), /16,383/)
  assert.equal(await $('#download').isDisabled(), true)
  await $('#format').selectOption('png')
  await download(page, 'Original.png', 16384, 64)
}

async function checkCache(page) {
  const stats = await page.evaluate(async () => {
    const encoder = new io.ExportEncoder()
    const settings = { project: fixture(1440, 900), format: 'png', quality: .95, scale: 1 }
    const start = performance.now()
    const first = await encoder.encode(settings)
    encoder.close()
    const cold = performance.now() - start
    const baseline = window.calls
    const hotStart = performance.now()
    for (let i = 0; i < 50; i++) {
      if (await encoder.encode(settings) !== first) throw new Error('Cache miss on unchanged artwork')
      encoder.close()
    }
    const hot = performance.now() - hotStart
    const repeats = window.calls - baseline
    for (const part of ['style', 'source', 'marks', 'crop']) {
      encoder.sync({ ...settings.project, [part]: fixture(1440, 900)[part] })
      if (encoder.cached(settings)) throw new Error('Cache survived a change to ' + part)
      await encoder.encode(settings)
    }

    // Stub only the byte size for deterministic eviction tests.
    let length = 100
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = (done, type) => done(new Blob([new Uint8Array(length)], { type }))
    const item = quality => ({ ...settings, project: current, format: 'jpeg', quality })
    try {
      for (const q of [.1, .2, .3, .4]) await encoder.encode(item(q))
      if (!encoder.cached(item(.1))) throw new Error('Expected four cached variants')
      await encoder.encode(item(.5))
      if (encoder.cached(item(.2))) throw new Error('Least recently used result was not evicted')
      length = 4_000_001
      await encoder.encode(item(.6))
      await encoder.encode(item(.7))
      if (encoder.cached(item(.6))) throw new Error('Cache exceeded the total byte limit')
      length = 8_000_001
      await encoder.encode(item(.8))
      if (encoder.cached(item(.8))) throw new Error('Oversized result retained')
    } finally {
      HTMLCanvasElement.prototype.toBlob = original
    }
    return { cold, hot, repeats }
  })
  assert.equal(stats.repeats, 0)
  console.log(`1440 × 900 synthetic PNG took ${stats.cold.toFixed(1)} ms cold. 50 cache hits took ${stats.hot.toFixed(2)} ms total with zero re-encodes.`)
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await setup(page)
  await checkControls(page)
  await checkCache(page)
  assert.deepEqual(errors, [])
  console.log('Custom export checks passed for pixels, bytes, quality, presets, bounds, redaction and eviction')
} finally {
  await browser.close()
}
