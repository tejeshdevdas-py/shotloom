import type { Box, Mark } from './marks.ts'

export type Source = HTMLCanvasElement | HTMLImageElement

export interface Style {
  background: 'gradient' | 'solid' | 'image' | 'transparent'
  wallpaper: number
  color: string
  photo?: Source
  frame: 'none' | 'light' | 'dark' | 'glass'
  address: string
  ratio: number
  padding: number
  radius: number
  shadow: number
}

export interface Project {
  title: string
  source: Source
  style: Style
  crop: Box
  marks: Mark[]
}

export function defaults(width: number, height: number, sample = false): Style {
  const unit = Math.min(width, height * 1.6)
  return {
    background: 'gradient', wallpaper: 0, color: '#f8dfcd', ratio: 0,
    frame: sample ? 'light' : 'none', address: sample ? 'alto.travel' : '',
    padding: Math.round(unit / 8), radius: Math.round(unit / 60), shadow: 45,
  }
}

export function project(source: Source, title: string, sample = false): Project {
  const { width: w, height: h } = source
  return { title, source, style: defaults(w,h,sample), crop: { x: 0, y: 0, w, h }, marks: [] }
}

export function layout({ style, crop }: Pick<Project,'style'|'crop'>) {
  const { padding, ratio, frame } = style
  const bar = frame === 'none' ? 0 : Math.round(crop.w * .052)
  const fullW = crop.w + padding * 2
  const fullH = crop.h + padding * 2 + bar
  const width = ratio ? Math.max(fullW, Math.ceil(fullH * ratio)) : fullW
  const height = ratio ? Math.max(fullH, Math.ceil(fullW / ratio)) : fullH
  const x = Math.floor((width - crop.w) / 2)
  const y = Math.floor((height - crop.h + bar) / 2)
  return { width, height, x, y, bar }
}

export function canRender(width: number, height: number) {
  return width >= 1 && height >= 1 && Math.max(width,height) <= 16384 && width * height <= 32000000
}

export function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value))
}

/** History holds immutable projects, sharing source pixels between editing steps. */
export class History {
  state: Project
  past: Project[] = []
  future: Project[] = []

  constructor(initial: Project) {
    this.state = initial
  }
  record(next: Project) {
    if (this.state === next) return
    this.past.push(this.state)
    if (this.past.length > 75) this.past.shift()
    // Bitmap imports cost much more than parameter changes. Cap the total of
    // distinct retained images at 64 MP, sharing each one across all edits.
    if (this.state.source !== next.source || this.state.style.photo !== next.style.photo) {
      const seen = new Set<Source>()
      let pixels = 0
      for (let i = this.past.length; i >= 0; i--) {
        const snapshot = this.past[i] ?? next
        for (const image of [snapshot.source, snapshot.style.photo]) {
          if (!image || seen.has(image)) continue
          pixels += image.width * image.height
          seen.add(image)
        }
        if (pixels > 64_000_000) {
          this.past.splice(0, i+1)
          break
        }
      }
    }
    this.future = []
    this.state = next
  }
  undo() {
    const prev = this.past.pop()
    if (prev) {
      this.future.push(this.state)
      this.state = prev
    }
  }
  redo() {
    const next = this.future.pop()
    if (next) {
      this.past.push(this.state)
      this.state = next
    }
  }
  /** Zero is the oldest retained state. Revisiting a step preserves redo. */
  go(index: number) {
    if (!Number.isInteger(index) || index < 0 || index > this.past.length + this.future.length) return
    while (this.past.length > index) this.undo()
    while (this.past.length < index) this.redo()
  }
}
