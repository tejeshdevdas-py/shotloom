import { generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Initialize a new publisher. Never replace a signing key or change a build.
const target = process.argv[2]
if (!target || process.argv.length !== 3) throw new Error('Provide a new private folder outside the source tree.')
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const folder = join(await realpath(dirname(resolve(target))), basename(resolve(target)))
const fromRoot = relative(root, folder)
if (!isAbsolute(fromRoot) && !fromRoot.startsWith('..' + sep)) {
  throw new Error('Choose a new private folder outside the source tree.')
}
const template = await readFile(new URL('issuer.html', import.meta.url), 'utf8')
if (template.split('__SHOTLOOM_ISSUER_PUBLIC__').length !== 2) throw new Error('Unexpected issuer template.')
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const raw = publicKey.export({format:'jwk'}).x
const message = 'SLP1.' + randomBytes(16).toString('base64url')
const signature = sign(null, Buffer.from(message), privateKey)
if (!verify(null, Buffer.from(message), publicKey, signature)) throw new Error('Could not verify the first license.')
const save = (name, data) => writeFile(join(folder, name), data, { mode:0o600, flag:'wx' })
await mkdir(folder, { mode:0o700 })
await save('.gitignore', '*\n')
await save('shotloom-signing.key', privateKey.export({format:'der',type:'pkcs8'}))
await save('issuer.json', JSON.stringify({ publicKey:raw }, null, 2) + '\n')
await save('Shotloom-Issuer.html', template.replace('__SHOTLOOM_ISSUER_PUBLIC__', raw))
await save('Owner.shotloom-license', message + '.' + signature.toString('base64url') + '\n')
await save('README.txt', [
  'Shotloom Premium — publisher files',
  '',
  'Keep this folder private. Back up the signing key in a protected location.',
  'Anyone with shotloom-signing.key can issue licenses. The file is unencrypted.',
  'Use it only in your own trusted offline Shotloom-Issuer.html.',
  '',
  'To unlock your app, open Shotloom.html, click the Premium badge and choose',
  'Open license file. Select Owner.shotloom-license. Keep this license private too.',
  '',
  'To issue a key, open Shotloom-Issuer.html in a recent Chrome or Edge browser.',
  'Select shotloom-signing.key, generate a license, then copy or download it.',
  'Give the recipient only their individual license. Never send this folder.',
  '',
  'Keys work offline and do not expire. They can be reused on other devices.',
  'Removing a key in the editor clears that browser’s activation only.',
  '',
  'For a new build, copy only issuer.json to src/issuer.json before building.',
  'Keep the same public key for all builds that should recognize these licenses.',
].join('\n') + '\n')
console.log('Private issuer created. Copy only issuer.json to src/issuer.json before building.')
