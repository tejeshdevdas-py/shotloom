import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import Stripe from 'stripe'
import { stripeGateway } from './stripe.mjs'

const apiKey = 'sk_test_' + randomBytes(24).toString('hex')
const webhookSecret = 'whsec_' + randomBytes(24).toString('hex')
// Only the SDK's local webhook helpers are exposed to the gateway.
const { webhooks } = new Stripe(apiKey, { telemetry: false })
const origin = 'https://store.example.test'
const order = { id: 'a'.repeat(32), session: 'cs_test_one', price: 'price_1', amount: 1900, currency: 'usd' }
const identity = { id: order.session, orderId: order.id }
const price = {
  id: order.price, active: true, livemode: false, type: 'one_time', billing_scheme: 'per_unit',
  currency: 'usd', unit_amount: 1900, unit_amount_decimal: '1900',
}

function paidSession() {
  return {
    object: 'checkout.session', id: order.session, client_reference_id: order.id,
    livemode: false, mode: 'payment', status: 'complete', payment_status: 'paid',
    amount_total: 1900, amount_subtotal: 1900, currency: 'usd',
    customer_details: { email: 'buyer@example.test' },
    line_items: { has_more: false, data: [{ quantity: 1, price: { id: order.price }, amount_total: 1900 }] },
    payment_intent: {
      id: 'pi_one', livemode: false, status: 'succeeded', currency: 'usd', amount_received: 1900,
      latest_charge: {
        livemode: false, captured: true, paid: true, currency: 'usd',
        amount_captured: 1900, amount_refunded: 0, disputed: false,
      },
    },
  }
}

function fixture() {
  const calls = { prices: [], created: [], retrieved: [] }
  const responses = {
    price,
    created: {
      id: order.session, url: 'https://checkout.example.test/one',
      livemode: false, currency: 'usd', amount_total: 1900,
    },
    retrieved: paidSession(),
  }
  const client = {
    webhooks,
    prices: { async retrieve(id) { calls.prices.push(id); return responses.price } },
    checkout: { sessions: {
      async create(params, options) {
        calls.created.push({ params, options })
        return { client_reference_id: params.client_reference_id, ...responses.created }
      },
      async retrieve(id, options) {
        calls.retrieved.push({ id, options })
        return responses.retrieved
      },
    } },
  }
  const open = settings => stripeGateway({ mode: 'test', apiKey, webhookSecret, priceId: order.price, client, ...settings })
  return { calls, responses, open }
}

function signed(type, session = paidSession(), event = {}, options = {}) {
  const payload = JSON.stringify({ id: 'evt_one', object: 'event', type, livemode: false, data: { object: session }, ...event })
  return [Buffer.from(payload), webhooks.generateTestHeaderString({ payload, secret: webhookSecret, ...options })]
}

test('invalid configuration and mode mismatches are rejected before looking up a price', async () => {
  const { open, calls } = fixture()
  for (const settings of [
    { mode: 'demo' }, { mode: 'live' }, { apiKey: '' }, { webhookSecret: '' }, { priceId: 'prod_1' },
  ]) await assert.rejects(open(settings), /credentials/)
  assert.deepEqual(calls.prices, [])
})

test('the only offer is an active, fixed, one-time US$19 price in the selected mode', async () => {
  const { open, calls, responses } = fixture()
  const gateway = await open()
  assert.deepEqual(calls.prices, [order.price])
  assert.deepEqual(gateway.offer, { id: 'price_1', amount: 1900, currency: 'usd', priceLabel: 'US$19' })
  for (const patch of [
    { id: 'price_2' }, { active: false }, { livemode: true }, { type: 'recurring' },
    { billing_scheme: 'tiered' }, { transform_quantity: { divide_by: 2, round: 'up' } },
    { custom_unit_amount: { minimum: 1900 } }, { currency: 'eur' },
    { unit_amount: 1899 }, { unit_amount_decimal: '1900.1' },
  ]) {
    responses.price = { ...price, ...patch }
    await assert.rejects(open(), /Price/, JSON.stringify(patch))
  }
})

