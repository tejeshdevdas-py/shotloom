import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

// Everything here is synthetic, including the pixels deliberately hidden under
// a redaction. Tests never inspect user files or the system clipboard.
const script = await build({
  bundle: true, write: false, format: 'iife', globalName: 'projectFiles',
  stdin: {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `
      export * from './project-file.ts'
      export { project } from './model.ts'
      export { exportImage } from './files.ts'
    `,
  },
})

async function roundTrips(page) {
  const result = await page.evaluate(async () => {
    const { project, encodeProject, decodeProject, exportImage } = projectFiles
    const errors = []
    function expect(ok, message) { if (!ok) errors.push(message) }
    function image(width, height, color) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = color
      ctx.fillRect(0, 0, width, height)
      ctx.clearRect(0, 0, 3, 5)
      ctx.fillStyle = '#ff000080'
      ctx.fillRect(0, 2, 1, 2)
      return canvas
    }
    function pixels(canvas) {
      return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    }
    function compare(a, b) {
      if (a.width !== b.width || a.height !== b.height || a === b) return false
      const left = pixels(a), right = pixels(b)
      return left.every((value, i) => value === right[i])
    }
    const asFile = blob => new File([blob], 'local.shotloom', { type: 'application/octet-stream' })
    const source = image(128, 96, '#427ab4')
    const photo = image(73, 61, '#a4acdd')
    const ctx = source.getContext('2d')
    ctx.fillStyle = '#ed143d'
    ctx.fillRect(0, 50, 8, 10) // outside the crop
    ctx.fillRect(45, 37, 8, 7) // covered by black ink
    const p = project(source, 'Čas — 東京 📸')
    p.crop = { x: 10, y: 9, w: 88, h: 68 }
    const mark = (kind, points, size, text) => ({
      kind, points: points.map(([x, y]) => ({ x, y })), size, color: '#ff4013', ...(text ? { text } : {}),
    })
    p.marks = [
      mark('arrow', [[12.25, 16], [68, 51.125]], 3),
      mark('rect', [[22, 38], [8, 16]], 4),
      mark('ellipse', [[18, 19], [73, 60]], 2),
      mark('pen', [[7.5, 1], [34, 21], [46, 22], [28, 17]], 6),
      mark('pen', [[84, 34]], 32),
      mark('text', [[-10, 52]], 5, 'Résumé\n<script>throw "literal"</script>'),
      mark('number', [[109, 80]], 1, '9999'), // fully outside the crop
      mark('highlight', [[12, 13], [78, 70]], 4),
      mark('redact', [[55.6, 48], [42.3, 32.5]], 1),
    ]
    // Unknown properties must never hitch a ride on a valid project.
    const unused = 'inactive-value-sentinel'
    p.history = { previous: unused }
    p.marks[0].extra = unused
    p.marks[0].points[0].extra = unused
    p.marks[1].text = unused
    const ratios = [0, 1, 16/9, 4/3, 3/2, 4/5, 9/16, 16/10, 2, 3/4]
    let runs = 0
    for (const background of ['gradient', 'solid', 'transparent', 'image']) {
      for (const frame of ['none', 'light', 'dark', 'glass']) {
        Object.assign(p.style, {
          background, frame, ratio: ratios[runs % ratios.length], padding: 28, radius: 8,
          shadow: runs ? 100 : 0, color: '#010aff', wallpaper: runs % 12, photo,
          address: frame === 'none' ? unused : 'workspace.invalid/folder', extra: unused,
        })
        const blob = await encodeProject(p)
        const raw = await blob.arrayBuffer()
        const header = new DataView(raw)
        const length = header.getUint32(12, true)
        const stored = new TextDecoder().decode(raw.slice(28, 28 + length))
        expect(!stored.includes(unused) && !stored.includes('base64'), 'Unexpected metadata')
        expect((header.getUint32(20, true) > 0) === (background === 'image'), 'Unexpected photo payload')
        expect(String.fromCharCode(...new Uint8Array(raw, 28 + length, 4)) === '\x89PNG', 'Missing binary PNG')
        const saved = await decodeProject(asFile(blob))
        expect(saved.title === p.title && JSON.stringify(saved.crop) === JSON.stringify(p.crop), 'Title or crop changed')
        for (const name of ['background', 'frame', 'ratio', 'padding', 'radius', 'shadow', 'color', 'wallpaper']) {
          expect(saved.style[name] === p.style[name], 'Changed setting ' + name)
        }
        expect(saved.style.address === (frame === 'none' ? '' : p.style.address), 'Wrong address')
        expect(compare(saved.source, source), 'Source pixels changed')
        expect(background === 'image' ? compare(saved.style.photo, photo) : !saved.style.photo, 'Wrong photo')
        const expected = JSON.stringify(p.marks, (_, v) => v === unused ? undefined : v)
        expect(JSON.stringify(saved.marks) === expected, 'Mark order or geometry changed')
        window.sample = blob
        runs++
      }
    }
    // Native image elements and canvas sources should produce the same decoded pixels.
    const img = new Image()
    const url = URL.createObjectURL(await new Promise(resolve => source.toBlob(resolve)))
    img.src = url
    await img.decode()
    URL.revokeObjectURL(url)
    const fromImage = await decodeProject(asFile(await encodeProject(project(img, 'Element'))))
    expect(compare(fromImage.source, source), 'HTMLImageElement pixels changed')

    const backup = await decodeProject(asFile(window.sample))
    const flat = { ...backup, style: { ...backup.style, background: 'transparent', padding: 0,
      radius: 0, shadow: 0, ratio: 0, frame: 'none' } }
    const png = await createImageBitmap(await exportImage(flat, 'png', 1))
    const out = new OffscreenCanvas(png.width, png.height).getContext('2d')
    out.drawImage(png, 0, 0)
    png.close()
    expect(out.canvas.width === 88 && out.canvas.height === 68, 'Flattened export retained the full source')
    expect(out.getImageData(37, 30, 1, 1).data.join() === '0,0,0,255', 'Sensitive pixel visible in flattened export')
    for (const [x, y] of [[3, 52], [47, 39]]) {
      expect(backup.source.getContext('2d').getImageData(x, y, 1, 1).data.join() === '237,20,61,255',
        'Backup lost concealed source content')
    }
    const signal = AbortSignal.abort()
    try { await decodeProject(asFile(window.sample), signal); errors.push('Ignored cancellation') }
    catch (error) { expect(error.name === 'AbortError', 'Unexpected abort type') }
    return { errors, runs, sample: [...new Uint8Array(await window.sample.arrayBuffer())] }
  })
  assert.deepEqual(result.errors, [])
  assert.equal(result.runs, 16)
  return Buffer.from(result.sample)
}

