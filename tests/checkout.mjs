import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))
const release = new URL('../dist/Shotloom.html', import.meta.url).href
const errors = []

// Only run the in-memory demo. Do not pass through payment or issuer settings.
const env = {}
for (const name of ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR']) {
  if (process.env[name]) env[name] = process.env[name]
}
const server = spawn(process.execPath, ['billing/demo.mjs', '--port', '0'], {
  cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
})

async function listening() {
  let timer
  try {
    return await new Promise((resolve, reject) => {
      let output = ''
      timer = setTimeout(() => reject(Error('Local checkout demo did not start')), 20_000)
      server.once('error', reject)
      server.once('exit', code => reject(Error('Local checkout demo stopped before startup: ' + code)))
      server.stdout.setEncoding('utf8')
      server.stdout.on('data', chunk => {
        output = (output + chunk).slice(-4096)
        const found = output.match(/http:\/\/127\.0\.0\.1:(\d+)\//)
        if (found && Number(found[1]) > 0) resolve(new URL(found[0]).origin)
      })
    })
  } finally {
    clearTimeout(timer)
  }
}

async function stop() {
  if (!server.pid || server.exitCode !== null || server.signalCode !== null) return
  const closed = once(server, 'close')
  const timer = setTimeout(() => server.kill('SIGKILL'), 4_000)
  try {
    server.kill()
    await closed
  } finally {
    clearTimeout(timer)
  }
}

async function isolated(browser, origin, mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 320, height: 568 } : { width: 1440, height: 900 },
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', offline: !origin,
  })
  context.setDefaultTimeout(10_000)
  context.setDefaultNavigationTimeout(10_000)
  context.on('page', page => page.on('pageerror', e => {
    errors.push(e.name + ': ' + e.message.replace(/SLP1\.[\w.-]+/g, '[credential]'))
  }))
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin || url.href === release || ['data:', 'blob:'].includes(url.protocol)) {
      return route.continue()
    }
    errors.push('Unexpected request outside the demo origin')
    return route.abort()
  })
  await context.routeWebSocket('**/*', socket => {
    errors.push('Unexpected WebSocket')
    return socket.close()
  })
  // Verify the exact copied value without reading or writing the host clipboard.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async value => { window.demoCopy = value } },
    })
  })
  return context
}

async function fits(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Horizontal overflow on ' + new URL(page.url()).pathname.split('/')[1])
}

async function ready(page, active) {
  await page.waitForFunction(value => document.querySelector('#dimensions')?.textContent.includes('px') &&
    document.querySelector('#premium')?.dataset.active === String(value), active)
}

async function begin(context, origin, mobile = false) {
  const editor = await context.newPage()
  await editor.goto(origin + '/')
  await ready(editor, false)
  const click = locator => mobile ? locator.tap() : locator.click()
  await click(editor.locator('#premium'))
  const link = editor.locator('#premium-dialog #buy-premium')
  await link.waitFor({ state: 'visible' })
  assert.equal(await link.getAttribute('target'), '_blank')
  assert.equal(await link.evaluate(a => a.href), origin + '/buy')
  if (mobile) await fits(editor)
  const [checkout] = await Promise.all([context.waitForEvent('page'), click(link)])
  await checkout.waitForURL(origin + '/buy')
  await checkout.locator('#mode').waitFor({ state: 'visible' })
  // Require the explicit local demo label before interacting with checkout.
  assert.match(await checkout.locator('#mode').innerText(), /demo/i)
  await checkout.waitForFunction(() => /\d/.test(document.querySelector('#price')?.innerText))
  const advertised = await checkout.locator('#price').innerText()
  if (mobile) await fits(checkout)
  await click(checkout.locator('#buy'))
  await checkout.waitForURL(url => url.origin === origin && /^\/demo\/[^/]+$/.test(url.pathname))
  await checkout.locator('#demo-pay').waitFor({ state: 'visible' })
  await checkout.locator('#demo-cancel').waitFor({ state: 'visible' })
  assert.equal(await checkout.locator('#price').innerText(), advertised)
  if (mobile) await fits(checkout)
  const id = new URL(checkout.url()).pathname.split('/').at(-1)
  return { editor, checkout, id }
}

async function unrelatedBrowser(browser, origin, id) {
  const stranger = await isolated(browser, origin)
  const page = await stranger.newPage()
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/orders/' + id),
    page.goto(origin + '/receipt/' + id),
  ])
  assert.equal(response.status(), 404)
  // The storefront intentionally discards a non-OK response without reading
  // its body. Consume a separate same-session response for this assertion.
  const denied = await page.evaluate(async path => {
    const result = await fetch(path, { mode: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(5000) })
    return result.status === 404 && !(await result.text()).includes('SLP1.')
  }, '/api/orders/' + id)
  assert.ok(denied, 'The receipt API exposed a credential')
  await page.getByText('Open the original checkout browser', { exact: true }).waitFor()
  assert.ok(await page.locator('#receipt').isHidden())
  assert.ok(!(await page.locator('#license').inputValue()), 'License visible to another browser')
  await stranger.close()
}

