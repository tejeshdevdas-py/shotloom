// Usage: node bench/repeat-exports.mjs path/to/v1.1.0.html path/to/v1.2.0.html [results.json]
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const versions = ['1.1.0', '1.2.0']
if (!process.argv[3]) throw new Error('Provide local v1.1.0 and v1.2.0 HTML files for comparison')
const builds = [
  pathToFileURL(process.argv[2]),
  pathToFileURL(process.argv[3]),
]
const fingerprints = await Promise.all(builds.map(async path =>
  createHash('sha256').update(await readFile(path)).digest('hex')))
assert.notEqual(fingerprints[0], fingerprints[1], 'The two builds are identical')
const pairs = 10
const repeats = 3
const viewport = { width: 1440, height: 900 }
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})

// Use the same text-free, deterministic raster in both builds. A low-amplitude
// texture avoids benchmarking just the compression of large flat rectangles.
async function loadFixture() {
  const c = document.createElement('canvas')
  c.width = 1920
  c.height = 1080
  const ctx = c.getContext('2d')
  const image = ctx.createImageData(c.width, c.height)
  let state = 1437
  for (let i = 0; i < image.data.length; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    const noise = state >>> 28
    image.data[i] = 224 + noise
    image.data[i + 1] = 232 + noise
    image.data[i + 2] = 239 + noise
    image.data[i + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  ctx.fillStyle = '#20253c'
  ctx.fillRect(0, 0, 302, c.height)
  for (let row = 0; row < 14; row++) {
    const y = 52 + row * 72
    ctx.fillStyle = '#b1b5cf'
    ctx.fillRect(42, y, 184, 20)
    ctx.fillStyle = '#353f6c'
    ctx.fillRect(388, y, 170 + row % 4 * 60, 20)
    ctx.fillStyle = row % 2 ? '#0d987a' : '#6554c9'
    ctx.fillRect(895, y, 120 + (row * 173) % 760, 20)
  }
  const png = await new Promise(resolve => c.toBlob(resolve, 'image/png'))
  const transfer = new DataTransfer()
  transfer.items.add(new File([png], 'Benchmark.png', { type: 'image/png' }))
  const input = document.getElementById('image-file')
  input.files = transfer.files
  input.dispatchEvent(new Event('change'))
}

async function observe(url) {
  const page = await browser.newPage({ viewport, offline: true, acceptDownloads: false })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', () => errors.push('Download escaped the benchmark interceptor'))
  await page.route(/^https?:\/\//i, route => { errors.push('Unexpected request'); return route.abort() })
  try {
    await page.goto(url)
    await page.waitForFunction(() => document.getElementById('dimensions').textContent.includes('px'))
    await page.evaluate(loadFixture)
    await page.waitForFunction(() => document.getElementById('dimensions').textContent === '2352 × 1512 px')
    const result = await page.evaluate(async repeats => {
      const byId = id => document.getElementById(id)
      const open = byId('export'), save = byId('download'), dialog = byId('export-dialog')
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      await document.fonts.ready
      // Isolate PNG reuse from platform-specific gradient and blur rasterization.
      document.querySelector('[data-bg="solid"]').click()
      function change(id, value) {
        const field = byId(id)
        field.value = value
        field.dispatchEvent(new Event('input', { bubbles: true }))
        field.dispatchEvent(new Event('change', { bubbles: true }))
      }
      change('shadow', '0')
      change('radius', '0')
      change('color', '#f8dfcd')
      await frame()
      const dimensions = byId('dimensions').textContent
      if (byId('title').value !== 'Benchmark') throw Error('Unexpected fixture')

      const original = HTMLCanvasElement.prototype.toBlob
      let calls = 0, onDownload, object
      HTMLCanvasElement.prototype.toBlob = function (...args) {
        calls++
        return original.apply(this, args)
      }
      const create = URL.createObjectURL.bind(URL)
      URL.createObjectURL = blob => {
        const href = create(blob)
        object = { href, blob }
        return href
      }
      HTMLAnchorElement.prototype.click = function () {
        const end = performance.now()
        if (!onDownload || !this.download.endsWith('.png') || this.href !== object?.href) {
          throw Error('Unexpected download')
        }
        onDownload({ end, blob: object.blob })
        URL.revokeObjectURL(object.href)
        object = onDownload = undefined
      }
      async function measure() {
        // Enter the real UI handlers in one task, so the file-size debounce
        // can't start an encode while waiting for an automation round trip.
        await frame()
        const previous = calls
        let timer
        const downloaded = new Promise((resolve, reject) => {
          onDownload = resolve
          timer = setTimeout(() => reject(Error('PNG did not reach the download anchor')), 10_000)
        })
        const start = performance.now()
        open.click()
        if (!dialog.open || save.disabled || byId('format').value !== 'png' || byId('scale').value !== '1') {
          throw Error('Expected PNG at 1×')
        }
        const click = performance.now()
        save.click()
        const { end, blob } = await downloaded
        clearTimeout(timer)
        if (dialog.open || blob.type !== 'image/png' || !blob.size) throw Error('Invalid PNG export')
        // All byte verification runs after the stop timestamp.
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
        const sha256 = [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('')
        return { total: end - start, download: end - click, calls: calls - previous, bytes: blob.size, sha256 }
      }
      const cold = await measure()
      const repeat = []
      for (let i = 0; i < repeats; i++) repeat.push(await measure())
      // Alter the pixels while keeping output dimensions and format identical.
      change('color', '#214864')
      await frame()
      if (byId('dimensions').textContent !== dimensions || byId('color').value !== '#214864') throw Error('Edit did not apply')
      const edited = await measure()
      const repeatEdited = await measure()
      return { cold: [cold], repeat, edited: [edited], repeatEdited: [repeatEdited] }
    }, repeats)
    assert.deepEqual(errors, [])
    for (const row of result.repeat) assert.equal(row.sha256, result.cold[0].sha256, 'Repeat PNG bytes differ')
    assert.equal(result.repeatEdited[0].sha256, result.edited[0].sha256, 'Edited PNG changed on repeat')
    assert.notEqual(result.edited[0].sha256, result.cold[0].sha256, 'Edit did not change the PNG')
    assert.equal(result.cold[0].calls, 1)
    assert.equal(result.edited[0].calls, 1)
    return result
  } finally {
    await page.close()
  }
}

function distribution(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  const percentile = p => {
    const index = (sorted.length - 1) * p, lo = Math.floor(index), hi = Math.ceil(index)
    return +(sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo)).toFixed(2)
  }
  return { median: percentile(.5), p25: percentile(.25), p75: percentile(.75) }
}

function summarize(pages, i) {
  const phases = {}
  for (const key of ['cold', 'repeat', 'edited', 'repeatEdited']) {
    const rows = pages.flatMap(page => page[key])
    phases[key] = {
      exports: rows.length,
      toBlobCalls: rows.reduce((sum, row) => sum + row.calls, 0),
      openToAnchorMs: distribution(rows.map(row => row.total)),
      downloadToAnchorMs: distribution(rows.map(row => row.download)),
    }
  }
  return { version: versions[i], htmlSha256: fingerprints[i], phases }
}

try {
  const runs = [[], []]
  for (let n = 0; n <= pairs; n++) {
    const pair = []
    for (const i of n % 2 ? [1, 0] : [0, 1]) pair[i] = await observe(builds[i].href)
    for (const phase of ['cold', 'edited']) {
      assert.equal(pair[0][phase][0].sha256, pair[1][phase][0].sha256, 'PNG differs between builds')
    }
    for (const phase of ['repeat', 'repeatEdited']) {
      assert.ok(pair[0][phase].every(row => row.calls === 1), 'Expected one encode per v1.1.0 repeat')
      assert.ok(pair[1][phase].every(row => row.calls === 0), 'Unexpected v1.2.0 repeat encode')
    }
    if (n) for (const i of [0, 1]) runs[i].push(pair[i])
  }
  const report = {
    browser: 'Headless Chrome ' + browser.version(), platform: process.platform, viewport,
    workload: 'Synthetic 1920 × 1080 screenshot at 2352 × 1512 px, 1× PNG, no shadow or rounding. Solid padding changes from #f8dfcd to #214864.',
    methodology: 'One warm-up pair discarded, then alternating build order with fresh contexts. Each page exports once, repeats three times, edits, exports and repeats once more. Quartiles interpolate over all exports in each phase.',
    timing: 'Browser performance.now() from Export or Download click to the download anchor. Immediate same-task clicks bypass delayed preview. Excludes interaction delays, byte checks and saving to disk.',
    checks: 'SHA-256 bytes matched on every unchanged repeat and between builds. Every edit changed bytes and triggered a fresh encode.',
    measuredPairs: pairs,
    results: runs.map(summarize),
  }
  const json = JSON.stringify(report, null, 2) + '\n'
  process.stdout.write(json)
  if (process.argv[4]) await writeFile(process.argv[4], json)
} finally {
  await browser.close()
}
