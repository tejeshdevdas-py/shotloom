import { DatabaseSync } from 'node:sqlite'
import { randomBytes, sign } from 'node:crypto'

export function openLedger({ filename, signer, mode, gateway, mailer }) {
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;')
  db.exec([
    'CREATE TABLE IF NOT EXISTS identity (id INTEGER PRIMARY KEY CHECK(id=1), edition TEXT NOT NULL);',
    'CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, buyer TEXT NOT NULL, attempt TEXT NOT NULL, created INTEGER NOT NULL,',
    'price TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL, session TEXT UNIQUE, url TEXT, payment TEXT UNIQUE,',
    "status TEXT NOT NULL DEFAULT 'pending', license TEXT UNIQUE, email TEXT,",
    "delivery TEXT NOT NULL DEFAULT 'disabled', first_try INTEGER, next_try INTEGER, tries INTEGER NOT NULL DEFAULT 0,",
    'UNIQUE(buyer, attempt))',
  ].join(' '))
  db.exec("CREATE INDEX IF NOT EXISTS mail_due ON orders(next_try) WHERE delivery='queued'")
  const edition = [mode, gateway.provider, signer.publicKey].join(':')
  db.prepare('INSERT OR IGNORE INTO identity VALUES (1,?)').run(edition)
  if (db.prepare('SELECT edition FROM identity').get().edition !== edition) {
    db.close()
    throw new Error('Database belongs to a different signing key, gateway or mode.')
  }
  const get = id => db.prepare('SELECT * FROM orders WHERE id=?').get(id)
  const bySession = session => db.prepare('SELECT * FROM orders WHERE session=?').get(session)
  function reserve(buyer, attempt) {
    const { id: price, amount, currency } = gateway.offer
    db.prepare('INSERT INTO orders (id,buyer,attempt,created,price,amount,currency) VALUES (?,?,?,?,?,?,?) ON CONFLICT(buyer,attempt) DO NOTHING')
      .run(randomBytes(16).toString('hex'), buyer, attempt, Date.now(), price, amount, currency)
    return db.prepare('SELECT * FROM orders WHERE buyer=? AND attempt=?').get(buyer, attempt)
  }
  function bind(order, session) {
    db.prepare('UPDATE orders SET session=?,url=? WHERE id=? AND session IS NULL').run(session.id, session.url, order.id)
    const saved = get(order.id)
    if (saved.session !== session.id) throw new Error('Checkout session conflict')
    return saved
  }
  function settle(id, confirmation) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = get(id)
      if (!row?.session || row.session !== confirmation.id || row.id !== confirmation.orderId) {
        throw new Error('Unmatched checkout')
      }
      if (row.status !== 'paid' && confirmation.status === 'paid') {
        const { amount, currency, price, paymentId, email } = confirmation
        if (row.amount !== amount || row.currency !== currency || row.price !== price || !paymentId) {
          throw new Error('Unmatched purchase')
        }
        // A single atomic write binds the only license and its delivery job to this payment.
        const message = 'SLP1.' + randomBytes(16).toString('base64url')
        const license = message + '.' + sign(null, Buffer.from(message), signer.privateKey).toString('base64url')
        const address = mailer && typeof email === 'string' && email.length <= 254 &&
          /^[^\s<>@,;\x00-\x1f\x7f]+@[^\s<>@,;\x00-\x1f\x7f]+$/.test(email) ? email : null
        db.prepare("UPDATE orders SET status='paid', payment=?, license=?, url=NULL, email=?, delivery=?, next_try=? WHERE id=?")
          .run(paymentId, license, address, address ? 'queued' : 'disabled', address ? Date.now() : null, id)
      } else if (row.status === 'pending' && ['failed', 'expired'].includes(confirmation.status)) {
        db.prepare('UPDATE orders SET status=?,url=NULL WHERE id=?').run(confirmation.status, id)
      }
      db.exec('COMMIT')
      return get(id)
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  // Lease before sending. If the process dies after the provider accepts, recover
  // with the same idempotency key, always inside its 24-hour retention window.
  async function deliver(now = Date.now()) {
    if (!mailer) return
    const row = db.prepare("UPDATE orders SET first_try=coalesce(first_try,?), next_try=?, tries=tries+1 WHERE id=(SELECT id FROM orders WHERE delivery='queued' AND next_try<=? ORDER BY next_try LIMIT 1) RETURNING *")
      .get(now, now + 120000, now)
    if (!row) return
    if (now - row.first_try >= 23 * 3600000) {
      db.prepare("UPDATE orders SET delivery='review', next_try=NULL, tries=tries-1 WHERE id=? AND tries=? AND delivery='queued'").run(row.id, row.tries)
      return
    }
    try {
      await mailer({ orderId: row.id, email: row.email, license: row.license })
    } catch {
      const delay = Math.min(3600, 15 * 2 ** Math.min(row.tries, 8))
      db.prepare("UPDATE orders SET next_try=? WHERE id=? AND delivery='queued' AND tries=?").run(now + delay * 1000, row.id, row.tries)
      return
    }
    db.prepare("UPDATE orders SET delivery='sent',email=NULL,next_try=NULL WHERE id=?").run(row.id)
  }
  return { get, bySession, reserve, bind, settle, deliver, close: () => db.close() }
}
