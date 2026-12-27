import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

// Mount the real file controls in isolation so encoding failures and races can
// be forced deterministically without changing the shipped app or clipboard.
const dir = fileURLToPath(new URL('../src/', import.meta.url))
const [html, css, code] = await Promise.all([
  readFile(new URL('../src/index.html', import.meta.url), 'utf8'),
  build({ absWorkingDir: dir, entryPoints: ['style.css'], bundle: true, write: false, loader: { '.woff2': 'dataurl' } }),
  build({
    bundle: true, write: false, format: 'iife', globalName: 'io',
    stdin: { resolveDir: dir, contents: `
      export { connectFiles } from './exchange.ts'
      export { readImage, exportImage } from './files.ts'
      export { project } from './model.ts'
    ` },
  }),
])

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})

async function setup(page) {
  await page.setContent(html.replace('/* styles */', () => css.outputFiles[0].text))
  await page.addScriptTag({ content: code.outputFiles[0].text })
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180
    const ctx = canvas.getContext('2d')
    const gradient = ctx.createLinearGradient(0, 0, 320, 180)
    gradient.addColorStop(0, '#21886f')
    gradient.addColorStop(1, '#fff1aa')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 320, 180)
    const t = window.test = {
      project: io.project(canvas, 'Fixture'), imports: 0, messages: [], calls: [],
      mode: '', live: 0, peak: 0, urls: 0, revoked: 0,
    }
    const premium = { active: true, onChange() {}, show() { throw new Error('Already active') } }
    io.connectFiles(() => t.project, p => { t.project = p; t.imports++ }, text => t.messages.push(text), premium)
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL
    URL.createObjectURL = blob => { t.urls++; return create(blob) }
    URL.revokeObjectURL = url => { t.revoked++; revoke(url) }
    const original = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      const call = { canvas: this, type, quality, width: this.width, height: this.height }
      t.calls.push(call)
      const mode = t.mode
      t.mode = ''
      if (mode === 'throw') throw new DOMException('Denied', 'SecurityError')
      if (mode === 'null') return callback(null)
      if (mode === 'empty') return callback(new Blob([], { type }))
      if (mode === 'fallback') return callback(new Blob(['PNG'], { type: 'image/png' }))
      t.peak = Math.max(t.peak, ++t.live)
      original.call(this, blob => {
        call.bytes = blob.size
        const finish = () => { t.live--; t.resume = undefined; callback(blob) }
        if (mode === 'hold') t.resume = finish
        else finish()
      }, type, quality)
    }
    return canvas.toDataURL('image/png').split(',')[1]
  })
}

async function imports(page, png) {
  const input = page.locator('#image-file')
  const file = { name: 'wrong-extension.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(png, 'base64') }
  for (const n of [1, 2]) {
    await input.setInputFiles(file)
    await page.waitForFunction(expected => test.imports === expected, n)
    assert.equal(await input.inputValue(), '')
  }
  assert.equal(await page.evaluate(() => test.project.title), 'wrong-extension')
  const huge = Buffer.from(file.buffer)
  huge.writeUInt32BE(17000, 16)
  for (const [bytes, reason] of [[huge, '32 megapixels'], [Buffer.alloc(0), 'empty'], [Buffer.from('<svg/>'), 'Choose a PNG']]) {
    await input.setInputFiles({ ...file, buffer: bytes })
    await page.waitForFunction(reason => test.messages.at(-1)?.includes(reason), reason)
  }
  assert.deepEqual(await page.evaluate(() => [test.imports, test.urls, test.revoked]), [2, 2, 2])
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = function () {
      Blob.prototype.arrayBuffer = original
      return new Promise(resolve => { test.finishRead = () => resolve(original.call(this)) })
    }
  })
  await input.setInputFiles({ ...file, name: 'old.png' })
  await page.waitForFunction(() => !!test.finishRead)
  assert.equal(await page.locator('#export').isDisabled(), true)
  assert.equal(await page.locator('#import').getAttribute('aria-busy'), 'true')
  await input.setInputFiles({ ...file, name: 'new.png' })
  await page.waitForFunction(() => test.project.title === 'new')
  await page.evaluate(() => test.finishRead())
  await page.waitForFunction(() => !document.querySelector('#export').disabled)
  assert.equal(await page.locator('#import').getAttribute('aria-busy'), 'false')
}

