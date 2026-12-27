import { createHash } from 'node:crypto'

const mailbox = /^[^\s@,;<>\x00-\x1f\x7f]+@[^\s@,;<>\x00-\x1f\x7f]+$/u

function validSender(from) {
  if (typeof from !== 'string' || /[\x00-\x1f\x7f]/.test(from)) return false
  const address = from.match(/^[^<>@]*<([^<>]+)>$/u)?.[1] ?? from
  return mailbox.test(address)
}

function message(license) {
  return `Thanks for choosing Shotloom Premium.

Your license key
${license}

Open Shotloom and select Unlock Premium at the top of the editor.
Paste the entire key into the License key field, then select Activate Premium.

Keep this email private. Save it so you can reactivate Premium if you change browsers or clear your browser data.`
}

/** Send one attempt. The caller owns durable order state and the retry window. */
export function createMailer({ apiKey, from, fetcher = fetch } = {}) {
  if (typeof apiKey !== 'string' || !/^[!-~]+$/.test(apiKey) ||
      !validSender(from) || typeof fetcher !== 'function') {
    throw new Error('Invalid license email configuration.')
  }

  return async function send(order) {
    const { orderId, email, license } = order ?? {}
    const id = Number.isSafeInteger(orderId) ? String(orderId) : orderId
    if (typeof id !== 'string' || !id.trim() ||
        typeof email !== 'string' || !mailbox.test(email) ||
        typeof license !== 'string' || !/^[!-~]+$/.test(license)) {
      throw new Error('Invalid license email request.')
    }

    // Keep retries stable even after a restart. No customer data or raw order
    // identifiers appear in the header, regardless of the order ID's length.
    const key = createHash('sha256').update(id).digest('hex')
    try {
      const response = await fetcher('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
          'Idempotency-Key': 'shotloom-license/' + key,
        },
        body: JSON.stringify({
          from,
          to: [email],
          subject: 'Your Shotloom Premium license key',
          text: message(license),
        }),
      })
      if (!response.ok) {
        await response.body?.cancel()
      } else {
        const result = await response.json()
        if (!result?.error && typeof result?.id === 'string' && result.id.trim()) return result.id
      }
    } catch {
      // Transport failures and provider responses can echo sensitive data.
    }
    throw new Error('License email acceptance could not be confirmed.')
  }
}
