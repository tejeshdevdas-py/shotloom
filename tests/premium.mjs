import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { configuredEditor } from '../billing/server.mjs'

const release = new URL('../dist/Shotloom.html', import.meta.url).href
const root = fileURLToPath(new URL('../', import.meta.url))
const origin = 'https://shotloom.test/'
const storage = 'shotloom.premium.v1'
const errors = []

// Each fixture owns a one-use Ed25519 issuer. Only its public key enters the
// isolated test build. Production uses the unchanged release HTML directly.
function fixture() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const message = 'SLP1.' + randomBytes(16).toString('base64url')
  const token = message + '.' + sign(null, Buffer.from(message), privateKey).toString('base64url')
  assert.match(token, /^SLP1\.[\w-]{22}\.[\w-]{86}$/)
  return { token, publicKey: publicKey.export({ format: 'jwk' }).x }
}

async function testBuild(publicKey) {
  let loaded = 0
  const issuer = {
    name: 'ephemeral-test-issuer',
    setup(plugin) {
      plugin.onLoad({ filter: /[\\/]src[\\/]issuer\.json$/ }, () => {
        loaded++
        return { loader: 'json', contents: JSON.stringify({ publicKey }) }
      })
    },
  }
  const options = { absWorkingDir: root, write: false, minify: true, bundle: true, target: 'es2022' }
  const [html, css, js] = await Promise.all([
    readFile(new URL('../src/index.html', import.meta.url), 'utf8'),
    build({ ...options, entryPoints: ['src/style.css'], loader: { '.woff2': 'dataurl' } }),
    build({ ...options, entryPoints: ['src/main.ts'], plugins: [issuer], loader: { '.webp': 'dataurl' } }),
  ])
  assert.equal(loaded, 1, 'Expected one source import of the test issuer')
  return html.replace('/* styles */', () => css.outputFiles[0].text)
    .replace('/* script */', () => js.outputFiles[0].text.replaceAll('</script', '<\\/script'))
}

async function open(browser, html, mobile = false, noStorage = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 320, height: 568 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, offline: true,
  })
  const downloads = []
  page.setDefaultTimeout(8_000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('download', file => downloads.push(file.suggestedFilename()))
  await page.route(/^https?:\/\//i, route => {
    const req = route.request()
    // Respond to the local fixture navigation only. No traffic leaves Chrome.
    if (html && req.isNavigationRequest() && req.url() === origin) {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
    }
    errors.push('Unexpected request to ' + new URL(req.url()).origin)
    return route.abort()
  })
  await page.addInitScript(disable => {
    if (disable) Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage unavailable', 'SecurityError') },
    })
    window.lockedEncodes = 0
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      const unlock = document.getElementById('unlock-export')
      if (document.getElementById('export-dialog')?.open && unlock && !unlock.hidden) window.lockedEncodes++
      return encode.apply(this, args)
    }
  }, noStorage)
  await page.goto(html ? origin : release)
  assert.ok(await page.evaluate(() => isSecureContext && !!crypto.subtle))
  await ready(page, false)
  return { page, downloads }
}

async function ready(page, active) {
  await page.waitForFunction(value => document.querySelector('#dimensions')?.textContent.includes('px') &&
    document.querySelector('#premium')?.dataset.active === String(value), active)
}

// A 320 × 180 image gives a framed size of 392 × 252 and keeps all paid sizes
// small enough for a low-memory browser. No clipboard or user files are used.
async function screenshot(page) {
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 320
    c.height = 180
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#227566'
    ctx.fillRect(0, 0, c.width, c.height)
    return c.toDataURL('image/png').split(',')[1]
  })
  await page.locator('#image-file').setInputFiles({
    name: 'fixture.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  })
  await page.waitForFunction(() => document.getElementById('dimensions').textContent === '392 × 252 px')
}

async function download(page, width, height) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()])
  const bytes = await buffer(await file.createReadStream())
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [width, height])
  await page.locator('#export-dialog').waitFor({ state: 'hidden' })
}

async function gated(page, value) {
  await page.locator('#scale').selectOption(value)
  if (value === 'custom') {
    await page.locator('#pixel-width').fill('560')
    await page.locator('#pixel-width').press('Enter')
  }
  assert.ok(await page.locator('#unlock-export').isVisible())
  assert.ok(await page.locator('#download').isHidden())
  assert.ok(await page.locator('#download').isDisabled())
  await page.locator('#export-title').press('Enter')
  assert.ok(await page.locator('#export-dialog').isVisible())
  assert.equal(await page.locator('#file-size').getAttribute('title'), '')
}

async function reject(page, token) {
  await page.locator('#license-key').fill(token)
  await page.locator('#activate-license').click()
  await page.waitForFunction(() => document.getElementById('license-error').innerText.trim().length > 0)
  assert.ok(await page.locator('#license-error').isVisible())
  assert.ok(await page.locator('#premium-dialog').isVisible())
  assert.equal(await page.locator('#premium').getAttribute('data-active'), 'false')
  assert.ok(await page.evaluate(key => localStorage.getItem(key) === null, storage))
}

