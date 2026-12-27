import { generateKeyPairSync } from 'node:crypto'
import { createShop } from './server.mjs'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const signer = { mode: 'demo', privateKey, publicKey: publicKey.export({ format: 'jwk' }).x }
const port = process.argv[2] === '--port' ? Number(process.argv[3]) : 4174
const gateway = {
  mode: 'demo', provider: 'Shotloom demo',
  offer: { id: 'demo', amount: 1900, currency: 'usd', priceLabel: 'US$19' },
  async create(row, origin) {
    return { id: 'demo_' + row.id, url: origin + '/demo/' + row.id }
  },
  async retrieve(row, event) {
    return { id: row.session, orderId: row.id, status: event?.simulate ? 'paid' : 'pending',
      amount: row.amount, currency: row.currency, price: row.price, paymentId: row.session }
  },
  page(row) {
    return '<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<link rel="stylesheet" href="/store.css"><title>Demo payment · Shotloom</title></head><body><main>' +
      '<header><div class="brand">Shotloom</div><span id="mode">Demo mode</span></header>' +
      '<article><div id="notice">No charge. No card or email required.</div><section>' +
      '<h1>Simulate a purchase</h1><p>This test key will work only in the demo editor until you stop the server.</p>' +
      '<div class="price-line"><strong id="price">' + this.offer.priceLabel + '</strong><span>Shotloom Premium · One time</span></div>' +
      '<form method="post" class="benefits" action="/demo/' + row.id + '">' +
      '<button class="primary" id="demo-pay" type="submit">Simulate successful payment</button>' +
      '<a id="demo-cancel" href="/cancel/' + row.id + '">Cancel checkout</a></form></section></article></main></body></html>'
  },
}
const server = await createShop({ mode: 'demo', gateway, signer, filename: ':memory:' })
server.listen(port, '127.0.0.1', () => {
  console.log('Shotloom demo at http://127.0.0.1:' + server.address().port + '/')
  console.log('Select Unlock Premium to simulate a purchase. No money or emails are sent. Press Ctrl+C to stop.')
})
