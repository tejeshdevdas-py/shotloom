import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { randomBytes, createHash } from 'node:crypto'
import { openLedger } from './ledger.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const field = '<meta name="shotloom-store" content="" data-key="" data-mode="">'
const storePolicy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
const buyerHash = token => createHash('sha256').update(token).digest('hex')

function reject(code) { throw Object.assign(new Error('Request rejected'), { httpCode: code }) }
async function rawBody(req, limit) {
  const buffers = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) reject(413)
    buffers.push(chunk)
  }
  return Buffer.concat(buffers)
}

export function configuredEditor(html, origin, mode, publicKey) {
  const url = new URL(origin)
  const demo = mode === 'demo'
  if (url.origin !== origin || !['demo','test','live'].includes(mode) ||
      (demo ? url.protocol !== 'http:' || url.hostname !== '127.0.0.1' : url.protocol !== 'https:') ||
      !/^[a-z0-9.:-]+$/i.test(url.host) || !/^[\w-]{43}$/.test(publicKey) || !html.includes(field)) {
    throw new Error('Invalid editor template or checkout configuration.')
  }
  return html.replace(field, '<meta name="shotloom-store" content="' + origin + '/buy" data-key="' + publicKey + '" data-mode="' + mode + '">')
}

// The demo uses an ephemeral loopback port. Deployed modes sit behind an HTTPS
// proxy with an explicitly configured origin. No forwarded headers are trusted.
export async function createShop({ mode, origin, signer, gateway, filename, mailer, editorFile = '../dist/Shotloom.html' }) {
  const demo = mode === 'demo'
  if (signer.mode !== mode || gateway.mode !== mode || (demo && (filename !== ':memory:' || origin)) ||
      (mode !== 'live' && mailer) || !['demo','test','live'].includes(mode)) throw new Error('Incompatible checkout settings.')
  const [template, shell, css, js] = await Promise.all([
    read(editorFile), read('web/store.html'), read('web/store.css'), read('web/store.js'),
  ])
  let editor = demo ? null : configuredEditor(template, origin, mode, signer.publicKey)
  const ledger = openLedger({ filename, signer, mode, gateway, mailer })
  const cookieName = demo ? 'shotloom_demo' : '__Host-shotloom'
  const { priceLabel } = gateway.offer
  const offer = { priceLabel, provider: gateway.provider, mode, emailDelivery: !!mailer }
  const inFlight = new Map(), checked = new Map(), attempts = new Map()
  const prune = (map, age) => {
    for (const [key, time] of map) if (time < Date.now() - age) map.delete(key)
  }
  const limiter = setInterval(() => { prune(checked, 60000); prune(attempts, 60000) }, 60000).unref()
  let sending
  function sendNext() {
    sending ??= ledger.deliver().catch(() => console.error('License mail queue unavailable.'))
      .finally(() => { sending = undefined })
  }
  const queue = mailer && setInterval(sendNext, 3000).unref()

  async function reconcile(row, event) {
    if (row.status === 'paid' || !row.session) return row
    if (!event && (checked.get(row.id) || 0) > Date.now() - 5000) return row
    checked.set(row.id, Date.now())
    const confirmation = await gateway.retrieve(row, event)
    const updated = ledger.settle(row.id, confirmation)
    if (updated.delivery === 'queued') sendNext()
    return updated
  }

  async function route(req, res) {
    const path = req.url, get = req.method === 'GET', post = req.method === 'POST'
    const send = (type, body, code = 200) => res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' }).end(body)
    const json = (object, code) => send('application/json', JSON.stringify(object), code)
    const html = body => send('text/html', body)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', storePolicy)
    if (get && path === '/healthz') return json({ ok: true })
    if (req.headers.host !== new URL(origin).host) reject(421)
    if (get && (path === '/' || (!demo && path === '/Shotloom.html'))) {
      // The bundled editor already has its own strict offline meta CSP.
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'")
      if (path !== '/') res.setHeader('Content-Disposition', 'attachment; filename="Shotloom.html"')
      return html(editor)
    }
    if (get && path === '/store.css') return send('text/css', css)
    if (get && path === '/store.js') return send('text/javascript', js)
    if (get && (path === '/buy' || /^\/(receipt|cancel)\/[a-f0-9]{32}$/.test(path))) return html(shell)
    if (post && !demo && path === '/webhooks/stripe') {
      const raw = await rawBody(req, 1024 * 1024)
      let event
      try { event = gateway.webhook(raw, req.headers['stripe-signature']) } catch { reject(400) }
      if (!event) return json({ received: true })
      const row = ledger.bySession(event.id)
      if (row) {
        const result = await reconcile(row, event)
        if (event.type === 'checkout.session.async_payment_succeeded' && result.status === 'pending') reject(503)
      } else if (event.orderId && ledger.get(event.orderId)) reject(503)
      return json({ received: true })
    }
    if (post && req.headers.origin !== origin) reject(403)
    const token = (req.headers.cookie || '').split(/;\s*/).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    const buyer = /^[0-9a-f]{64}$/.test(token || '') ? buyerHash(token) : null
    if (get && path === '/api/offer') {
      if (!buyer) res.setHeader('Set-Cookie', cookieName + '=' + randomBytes(32).toString('hex') +
        '; Path=/; Max-Age=2592000; SameSite=Lax; HttpOnly' + (demo ? '' : '; Secure'))
      return json(offer)
    }
    if (post && path === '/api/checkout') {
      if (!buyer) reject(403)
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') reject(415)
      const raw = await rawBody(req, 1024)
      let attempt
      try { attempt = JSON.parse(raw.toString()).attempt } catch { reject(400) }
      if (typeof attempt !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(attempt)) reject(400)
      const key = buyer + attempt
      if (!attempts.has(key)) {
        prune(attempts, 60000)
        if (attempts.size >= 300 || [...attempts.keys()].filter(k => k.startsWith(buyer)).length >= 10) reject(429)
        attempts.set(key, Date.now())
      }
      const order = ledger.reserve(buyer, attempt)
      if (order.status !== 'pending') return json({ url: origin + '/receipt/' + order.id })
      if (order.url) return json({ url: order.url })
      if (Date.now() - order.created >= 23 * 3600000) reject(409)
      let promise = inFlight.get(order.id)
      if (!promise) {
        promise = gateway.create(order, origin).then(session => ledger.bind(order, session))
          .finally(() => inFlight.delete(order.id))
        inFlight.set(order.id, promise)
      }
      return json({ url: (await promise).url })
    }
    const match = /^\/(api\/orders|demo)\/([a-f0-9]{32})$/.exec(path)
    if (!match || !buyer) reject(404)
    const row = ledger.get(match[2])
    if (!row || row.buyer !== buyer) reject(404)
    if (get && match[1] === 'api/orders') {
      let result = row
      if (row.status === 'pending') {
        try { result = await reconcile(row) } catch { /* Stripe retries independently of the receipt. */ }
      }
      return json(result.status === 'paid'
        ? { status: result.status, mode, license: result.license, email: result.delivery === 'review' ? 'disabled' : result.delivery }
        : { status: result.status, mode })
    }
    if (demo && match[1] === 'demo') {
      if (get) {
        res.setHeader('Referrer-Policy', 'same-origin')
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        return html(gateway.page(row))
      }
      if (post) {
        await reconcile(row, { simulate: true })
        return res.writeHead(303, { Location: '/receipt/' + row.id }).end()
      }
    }
    reject(404)
  }
  const server = createServer({ requestTimeout: 20000, headersTimeout: 10000 }, (req, res) => {
    route(req, res).catch(error => {
      const code = error.httpCode || 503
      if (code >= 500) console.error('Checkout request failed. Check gateway connectivity and order storage.')
      if (!res.headersSent) res.writeHead(code, { 'Content-Type': 'application/json' }).end('{"error":"Request unavailable"}')
      else res.end()
    })
  })
  server.once('listening', () => {
    if (demo) {
      origin = 'http://127.0.0.1:' + server.address().port
      editor = configuredEditor(template, origin, mode, signer.publicKey)
    }
  })
  server.once('close', async () => {
    clearInterval(limiter)
    if (queue) clearInterval(queue)
    await sending
    ledger.close()
  })
  return server
}
