import type { Box, Point } from './marks.ts'
import { clamp, layout, type Project } from './model.ts'
import { paint } from './render.ts'
import { $, button, toast } from './ui.ts'

export class View {
  private factor: number | null = null
  private offset = { x: 0, y: 0 }
  private fit = 1
  private pending = false
  private rendered?: Project
  private art = $<HTMLCanvasElement>('art')
  private overlay = $<HTMLCanvasElement>('overlay')
  private viewport = $('viewport')
  private paper = $('paper')
  project: Project
  selection?: Box
  cropping = false

  constructor(project: Project) {
    this.project = project
    $('fit').onclick = () => this.reset()
    $('zoom').onclick = () => this.zoom(1)
    $('plus').onclick = () => this.zoom(this.scale * 1.25)
    $('minus').onclick = () => this.zoom(this.scale / 1.25)
    this.viewport.addEventListener('wheel', e => {
      e.preventDefault()
      this.zoom(this.scale * Math.exp(-clamp(e.deltaY * .002, -.32, .32)))
    }, { passive: false })
    new ResizeObserver(() => this.schedule()).observe(this.viewport)
  }

  get scale() { return this.factor ?? this.fit }
  get pan() { return { ...this.offset } }

  reset() {
    this.factor = null
    this.offset = {x:0,y:0}
    this.schedule()
  }

  zoom(target: number) {
    const next = clamp(target, Math.min(this.fit * .3, .1), Math.max(5, this.fit * 2))
    const ratio = next / this.scale
    this.factor = next
    this.move(this.offset.x * ratio, this.offset.y * ratio)
  }

  move(x: number, y: number) {
    this.offset = {x, y}
    this.schedule()
  }

  point(e: PointerEvent | MouseEvent): Point {
    const box = this.art.getBoundingClientRect()
    const { width, height, x, y } = layout(this.project)
    const crop = this.project.crop
    return {
      x: (e.clientX - box.left) * width / box.width - x + crop.x,
      y: (e.clientY - box.top) * height / box.height - y + crop.y,
    }
  }

  schedule() {
    if (this.pending) return
    this.pending = true
    requestAnimationFrame(() => {
      this.pending = false
      try { this.draw() } catch {
        toast('Unable to preview this image. Try a smaller size.')
      }
    })
  }

  private draw() {
    const { width, height } = layout(this.project)
    const w = this.viewport.clientWidth, h = this.viewport.clientHeight
    const compact = matchMedia('(max-width:760px), (max-width:1024px) and (orientation:portrait), (max-height:520px)').matches
    const left = compact ? 15 : w > 670 ? 108 : 78
    const right = compact ? 15 : w > 670 ? 54 : 26
    const vertical = compact ? 120 : h > 515 ? 171 : 132
    this.fit = Math.max(.001, Math.min((w - left - right) / width, (h - vertical) / height, 2))
    const scale = this.scale
    const rw = width * scale, rh = height * scale
    const limitX = Math.max(0, (rw - w + left + right) / 2)
    const limitY = Math.max(0, (rh - h + vertical) / 2)
    this.offset.x = clamp(this.offset.x, -limitX, limitX)
    this.offset.y = clamp(this.offset.y, -limitY, limitY)
    this.paper.style.width = rw + 'px'
    this.paper.style.height = rh + 'px'
    this.paper.style.left = (w + left - right - rw) / 2 + this.offset.x + 'px'
    this.paper.style.top = (h - rh) / 2 + this.offset.y - (compact ? 8 : 10) + 'px'
    this.paper.classList.toggle('transparent',this.project.style.background === 'transparent')
    $('dimensions').textContent = width + ' × ' + height + ' px'
    $('zoom').textContent = Math.max(1,Math.round(scale*100)) + '%'
    button('minus').disabled = scale <= Math.min(this.fit * .3, .1)
    button('plus').disabled = scale >= Math.max(5, this.fit * 2)
    const previewScale = Math.min(scale * devicePixelRatio, 8192 / Math.max(width,height),
      Math.sqrt(5000000 / (width * height)))
    if (this.rendered !== this.project || this.art.width !== Math.max(1, Math.round(width * previewScale))
      || this.art.height !== Math.max(1, Math.round(height * previewScale))) {
      paint(this.art, this.project, previewScale)
      this.rendered = this.project
    }
    this.drawOverlay()
  }

  private drawOverlay() {
    const box = this.selection
    this.overlay.hidden = !box
    if (!box) return
    this.overlay.width = this.art.width
    this.overlay.height = this.art.height
    const { x, y, width, height } = layout(this.project)
    const c = this.overlay.getContext('2d')!
    const pixel = 1 / this.scale
    c.scale(this.overlay.width / width, this.overlay.height / height)
    const pad = this.cropping ? 0 : pixel * 4
    const bx = box.x - this.project.crop.x + x - pad
    const by = box.y - this.project.crop.y + y - pad
    const bw = box.w + 2 * pad, bh = box.h + 2 * pad
    if (this.cropping) {
      c.fillStyle = '#0c102389'
      c.beginPath()
      c.rect(0,0,width,height)
      c.rect(bx,by,bw,bh)
      c.fill('evenodd')
    }
    c.lineWidth = pixel * 2.5
    c.strokeStyle = '#ffffffbe'
    c.strokeRect(bx,by,bw,bh)
    c.lineWidth = 1.5 * pixel
    c.strokeStyle = '#2862ea'
    c.setLineDash([pixel*5,pixel*3])
    c.strokeRect(bx,by,bw,bh)
  }
}
