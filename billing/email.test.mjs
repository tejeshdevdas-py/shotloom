import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMailer } from './email.mjs'

const config = { apiKey: 'example-token', from: 'Shotloom <sales@example.test>' }
const order = { orderId: 'purchase-A', email: 'alex+pro@example.test', license: 'example-license' }
const accepted = () => Response.json({ id: 'example-message' })

test('posts one plain-text license to the buyer and returns the provider ID', async () => {
  const requests = []
  const send = createMailer({ ...config, fetcher: async (...request) => {
    requests.push(request)
    return accepted()
  } })
  assert.equal(await send(order), 'example-message')
  assert.equal(requests.length, 1)
  const [[url, options]] = requests
  assert.equal(url, 'https://api.resend.com/emails')
  assert.equal(options.method, 'POST')
  assert.equal(options.redirect, 'error')
  assert.ok(options.signal instanceof AbortSignal)
  const headers = new Headers(options.headers)
  assert.equal(headers.get('authorization'), 'Bearer ' + config.apiKey)
  assert.equal(headers.get('content-type'), 'application/json')
  const payload = JSON.parse(options.body)
  assert.deepEqual(Object.keys(payload).sort(), ['from', 'subject', 'text', 'to'])
  assert.equal(payload.from, config.from)
  assert.deepEqual(payload.to, [order.email])
  assert.match(payload.subject, /Shotloom Premium/)
  assert.ok(payload.text.split('\n').includes(order.license))
  assert.match(payload.text, /Unlock Premium/)
  assert.match(payload.text, /Activate Premium/)
  assert.ok(!payload.subject.includes(order.license))
  assert.ok(!options.body.includes(config.apiKey))
  assert.ok(!options.body.includes(order.orderId))
})

test('a retry after a lost response reuses the order key and request body across mailer instances', async () => {
  const attempts = []
  const fetcher = async (_url, { headers, body }) => {
    attempts.push({ key: new Headers(headers).get('idempotency-key'), body })
    if (attempts.length === 1) throw new Error('Connection lost after acceptance')
    return accepted()
  }
  const attempt = orderId => createMailer({ ...config, fetcher })({ ...order, orderId })
  const longId = 'purchase-'.repeat(100)
  await assert.rejects(attempt(longId), /could not be confirmed/)
  assert.equal(attempts.length, 1, 'Only the queue should retry')
  await attempt(longId)
  await attempt(longId + '2')
  await attempt(12345)
  await attempt('12345')
  assert.deepEqual(attempts[0], attempts[1])
  assert.notEqual(attempts[1].key, attempts[2].key)
  assert.equal(attempts[3].key, attempts[4].key)
  for (const { key } of attempts) {
    assert.match(key, /^shotloom-license\/[a-f0-9]{64}$/)
    assert.ok(key.length <= 256)
  }
})

test('rejections, timeouts and malformed acknowledgments never expose provider details', async () => {
  const sensitive = JSON.stringify({ ...config, ...order })
  const failures = [
    () => { throw new Error(sensitive) },
    async () => { throw new DOMException(sensitive, 'TimeoutError') },
    ...[401, 409, 429, 500].map(status => () => new Response(sensitive, { status })),
    () => new Response(null, { status: 204 }),
    () => new Response('invalid ' + sensitive),
    () => Response.json({ error: sensitive, id: 'unexpected' }),
    () => Response.json({ id: '   ' }),
    () => Response.json({ id: 123 }),
    () => Response.json({}),
  ]
  for (const fetcher of failures) {
    const send = createMailer({ ...config, fetcher })
    await assert.rejects(send(order), error => {
      assert.equal(error.message, 'License email acceptance could not be confirmed.')
      assert.equal(error.cause, undefined)
      assert.deepEqual(Object.keys(error), [])
      return true
    })
  }
})

test('invalid configuration and ambiguous recipients fail before a request is attempted', async () => {
  let calls = 0
  const base = { ...config, fetcher: async () => { calls++; return accepted() } }
  for (const patch of [
    { apiKey: '' }, { apiKey: 'token\nheader' }, { from: 'sender' }, { from: 'a@b.test\r\nBcc: extra@b.test' },
    { fetcher: null },
  ]) {
    assert.throws(() => createMailer({ ...base, ...patch }), { message: 'Invalid license email configuration.' })
  }
  const send = createMailer({ ...base, from: 'sales@example.test' })
  for (const patch of [
    { orderId: '' }, { orderId: null }, { orderId: 1.5 }, { email: '' }, { email: [order.email] },
    { email: 'one@example.test,two@example.test' }, { email: 'one@example.test\nBcc: two@example.test' },
    { license: '' }, { license: 'key\nextra' },
  ]) {
    await assert.rejects(send({ ...order, ...patch }), { message: 'Invalid license email request.' })
  }
  assert.equal(calls, 0)
})