async function guardImports(page, png) {
  const checks = await page.evaluate(async png => {
    const make = s => Uint8Array.from(s, c => c.charCodeAt(0))
    const before = test.urls
    // Fixed-size headers only. None of these oversized files should reach a decoder.
    for (const header of [
      'GIF89a\xff\xff\x01\x00',
      'BM' + '\0'.repeat(12) + '\x28\0\0\0\xff\xff\0\0\x01\0\0\0',
      'RIFFxxxxWEBPVP8X' + '\0'.repeat(8) + '\xff\xff\0\0\0\0',
      '\xff\xd8\xff\xc0\0\x11\x08\0\x01\xff\xff',
    ]) {
      try {
        await io.readImage(new File([make(header)], 'oversized'))
        throw new Error('Accepted an oversized header')
      } catch (error) {
        if (!error.message.includes('32 megapixels')) throw error
      }
    }
    const decoderCalls = test.urls - before
    const bytes = make(atob(png))
    const file = new File([bytes], 'multi.png', { type: 'image/png' })
    const ctrl = new AbortController()
    const create = URL.createObjectURL, revoked = test.revoked
    URL.createObjectURL = blob => {
      queueMicrotask(() => ctrl.abort())
      return create(blob)
    }
    let aborted
    try { await io.readImage(file, ctrl.signal) }
    catch (error) { aborted = error.name }
    finally { URL.createObjectURL = create }
    const released = test.revoked - revoked
    const data = new DataTransfer()
    data.setData('text/uri-list', 'https://example.invalid/image.png')
    const drop = () => document.body.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: data,
    }))
    const navigated = drop()
    data.items.add(new File(['<svg/>'], 'icon.svg', { type: 'image/svg+xml' }))
    data.items.add(file)
    drop()
    return [decoderCalls, aborted, released, navigated]
  }, png)
  assert.deepEqual(checks, [0, 'AbortError', 1, false])
  await page.waitForFunction(() => test.project.title === 'multi')
}

const open = page => page.locator('#export').click()
const count = page => page.evaluate(() => test.calls.length)
const ready = page => page.waitForFunction(() => document.querySelector('#file-size').title.endsWith(' bytes'))
const setFormat = (page, type) => page.locator('#format').selectOption(type)
const fault = (page, mode) => page.evaluate(value => { test.mode = value }, mode)
const release = page => page.evaluate(() => test.resume())

async function save(page, expectedName, enter = false) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    enter ? page.locator('#export-title').press('Enter') : page.locator('#download').click(),
  ])
  assert.equal(file.suggestedFilename(), expectedName)
  const data = await buffer(await file.createReadStream())
  assert.equal(data.length, await page.evaluate(() => test.calls.at(-1).bytes))
  return data
}

async function exportsAndCaching(page) {
  await open(page)
  await ready(page)
  assert.equal(await page.locator('#quality-wrap').isVisible(), false)
  assert.equal(await count(page), 1)
  const size = await page.locator('#file-size').getAttribute('title')
  await page.locator('#export-title').fill('Edited/Title.jpg')
  const png = await save(page, 'Edited_Title.png', true)
  assert.equal(size, await page.evaluate(bytes => bytes.toLocaleString() + ' bytes', png.length))
  assert.equal(await count(page), 1, 'Cached PNG download re-encoded the preview')
  assert.deepEqual(await page.evaluate(() => [test.imports, test.urls - test.revoked, test.calls[0].canvas.width]), [3, 1, 0])
  await open(page)
  await setFormat(page, 'jpeg')
  await ready(page)
  assert.equal(await page.locator('#quality-wrap').isVisible(), true)
  assert.equal(await page.locator('#quality-value').textContent(), '95%')
  assert.ok(await page.locator('#export-dialog').evaluate(dialog =>
    dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().bottom <= innerHeight))
  const baseline = await count(page)
  await page.locator('#quality').evaluate(slider => {
    for (let i = 94; i >= 35; i--) {
      slider.value = String(i)
      slider.dispatchEvent(new Event('input'))
    }
  })
  await ready(page)
  assert.equal(await count(page), baseline + 1, 'Slider burst should perform just one encode')
  assert.equal(await page.locator('#quality-value').textContent(), '35%')
  assert.deepEqual(await page.evaluate(() => {
    const [a, b] = test.calls.slice(-2)
    return [a.canvas === b.canvas, a.quality, b.quality, b.bytes < a.bytes]
  }), [true, .95, .35, true])
  const jpeg = await save(page, 'new.jpg')
  assert.equal(jpeg.subarray(0, 3).toString('hex'), 'ffd8ff')
  assert.equal(await count(page), baseline + 1)

  await open(page)
  await setFormat(page, 'webp')
  await page.locator('#scale').selectOption('2')
  await page.locator('#quality').fill('78')
  const webp = await save(page, 'new.webp')
  assert.equal(webp.subarray(8, 12).toString(), 'WEBP')
  assert.deepEqual(await page.evaluate(() => {
    const call = test.calls.at(-1)
    return [call.width, call.height, call.quality]
  }), [784, 504, .78])
}

