// SLP1.<16-byte random ID>.<signature over the entire prefix and ID>.
// The issuer and editor exchange only unpadded, canonical base64url strings.
function binary(value: string) {
  const text = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
  const canonical = btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  if (canonical !== value) return
  return Uint8Array.from(text, c => c.charCodeAt(0))
}

export async function verifyLicense(token: string, publicKey: string): Promise<boolean> {
  const match = /^(SLP1\.([A-Za-z0-9_-]{22}))\.([A-Za-z0-9_-]{86})$/.exec(token)
  if (!match || !binary(match[2]) || !/^[A-Za-z0-9_-]{43}$/.test(publicKey)) return false
  const signature = binary(match[3]), raw = binary(publicKey)
  if (!signature || !raw) return false
  const key = await crypto.subtle.importKey('raw', raw, 'Ed25519', false, ['verify'])
  return crypto.subtle.verify('Ed25519', key, signature, new TextEncoder().encode(match[1]))
}
