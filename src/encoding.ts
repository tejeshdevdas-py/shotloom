import { encodeCanvas, renderExport, type Format } from './files.ts'
import { layout, type Project } from './model.ts'

export interface Settings {
  project: Project
  format: Format
  scale: number
  quality: number
}

// Projects and the four components that determine their pixels are immutable.
// Changing a title alone should not repeat a render or an encode.
type Pixels = Pick<Project, 'source' | 'crop' | 'style' | 'marks'>
export function samePixels(a: Pixels, b: Pixels) {
  return a.source === b.source && a.crop === b.crop && a.style === b.style && a.marks === b.marks
}

function dimensions({ project, scale }: Settings) {
  const { width, height } = layout(project)
  return Math.round(width * scale) + 'x' + Math.round(height * scale)
}

function cacheKey(settings: Settings) {
  const { format, quality } = settings
  return dimensions(settings) + '/' + format + '/' + (format === 'png' ? 0 : quality)
}

/**
 * One encoder per export dialog. Browsers can't cancel a running toBlob, so
 * serialize requests and discard obsolete settings before rendering them.
 * A quality-only adjustment can reuse the same flattened raster.
 */
export class ExportEncoder {
  private tail = Promise.resolve()
  private pixels?: Pixels
  private readonly results = new Map<string, Blob>()
  private raster?: { size: string, white: boolean, canvas: HTMLCanvasElement }
  private revision = 0

  invalidate() {
    this.revision++
  }

  private release() {
    if (!this.raster) return
    this.raster.canvas.width = this.raster.canvas.height = 0
    this.raster = undefined
  }

  close() {
    this.invalidate()
    this.release()
  }

  // Called on every project edit, even while the dialog is closed. Retain
  // encoded bytes only while they belong to the current artwork.
  sync(project: Project) {
    if (!this.pixels || samePixels(this.pixels, project)) return
    this.close()
    this.results.clear()
    this.pixels = undefined
  }

  cached(settings: Settings) {
    this.sync(settings.project)
    if (!this.pixels) {
      const { source, style, marks, crop } = settings.project
      this.pixels = { source, style, marks, crop }
    }
    const key = cacheKey(settings)
    const blob = this.results.get(key)
    if (blob) {
      this.results.delete(key)
      this.results.set(key, blob)
    }
    return blob
  }

  private remember(key: string, blob: Blob) {
    const budget = 8_000_000
    if (blob.size > budget) return
    let bytes = blob.size
    for (const result of this.results.values()) bytes += result.size
    for (const [oldKey, old] of this.results) {
      if (this.results.size < 4 && bytes <= budget) break
      bytes -= old.size
      this.results.delete(oldKey)
    }
    this.results.set(key, blob)
  }

  encode(settings: Settings): Promise<Blob> {
    const hit = this.cached(settings)
    if (hit) return Promise.resolve(hit)
    const { project, format, scale, quality } = settings
    const revision = this.revision
    const result = this.tail.then(async () => {
      if (revision !== this.revision) throw new DOMException('Export canceled', 'AbortError')
      const cached = this.cached(settings)
      if (cached) return cached
      const white = format === 'jpeg'
      const size = dimensions(settings)
      const last = this.raster
      if (!last || last.size !== size || last.white !== white) {
        this.release()
        this.raster = { size, white, canvas: renderExport(project, scale, white) }
      }
      const { canvas } = this.raster!
      const bytes = encodeCanvas(canvas, format, quality)
      // Keep at most 16 MB of pixels for interactive quality changes. For
      // larger exports release the pixels as soon as toBlob takes its snapshot.
      if (canvas.width * canvas.height > 4_000_000) this.release()
      const blob = await bytes
      if (revision !== this.revision) throw new DOMException('Export canceled', 'AbortError')
      this.remember(cacheKey(settings), blob)
      return blob
    })
    this.tail = result.then(() => {}, () => {})
    return result
  }
}
