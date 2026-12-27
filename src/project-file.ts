import { downloadAs, encodeCanvas, readImage } from './files.ts'
import type { Mark } from './marks.ts'
import { canRender, type Project, type Source, type Style } from './model.ts'
import { limits } from './presets.ts'
import { wallpapers } from './wallpapers.ts'

// SHOTLOOM + five little-endian uint32s (version, JSON/source/photo lengths,
// JSON CRC-32), then UTF-8 JSON, original PNG, and optionally a background PNG.
// Editable backups retain source pixels behind crops and redactions by design.
const magic = new TextEncoder().encode('SHOTLOOM')
const headerSize = 28
const maxJSON = 4 * 1024 * 1024
const maxPNG = 132 * 1024 * 1024
const mime = 'application/x-shotloom'

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('This Shotloom project is damaged or contains invalid settings.')
}

function number(value: unknown, min: number, max: number, integer = true) {
  check(typeof value === 'number' && value >= min && value <= max && (!integer || Number.isInteger(value)))
  return value
}

function choice<const T extends string | number>(value: unknown, allowed: readonly T[]): T {
  check(allowed.includes(value as T))
  return value as T
}

function color(value: unknown) {
  check(typeof value === 'string' && /^#[\da-f]{6}$/i.test(value))
  return value
}

function text(value: unknown, max: number, multiline = false) {
  check(typeof value === 'string' && value.length <= max)
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) && (multiline || !/[\t\r\n]/.test(value)))
  return value
}

// Reconstruct from allowed fields in both directions. Never serialize a Project,
// Style, mark or point directly. On disk, unexpected fields are format errors.
function metadata(raw: unknown, source: Source, fromDisk: boolean): Omit<Project, 'source'> {
  function record(value: unknown, keys: string[]) {
    check(value && typeof value === 'object' && !Array.isArray(value))
    if (fromDisk) check(Object.keys(value).every(key => keys.includes(key)))
    return value as Record<string, unknown>
  }
  const data = record(raw, ['title', 'crop', 'style', 'marks'])
  const title = text(data.title, 80)
  check(title.trim())
  const box = record(data.crop, ['x', 'y', 'w', 'h'])
  const x = number(box.x, 0, source.width - 1), y = number(box.y, 0, source.height - 1)
  const crop = { x, y, w: number(box.w, 1, source.width - x), h: number(box.h, 1, source.height - y) }

  const s = record(data.style, ['background', 'wallpaper', 'color', 'frame', 'address', 'ratio', 'padding', 'radius', 'shadow'])
  const frame = choice(s.frame, ['none', 'light', 'dark', 'glass'])
  if (fromDisk && frame === 'none') check(s.address === '')
  const max = limits(source)
  const style: Style = {
    background: choice(s.background, ['gradient', 'solid', 'image', 'transparent']),
    wallpaper: number(s.wallpaper, 0, wallpapers.length - 1), color: color(s.color),
    frame, address: frame === 'none' ? '' : text(s.address, 100),
    ratio: choice(s.ratio, [0, 1, 16/9, 4/3, 3/2, 4/5, 9/16, 16/10, 2, 3/4]),
    padding: number(s.padding, 0, max.padding), radius: number(s.radius, 0, max.radius),
    shadow: number(s.shadow, 0, 100),
  }

  function checkComplexity(ok: boolean) {
    if (!ok && !fromDisk) throw new Error('Too many annotation details to save. Remove some marks or export a flat image.')
    check(ok)
  }
  check(Array.isArray(data.marks))
  checkComplexity(data.marks.length <= 4096)
  let samples = 0, letters = 0
  const marks = data.marks.map(value => {
    const m = record(value, ['kind', 'size', 'color', 'points', 'text'])
    const kind = choice(m.kind, ['arrow', 'rect', 'ellipse', 'pen', 'text', 'number', 'redact', 'highlight'])
    const label = kind === 'text' || kind === 'number'
    check(Array.isArray(m.points) && m.points.length > 0)
    if (kind !== 'pen') check(m.points.length === (label ? 1 : 2))
    samples += m.points.length
    checkComplexity(samples <= 150_000)
    // Marks can extend outside the current crop, especially long multiline labels.
    const extent = kind === 'text' ? 1_000_000 : 65_536
    const points = m.points.map(point => {
      const p = record(point, ['x', 'y'])
      return { x: number(p.x, -extent, extent, false), y: number(p.y, -extent, extent, false) }
    })
    const size = kind === 'text' ? number(m.size, 5, 180) : number(m.size, 1, 32)
    const mark: Mark = { kind, points, size, color: color(m.color) }
    if (label) {
      mark.text = text(m.text, 1000, true)
      check(kind === 'number' ? /^[1-9]\d{0,3}$/.test(mark.text) : mark.text.trim())
      letters += mark.text.length
      checkComplexity(letters <= 256_000)
    } else if (fromDisk) check(m.text === undefined)
    return mark
  })
  return { title, style, crop, marks }
}

const table = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0)
  return value
})

// The same CRC-32 used by PNG. Detects accidental damage, not authenticity.
function checksum(bytes: Uint8Array, previous = 0) {
  let value = ~previous
  for (let i = 0; i < bytes.length; i++) value = table[(value ^ bytes[i]) & 255] ^ (value >>> 8)
  return (~value) >>> 0
}

