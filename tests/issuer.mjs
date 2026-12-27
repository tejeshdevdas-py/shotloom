import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import { chromium } from 'playwright-core'

// Only ephemeral test keys enter this process. No fixture or key is written to disk.
const owner = generateKeyPairSync('ed25519')
const other = generateKeyPairSync('ed25519')
const url = new URL('../tools/issuer.html', import.meta.url)
const template = await readFile(url,'utf8')
const placeholder = '__SHOTLOOM_ISSUER_PUBLIC__'
assert.equal(template.split(placeholder).length,2)
const html = template.replace(placeholder,owner.publicKey.export({format:'jwk'}).x)
for (const tag of ['script','style']) {
  const contents = html.replaceAll('\r\n','\n').split('<' + tag + '>')[1].split('</' + tag + '>')[0]
  const digest = createHash('sha256').update(contents).digest('base64')
  assert.ok(html.includes(tag + "-src 'sha256-" + digest + "'"),tag + ' CSP hash is stale')
}

const browser = await chromium.launch({
  headless:true,
  ...(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : { channel:'chrome' }),
})
const errors = [], external = []
async function open(body, mobile = false) {
  const page = await browser.newPage({
    offline:true, acceptDownloads:true,
    viewport:mobile ? {width:375,height:812} : {width:1280,height:800},
    colorScheme:mobile ? 'dark' : 'light',
  })
  page.setDefaultTimeout(7_000)
  page.on('pageerror',error => errors.push(error.message))
  page.on('request',request => {
    if (request.url() !== url.href && !request.url().startsWith('blob:')) external.push(request.url())
  })
  await page.addInitScript(() => {
    // Never touch the host clipboard.
    Object.defineProperty(navigator,'clipboard',{value:{
      async writeText(value) {
        if (window.denyClipboard) throw new DOMException('Denied')
        window.copied = value
      },
    }})
  })
  // Serve the packaged HTML in memory while preserving a real local file origin.
  await page.route(url.href,route => route.fulfill({ contentType:'text/html; charset=utf-8', body }))
  await page.goto(url.href)
  await page.waitForFunction(() => !document.getElementById('choose-key').disabled ||
    !!document.getElementById('error').textContent)
  return page
}

async function load(page, bytes) {
  const picker = page.locator('#signing-key')
  await picker.setInputFiles({name:'shotloom-signing.key',mimeType:'application/octet-stream',buffer:bytes})
  await page.waitForFunction(() => !document.getElementById('issue').disabled ||
    !!document.getElementById('error').textContent)
  assert.equal(await picker.evaluate(el => el.files.length),0)
}

function checkLicense(value) {
  assert.match(value,/^SLP1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{86}$/)
  const [prefix,id,sig] = value.split('.')
  const payload = Buffer.from(prefix + '.' + id,'utf8')
  const signature = Buffer.from(sig,'base64url')
  assert.equal(Buffer.from(id,'base64url').length,16)
  assert.equal(signature.length,64)
  assert.equal(verify(null,payload,owner.publicKey,signature),true)
  assert.equal(verify(null,payload,other.publicKey,signature),false)
}

try {
  const unconfigured = await open(template)
  assert.ok(await unconfigured.locator('#choose-key').isDisabled())
  assert.ok(await unconfigured.locator('#issue').isDisabled())
  assert.match(await unconfigured.locator('#error').textContent(),/verification key/i)
  await unconfigured.close()

  const page = await open(html)
  const token = page.locator('#token'), issue = page.locator('#issue'), forget = page.locator('#forget')
  const error = page.locator('#error'), copy = page.locator('#copy'), download = page.locator('#download')
  const der = pair => pair.privateKey.export({type:'pkcs8',format:'der'})
  await load(page,Buffer.alloc(48,0x33))
  assert.match(await error.textContent(),/cannot read/i)
  assert.ok(await issue.isDisabled())
  await load(page,der(other))
  assert.match(await error.textContent(),/different issuer/i)
  assert.ok(await issue.isDisabled() && await copy.isDisabled() && await download.isDisabled())
  assert.equal(await token.inputValue(),'')

  await load(page,der(owner))
  assert.equal(await error.textContent(),'')
  assert.ok(await issue.isEnabled() && await copy.isDisabled())
  const issued = new Set()
  for (let i=0; i<5; i++) {
    await issue.click()
    await page.waitForFunction(() => !document.getElementById('download').disabled)
    const value = await token.inputValue()
    checkLicense(value)
    issued.add(value)
  }
  assert.equal(issued.size,5)
  const value = await token.inputValue()
  await copy.click()
  assert.equal(await page.evaluate(() => window.copied),value)
  await page.evaluate(() => { window.denyClipboard = true })
  await copy.click()
  assert.deepEqual(await token.evaluate(el => [el.selectionStart,el.selectionEnd]),[0,value.length])
  const [file] = await Promise.all([page.waitForEvent('download'),download.click()])
  assert.ok(file.suggestedFilename().endsWith('.shotloom-license'))
  assert.deepEqual(await buffer(await file.createReadStream()),Buffer.from(value,'utf8'))
  await forget.click()
  assert.equal(await token.inputValue(),'')
  assert.ok(await issue.isDisabled() && await copy.isDisabled() && await download.isDisabled())
  assert.ok(await page.locator('#choose-key').isEnabled())
  await load(page,der(owner))
  await page.evaluate(() => {
    document.getElementById('issue').click()
    document.getElementById('forget').click()
  })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await token.inputValue(),'')
  assert.ok(await issue.isDisabled() && await download.isDisabled())
  assert.deepEqual(await page.evaluate(() => [localStorage.length,sessionStorage.length]),[0,0])
  await page.close()

  const mobile = await open(html,true)
  await load(mobile,der(owner))
  await mobile.locator('#issue').click()
  await mobile.waitForFunction(() => !document.getElementById('download').disabled)
  checkLicense(await mobile.locator('#token').inputValue())
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await mobile.reload()
  assert.equal(await mobile.locator('#token').inputValue(),'')
  assert.ok(await mobile.locator('#issue').isDisabled())
  assert.deepEqual(errors,[])
  assert.deepEqual(external,[])
  console.log('Offline issuer passed (synthetic keys, independent signature checks, exact downloads, copy, forgetting and reload)')
} finally {
  await browser.close()
}