async function freeRelease(browser, untrusted) {
  const { page, downloads } = await open(browser)
  await screenshot(page)
  for (const [value, width, height] of [['1', 392, 252], ['0.5', 196, 126]]) {
    await page.locator('#export').click()
    await page.locator('#scale').selectOption(value)
    await download(page, width, height)
  }
  await page.locator('#export').click()
  for (const value of ['2', '3', 'custom']) await gated(page, value)
  await page.locator('#unlock-export').click()
  await reject(page, untrusted)
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('#unlock-export').isVisible())
  assert.equal(await page.evaluate(() => window.lockedEncodes), 0)
  assert.equal(downloads.length, 2, 'Locked UI initiated a download')
  await page.close()
}

async function activated(browser, html, token, untrusted) {
  const { page, downloads } = await open(browser, html)
  await screenshot(page)
  await page.locator('#export').click()
  await gated(page, 'custom')
  await page.locator('#unlock-export').click()
  await reject(page, untrusted)
  await page.locator('#license-key').fill(token)
  await page.locator('#activate-license').click()
  await ready(page, true)
  await page.locator('#premium-dialog').waitFor({ state: 'hidden' })
  assert.ok(await page.evaluate(([key, token]) => localStorage.getItem(key) === token, [storage, token]))
  assert.equal(await page.locator('#scale').inputValue(), 'custom')
  assert.equal(await page.locator('#pixel-width').inputValue(), '560')
  await download(page, 560, 360)
  await page.reload()
  await ready(page, true)
  await screenshot(page)
  for (const n of [2, 3]) {
    await page.locator('#export').click()
    await page.locator('#scale').selectOption(String(n))
    await download(page, n * 392, n * 252)
  }
  await page.locator('#premium').click()
  await page.locator('#remove-license').click()
  await ready(page, false)
  assert.ok(await page.evaluate(key => localStorage.getItem(key) === null, storage))
  if (await page.locator('#premium-dialog').isVisible()) await page.keyboard.press('Escape')
  await page.locator('#export').click()
  await gated(page, '3')
  await page.reload()
  await ready(page, false)
  // A stored credential from another test issuer must still be verified.
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [storage, untrusted])
  await page.reload()
  await ready(page, false)
  await page.locator('#export').click()
  await gated(page, '2')
  assert.equal(downloads.length, 3, 'Unexpected number of Premium downloads')
  await page.close()
}

async function sessionOnly(browser, html, token) {
  const { page, downloads } = await open(browser, html, true, true)
  await screenshot(page)
  await page.locator('#export').tap()
  await gated(page, '2')
  await page.locator('#unlock-export').tap()
  const dialog = page.locator('#premium-dialog')
  await dialog.waitFor({ state: 'visible' })
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth &&
    document.documentElement.scrollWidth <= innerWidth), 'Premium controls overflow the narrow screen')
  await page.locator('#license-file').setInputFiles({
    name: 'fixture.shotloom-license', mimeType: 'text/plain', buffer: Buffer.from(token + '\r\n'),
  })
  await ready(page, true)
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('#scale').inputValue(), '2')
  await download(page, 784, 504)
  await page.reload()
  await ready(page, false)
  assert.equal(downloads.length, 1)
  await page.close()
}

async function canceledActivation(browser, html, token) {
  const { page } = await open(browser,html)
  await page.locator('#premium').click()
  await page.locator('#license-key').fill(token)
  await page.evaluate(() => {
    const verify = crypto.subtle.verify.bind(crypto.subtle)
    crypto.subtle.verify = (...args) => new Promise(resolve => {
      window.finish = () => resolve(verify(...args))
    })
  })
  await page.locator('#activate-license').click()
  await page.waitForFunction(() => !!window.finish)
  await page.evaluate(async () => {
    document.getElementById('premium-dialog').close()
    document.getElementById('premium').click()
    window.finish()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  assert.ok(await page.locator('#premium-dialog').isVisible())
  assert.ok(await page.locator('#activate-license').isEnabled())
  assert.equal(await page.locator('#license-key').inputValue(),'')
  assert.equal(await page.locator('#premium').getAttribute('data-active'),'false')
  assert.equal(await page.evaluate(key => localStorage.getItem(key),storage),null)
  await page.close()
}

async function salesEdition(browser, html, manual, untrusted) {
  const sales = fixture()
  const site = 'https://store.example.test'
  const hosted = configuredEditor(html, site, 'live', sales.publicKey)
  for (const token of [sales.token, manual]) {
    const { page } = await open(browser, hosted)
    await page.locator('#premium').click()
    assert.equal(await page.locator('#buy-premium').getAttribute('href'), site + '/buy')
    await reject(page, untrusted)
    await page.locator('#license-key').fill(token)
    await page.locator('#activate-license').click()
    await ready(page, true)
    await page.reload()
    await ready(page, true)
    await page.close()
  }
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
try {
  const trusted = fixture()
  const untrusted = fixture().token
  await freeRelease(browser, untrusted)
  const html = await testBuild(trusted.publicKey)
  await salesEdition(browser, html, trusted.token, untrusted)
  await activated(browser, html, trusted.token, untrusted)
  await canceledActivation(browser,html,trusted.token)
  await sessionOnly(browser, html, trusted.token)
  assert.deepEqual(errors, [])
  console.log('Offline Premium checks passed: free PNG, 2×, 3×, custom, signed activation, reload, removal and session-only mobile use')
} finally {
  await browser.close()
}
