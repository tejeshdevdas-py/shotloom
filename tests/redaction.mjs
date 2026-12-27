import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/files.ts', import.meta.url))],
  bundle: true, write: false, format: 'iife', globalName: 'files',
})

// Only the concealed pixels change between the two inputs. Even a one-pixel
// fringe from resampling the original or blurring its alpha must fail.
async function checkPixels(page) {
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const failures = await page.evaluate(async () => {
    const errors = []
    async function render(test, scale, changed) {
      const source = document.createElement('canvas')
      source.width = 181
      source.height = 111
      const ctx = source.getContext('2d')
      const crop = test === 'full' ? { x: 0, y: 0, w: 181, h: 111 } : { x: 21, y: 9, w: 139, h: 89 }
      const { x, y, w, h } = crop
      ctx.fillStyle = '#468acd'
      ctx.fillRect(0, 0, source.width, source.height)
      const points = [{ x: x + 58.9, y: y + 35.6 }, { x: x + 3.2, y: y + 5.3 }]
      const marks = test === 'crop only' ? [] : [{ kind: 'redact', points, size: 2, color: '#000000' }]
      if (changed) {
        ctx.fillStyle = '#ff3000'
        if (test === 'crop only') ctx.fillRect(0, 0, x, source.height)
        else if (test === 'alpha') ctx.clearRect(x + 3, y + 5, 56, 31)
        else ctx.fillRect(x + 3, y + 5, 56, 31)
      }
      const padding = 17
      const style = { background: 'transparent', shadow: 80, padding, ratio: 0, radius: 5, frame: 'none' }
      const blob = await window.files.exportImage({ source, crop, marks, style }, 'png', scale)
      const image = await createImageBitmap(blob)
      const { width, height } = image
      const out = new OffscreenCanvas(width, height).getContext('2d')
      out.drawImage(image, 0, 0)
      image.close()
      const pixels = out.getImageData(0, 0, width, height).data
      const pixel = (px, py) => {
        const i = 4 * (Math.round((padding + py) * scale) * width + Math.round((padding + px) * scale))
        return Array.from(pixels.subarray(i, i + 4)).join(',')
      }
      if (pixel(w - 18, h - 18) !== '70,138,205,255') errors.push(`${test} at ${scale}× lost visible content`)
      if (marks.length && pixel(25, 16) !== '0,0,0,255') errors.push(`${test} at ${scale}× lost the redaction`)
      return pixels
    }

    for (const test of ['full', 'cropped', 'alpha', 'crop only']) {
      for (const scale of [0.5, 1, 2, 3]) {
        const a = await render(test, scale, false)
        const b = await render(test, scale, true)
        if (a.length !== b.length || a.some((channel, i) => channel !== b[i])) {
          errors.push(`${test} at ${scale}× depends on concealed pixels`)
        }
      }
    }
    return errors
  })
  assert.deepEqual(failures, [])
}

async function checkGesture(page) {
  // Never touch the host clipboard, even if an uncommitted edit is exported.
  await page.addInitScript(() => {
    window.copies = 0
    Object.defineProperty(navigator, 'clipboard', { value: { write: async () => { window.copies++ } } })
  })
  await page.goto(new URL('../dist/Shotloom.html', import.meta.url).href)
  await page.waitForFunction(() => document.getElementById('dimensions').textContent.length > 0)
  await page.locator('[data-tool="redact"]').click()
  const { x, y, width, height } = await page.locator('#art').boundingBox()
  await page.mouse.move(x + width * .4, y + height * .4)
  await page.mouse.down()
  await page.mouse.move(x + width * .6, y + height * .6, { steps: 4 })
  await page.waitForFunction(() => {
    const art = document.getElementById('art')
    return [...art.getContext('2d').getImageData(art.width / 2, art.height / 2, 1, 1).data].join(',') === '0,0,0,255'
  })
  const dialog = page.locator('#export-dialog')
  await page.keyboard.press('Control+Shift+c')
  await page.keyboard.press('Control+s')
  assert.equal(await page.evaluate(() => window.copies), 0, 'Copied while the redaction was still pending')
  assert.equal(await dialog.isVisible(), false, 'Export opened while the redaction was still pending')
  await page.mouse.up()
  await page.keyboard.press('Control+Shift+c')
  await page.waitForFunction(() => window.copies === 1)
  await page.keyboard.press('Control+s')
  await dialog.waitFor({ state: 'visible' })
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(10_000)
  await page.route(/^https?:\/\//i, route => route.abort())
  await checkPixels(page)
  await checkGesture(page)
  console.log('Redaction checks passed across all four scales, crop, alpha shadows and export shortcuts')
} finally {
  await browser.close()
}
