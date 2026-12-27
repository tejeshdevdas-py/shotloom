import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto'
import { readFile, writeFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const format = 'shotloom-sales-v1'
const root = fileURLToPath(new URL('../', import.meta.url))

export async function provision(mode, filename) {
  if (!['live','test'].includes(mode) || !filename?.endsWith('.key')) {
    throw new Error('Use npm run billing:key -- test|live /private/path/sales.key')
  }
  const folder = await realpath(dirname(resolve(filename)))
  const location = relative(await realpath(root), folder)
  if (location !== '..' && !location.startsWith('..' + sep) && !isAbsolute(location)) {
    throw new Error('Choose a private location outside the source folder.')
  }
  const { privateKey } = generateKeyPairSync('ed25519')
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  await writeFile(join(folder, basename(filename)), JSON.stringify({ format, mode, pkcs8 }),
    { flag: 'wx', mode: 0o600 })
}

export async function loadSigner(mode, filename) {
  const key = JSON.parse(await readFile(filename, 'utf8'))
  if (!['test','live'].includes(mode) || key.format !== format || key.mode !== mode) {
    throw new Error('Expected a separate sales key created for the selected checkout mode.')
  }
  const privateKey = createPrivateKey({ key: Buffer.from(key.pkcs8, 'base64'), format: 'der', type: 'pkcs8' })
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('Invalid sales key.')
  return { mode, privateKey, publicKey: createPublicKey(privateKey).export({ format: 'jwk' }).x }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await provision(process.argv[2], process.argv[3])
    console.log('Created a new private ' + process.argv[2] + ' sales key. Back it up securely and keep it outside the repository.')
  } catch {
    console.error('Choose test or live and a new .key file in an existing private directory outside the project. Existing keys are never overwritten.')
    process.exitCode = 1
  }
}
