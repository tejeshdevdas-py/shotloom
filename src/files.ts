import { canRender, layout, type Project } from './model.ts'
import { paint } from './render.ts'
import { drawMark, translate } from './marks.ts'

// Check the bytes, since both file extensions and clipboard MIME types can be wrong.
async function rasterType(file: File): Promise<string> {
  const header = new Uint8Array(await file.slice(0, 256).arrayBuffer())
  const text = String.fromCharCode(...header)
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

export async function readImage(file: File): Promise<HTMLCanvasElement> {
  const type = await rasterType(file)
  const url = URL.createObjectURL(file.slice(0, file.size, type))
  const image = new Image()
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('Could not open this image. Try saving it as PNG or JPEG.'))
      image.src = url
    })
    // Natural dimensions include the browser's EXIF orientation correction.
    const { naturalWidth: width, naturalHeight: height } = image
    if (!width || !height || !canRender(width, height)) {
      throw new Error('Use an image up to 32 megapixels and 16,384 pixels per side.')
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not create the canvas. Try a smaller image.')
    // Canvas takes the default frame of an animated source, freezing it for edits.
    ctx.drawImage(image, 0, 0, width, height)
    return canvas
  } finally {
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

export async function exportImage(project: Project, format: 'png' | 'jpeg' | 'webp', scale: number): Promise<Blob> {
  const { width, height } = layout(project)
  const w = Math.round(width * scale), h = Math.round(height * scale)
  if (w < 1 || h < 1 || !canRender(w, h)) {
    throw new Error('Choose a smaller scale or crop the image to stay within 32 megapixels and 16,384 pixels per side.')
  }
  const canvas = document.createElement('canvas')
  const type = 'image/' + format
  const flattened = flattenPrivatePixels(project)
  try {
    paint(canvas, flattened, scale, format === 'jpeg')
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.95))
    if (!blob) throw new Error('Could not encode this image. Try a smaller export scale.')
    // An unsupported canvas encoder silently falls back to PNG.
    if (blob.type !== type) throw new Error('This browser cannot export that format. Choose PNG instead.')
    return blob
  } finally {
    canvas.width = canvas.height = 0
    if (flattened !== project) flattened.source.width = flattened.source.height = 0
  }
}

export function download(blob: Blob, title: string): void {
  const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png'
  let name = title.trim()
    .replace(/\.(png|jpe?g|webp|gif|avif|bmp)$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .slice(0, 80).replace(/[. ]+$/g, '') || 'Shotloom'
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
