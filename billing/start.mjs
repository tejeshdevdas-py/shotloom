import { isAbsolute } from 'node:path'
import { loadSigner } from './key.mjs'
import { stripeGateway } from './stripe.mjs'
import { createShop } from './server.mjs'
import { createMailer } from './email.mjs'

const env = process.env
let stage = 'server configuration'
process.umask(0o077)
try {
  const mode = env.SHOTLOOM_MODE, origin = env.PUBLIC_ORIGIN, filename = env.ORDER_DB
  const port = Number(env.PORT ?? '8080'), host = env.BIND_ADDRESS ?? '127.0.0.1'
  if (!['test','live'].includes(mode) || (mode === 'live') !== (env.ALLOW_LIVE_CHARGES === 'YES') ||
      !origin || new URL(origin).origin !== origin || !origin.startsWith('https://') ||
      !isAbsolute(filename || '') || !filename.endsWith('.sqlite') || !isAbsolute(env.CHECKOUT_KEY_FILE || '') ||
      !Number.isInteger(port) || port < 1 || port > 65535 || !['127.0.0.1','0.0.0.0'].includes(host)) {
    throw new Error()
  }
  stage = 'mode-specific sales key'
  const signer = await loadSigner(mode, env.CHECKOUT_KEY_FILE)
  stage = 'optional email configuration (live mode only)'
  if (mode !== 'live' && (env.RESEND_API_KEY || env.LICENSE_FROM)) throw new Error()
  const mailer = env.RESEND_API_KEY || env.LICENSE_FROM
    ? createMailer({ apiKey: env.RESEND_API_KEY, from: env.LICENSE_FROM }) : undefined
  stage = 'Stripe credentials, connectivity and the one-time US$19 Price'
  const gateway = await stripeGateway({
    mode, apiKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, priceId: env.STRIPE_PRICE_ID,
  })
  stage = 'editor build, database or port'
  const server = await createShop({ mode, origin, filename, signer, gateway, mailer })
  server.on('error', () => {
    console.error('Unable to listen on the configured address and port.')
    process.exitCode = 1
  })
  server.listen(port, host, () => console.log('Shotloom ' + mode + ' checkout ready at ' + origin + '/buy'))
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.close())
} catch {
  // Network errors may include credentials, raw provider objects or customer data.
  console.error('Checkout disabled. Check ' + stage + '. See docs/checkout.md.')
  process.exitCode = 1
}
