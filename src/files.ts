import { canRender, layout, type Project } from './model.ts'
import { paint } from './render.ts'
import { drawMark, translate } from './marks.ts'

export type Format = 'png' | 'jpeg' | 'webp'

const oversized = 'Use an image up to 32 megapixels and 16,384 pixels per side.'

// Reject obviously oversized rasters before allocating a decoder. The dimensions
// reported by the browser remain authoritative, including for rotated images.
function checkHeaderSize(type: string, header: Uint8Array, text: string) {
  const view = new DataView(header.buffer)
  let w = 0, h = 0
  if (type === 'image/png' && header.length >= 24 && text.slice(12, 16) === 'IHDR') {
    w = view.getUint32(16)
    h = view.getUint32(20)
  } else if (type === 'image/gif' && header.length >= 10) {
    w = view.getUint16(6, true)
    h = view.getUint16(8, true)
  } else if (type === 'image/bmp' && header.length >= 26 && view.getUint32(14, true) >= 40) {
    w = view.getInt32(18, true)
    h = Math.abs(view.getInt32(22, true))
  } else if (type === 'image/webp' && header.length >= 30 && text.slice(12, 16) === 'VP8X') {
    w = 1 + (view.getUint32(24, true) & 0xffffff)
    h = 1 + (view.getUint32(26, true) >>> 8)
  } else if (type === 'image/jpeg') {
    // Skip APP and quantization segments when a frame header fits in the prefix.
    for (let i = 2; i + 9 <= header.length && header[i] === 255;) {
      const marker = header[i + 1]
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        h = view.getUint16(i + 5)
        w = view.getUint16(i + 7)
        break
      }
      if (marker === 0xda || marker === 0xd9) break
      i += 2 + view.getUint16(i + 2)
    }
  }
  if (w && h && !canRender(w, h)) throw new Error(oversized)
}

// Check the bytes, since both file extensions and clipboard MIME types can be wrong.
function rasterType(header: Uint8Array, text: string): string {
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (text.startsWith('GIF87a') || text.startsWith('GIF89a')) return 'image/gif'
  if (text.startsWith('BM')) return 'image/bmp'
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'image/webp'
  if (text.slice(4, 8) === 'ftyp') {
    // AVIF may appear as the major brand or in the compatible brands list.
    const end = Math.min(header.length, new DataView(header.buffer).getUint32(0))
    for (let i = 8; i + 4 <= end; i += 4) {
      if (i !== 12 && /^avi[fs]$/.test(text.slice(i, i + 4))) return 'image/avif'
    }
  }
  throw new Error('Choose a PNG, JPEG, WebP, GIF, AVIF or BMP image.')
}

export async function readImage(file: File, signal?: AbortSignal): Promise<HTMLCanvasElement> {
  signal?.throwIfAborted()
  if (!file.size) throw new Error('This file is empty. Choose another image.')
  const header = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  signal?.throwIfAborted()
  const text = String.fromCharCode(...header)
  const type = rasterType(header, text)
  checkHeaderSize(type, header, text)
  const url = URL.createObjectURL(file.slice(0, file.size, type))
  const image = new Image()
  let cancel: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not open this image. Try saving it as PNG or JPEG.'))
      if (signal) {
        cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
      }
      image.src = url
    })
    signal?.throwIfAborted()
    // Natural dimensions include the browser's EXIF orientation correction.
    const { naturalWidth: width, naturalHeight: height } = image
    if (!canRender(width, height)) throw new Error(oversized)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not create the canvas. Try a smaller image.')
    // Canvas takes the default frame of an animated source, freezing it for edits.
    ctx.drawImage(image, 0, 0, width, height)
    return canvas
  } finally {
    image.onload = image.onerror = null
    if (cancel) signal?.removeEventListener('abort', cancel)
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
  }
}

