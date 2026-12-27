import { encodeCanvas, renderExport, type Format } from './files.ts'
import type { Project } from './model.ts'

export interface Settings {
  project: Project
  format: Format
  scale: number
  quality: number
}

/**
 * One encoder per export dialog. Browsers can't cancel a running toBlob, so
 * serialize requests and discard obsolete settings before rendering them.
 * A quality-only adjustment can reuse the same flattened raster.
 */
export class ExportEncoder {
  private tail = Promise.resolve()
  private raster?: { project: Project, scale: number, white: boolean, canvas: HTMLCanvasElement }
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

  encode({ project, format, scale, quality }: Settings): Promise<Blob> {
    const revision = this.revision
    const result = this.tail.then(() => {
      if (revision !== this.revision) throw new DOMException('Export canceled', 'AbortError')
      const white = format === 'jpeg'
      const last = this.raster
      if (!last || last.project !== project || last.scale !== scale || last.white !== white) {
        this.release()
        this.raster = { project, scale, white, canvas: renderExport(project, scale, white) }
      }
      const { canvas } = this.raster!
      const bytes = encodeCanvas(canvas, format, quality)
      // Keep at most 16 MB of pixels for interactive quality changes. For
      // larger exports release the pixels as soon as toBlob takes its snapshot.
      if (canvas.width * canvas.height > 4_000_000) this.release()
      return bytes
    })
    this.tail = result.then(() => {}, () => {})
    return result
  }
}
