import type { Box, Point, Mark } from './marks.ts'
import { handles } from './geometry.ts'
import { clamp, layout, type Project } from './model.ts'
import { Preview } from './preview.ts'
import { $, button, toast } from './ui.ts'

export class View {
  private factor: number | null = null
  private offset = { x: 0, y: 0 }
  private fit = 1
  private pending = false
  private preview = new Preview()
  private center = {x:0,y:0}
  private frame?: DOMRect
  private compact = matchMedia('(max-width:760px), (max-width:1024px) and (orientation:portrait), (max-height:520px)')
  private overlayKey = ''
  private lastMark?: Mark
  private art = $<HTMLCanvasElement>('art')
  private overlay = $<HTMLCanvasElement>('overlay')
  private viewport = $('viewport')
  private paper = $('paper')
  project: Project
  selection?: Box
  selectedMark?: Mark
  cropping = false
  canZoom = () => true

  constructor(project: Project) {
    this.project = project
    $('fit').onclick = () => this.reset()
    $('zoom').onclick = () => this.zoom(1)
    $('plus').onclick = () => this.zoom(this.scale * 1.25)
    $('minus').onclick = () => this.zoom(this.scale / 1.25)
    this.viewport.addEventListener('wheel', e => {
      e.preventDefault()
      if (!this.canZoom()) return
      const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.viewport.clientHeight : 1
      const delta = e.deltaY * units * (e.ctrlKey ? .009 : .002)
      this.zoom(this.scale * Math.exp(-clamp(delta,-.32,.32)), {x:e.clientX,y:e.clientY})
    }, { passive: false })
    new ResizeObserver(() => this.schedule()).observe(this.viewport)
    window.addEventListener('resize', () => this.schedule())
  }

  get scale() { return this.factor ?? this.fit }
  get pan() { return { ...this.offset } }

  reset() {
    this.factor = null
    this.offset = {x:0,y:0}
    this.schedule()
  }

  zoom(target: number, anchor = this.center, dest = anchor) {
    const next = clamp(target, Math.min(this.fit * .3, .1), Math.max(8, this.fit * 2))
    const ratio = next / this.scale
    this.factor = next
    this.move(
      (this.offset.x + this.center.x - anchor.x) * ratio + dest.x - this.center.x,
      (this.offset.y + this.center.y - anchor.y) * ratio + dest.y - this.center.y,
    )
  }

  move(x: number, y: number) {
    this.offset = {x, y}
    this.schedule()
  }

  point(e: PointerEvent | MouseEvent): Point {
    const box = this.frame ??= this.art.getBoundingClientRect()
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
    const rect = this.viewport.getBoundingClientRect()
    const {width:w, height:h} = rect
    const compact = this.compact.matches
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
    const cx = (w + left - right) / 2, cy = h / 2 - (compact ? 8 : 10)
    this.center = {x:rect.left+cx,y:rect.top+cy}
    const px = cx - rw/2 + this.offset.x, py = cy - rh/2 + this.offset.y
    if (this.frame?.width !== rw) this.paper.style.width = rw + 'px'
    if (this.frame?.height !== rh) this.paper.style.height = rh + 'px'
    const translate = 'translate(' + px + 'px,' + py + 'px)'
    if (this.paper.style.transform !== translate) this.paper.style.transform = translate
    this.frame = new DOMRect(rect.left+px,rect.top+py,rw,rh)
    this.paper.classList.toggle('transparent',this.project.style.background === 'transparent')
    const size = width + ' × ' + height + ' px'
    const label = Math.max(1,Math.round(scale*100)) + '%'
    if ($('dimensions').textContent !== size) $('dimensions').textContent = size
    if ($('zoom').textContent !== label) $('zoom').textContent = label
    const min = scale <= Math.min(this.fit * .3, .1), max = scale >= Math.max(8, this.fit * 2)
    if (button('minus').disabled !== min) button('minus').disabled = min
    if (button('plus').disabled !== max) button('plus').disabled = max
    const previewScale = Math.min(scale * devicePixelRatio, 8192 / Math.max(width,height),
      Math.sqrt(5000000 / (width * height)))
    this.preview.draw(this.art, this.project, previewScale)
    this.drawOverlay()
  }

  private drawOverlay() {
    const box = this.selection
    if (!box) {
      if (!this.overlay.hidden) {
        this.overlay.hidden = true
        this.overlay.width = this.overlay.height = 0
      }
      this.overlayKey = ''
      this.lastMark = undefined
      return
    }
    const { x, y, width, height } = layout(this.project)
    const key = [this.art.width,this.art.height,this.scale,width,height,x,y,this.project.crop.x,
      this.project.crop.y,box.x,box.y,box.w,box.h,this.cropping].join('/')
    if (this.overlayKey === key && this.lastMark === this.selectedMark) return
    this.lastMark = this.selectedMark
    this.overlayKey = key
    this.overlay.hidden = false
    if (this.overlay.width !== this.art.width) this.overlay.width = this.art.width
    if (this.overlay.height !== this.art.height) this.overlay.height = this.art.height
    const c = this.overlay.getContext('2d')!
    c.resetTransform()
    c.clearRect(0,0,this.overlay.width,this.overlay.height)
    c.setLineDash([])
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
      if (Math.min(bw,bh) > pixel*55) {
        c.strokeStyle = '#ffffff8a'
        c.lineWidth = pixel
        c.beginPath()
        for (const f of [1/3,2/3]) {
          c.moveTo(bx+bw*f,by)
          c.lineTo(bx+bw*f,by+bh)
          c.moveTo(bx,by+bh*f)
          c.lineTo(bx+bw,by+bh*f)
        }
        c.stroke()
      }
      c.font = '550 ' + pixel*12 + 'px "Inter Variable", sans-serif'
      const label = box.w+' × '+box.h+' px'
      const size = c.measureText(label).width+18*pixel
      const left = clamp(bx+bw/2-size/2,0,Math.max(0,width-size))
      const top = clamp(by < 34*pixel ? by+bh+6*pixel : by-32*pixel,0,height-26*pixel)
      c.fillStyle = '#151619ed'
      c.beginPath()
      c.roundRect(left,top,size,pixel*25,pixel*6)
      c.fill()
      c.fillStyle = 'white'
      c.fillText(label,left+9*pixel,top+17*pixel)
    }
    const grips = this.selectedMark ? handles(this.selectedMark,this.scale) : []
    if (this.selectedMark?.kind !== 'arrow') {
      c.lineWidth = pixel * 2.5
      c.strokeStyle = '#ffffffbe'
      c.strokeRect(bx,by,bw,bh)
      c.lineWidth = 1.5 * pixel
      c.strokeStyle = '#2862ea'
      if (this.cropping) c.setLineDash([pixel*5,pixel*3])
      c.strokeRect(bx,by,bw,bh)
    }
    c.setLineDash([])
    c.fillStyle = 'white'
    c.strokeStyle = '#2862ea'
    c.lineWidth = pixel*1.5
    for (const grip of grips) {
      c.beginPath()
      c.arc(x + grip.x - this.project.crop.x, y + grip.y - this.project.crop.y, pixel*4,0,Math.PI*2)
      c.fill()
      c.stroke()
    }
  }
}