async function malformed(page, sample) {
  const length = sample.readUInt32LE(12)
  const firstPNG = length + 28
  const tests = []
  function bad(label, edit) {
    const bytes = Buffer.from(sample)
    edit(bytes)
    tests.push([label, [...bytes]])
  }
  bad('magic', b => b[0] ^= 1)
  bad('version', b => b.writeUInt32LE(99, 8))
  bad('metadata size', b => b.writeUInt32LE(0xffffffff, 12))
  bad('source length', b => b.writeUInt32LE(0, 16))
  bad('photo length', b => b.writeUInt32LE(0, 20))
  bad('bad metadata checksum', b => b[28] ^= 1)
  bad('PNG signature', b => b[firstPNG] = 0)
  bad('PNG chunk length', b => b.writeUInt32BE(0xffffffff, firstPNG + 8))
  bad('oversized canvas', b => {
    b.writeUInt32BE(17000, firstPNG + 16)
    b.writeUInt32BE(crc32(b.subarray(firstPNG + 12, firstPNG + 29)), firstPNG + 29)
  })
  bad('damaged source pixels', b => b[firstPNG + b.readUInt32LE(16) - 18] ^= 1)
  bad('damaged background', b => b[b.length - 1] ^= 1)
  tests.push(['truncated', [...sample.subarray(0, -1)]], ['trailing data', [...sample, 0]])
  // Recompute the checksum independently so malformed settings reach the validator.
  for (const [label, edit] of [
    ['unknown root', p => p.history = []],
    ['unknown style', p => p.style.handler = 'ignore'],
    ['unknown point', p => p.marks[0].points[0].handler = 'ignore'],
    ['crop bounds', p => p.crop.x = 100],
    ['fractional crop', p => p.crop.y = .5],
    ['title limit', p => p.title = 'x'.repeat(81)],
    ['wrong style enum', p => p.style.frame = 'invalid'],
    ['unused address', p => p.style.frame = 'none'],
    ['inactive photo', p => p.style.background = 'transparent'],
    ['unsupported ratio', p => p.style.ratio = -1],
    ['invalid gradient', p => p.style.wallpaper = 900],
    ['invalid padding', p => p.style.padding = 900],
    ['invalid color', p => p.style.color = 'url(invalid)'],
    ['unknown tool', p => p.marks[0].kind = 'other'],
    ['missing endpoint', p => p.marks[0].points.pop()],
    ['coordinate bounds', p => p.marks[0].points[0].x = 1e30],
    ['invalid stroke', p => p.marks[0].size = -1],
    ['invalid text length', p => p.marks[5].text = 'x'.repeat(1001)],
    ['invalid number', p => p.marks[6].text = '10000'],
  ]) {
    const data = JSON.parse(sample.subarray(28, firstPNG).toString())
    edit(data)
    const json = Buffer.from(JSON.stringify(data))
    const header = Buffer.from(sample.subarray(0, 28))
    header.writeUInt32LE(json.length, 12)
    header.writeUInt32LE(crc32(json), 24)
    tests.push([label, [...Buffer.concat([header, json, sample.subarray(firstPNG)])]])
  }
  const accepted = await page.evaluate(async cases => {
    const accepted = []
    for (const [name, bytes] of cases) {
      const file = new File([new Uint8Array(bytes)], 'broken.shotloom')
      try { await projectFiles.decodeProject(file); accepted.push(name) }
      catch (error) { if (!error.message || error.name !== 'Error') accepted.push(name + ' unhelpful error') }
    }
    return accepted
  }, tests)
  assert.deepEqual(accepted, [])
  return tests.length
}