async function png(source: Source) {
  check(canRender(source.width, source.height))
  if (source instanceof HTMLCanvasElement) return encodeCanvas(source, 'png', 1)
  const canvas = document.createElement('canvas')
  canvas.width = source.width
  canvas.height = source.height
  try {
    const ctx = canvas.getContext('2d')
    check(ctx)
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    return encodeCanvas(canvas, 'png', 1)
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function encodeProject(p: Project): Promise<Blob> {
  const data = metadata(p, p.source, false)
  const photo = data.style.background === 'image' ? p.style.photo : undefined
  check(data.style.background !== 'image' || photo)
  const json = new TextEncoder().encode(JSON.stringify(data))
  if (json.length > maxJSON) throw new Error('This project has too many annotation details to save.')
  const original = await png(p.source)
  const background = photo ? await png(photo) : new Blob()
  check(original.size <= maxPNG && background.size <= maxPNG)
  const bytes = new Uint8Array(headerSize)
  bytes.set(magic)
  const header = new DataView(bytes.buffer)
  header.setUint32(8, 1, true)
  header.setUint32(12, json.length, true)
  header.setUint32(16, original.size, true)
  header.setUint32(20, background.size, true)
  header.setUint32(24, checksum(json), true)
  return new Blob([bytes, json, original, background], { type: mime })
}

// Check each embedded PNG before handing it to the native decoder. A bounded
// read window avoids a second full-size copy of a large compressed image.
async function raster(blob: Blob, signal?: AbortSignal) {
  let offset = 0, base = 0, window = new Uint8Array(0)
  const block = 1024 * 1024
  async function take(count: number) {
    check(offset + count <= blob.size)
    if (offset + count > base + window.length) {
      signal?.throwIfAborted()
      base = offset
      window = new Uint8Array(await blob.slice(base, base + block).arrayBuffer())
      signal?.throwIfAborted()
    }
    const start = offset - base
    offset += count
    return window.subarray(start, start + count)
  }
  function uint(bytes: Uint8Array, start = 0) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(start)
  }
  check(String.fromCharCode(...await take(8)) === '\x89PNG\r\n\x1a\n')
  let data = false
  for (let i = 0; ; i++) {
    check(i < 65_536)
    const count = uint(await take(4))
    const type = await take(4)
    const name = String.fromCharCode(...type)
    check(offset + count + 4 <= blob.size)
    if (i === 0) check(name === 'IHDR' && count === 13)
    else check(['IDAT', 'IEND', 'sRGB', 'cHRM', 'gAMA', 'iCCP', 'pHYs', 'PLTE', 'tRNS', 'cICP', 'sBIT'].includes(name))
    let crc = checksum(type)
    for (let left = count; left > 0; left -= block) {
      const bytes = await take(Math.min(left, block))
      if (name === 'IHDR') check(canRender(uint(bytes), uint(bytes, 4)))
      crc = checksum(bytes, crc)
    }
    check(uint(await take(4)) === crc)
    if (name === 'IDAT' && count) data = true
    if (name === 'IEND') {
      check(!count && data && offset === blob.size)
      break
    }
  }
  return readImage(new File([blob], 'image.png', { type: 'image/png' }), signal)
}

export async function decodeProject(file: File, signal?: AbortSignal): Promise<Project> {
  signal?.throwIfAborted()
  check(file.size >= headerSize && file.size <= headerSize + maxJSON + 2 * maxPNG)
  const header = new DataView(await file.slice(0, headerSize).arrayBuffer())
  signal?.throwIfAborted()
  if (!magic.every((byte, i) => byte === header.getUint8(i))) throw new Error('Choose a Shotloom project file.')
  if (header.getUint32(8, true) !== 1) throw new Error('Unsupported project version. Try a newer Shotloom editor.')
  const length = header.getUint32(12, true)
  const sourceSize = header.getUint32(16, true), photoSize = header.getUint32(20, true)
  const start = headerSize + length, end = start + sourceSize
  check(length > 0 && length <= maxJSON && sourceSize > 0 && sourceSize <= maxPNG && photoSize <= maxPNG)
  check(end + photoSize === file.size)
  const json = new Uint8Array(await file.slice(headerSize, start).arrayBuffer())
  signal?.throwIfAborted()
  check(checksum(json) === header.getUint32(24, true))
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)) }
  catch { throw new Error('This project contains unreadable settings.') }
  const source = await raster(file.slice(start, end), signal)
  let photo: HTMLCanvasElement | undefined
  try {
    const data = metadata(raw, source, true)
    check((data.style.background === 'image') === (photoSize > 0))
    if (photoSize) data.style.photo = photo = await raster(file.slice(end), signal)
    signal?.throwIfAborted()
    return { ...data, source }
  } catch (error) {
    source.width = source.height = 0
    if (photo) photo.width = photo.height = 0
    throw error
  }
}

export function downloadProject(blob: Blob, title: string): void {
  downloadAs(blob, title.trim().replace(/(\.shotloom)+$/i, ''), 'shotloom')
}
