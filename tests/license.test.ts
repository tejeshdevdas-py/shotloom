import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { verifyLicense } from '../src/license.ts'

function publisher() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const issue = () => {
    const data = 'SLP1.' + randomBytes(16).toString('base64url')
    return data + '.' + sign(null, Buffer.from(data), privateKey).toString('base64url')
  }
  return { issue, key:publicKey.export({format:'jwk'}).x! }
}

test('independent perpetual licenses verify with the matching publisher offline', async () => {
  const owner = publisher(), other = publisher()
  for (let i = 0; i < 10; i++) {
    const token = owner.issue()
    assert.equal(await verifyLicense(token,owner.key),true)
    assert.equal(await verifyLicense(token,other.key),false)
  }
})

test('incomplete, altered and unrelated credentials stay on the free tier', async () => {
  const owner = publisher()
  const token = owner.issue()
  const [prefix, id, signature] = token.split('.')
  const another = owner.issue().split('.')
  const wrapped = [prefix,id,signature].join('.')
  assert.equal(await verifyLicense(wrapped, owner.key),true)
  for (const bad of ['', 'true', 'premium', 'SLP1', 'SLP2.' + id + '.' + signature,
    token.slice(0,-1), token + '=', token + '.extra', token.toLowerCase(), token + ' ',
    prefix + '.' + another[1] + '.' + signature, prefix + '.' + id + '.' + another[2]]) {
    assert.equal(await verifyLicense(bad,owner.key),false)
  }
  assert.equal(await verifyLicense(token,'invalid'),false)
})