async function largeRaster(page) {
  const ok = await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = c.height = 680
    const ctx = c.getContext('2d')
    const img = ctx.createImageData(c.width, c.height)
    let seed = 975
    for (let i = 0; i < img.data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      img.data[i] = i % 4 === 3 ? 255 : seed >>> 24
    }
    ctx.putImageData(img, 0, 0)
    const blob = await projectFiles.encodeProject(projectFiles.project(c, 'Synthetic noise'))
    const saved = await projectFiles.decodeProject(new File([blob], 'noise.shotloom'))
    const result = saved.source.getContext('2d').getImageData(0, 0, c.width, c.height)
    return blob.size > 1024 * 1024 && img.data.every((v, i) => result.data[i] === v)
  })
  assert.ok(ok, 'Large PNG failed to cross the read-window boundary losslessly')
}

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
})
try {
  const page = await browser.newPage({ offline: true })
  const errors = []
  page.setDefaultTimeout(10_000)
  page.on('pageerror', e => errors.push(e.message))
  await page.route(/^https?:\/\//i, route => { errors.push(route.request().url()); return route.abort() })
  await page.addScriptTag({ content: script.outputFiles[0].text })
  const sample = await roundTrips(page)
  const rejected = await malformed(page, sample)
  await largeRaster(page)
  for (const [name, filename] of [['CON.shotloom', '_CON.shotloom'], ['a/b:?.shotloom', 'a_b__.shotloom']]) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.evaluate(name => projectFiles.downloadProject(window.sample, name), name),
    ])
    assert.equal(download.suggestedFilename(), filename)
    assert.deepEqual(await buffer(await download.createReadStream()), sample)
  }
  assert.deepEqual(errors, [])
  console.log(`Project checks passed: 16 style combinations, hidden and visible pixels, large PNG, safe downloads, ${rejected} malformed files`)
} finally {
  await browser.close()
}