test('Checkout uses one item, a bound order reference and a stable per-order idempotency key', async () => {
  const { open, calls, responses } = fixture()
  const gateway = await open()
  const expected = { id: order.session, url: responses.created.url }
  assert.deepEqual(await gateway.create(order, origin), expected)
  assert.deepEqual(await gateway.create(order, origin), expected)
  assert.deepEqual(calls.created[0], {
    params: {
      mode: 'payment', client_reference_id: order.id, line_items: [{ price: order.price, quantity: 1 }],
      currency: 'usd', allow_promotion_codes: false, adaptive_pricing: { enabled: false },
      success_url: origin + '/receipt/' + order.id, cancel_url: origin + '/cancel/' + order.id,
    },
    options: { idempotencyKey: 'shotloom-' + order.id },
  })
  assert.deepEqual(calls.created[1], calls.created[0])
  const other = { ...order, id: 'b'.repeat(32) }
  await gateway.create(other, origin)
  assert.equal(calls.created[2].options.idempotencyKey, 'shotloom-' + other.id)
  assert.equal(calls.created[2].params.client_reference_id, other.id)
})

test('unexpected Checkout responses cannot be bound to the order', async () => {
  const { open, responses } = fixture()
  const gateway = await open()
  const valid = responses.created
  for (const patch of [
    { id: 'pi_other' }, { livemode: true }, { client_reference_id: 'other' },
    { amount_total: 1899 }, { currency: 'eur' }, { url: null }, { url: 'http://checkout.example.test/one' },
  ]) {
    responses.created = { ...valid, ...patch }
    await assert.rejects(gateway.create(order, origin), /Invalid Checkout Session/, JSON.stringify(patch))
  }
})

test('signed webhook retries are repeatable lookup signals, never payment confirmations', async () => {
  const { open, calls } = fixture()
  const gateway = await open()
  for (const suffix of ['completed', 'async_payment_succeeded', 'async_payment_failed', 'expired']) {
    const type = 'checkout.session.' + suffix
    const delivery = signed(type)
    assert.deepEqual(gateway.webhook(...delivery), { ...identity, type })
    assert.deepEqual(gateway.webhook(...delivery), { ...identity, type })
  }
  assert.equal(gateway.webhook(...signed('payment_intent.succeeded', { object: 'payment_intent' })), null)
  assert.deepEqual(calls.retrieved, [])
})

test('webhooks require a fresh signature over the exact request bytes with the configured secret', async () => {
  const gateway = await fixture().open()
  const type = 'checkout.session.completed'
  const [body, signature] = signed(type)
  assert.throws(() => gateway.webhook(body, undefined), Stripe.errors.StripeSignatureVerificationError)
  assert.throws(() => gateway.webhook(Buffer.concat([body, Buffer.from(' ')]), signature), Stripe.errors.StripeSignatureVerificationError)
  for (const options of [
    { secret: 'whsec_' + randomBytes(24).toString('hex') },
    { timestamp: Math.floor(Date.now() / 1000) - 301 },
  ]) {
    const delivery = signed(type, paidSession(), {}, options)
    assert.throws(() => gateway.webhook(...delivery), Stripe.errors.StripeSignatureVerificationError)
  }
})

test('signed events still require matching modes and a Checkout Session', async () => {
  const gateway = await fixture().open()
  const type = 'checkout.session.completed'
  const wrongMode = signed(type, paidSession(), { livemode: true })
  assert.throws(() => gateway.webhook(...wrongMode), /Invalid Stripe event/)
  for (const patch of [{ livemode: true }, { object: 'payment_intent' }, { id: 'pi_one' }]) {
    const delivery = signed(type, { ...paidSession(), ...patch })
    assert.throws(() => gateway.webhook(...delivery), /Invalid Stripe event/)
  }
})

