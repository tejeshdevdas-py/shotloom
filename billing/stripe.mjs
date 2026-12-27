import Stripe from 'stripe'

const events = new Set([
  'checkout.session.completed', 'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed', 'checkout.session.expired',
])

export async function stripeGateway({ mode, apiKey, webhookSecret, priceId, client }) {
  const live = mode === 'live'
  if (!['live','test'].includes(mode) || !new RegExp('^(sk|rk)_' + mode + '_[A-Za-z0-9]+$').test(apiKey) ||
      !/^whsec_[A-Za-z0-9]+$/.test(webhookSecret) || !/^price_[A-Za-z0-9]+$/.test(priceId)) {
    throw new Error('Stripe credentials and Price ID must match the selected mode.')
  }
  const stripe = client ?? new Stripe(apiKey, { timeout: 8000, maxNetworkRetries: 1, telemetry: false })
  const price = await stripe.prices.retrieve(priceId)
  if (price.id !== priceId || price.livemode !== live || !price.active || price.type !== 'one_time' ||
      price.billing_scheme !== 'per_unit' || price.transform_quantity || price.custom_unit_amount ||
      price.currency !== 'usd' || price.unit_amount !== 1900 || Number(price.unit_amount_decimal) !== 1900) {
    throw new Error('Set up an active fixed one-time US$19 Stripe Price in the selected mode.')
  }
  const offer = { id: priceId, amount: 1900, currency: 'usd', priceLabel: 'US$19' }

  async function create(row, origin) {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment', client_reference_id: row.id,
      line_items: [{ price: row.price, quantity: 1 }],
      currency: row.currency, allow_promotion_codes: false, adaptive_pricing: { enabled: false },
      success_url: origin + '/receipt/' + row.id, cancel_url: origin + '/cancel/' + row.id,
    }, { idempotencyKey: 'shotloom-' + row.id })
    if (!session.id?.startsWith('cs_') || session.livemode !== live || session.client_reference_id !== row.id ||
        session.amount_total !== row.amount || session.currency !== row.currency ||
        !session.url || new URL(session.url).protocol !== 'https:') throw new Error('Invalid Checkout Session.')
    return { id: session.id, url: session.url }
  }

  function webhook(bytes, signature) {
    const event = stripe.webhooks.constructEvent(bytes, signature, webhookSecret, 300)
    if (!events.has(event.type)) return null
    const session = event.data.object
    if (event.livemode !== live || session.livemode !== live || session.object !== 'checkout.session' ||
        !session.id?.startsWith('cs_')) throw new Error('Invalid Stripe event.')
    return { id: session.id, orderId: session.client_reference_id, type: event.type }
  }

  // A verified webhook is a signal to look up Stripe's current record. Never
  // fulfill from a redirect, customer input or an older event snapshot.
  async function retrieve(row, event) {
    const s = await stripe.checkout.sessions.retrieve(row.session, { expand: ['line_items', 'payment_intent.latest_charge'] })
    if (s.id !== row.session || s.client_reference_id !== row.id || s.mode !== 'payment' || s.livemode !== live) {
      throw new Error('Unexpected checkout identity.')
    }
    const result = { id: s.id, orderId: row.id, status: 'pending' }
    if (s.status === 'expired') return { ...result, status: 'expired' }
    if (s.status !== 'complete' || s.payment_status !== 'paid') {
      if (event?.type === 'checkout.session.async_payment_failed') result.status = 'failed'
      return result
    }
    const items = s.line_items, intent = s.payment_intent, charge = intent?.latest_charge
    if (!items || items.has_more !== false || items.data.length !== 1 || items.data[0].quantity !== 1 ||
        items.data[0].price?.id !== row.price || items.data[0].amount_total !== row.amount ||
        s.amount_total !== row.amount || s.currency !== row.currency || s.amount_subtotal !== row.amount ||
        !intent?.id?.startsWith('pi_') || intent.livemode !== live || intent.status !== 'succeeded' ||
        intent.currency !== row.currency || intent.amount_received !== row.amount ||
        charge?.livemode !== live || charge.captured !== true || charge.paid !== true ||
        charge.currency !== row.currency || charge.amount_captured !== row.amount) {
      throw new Error('Stripe payment does not match the order.')
    }
    if (charge.amount_refunded !== 0 || charge.disputed !== false) return { ...result, status: 'failed' }
    return { ...result, status: 'paid', price: row.price, amount: s.amount_total, currency: s.currency,
      paymentId: intent.id, email: s.customer_details?.email }
  }
  return { provider: 'Stripe', mode, offer, create, retrieve, webhook }
}
