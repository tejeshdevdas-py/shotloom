(() => {
  'use strict'
  const el = id => document.getElementById(id)
  const route = /^\/(receipt|cancel)\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname)
  const orderId = route?.[2]
  const buy = el('buy'), retry = el('retry'), license = el('license')
  let attempt, offer, request, timer, deadline, polls, generation = 0

  // Requests only go to this site's API. Checkout itself is a top-level
  // navigation, so no card data ever passes through this page.
  async function api(path, body) {
    const pending = new AbortController()
    request = pending
    const timeout = setTimeout(() => pending.abort(),15000)
    try {
      const options = {
        signal:pending.signal, mode:'same-origin', credentials:'same-origin',
        cache:'no-store', redirect:'error', referrerPolicy:body ? 'same-origin' : 'no-referrer',
        headers:{Accept:'application/json'},
      }
      if (body) {
        options.method = 'POST'
        options.headers['Content-Type'] = 'application/json'
        options.body = JSON.stringify(body)
      }
      const response = await fetch(path,options)
      if (!response.ok) throw new Error(String(response.status))
      return await response.json()
    } finally {
      clearTimeout(timeout)
      if (request === pending) request = undefined
    }
  }

  function show(id) {
    el('landscape').toggleAttribute('hidden',id !== 'offer')
    for (const name of ['offer','receipt','message']) el(name).hidden = name !== id
  }

  function mode(name) {
    if (!['live','test','demo'].includes(name)) throw new Error('Invalid mode')
    el('mode').hidden = el('notice').hidden = name === 'live'
    el('mode').textContent = name === 'demo' ? 'Demo mode' : name === 'test' ? 'Test mode' : ''
    el('notice').textContent = name === 'demo'
      ? 'This checkout simulates a payment. Demo licenses work only in a test build.'
      : name === 'test' ? 'Use test payment details only. Test licenses work only in a test build.' : ''
  }

  function message(title, description, {checking=false, retryLabel='', back=false, canceled=false} = {}) {
    show('message')
    document.title = title + ' · Shotloom'
    el('message-title').textContent = title
    if (el('status').textContent !== description) el('status').textContent = description
    el('info').toggleAttribute('hidden',checking)
    el('progress').toggleAttribute('hidden',!checking)
    retry.hidden = !retryLabel
    retry.textContent = retryLabel
    retry.disabled = false
    el('back-to-buy').hidden = !back
    el('check-order').hidden = !canceled
    if (canceled) el('check-order').href = '/receipt/' + orderId
  }

  async function loadOffer() {
    const run = generation
    retry.disabled = true
    try {
      const data = await api('/api/offer')
      if (run !== generation) return
      if (typeof data.priceLabel !== 'string' || !data.priceLabel.trim() ||
          typeof data.provider !== 'string' || !data.provider.trim() ||
          typeof data.emailDelivery !== 'boolean') throw new Error('Invalid offer')
      mode(data.mode)
      offer = data
      el('price').textContent = data.priceLabel
      el('provider').textContent = data.mode === 'demo' ? 'Local demonstration. No money changes hands.'
        : 'Secure checkout hosted by ' + data.provider + '.'
      el('delivery').textContent = data.emailDelivery
        ? 'After checkout, get your license here and by email.'
        : 'After checkout, save your license from this page.'
      document.title = 'Shotloom Premium'
      show('offer')
      readyToBuy()
    } catch {
      if (run === generation) message('Could not load Premium','Check your connection and try loading the price again.',{retryLabel:'Try again'})
    }
  }

  function readyToBuy() {
    buy.disabled = false
    buy.removeAttribute('aria-busy')
    el('buy-label').textContent = offer.mode === 'demo' ? 'Try demo checkout'
      : offer.mode === 'test' ? 'Continue to test checkout' : 'Continue to secure checkout'
  }

  buy.onclick = async () => {
    if (!offer || buy.disabled || request) return
    const run = generation
    buy.disabled = true
    buy.setAttribute('aria-busy','true')
    el('buy-label').textContent = 'Opening checkout…'
    el('checkout-error').textContent = ''
    try {
      // Reuse the same attempt if a timeout hid a successful server response.
      attempt ??= crypto.randomUUID()
      const data = await api('/api/checkout',{attempt})
      if (run !== generation) return
      if (typeof data.url !== 'string' || !data.url.trim()) throw new Error('Missing checkout URL')
      const target = new URL(data.url,location.origin)
      const allowed = offer.mode === 'demo' ? target.origin === location.origin &&
        ['http:','https:'].includes(target.protocol) : target.protocol === 'https:'
      if (!allowed || target.username || target.password) throw new Error('Invalid checkout URL')
      location.assign(target.href)
    } catch {
      if (run !== generation) return
      readyToBuy()
      el('checkout-error').textContent = 'Could not open checkout. Check your connection and try again.'
    }
  }

  function paid(order) {
    el('editor-download').hidden = order.mode === 'demo'
    document.title = 'Your Premium license · Shotloom'
    el('receipt-title').textContent = order.mode === 'live' ? 'Your license is ready' : 'Your test license is ready'
    el('email-status').textContent = order.email === 'sent'
      ? 'We sent a copy to your checkout email. Keep a backup for future activations.'
      : order.email === 'queued' ? 'An email copy is queued. Save your license here before you leave.'
      : 'Save your license before you close this page. You’ll need it to activate again.'
    if (order.mode !== 'live') el('open-editor').textContent = 'Open the matching Shotloom test build and choose Unlock Premium.'
    license.value = order.license
    show('receipt')
    el('receipt-title').focus({preventScroll:true})
  }

  function missingSession() {
    message('Open the original checkout browser',
      'The order or its checkout session is missing. Return to the browser and profile you used to pay. If you were charged, check your email or contact the seller before buying again.',
      {retryLabel:'Check again',back:true})
  }

  async function checkOrder() {
    clearTimeout(timer)
    if (request) return
    const run = generation
    retry.disabled = true
    try {
      const data = await api('/api/orders/' + orderId)
      if (run !== generation) return
      mode(data.mode)
      if (data.status === 'paid' && typeof data.license === 'string' && data.license.trim()) {
        paid(data)
        return
      }
      if (data.status === 'failed' || data.status === 'expired') {
        message(data.status === 'expired' ? 'Checkout expired' : 'Payment unsuccessful',
          'This checkout did not issue a license. If you were charged, contact the seller before trying again.',
          {retryLabel:'Check again',back:true})
        return
      }
      if (data.status !== 'pending' && data.status !== 'paid') throw new Error('Invalid order')
      const waiting = Date.now() < deadline && polls < 16
      const title = data.status === 'paid' ? 'Preparing your license' : 'Confirming your payment'
      message(title,waiting
        ? 'Keep this page open. We’ll check again automatically.'
        : 'Confirmation is taking longer than usual. Check again in a moment. Please don’t pay twice.',
        {checking:waiting,retryLabel:'Check again'})
      if (waiting) timer = setTimeout(checkOrder,Math.min(1500 + polls++ * 750,5000))
    } catch (error) {
      if (run !== generation) return
      if (['401','403','404'].includes(error.message)) missingSession()
      else if (error.message === '410') {
        message('Order link expired','If you paid, check your email or contact the seller before buying again.',{back:true})
      } else {
        message('Could not check the order','Check your connection and retry here. You don’t need to start another payment.',{retryLabel:'Check again'})
      }
    }
  }

  function begin() {
    if (request) return
    if (route?.[1] === 'cancel') {
      message('Checkout canceled','You left checkout. If you finished payment in another tab, check your order before starting again.',
        {canceled:true,back:true})
    } else if (route?.[1] === 'receipt') {
      deadline = Date.now() + 60000
      polls = 0
      checkOrder()
    } else if (/^\/buy\/?$/.test(location.pathname)) {
      loadOffer()
    } else {
      message('Order link unavailable','Open the complete receipt link in the browser you used at checkout.',{back:true})
    }
  }
  retry.onclick = begin

  el('copy').onclick = async () => {
    if (!license.value) return
    const run = generation
    try {
      await navigator.clipboard.writeText(license.value)
      if (run === generation) el('copy-status').textContent = 'License copied.'
    } catch {
      if (run !== generation) return
      license.focus()
      license.select()
      el('copy-status').textContent = 'Copy the selected key manually, or download the license file.'
    }
  }

  el('download').onclick = () => {
    if (!license.value) return
    const url = URL.createObjectURL(new Blob([license.value],{type:'text/plain'}))
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = el('mode').hidden ? 'Shotloom.shotloom-license' : 'Shotloom-test.shotloom-license'
      document.body.append(link)
      link.click()
      el('copy-status').textContent = 'License download requested.'
    } finally {
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url),10000)
    }
  }

  // A restored history entry must check the browser session again.
  window.addEventListener('pagehide',() => {
    generation++
    clearTimeout(timer)
    request?.abort()
    request = undefined
    license.value = ''
    el('copy-status').textContent = ''
    el('checkout-error').textContent = ''
    message('Shotloom Premium','Loading…',{checking:true})
  })
  window.addEventListener('pageshow',e => { if (e.persisted) begin() })
  begin()
})()
