import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes, randomUUID, generateKeyPairSync, verify } from 'node:crypto'
import { request } from 'node:http'
import { once } from 'node:events'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Stripe from 'stripe'
import { loadSigner, provision } from './key.mjs'
import { stripeGateway } from './stripe.mjs'
import { createShop, configuredEditor } from './server.mjs'

const origin = 'https://store.example.test'
const mode = 'test'
const editorFile = '../src/index.html'
const mockKey = type => type + randomBytes(22).toString('hex')

test('signers are mode-specific, never overwritten, and only public settings reach the editor', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'shotloom-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const file = join(temp, 'test.key')
  await provision('test', file)
  await assert.rejects(provision('test', file))
  await assert.rejects(loadSigner('live', file))
  await assert.rejects(provision('test', './billing/invalid.key'))
  const signer = await loadSigner('test', file)
  const template = await readFile(new URL(editorFile, import.meta.url), 'utf8')
  const build = configuredEditor(template, origin, mode, signer.publicKey)
  assert.ok(build.includes(signer.publicKey) && build.includes(origin + '/buy'))
  assert.ok(!build.includes(JSON.parse(await readFile(file, 'utf8')).pkcs8))
  for (const url of ['http://example.test', origin + '/path', 'https://user@example.com', origin + '?x', origin + '"']) {
    assert.throws(() => configuredEditor(template, url, 'live', signer.publicKey))
  }
  await assert.rejects(createShop({ mode: 'live', signer, gateway: { mode: 'live' } }))
  await assert.rejects(createShop({ mode, signer, gateway: { mode }, mailer: async () => {} }))
})

async function setup(t) {
  const pair = generateKeyPairSync('ed25519')
  const signer = { mode, privateKey: pair.privateKey, publicKey: pair.publicKey.export({ format: 'jwk' }).x }
  const apiKey = mockKey('sk_test_'), webhookSecret = mockKey('whsec_')
  const { webhooks } = new Stripe(apiKey, { telemetry: false })
  const price = { id: 'price_test', active: true, livemode: false, type: 'one_time', billing_scheme: 'per_unit',
    unit_amount: 1900, unit_amount_decimal: '1900', currency: 'usd' }
  const state = { creates: 0, retrieves: 0, paid: false, unavailable: false }
  const sessions = {
    async create(params) {
      state.creates++
      assert.deepEqual(params.line_items, [{ price: price.id, quantity: 1 }])
      state.id = params.client_reference_id
      const id = 'cs_' + state.id
      state.session = { id, object: 'checkout.session', livemode: false, mode: 'payment', client_reference_id: state.id,
        url: 'https://checkout.stripe.com/c/pay/' + id, amount_total: 1900, amount_subtotal: 1900, currency: 'usd' }
      return { ...state.session }
    },
    async retrieve(id) {
      state.retrieves++
      if (state.unavailable) throw new Error('test outage')
      assert.equal(id, state.session.id)
      return { ...state.session, status: 'complete', payment_status: state.paid ? 'paid' : 'unpaid',
        line_items: { has_more: false, data: [{ quantity: 1, price, amount_total: 1900 }] },
        payment_intent: { id: 'pi_' + state.id, status: 'succeeded', livemode: false, amount_received: 1900,
          currency: 'usd', latest_charge: { livemode: false, currency: 'usd', paid: true, captured: true,
            amount_captured: 1900, amount_refunded: 0, disputed: false } } }
    },
  }
  const client = { webhooks, prices: { retrieve: async () => price }, checkout: { sessions } }
  const gateway = await stripeGateway({ mode, apiKey, webhookSecret, priceId: price.id, client })
  const server = await createShop({ mode, origin, gateway, signer, filename: ':memory:', editorFile })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  function call(path, { body, headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: server.address().port, path, method: body ? 'POST' : 'GET',
        headers: { Host: new URL(origin).host, 'Content-Type': 'application/json', ...headers } }, res => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { data += chunk })
        res.on('end', () => resolve({ code: res.statusCode, data, headers: res.headers, json: () => JSON.parse(data) }))
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  function webhook(type = 'checkout.session.completed', changeBody = false) {
    // Even a signed snapshot claiming payment cannot override current Stripe state.
    const payload = JSON.stringify({ type, livemode: false, data: { object: { ...state.session, payment_status: 'paid' } } })
    const signature = webhooks.generateTestHeaderString({ payload, secret: webhookSecret })
    return call('/webhooks/stripe', { body: payload + (changeBody ? ' ' : ''), headers: { 'Stripe-Signature': signature } })
  }
  const result = await call('/api/offer')
  assert.deepEqual(result.json(), { priceLabel: 'US$19', provider: 'Stripe', emailDelivery: false, mode })
  const cookie = result.headers['set-cookie'][0]
  assert.match(cookie, /^__Host-shotloom=.*SameSite=Lax; HttpOnly; Secure$/)
  const headers = { Cookie: cookie.split(';')[0], Origin: origin }
  const body = JSON.stringify({ attempt: randomUUID(), price: 'price_untrusted', amount: 1 })
  const checkout = () => call('/api/checkout', { headers, body })
  const receipt = () => call('/api/orders/' + state.id, { headers })
  return { state, pair, call, webhook, body, headers, checkout, receipt }
}

