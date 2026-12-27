import { bounds, drawMark, type Box, type Mark } from './marks.ts'
import { layout, type Project } from './model.ts'
import { paint } from './render.ts'

// Chosen from the shadow sweep in bench/shadows.mjs. Export uses the larger mask.
export const previewShadow = { edge:480, padding:.15 }

const extents = new WeakMap<Mark,Box>()
function extent(mark:Mark):Box {
  const cached = extents.get(mark)
  if (cached) return cached
  const b = bounds(mark)
  // Include overhanging glyphs, accents, and font fallbacks.
  const pad = mark.kind === 'text' ? mark.size : 0
  const box = {x:b.x-pad,y:b.y-pad,w:b.w+2*pad,h:b.h+2*pad}
  extents.set(mark,box)
  return box
}

function damage(before:Mark[], after:Mark[], margin:number): Box | undefined {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  function include(mark?:Mark) {
    if (!mark) return
    const {x,y,w,h} = extent(mark)
    left = Math.min(left,x)
    top = Math.min(top,y)
    right = Math.max(right,x+w)
    bottom = Math.max(bottom,y+h)
  }
  for (let i=0;i<Math.max(before.length,after.length);i++) {
    if (before[i] === after[i]) continue
    include(before[i])
    include(after[i])
  }
  if (!Number.isFinite(left)) return
  // Don't clip an antialiased path halfway through. Clear every overlapping
  // layer completely, including its fringe, and repaint in document order.
  const pending = new Set(after)
  let grew = true, remaining = Math.max(128,after.length*5)
  while (grew) {
    grew = false
    for (const mark of pending) {
      // Dense chains of overlapping strokes are cheaper to repaint as a group.
      if (--remaining < 0) {
        for (const other of pending) include(other)
        pending.clear()
        break
      }
      const box = extent(mark)
      if (box.x+box.w < left-margin || box.y+box.h < top-margin ||
        box.x > right+margin || box.y > bottom+margin) continue
      pending.delete(mark)
      include(mark)
      grew = true
    }
  }
  return {x:left,y:top,w:right-left,h:bottom-top}
}

/** Retain one unmarked background only while annotations are present. */
export class Preview {
  private previous?: Project
  private base?: HTMLCanvasElement

  draw(canvas:HTMLCanvasElement, p:Project, scale:number) {
    const old = this.previous
    const {width,height,x,y,bar} = layout(p)
    const w = Math.max(1,Math.round(width*scale))
    const h = Math.max(1,Math.round(height*scale))
    const compatible = old && old.source === p.source && old.crop === p.crop && old.style === p.style
      && canvas.width === w && canvas.height === h
    if (compatible && p.marks === old.marks) return
    const same = compatible && (this.base !== undefined || !old.marks.length)
    const dirty = same ? damage(old.marks,p.marks,8/scale) : {x:p.crop.x-x,y:p.crop.y-y,w:width,h:height}
    if (!dirty) return

    // Let the renderer combine antialiasing and the rounded clip itself if
    // ink crosses a frame edge. Otherwise the cached base is independent.
    const crosses = p.marks.some(mark => {
      const box = extent(mark), r = p.style.radius+1/scale
      return box.x<p.crop.x+r || box.y<p.crop.y+r ||
        box.x+box.w>p.crop.x+p.crop.w-r || box.y+box.h>p.crop.y+p.crop.h-r
    })
    if (crosses || (!p.marks.length && !same)) {
      this.release()
      paint(canvas,p,scale,false,previewShadow)
      this.previous = p
      return
    }

    // The first mark can reuse the pixels already on screen. On layout changes
    // regenerate the base once, never once per pointer event.
    if (!this.base) {
      this.base = document.createElement('canvas')
      const readback = canvas.getContext('2d')?.getContextAttributes?.().willReadFrequently
      if (readback) this.base.getContext('2d',{willReadFrequently:true})
    }
    if (!same) {
      paint(this.base,{...p,marks:[]},scale,false,previewShadow)
      if (canvas.width !== w) canvas.width = w
      if (canvas.height !== h) canvas.height = h
    } else if (!old.marks.length) {
      this.base.width = w
      this.base.height = h
      this.base.getContext('2d')!.drawImage(canvas,0,0)
    }
    const ctx = canvas.getContext('2d')!
    const sx = w/width, sy = h/height, dx = x-p.crop.x, dy = y-p.crop.y
    const l = Math.max(0,Math.floor((dirty.x+dx)*sx)-3)
    const t = Math.max(0,Math.floor((dirty.y+dy)*sy)-3)
    const r = Math.min(w,Math.ceil((dirty.x+dirty.w+dx)*sx)+3)
    const b = Math.min(h,Math.ceil((dirty.y+dirty.h+dy)*sy)+3)
    if (r>l && b>t) {
      ctx.save()
      try {
        ctx.clearRect(l,t,r-l,b-t)
        ctx.drawImage(this.base,l,t,r-l,b-t,l,t,r-l,b-t)
        ctx.scale(sx,sy)
        const frame = new Path2D()
        frame.roundRect(x,y-bar,p.crop.w,p.crop.h+bar,p.style.radius)
        ctx.clip(frame)
        const crop = new Path2D()
        crop.rect(x,y,p.crop.w,p.crop.h)
        ctx.clip(crop)
        ctx.translate(dx,dy)
        for (const mark of p.marks) {
          const box = extent(mark)
          if ((box.x+box.w+dx)*sx<l-2 || (box.y+box.h+dy)*sy<t-2 ||
            (box.x+dx)*sx>r+2 || (box.y+dy)*sy>b+2) continue
          drawMark(ctx,mark)
        }
      } finally { ctx.restore() }
    }
    if (!p.marks.length) this.release()
    this.previous = p
  }

  private release() {
    if (this.base) this.base.width = this.base.height = 0
    this.base = undefined
  }
}