// Resampling can mix pixels outside a crop or under an opaque shape into its
// neighbors. Remove them at source resolution before shadows and interpolation.
function flattenPrivatePixels(project: Project): Project {
  const { source, crop: { x, y, w, h }, marks } = project
  const cropped = w !== source.width || h !== source.height
  if (!cropped && !marks.some(m => m.kind === 'redact')) return project
  const safe = document.createElement('canvas')
  safe.width = w
  safe.height = h
  const context = safe.getContext('2d')
  if (!context) throw new Error('Could not prepare this image. Try a smaller crop.')
  context.imageSmoothingEnabled = false
  context.drawImage(source, -x, -y)
  const localMarks = cropped ? marks.map(m => translate(m, -x, -y)) : marks
  for (const mark of localMarks) if (mark.kind === 'redact') drawMark(context,mark)
  // Keep the ordered vector annotations as well, so earlier marks stay covered.
  return { ...project, source:safe, crop:{x:0,y:0,w,h}, marks:localMarks }
}

export function renderExport(project: Project, scale: number, whiteMatte: boolean): HTMLCanvasElement {
  const { width, height } = layout(project)
  const w = Math.round(width * scale), h = Math.round(height * scale)
  if (!canRender(w, h)) {
    throw new Error('Choose a smaller scale or crop the image to stay within 32 megapixels and 16,384 pixels per side.')
  }
  const canvas = document.createElement('canvas')
  const flattened = flattenPrivatePixels(project)
  try {
    paint(canvas, flattened, scale, whiteMatte)
    return canvas
  } catch (error) {
    canvas.width = canvas.height = 0
    throw error
  } finally {
    if (flattened !== project) flattened.source.width = flattened.source.height = 0
  }
}

export async function encodeCanvas(canvas: HTMLCanvasElement, format: Format, quality: number): Promise<Blob> {
  const type = 'image/' + format
  const label = format === 'webp' ? 'WebP' : format.toUpperCase()
  const encoded = await new Promise<Blob | null>((resolve, reject) => {
    try {
      canvas.toBlob(resolve, type, format === 'png' ? undefined : quality)
    } catch (error) {
      reject(new Error(error instanceof DOMException && error.name === 'SecurityError'
        ? 'The browser blocked this image. Reopen it from a local file.'
        : `Could not start the ${label} encoder. Try a smaller scale.`))
    }
  })
  if (!encoded?.size) throw new Error(`Could not encode ${label}. Try a smaller export scale.`)
  // An unsupported canvas encoder silently falls back to PNG.
  if (encoded.type !== type) throw new Error(`This browser cannot export ${label}. Choose PNG instead.`)
  return encoded
}

export async function exportImage(project: Project, format: Format, scale: number, quality = .95): Promise<Blob> {
  const canvas = renderExport(project, scale, format === 'jpeg')
  try {
    // toBlob snapshots the pixels synchronously, before its callback runs.
    return encodeCanvas(canvas, format, quality)
  } finally {
    canvas.width = canvas.height = 0
  }
}

export function download(blob: Blob, title: string): void {
  const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png'
  downloadAs(blob, title.trim().replace(/\.(png|jpe?g|webp|gif|avif|bmp|shotloom)$/i, ''), extension)
}

export function downloadAs(blob: Blob, title: string, extension: 'png'|'jpg'|'webp'|'shotloom'): void {
  let name = title
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .slice(0, 80).replace(/[\ud800-\udbff]$/, '').replace(/^[. ]+|[. ]+$/g, '') || 'Shotloom'
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = '_' + name
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  try {
    link.download = name + '.' + extension
    link.href = url
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    // Allow time for the browser to start reading the download.
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

export async function copyImage(project: Project): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard access is unavailable here. Download a PNG or open the editor on localhost or HTTPS.')
  }
  // Pass the promise directly so write() runs during the click, even on Safari.
  const png = exportImage(project, 'png', 1)
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
  } catch {
    await png // Keep rendering errors distinct from clipboard permission errors.
    throw new Error('Could not copy. Allow clipboard access in your browser or download a PNG.')
  }
}