test('checkout validates browser, host, price and order ownership and deduplicates concurrent attempts', async t => {
  const { call, state, body, headers, checkout, receipt } = await setup(t)
  assert.equal((await call('/api/offer', { headers: { Host: 'elsewhere.test' } })).code, 421)
  assert.equal((await call('/api/checkout', { body, headers: { Origin: origin } })).code, 403)
  assert.equal((await call('/api/checkout', { body, headers: { ...headers, Origin: 'https://elsewhere.test' } })).code, 403)
  assert.equal((await call('/api/checkout', { body: '{}', headers })).code, 400)
  assert.equal((await call('/api/checkout', { body: 'x'.repeat(2048), headers })).code, 413)
  const replies = await Promise.all([checkout(), checkout(), checkout()])
  assert.equal(state.creates, 1)
  for (const r of replies) assert.equal(r.json().url, state.session.url)
  assert.equal((await call('/demo/' + state.id, { headers, body })).code, 404)
  assert.deepEqual((await receipt()).json(), { status: 'pending', mode })
  assert.equal((await call('/api/orders/' + state.id)).code, 404)
  assert.equal((await call('/api/orders/' + state.id, { headers: { Cookie: '__Host-shotloom=' + '1'.repeat(64) } })).code, 404)
})

test('verified delayed webhooks fulfill without a return visit, tolerate downtime, and issue one working key', async t => {
  const { call, state, pair, checkout, receipt, webhook } = await setup(t)
  await checkout()
  assert.equal((await webhook('checkout.session.completed', true)).code, 400)
  assert.equal(state.retrieves, 0)
  assert.equal((await webhook()).code, 200)
  assert.equal(state.retrieves, 1)
  const success = () => webhook('checkout.session.async_payment_succeeded')
  assert.equal((await success()).code, 503)
  state.unavailable = true
  assert.equal((await success()).code, 503)
  state.unavailable = false
  state.paid = true
  for (const r of await Promise.all([success(), success(), success()])) assert.equal(r.code, 200)
  const count = state.retrieves
  state.unavailable = true
  const r = await receipt(), { status, license, email } = r.json()
  assert.equal(status, 'paid')
  assert.equal(email, 'disabled')
  assert.match(r.headers['cache-control'], /no-store/)
  const [prefix, nonce, signature] = license.split('.')
  assert.equal(prefix, 'SLP1')
  assert.ok(verify(null, Buffer.from(prefix + '.' + nonce), pair.publicKey, Buffer.from(signature, 'base64url')))
  assert.ok((await receipt()).json().license === license)
  assert.equal((await webhook('checkout.session.async_payment_failed')).code, 200)
  assert.equal(state.retrieves, count)
  assert.equal((await call('/api/orders/' + state.id)).code, 404)
})

test('receipt checks the provider when the webhook is late', async t => {
  const { checkout, receipt, state } = await setup(t)
  await checkout()
  state.paid = true
  assert.equal((await receipt()).json().status, 'paid')
  assert.equal(state.retrieves, 1)
})