test('the current expanded payment wins over out-of-order notifications', async () => {
  const { open, calls, responses } = fixture()
  const gateway = await open()
  const failed = gateway.webhook(...signed('checkout.session.async_payment_failed'))
  assert.deepEqual(await gateway.retrieve(order, failed), {
    ...identity, status: 'paid', price: order.price, amount: 1900, currency: 'usd',
    paymentId: 'pi_one', email: 'buyer@example.test',
  })
  assert.deepEqual(calls.retrieved, [{ id: order.session, options: { expand: ['line_items', 'payment_intent.latest_charge'] } }])
  const completed = gateway.webhook(...signed('checkout.session.completed'))
  for (const [status, payment_status, event, result] of [
    ['open', 'unpaid', undefined, 'pending'],
    ['open', 'paid', completed, 'pending'],
    ['complete', 'unpaid', completed, 'pending'],
    ['complete', 'unpaid', failed, 'failed'],
    ['expired', 'unpaid', completed, 'expired'],
  ]) {
    responses.retrieved = { ...paidSession(), status, payment_status, payment_intent: null }
    assert.deepEqual(await gateway.retrieve(order, event), { ...identity, status: result })
  }
})

test('session identity, client reference, checkout mode and environment must match before reconciliation', async () => {
  const { open, responses } = fixture()
  const gateway = await open()
  for (const patch of [{ id: 'cs_other' }, { client_reference_id: 'other' }, { mode: 'subscription' }, { livemode: true }]) {
    responses.retrieved = { ...paidSession(), ...patch }
    await assert.rejects(gateway.retrieve(order), /Unexpected checkout identity/, JSON.stringify(patch))
  }
})

test('paid status alone cannot override incorrect items, totals, payment intent or captured charge', async () => {
  const { open, responses } = fixture()
  const gateway = await open()
  const { line_items, payment_intent } = paidSession()
  const item = line_items.data[0]
  const withItem = patch => ({ line_items: { ...line_items, data: [{ ...item, ...patch }] } })
  const withIntent = patch => ({ payment_intent: { ...payment_intent, ...patch } })
  const withCharge = patch => withIntent({ latest_charge: { ...payment_intent.latest_charge, ...patch } })
  for (const patch of [
    { amount_total: 1899 }, { amount_subtotal: 1901 }, { currency: 'eur' },
    { line_items: null }, { line_items: { ...line_items, has_more: true } },
    { line_items: { has_more: false, data: [item, item] } },
    withItem({ quantity: 2 }), withItem({ price: { id: 'price_other' } }), withItem({ amount_total: 1800 }),
    { payment_intent: null }, withIntent({ id: 'ch_one' }), withIntent({ livemode: true }),
    withIntent({ status: 'processing' }), withIntent({ currency: 'eur' }), withIntent({ amount_received: 1800 }),
    withIntent({ latest_charge: null }), withCharge({ livemode: true }), withCharge({ captured: false }),
    withCharge({ paid: false }), withCharge({ currency: 'eur' }), withCharge({ amount_captured: 1800 }),
  ]) {
    responses.retrieved = { ...paidSession(), ...patch }
    await assert.rejects(gateway.retrieve(order), /does not match the order/, JSON.stringify(patch))
  }
})

test('partial and full refunds, disputes and missing refund or dispute data cannot fulfill', async () => {
  const { open, responses } = fixture()
  const gateway = await open()
  for (const patch of [
    { amount_refunded: 1 }, { amount_refunded: 1900 }, { disputed: true },
    { amount_refunded: undefined }, { disputed: undefined },
  ]) {
    responses.retrieved = paidSession()
    Object.assign(responses.retrieved.payment_intent.latest_charge, patch)
    assert.deepEqual(await gateway.retrieve(order), { ...identity, status: 'failed' })
  }
})