async function paid(browser, origin) {
  const customer = await isolated(browser, origin)
  const { editor, checkout, id } = await begin(customer, origin)
  await checkout.locator('#demo-pay').click()
  await checkout.waitForURL(origin + '/receipt/' + id)
  await checkout.locator('#receipt').waitFor({ state: 'visible' })
  await checkout.waitForFunction(() => document.querySelector('#license')?.value.startsWith('SLP1.'))
  const license = checkout.locator('#license')
  assert.ok(await license.evaluate(field => field.readOnly))
  const token = await license.inputValue()
  assert.ok(/^SLP1\.[\w-]{22}\.[\w-]{86}$/.test(token), 'Malformed demo credential')
  await checkout.locator('#copy').click()
  await checkout.waitForFunction(() => window.demoCopy === document.querySelector('#license').value)
  const [download] = await Promise.all([
    checkout.waitForEvent('download'), checkout.locator('#download').click(),
  ])
  assert.match(download.suggestedFilename(), /\.shotloom-license$/i)
  const bytes = await buffer(await download.createReadStream())
  assert.ok(bytes.toString('utf8').trim() === token, 'Downloaded license differs from the receipt')
  await checkout.setViewportSize({ width: 320, height: 568 })
  await checkout.reload()
  await checkout.locator('#receipt').waitFor({ state: 'visible' })
  await checkout.waitForFunction(() => document.querySelector('#license')?.value.startsWith('SLP1.'))
  assert.ok(await license.inputValue() === token, 'Reloading issued a different credential')
  await fits(checkout)
  await unrelatedBrowser(browser, origin, id)

  const file = { name: 'demo.shotloom-license', mimeType: 'text/plain', buffer: bytes }
  await editor.bringToFront()
  await ready(editor, false)
  await editor.locator('#license-file').setInputFiles(file)
  await ready(editor, true)
  await editor.locator('#premium-dialog').waitFor({ state: 'hidden' })
  await editor.reload()
  await ready(editor, true)
  await customer.close()

  // The actual offline distribution must never accept a demo credential.
  const production = await isolated(browser)
  const offline = await production.newPage()
  await offline.goto(release)
  await ready(offline, false)
  await offline.locator('#premium').click()
  await offline.locator('#license-file').setInputFiles(file)
  await offline.locator('#license-error').waitFor({ state: 'visible' })
  assert.ok((await offline.locator('#license-error').innerText()).trim())
  assert.equal(await offline.locator('#premium').getAttribute('data-active'), 'false')
  assert.ok(await offline.evaluate(() => localStorage.getItem('shotloom.premium.v1') === null))
  await production.close()
}

async function canceled(browser, origin) {
  const mobile = await isolated(browser, origin, true)
  const { editor, checkout, id } = await begin(mobile, origin, true)
  await checkout.locator('#demo-cancel').tap()
  await checkout.waitForURL(origin + '/cancel/' + id)
  await checkout.getByText('Checkout canceled', { exact: true }).waitFor()
  assert.equal(await checkout.locator('#check-order').evaluate(a => a.href), origin + '/receipt/' + id)
  assert.equal(await checkout.locator('#back-to-buy').evaluate(a => a.href), origin + '/buy')
  assert.ok(await checkout.locator('#receipt').isHidden())
  await fits(checkout)
  await checkout.locator('#check-order').tap()
  await checkout.waitForURL(origin + '/receipt/' + id)
  await checkout.getByText('Confirming your payment', { exact: true }).waitFor()
  // The pending UI appears after the initial response. A subsequent response
  // confirms automatic polling without clicking retry or refreshing the page.
  const poll = await checkout.waitForResponse(origin + '/api/orders/' + id)
  assert.equal(poll.status(), 200)
  const pending = await poll.json()
  assert.ok(pending.status === 'pending' && !pending.license)
  assert.ok(await checkout.locator('#receipt').isHidden())
  assert.ok(!(await checkout.locator('#license').inputValue()), 'Canceled demo issued a credential')
  await editor.reload()
  await ready(editor, false)
  await mobile.close()
}

let browser
try {
  const origin = await listening()
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  })
  await paid(browser, origin)
  await canceled(browser, origin)
  assert.deepEqual(errors, [])
  console.log('Local checkout passed: demo receipt, copy, download, session isolation, activation, release rejection, mobile cancellation')
} finally {
  try { await browser?.close() } finally { await stop() }
}