async function races(page) {
  // Use fresh artwork so the previously downloaded bytes cannot satisfy the
  // request before the instrumented encoder gets a chance to pause.
  await page.evaluate(() => { test.project = { ...test.project, marks: [] } })
  await fault(page, 'hold')
  await open(page)
  await page.waitForFunction(() => !!test.resume)
  const pending = await count(page)
  await page.locator('#download').click()
  assert.equal(await page.locator('#download-label').textContent(), 'Preparing…')
  assert.equal(await page.locator('#download').isDisabled(), true)
  assert.equal(await count(page), pending, 'Click during preview started a duplicate encode')
  await page.keyboard.press('Escape')
  await open(page)
  await setFormat(page, 'png')
  await page.locator('#download').click()
  assert.equal(await count(page), pending)
  const [file] = await Promise.all([page.waitForEvent('download'), release(page)])
  assert.equal(file.suggestedFilename(), 'new.png')
  assert.equal(await page.evaluate(() => test.peak), 1)

  await open(page)
  await ready(page)
  await page.evaluate(() => {
    test.project = { ...test.project, style: { ...test.project.style, padding: 10 } }
  })
  await page.locator('#download').click()
  await ready(page)
  assert.equal(await page.locator('#export-dialog').isVisible(), true)
  assert.match(await page.locator('#export-size').textContent(), /680 × 400 px/)
  await page.keyboard.press('Escape')
  await page.evaluate(() => { test.project = { ...test.project, marks: [] } })
  await fault(page, 'hold')
  await open(page)
  await page.waitForFunction(() => !!test.resume)
  await setFormat(page, 'jpeg')
  await page.locator('#quality').fill('20')
  await release(page)
  await ready(page)
  assert.deepEqual(await page.evaluate(() => {
    const call = test.calls.at(-1)
    return [call.type, call.quality, test.peak]
  }), ['image/jpeg', .20, 1])
  await page.keyboard.press('Escape')
}

async function errorsAndBounds(page) {
  for (const [mode, reason] of [
    ['fallback', /cannot export JPEG/], ['empty', /Could not encode JPEG/],
    ['throw', /blocked this image/], ['null', /Could not encode JPEG/],
  ]) {
    await page.evaluate(() => { test.project = { ...test.project, marks: [] } })
    await fault(page, mode)
    await open(page)
    await page.waitForFunction(() => document.querySelector('#download-label').textContent === 'Retry download')
    assert.match(await page.locator('#export-size').textContent(), reason)
    assert.equal(await page.locator('#file-size').textContent(), '')
    if (mode === 'null') await save(page, 'new.jpg')
    else await page.keyboard.press('Escape')
  }
  for (const [padding, scale] of [[4100, '0.5'], [12000, 'fit']]) {
    const state = await page.evaluate(padding => {
      test.project = { ...test.project, style: { ...test.project.style, padding } }
      document.querySelector('#export').click()
      const result = [document.querySelector('#scale').value, !document.querySelector('#download').disabled]
      document.querySelector('dialog[open]').close()
      return result
    }, padding)
    assert.deepEqual(state, [scale, true])
  }
  await page.evaluate(() => {
    test.project = { ...test.project, style: { ...test.project.style, padding: 900, background: 'solid' } }
    document.querySelector('#scale').value = '1'
    test.mode = 'hold'
  })
  await open(page)
  await page.waitForFunction(() => !!test.resume)
  assert.equal(await page.evaluate(() => {
    const call = test.calls.at(-1)
    return call.width * call.height > 4_000_000 && call.canvas.width === 0
  }), true, 'Large raster retained during browser encoding')
  await release(page)
  await ready(page)
  await page.keyboard.press('Escape')
}

try {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 }, offline: true })
  page.setDefaultTimeout(7_000)
  const errors = [], downloads = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await page.route(/^https?:\/\//i, route => { errors.push(route.request().url()); return route.abort() })
  const png = await setup(page)
  await imports(page, png)
  await exportsAndCaching(page)
  await races(page)
  await errorsAndBounds(page)
  await guardImports(page, png)
  assert.deepEqual(downloads, ['Edited_Title.png', 'new.jpg', 'new.webp', 'new.png', 'new.jpg'])
  assert.deepEqual(errors, [])
  console.log('File checks passed: imports, byte counts, quality, debounce, cache, cancellation, retries and limits')
} finally {
  await browser.close()
}
