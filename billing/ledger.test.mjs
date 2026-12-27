import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { rmSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { openLedger } from './ledger.mjs'

const gateway = { provider: 'Stripe', offer: { id: 'price_1', amount: 1900, currency: 'usd' } }
const email = 'buyer@example.test'
const hour = 3_600_000

function fixture(t, disk = false) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const signer = { privateKey, publicKey: publicKey.export({ format: 'jwk' }).x }
  const filename = disk ? fileURLToPath(new URL(`.ledger-${randomUUID()}.sqlite`, import.meta.url)) : ':memory:'
  const connections = new Set()
  t.after(() => {
    for (const db of connections) db.close()
    if (disk) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(filename + suffix, { force: true })
    }
  })
  function open(options = {}) {
    const db = openLedger({ filename, signer, gateway, mode: 'test', ...options })
    connections.add(db)
    return { ...db, close() { if (connections.delete(db)) db.close() } }
  }
  return { open, publicKey }
}

function session(attempt) {
  return { id: 'cs_' + attempt, url: 'https://checkout.example.test/' + attempt }
}

function checkout(db, attempt = 'one') {
  return db.bind(db.reserve('buyer', attempt), session(attempt))
}

function paid(order, overrides = {}) {
  return {
    id: order.session, orderId: order.id, status: 'paid', paymentId: 'pi_' + order.id,
    price: 'price_1', amount: 1900, currency: 'usd', email, ...overrides,
  }
}

function unissued(order) {
  assert.equal(order.payment, null)
  assert.equal(order.license, null)
  assert.equal(order.email, null)
  assert.equal(order.delivery, 'disabled')
  assert.equal(order.next_try, null)
}

test('reservation is idempotent only for the same buyer and attempt, with a frozen offer', t => {
  const offer = { ...gateway.offer }
  const db = fixture(t).open({ gateway: { ...gateway, offer } })
  const first = db.reserve('buyer', 'one')
  offer.amount = 2500
  assert.deepEqual(db.reserve('buyer', 'one'), first)
  assert.notEqual(db.reserve('someone-else', 'one').id, first.id)
  const second = db.reserve('buyer', 'two')
  assert.notEqual(second.id, first.id)
  assert.equal(second.amount, 2500)
  assert.equal(first.status, 'pending')
  unissued(first)
  const bound = db.bind(first, session('one'))
  assert.equal(db.settle(first.id, paid(bound)).amount, 1900)
})

test('a session belongs to exactly one order and cannot be replaced', t => {
  const db = fixture(t).open()
  const first = checkout(db)
  const second = db.reserve('buyer', 'two')
  assert.deepEqual(db.bind(first, session('one')), first)
  assert.deepEqual(db.bySession(first.session), first)
  assert.throws(() => db.bind(first, session('two')), /conflict/i)
  assert.throws(() => db.bind(second, session('one')))
  assert.equal(db.get(second.id).session, null)
  assert.throws(() => db.settle(second.id, paid(second)), /checkout/i)
  assert.throws(() => db.settle(first.id, paid(first, { id: 'unknown' })), /checkout/i)
  assert.throws(() => db.settle(first.id, paid(first, { orderId: second.id })), /checkout/i)
  assert.throws(() => db.settle('unknown', paid(first)), /checkout/i)
  assert.deepEqual(db.get(first.id), first)
  assert.equal(db.bind(second, session('two')).session, 'cs_two')
})

test('pending, failed and expired checkouts issue no key and schedule no email', async t => {
  const sent = []
  const db = fixture(t).open({ mailer: async data => sent.push(data) })
  for (const status of ['pending', 'failed', 'expired']) {
    const order = checkout(db, status)
    const state = db.settle(order.id, paid(order, { status }))
    assert.equal(state.status, status)
    assert.equal(state.url, status === 'pending' ? order.url : null)
    unissued(state)
  }
  await db.deliver()
  assert.equal(sent.length, 0)
})

