import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'

async function bundle() {
  // Only a raw public verification key belongs in the distributable HTML.
  const issuer = JSON.parse(await readFile('src/issuer.json', 'utf8'))
  if (Object.keys(issuer).length !== 1 || typeof issuer.publicKey !== 'string' ||
      !/^[\w-]{43}$/.test(issuer.publicKey) || Buffer.from(issuer.publicKey,'base64url').toString('base64url') !== issuer.publicKey) {
    throw new Error('src/issuer.json must contain only the 32-byte publicKey in base64url form.')
  }
  const options = { bundle: true, minify: true, write: false, target: 'es2022' }
  const [js, css, html, ...licenses] = await Promise.all([
    build({ ...options, entryPoints: ['src/main.ts'], loader: { '.webp': 'dataurl' } }),
    build({ ...options, entryPoints: ['src/style.css'], loader: { '.woff2': 'dataurl' } }),
    ...['src/index.html', 'LICENSE', 'node_modules/lucide/LICENSE',
      'node_modules/@fontsource-variable/inter/LICENSE'].map(path => readFile(path, 'utf8')),
  ])
  return html
    .replace('/* styles */', () => css.outputFiles[0].text)
    .replace('/* script */', () => js.outputFiles[0].text.replaceAll('</script', '<\\/script'))
    .replace('<!-- notices -->', () => '<!--\n' + licenses.join('\n\n') + '\n-->')
}

if (process.argv.includes('--serve')) {
  createServer(async (req, res) => {
    if (req.url !== '/') return res.writeHead(404).end()
    try {
      const html = await bundle()
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html)
    } catch (e) {
      console.error(e)
      res.writeHead(500, { 'Content-Type': 'text/plain' }).end(String(e))
    }
  }).listen(4173, '127.0.0.1', () => console.log('Shotloom is at http://127.0.0.1:4173/'))
} else {
  const html = await bundle()
  await mkdir('dist', { recursive: true })
  await writeFile('dist/Shotloom.html', html)
  console.log('Built dist/Shotloom.html')
}