test('amount, currency, price and payment ID must match before issuing a key', t => {
  const db = fixture(t).open({ mailer: async () => {} })
  const order = checkout(db)
  for (const patch of [
    { amount: 1899 }, { amount: 1901 }, { amount: '1900' }, { currency: 'eur' },
    { price: 'price_2' }, { paymentId: '' }, { paymentId: undefined },
  ]) {
    assert.throws(() => db.settle(order.id, paid(order, patch)), /purchase/i)
    assert.deepEqual(db.get(order.id), order, 'A rejected confirmation must roll back completely')
  }
  assert.equal(db.settle(order.id, paid(order)).status, 'paid')
})

test('duplicate paid events yield one verifiable license and one delivery, even after success', async t => {
  const sent = []
  const { open, publicKey } = fixture(t)
  const db = open({ mailer: async data => sent.push(data) })
  const order = checkout(db)
  const confirmation = paid(order)
  const row = db.settle(order.id, confirmation)
  assert.equal(row.status, 'paid')
  assert.equal(row.payment, confirmation.paymentId)
  assert.equal(row.url, null)
  assert.equal(row.delivery, 'queued')
  assert.equal(row.tries, 0)
  assert.equal(row.first_try, null)
  assert.ok(Number.isSafeInteger(row.next_try))
  assert.match(row.license, /^SLP1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  const [version, serial, signature] = row.license.split('.')
  assert.ok(verify(null, Buffer.from(version + '.' + serial), publicKey, Buffer.from(signature, 'base64url')))
  assert.deepEqual(db.settle(order.id, confirmation), row)
  assert.deepEqual(db.settle(order.id, paid(order, { status: 'failed' })), row)
  await db.deliver(row.next_try - 1)
  assert.equal(sent.length, 0)
  await db.deliver(row.next_try)
  const delivered = db.get(order.id)
  assert.equal(delivered.delivery, 'sent')
  assert.equal(delivered.email, null)
  assert.equal(delivered.next_try, null)
  assert.deepEqual(db.settle(order.id, confirmation), delivered)
  await db.deliver(row.next_try + 24 * hour)
  assert.deepEqual(sent, [{ orderId: order.id, email, license: row.license }])
})

test('the same payment cannot fund a second order, and a distinct payment still works', t => {
  const db = fixture(t).open({ mailer: async () => {} })
  const first = checkout(db), second = checkout(db, 'two')
  const issued = db.settle(first.id, paid(first))
  assert.throws(() => db.settle(second.id, paid(second, { paymentId: issued.payment })))
  assert.deepEqual(db.get(second.id), second)
  assert.deepEqual(db.get(first.id), issued)
  const other = db.settle(second.id, paid(second))
  assert.equal(other.status, 'paid')
  assert.notEqual(other.license, issued.license)
})

test('disabled email and unusable addresses still allow a paid license without storing a recipient', async t => {
  const { open } = fixture(t)
  const noMail = open()
  const first = checkout(noMail)
  const row = noMail.settle(first.id, paid(first))
  assert.ok(row.license)
  assert.equal(row.email, null)
  assert.equal(row.delivery, 'disabled')
  await noMail.deliver()
  const sent = []
  const db = open({ mailer: async data => sent.push(data) })
  const addresses = [undefined, '', 'not-an-address', email + ',extra@example.test', 'a'.repeat(250) + '@x.test']
  for (const [i, address] of addresses.entries()) {
    const order = checkout(db, String(i))
    const result = db.settle(order.id, paid(order, { email: address }))
    assert.ok(result.license)
    assert.equal(result.email, null)
    assert.equal(result.delivery, 'disabled')
    assert.equal(result.next_try, null)
  }
  await db.deliver()
  assert.equal(sent.length, 0)
})

test('delivery retries back off to a one-hour cap and preserve the original order and license', async t => {
  const attempts = []
  const delays = [30, 60, 120, 240, 480, 960, 1920, 3600, 3600]
  const db = fixture(t).open({ mailer: async data => {
    attempts.push(data)
    if (attempts.length <= delays.length) throw new Error('Temporary failure')
  } })
  const order = checkout(db)
  const row = db.settle(order.id, paid(order))
  let due = row.next_try
  for (const [i, seconds] of delays.entries()) {
    await db.deliver(due - 1)
    assert.equal(attempts.length, i)
    await db.deliver(due)
    const pending = db.get(order.id)
    assert.equal(pending.first_try, row.next_try)
    assert.equal(pending.delivery, 'queued')
    assert.equal(pending.tries, i + 1)
    due += seconds * 1000
    assert.equal(pending.next_try, due)
  }
  await db.deliver(due)
  assert.equal(db.get(order.id).delivery, 'sent')
  assert.equal(attempts.length, delays.length + 1)
  for (const entry of attempts) assert.deepEqual(entry, { orderId: order.id, email, license: row.license })
})

test('at 23 hours since the first attempt, retries stop for manual review', async t => {
  let attempts = 0
  const db = fixture(t).open({ mailer: async () => { attempts++; throw new Error('Unavailable') } })
  const order = checkout(db)
  const row = db.settle(order.id, paid(order))
  const first = row.next_try + 2 * hour
  await db.deliver(first)
  await db.deliver(first + 22 * hour)
  assert.equal(attempts, 2)
  await db.deliver(first + 23 * hour)
  const review = db.get(order.id)
  assert.equal(review.delivery, 'review')
  assert.equal(review.next_try, null)
  assert.equal(review.license, row.license)
  assert.deepEqual(db.settle(order.id, paid(order)), review)
  await db.deliver(first + 48 * hour)
  assert.equal(attempts, 2)
})

test('a persisted lease prevents a second worker from sending while the first is active', async t => {
  const { open } = fixture(t, true)
  const hold = Promise.withResolvers()
  let calls = 0
  const first = open({ mailer: async () => { calls++; await hold.promise } })
  const second = open({ mailer: async () => { calls++ } })
  const order = checkout(first)
  const row = first.settle(order.id, paid(order))
  const delivery = first.deliver(row.next_try)
  try {
    await second.deliver(row.next_try + 119_999)
    assert.equal(calls, 1)
    assert.equal(second.get(order.id).next_try, row.next_try + 120_000)
  } finally {
    hold.resolve()
    await delivery
  }
  await second.deliver(row.next_try + 120_000)
  assert.equal(calls, 1)
  assert.equal(second.get(order.id).delivery, 'sent')
})

test('restart preserves checkout identity, issued key, retry schedule and completed mail', async t => {
  const { open } = fixture(t, true)
  const first = open({ mailer: async () => { throw new Error('Offline') } })
  const order = checkout(first)
  const paidRow = first.settle(order.id, paid(order))
  await first.deliver(paidRow.next_try)
  const queued = first.get(order.id)
  first.close()
  const sent = []
  const second = open({ mailer: async data => sent.push(data) })
  assert.deepEqual(second.bySession(order.session), queued)
  assert.deepEqual(second.reserve(order.buyer, order.attempt), queued)
  assert.deepEqual(second.settle(order.id, paid(order)), queued)
  await second.deliver(queued.next_try - 1)
  assert.equal(sent.length, 0)
  await second.deliver(queued.next_try)
  second.close()
  const third = open({ mailer: async data => sent.push(data) })
  await third.deliver(queued.next_try + hour)
  assert.equal(third.settle(order.id, paid(order)).delivery, 'sent')
  assert.deepEqual(sent, [{ orderId: order.id, email, license: paidRow.license }])
})

test('on restart the database refuses a different mode, provider or signing identity', t => {
  const { open } = fixture(t, true)
  const db = open()
  const order = checkout(db)
  db.close()
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const other = { privateKey, publicKey: publicKey.export({ format: 'jwk' }).x }
  for (const patch of [{ mode: 'live' }, { gateway: { ...gateway, provider: 'Other' } }, { signer: other }]) {
    assert.throws(() => open(patch), /different signing key, gateway or mode/)
  }
  assert.deepEqual(open().get(order.id), order)
})
