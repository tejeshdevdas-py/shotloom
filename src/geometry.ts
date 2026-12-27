import { bounds, translate, type Box, type Mark, type Point } from './marks.ts'
import { clamp } from './model.ts'

export function clampTo(p: Point, crop: Box): Point {
  return {x: clamp(p.x, crop.x, crop.x + crop.w), y: clamp(p.y, crop.y, crop.y + crop.h)}
}

export function rectangle(a: Point, b: Point): Box {
  const x = Math.round(Math.min(a.x, b.x)), y = Math.round(Math.min(a.y, b.y))
  return {x, y, w: Math.round(Math.max(a.x, b.x)) - x, h: Math.round(Math.max(a.y, b.y)) - y}
}

/** Clip a constrained drag along its ray so it stays square or at a multiple of 45°. */
export function constrained(a: Point, b: Point, crop: Box, line: boolean): Point {
  const dx = b.x - a.x, dy = b.y - a.y
  const sx = dx < 0 ? -1 : 1, sy = dy < 0 ? -1 : 1
  const ax = Math.abs(dx), ay = Math.abs(dy)
  const threshold = Math.SQRT2 - 1 // tan(22.5°), halfway between two snap directions
  if (line && ay < ax * threshold) return clampTo({x: b.x, y: a.y}, crop)
  if (line && ax < ay * threshold) return clampTo({x: a.x, y: b.y}, crop)
  const side = Math.min(line ? (ax + ay) / 2 : Math.max(ax, ay),
    sx > 0 ? crop.x + crop.w - a.x : a.x - crop.x,
    sy > 0 ? crop.y + crop.h - a.y : a.y - crop.y)
  return {x: a.x + sx * side, y: a.y + sy * side}
}

type Grip = 'nw' | 'ne' | 'se' | 'sw' | 'n' | 's' | 'w' | 'e' | 'start' | 'end'
export type Handle = Point & { grip: Grip, cursor: string }

/** Positions are source pixels. The gap around the selection stays four screen pixels. */
export function handles(mark: Mark, scale: number): Handle[] {
  if (!mark.points.length) return []
  if (mark.kind === 'arrow') return [
    { ...mark.points[0]!, grip:'start', cursor:'crosshair' },
    { ...mark.points[mark.points.length-1]!, grip:'end', cursor:'crosshair' },
  ]
  const { x, y, w, h } = bounds(mark), gap = 4 / scale
  const left = x - gap, right = x + w + gap, top = y - gap, bottom = y + h + gap
  const grips: Handle[] = [
    { x:left, y:top, grip:'nw', cursor:'nwse-resize' },
    { x:right, y:top, grip:'ne', cursor:'nesw-resize' },
    { x:right, y:bottom, grip:'se', cursor:'nwse-resize' },
    { x:left, y:bottom, grip:'sw', cursor:'nesw-resize' },
  ]
  if (mark.kind === 'text' || mark.kind === 'number') return grips
  if (w * scale >= 36 && (mark.kind !== 'pen' || h > mark.size)) {
    grips.push({ x:x+w/2, y:top, grip:'n', cursor:'ns-resize' }, { x:x+w/2, y:bottom, grip:'s', cursor:'ns-resize' })
  }
  if (h * scale >= 36 && (mark.kind !== 'pen' || w > mark.size)) {
    grips.push({ x:left, y:y+h/2, grip:'w', cursor:'ew-resize' }, { x:right, y:y+h/2, grip:'e', cursor:'ew-resize' })
  }
  return grips
}

export function handleAt(mark: Mark, p: Point, scale: number, touch: boolean): Handle | undefined {
  const {x,y,w,h} = bounds(mark)
  const radius = (touch ? 14 : 7) / scale
  const reach = 4/scale + radius
  if (p.x < x-reach || p.x > x+w+reach || p.y < y-reach || p.y > y+h+reach) return
  // Leave the center of tiny selections available for moving, even on touchscreens.
  let distance = Math.min(radius, Math.hypot(p.x - x - w/2, p.y - y - h/2))
  let found: Handle | undefined
  for (const handle of handles(mark,scale)) {
    const d = Math.hypot(handle.x - p.x, handle.y - p.y)
    if (d <= distance) { found = handle; distance = d }
  }
  return found
}

/** Clamp motion without snapping a partially cropped mark on the first drag. */
export function moveWithin(mark: Mark, dx: number, dy: number, crop: Box, axisLock = false): Mark {
  if (axisLock) {
    if (Math.abs(dx) >= Math.abs(dy)) dy = 0
    else dx = 0
  }
  const b = bounds(mark)
  if (mark.kind === 'redact') {
    dx = Math.round(dx)
    dy = Math.round(dy)
  }
  function limit(delta: number, first: number, last: number) {
    return clamp(delta, Math.min(0, first, last), Math.max(0, first, last))
  }
  dx = limit(dx, crop.x - b.x, crop.x + crop.w - b.x - b.w)
  dy = limit(dy, crop.y - b.y, crop.y + crop.h - b.y - b.h)
  return dx || dy ? translate(mark, dx, dy) : mark
}

/** Place a freshly inserted label inside the crop, including its full line height. */
export function placeLabel(mark: Mark, crop: Box): Mark {
  const {x, y, w, h} = bounds(mark)
  const dx = clamp(x, crop.x, Math.max(crop.x, crop.x + crop.w - w)) - x
  const dy = clamp(y, crop.y, Math.max(crop.y, crop.y + crop.h - h)) - y
  return dx || dy ? translate(mark, dx, dy) : mark
}

/** Resize from the original gesture, keeping the opposite side or corner fixed. */
export function resizeMark(mark: Mark, grip: Grip, dx: number, dy: number, crop: Box, shift = false): Mark {
  if (mark.kind === 'redact') {
    dx = Math.round(dx)
    dy = Math.round(dy)
  }
  if (!dx && !dy) return mark
  const a = mark.points[0]!, b = mark.points[mark.points.length - 1]!
  if (grip === 'start' || grip === 'end') {
    const [drag, fixed] = grip === 'start' ? [a, b] : [b, a]
    const target = { x:drag.x + dx, y:drag.y + dy }
    const next = shift ? constrained(fixed,target,crop,true) : clampTo(target,crop)
    if ((next.x === fixed.x && next.y === fixed.y) || (next.x === drag.x && next.y === drag.y)) return mark
    return { ...mark, points:grip === 'start' ? [next,b] : [a,next] }
  }
  const box = bounds(mark)
  const sx = grip.includes('w') ? -1 : grip.includes('e') ? 1 : 0
  const sy = grip.includes('n') ? -1 : grip.includes('s') ? 1 : 0
  const pen = mark.kind === 'pen'
  const dot = pen && box.w === mark.size && box.h === mark.size
  const label = mark.kind === 'number' || mark.kind === 'text'
  // Resize the centerline of a stroke so its thickness stays independent of size.
  const inset = !dot && (pen || mark.kind === 'rect' || mark.kind === 'ellipse') ? mark.size/2 : 0
  const x = box.x + inset, y = box.y + inset, w = box.w - 2*inset, h = box.h - 2*inset
  if (label && (!w || !h)) return mark
  const maxW = sx > 0 ? crop.x + crop.w - x : sx < 0 ? x + w - crop.x : w
  const maxH = sy > 0 ? crop.y + crop.h - y : sy < 0 ? y + h - crop.y : h
  let width = w ? clamp(w + sx*dx, Math.min(1,w), Math.max(1,maxW)) : 0
  let height = h ? clamp(h + sy*dy, Math.min(1,h), Math.max(1,maxH)) : 0
  if ((shift || dot || label) && sx && sy && w && h) {
    const factor = 1 + (sx*dx*w + sy*dy*h) / (w*w + h*h)
    const max = Math.min(maxW / w, maxH / h)
    if (dot || label) {
      const min = mark.kind === 'text' ? 5 : 1
      const cap = Math.min(mark.kind === 'text' ? 180 : 32, Math.floor(mark.size * max + 1e-6))
      const size = clamp(Math.round(mark.size * factor), min, Math.max(cap,min))
      if (size === mark.size) return mark
      const resized = { ...mark, size }
      const next = bounds(resized)
      const left = sx < 0 ? x + w - next.w : x, top = sy < 0 ? y + h - next.h : y
      return placeLabel(translate(resized, left - next.x, top - next.y), crop)
    }
    const ratio = clamp(factor, Math.min(1,Math.max(1/w,1/h)), Math.max(0,max))
    width = w * ratio
    height = h * ratio
  }
  if (width === w && height === h) return mark
  const left = sx < 0 ? x + w - width : x, top = sy < 0 ? y + h - height : y
  const points = pen ? mark.points.map(p => ({
    x: w ? left + (p.x - x) * width/w : p.x,
    y: h ? top + (p.y - y) * height/h : p.y,
  })) : [{x:left, y:top}, {x:left+width, y:top+height}]
  return { ...mark, points }
}

export function nextNumber(marks: Mark[]): string {
  let highest = 0
  for (const m of marks) {
    if (m.kind !== 'number') continue
    const n = Number(m.text)
    if (Number.isInteger(n) && n > highest && n < 10000) highest = n
  }
  if (highest < 9999) return String(highest + 1)
  const used = new Set(marks.filter(m => m.kind === 'number').map(m => Number(m.text)))
  let n = 1
  while (used.has(n)) n++
  return String(n)
}

export function duplicateMark(mark: Mark, marks: Mark[], crop: Box, offset: number): Mark {
  const b = bounds(mark)
  // Near a crop edge, reverse the offset rather than hiding the copy under its original.
  const direction = (before: number, after: number) => after < offset && before > after ? -offset : offset
  const dx = direction(b.x-crop.x,crop.x+crop.w-b.x-b.w)
  const dy = direction(b.y-crop.y,crop.y+crop.h-b.y-b.h)
  const moved = moveWithin(mark,dx,dy,crop)
  return mark.kind === 'number' ? { ...moved, text:nextNumber(marks) } : { ...moved }
}

export function reorder(marks: Mark[], from: number, to: number): Mark[] {
  if (!marks[from] || !marks[to] || from === to) return marks
  const next = marks.slice()
  next.splice(to, 0, ...next.splice(from,1))
  return next
}

/** Smooth only tightly spaced samples. Keep fast corners and both endpoints exact. */
export function addSample(points: Point[], p: Point, unit: number, final = false) {
  const b = points[points.length-1]!
  const gap = Math.hypot(p.x-b.x,p.y-b.y)
  if (!gap || (!final && gap < .75*unit)) return false
  const a = points[points.length-2]
  if (a && gap < 6*unit && Math.hypot(b.x-a.x,b.y-a.y) < 6*unit) {
    const dx = p.x-a.x, dy = p.y-a.y
    if ((b.x-a.x)*(p.x-b.x) + (b.y-a.y)*(p.y-b.y) > 0) {
      if (Math.abs((b.x-a.x)*dy - (b.y-a.y)*dx) < .15*unit*Math.hypot(dx,dy)) {
        points[points.length-1] = p
        return true
      }
      points[points.length-1] = { x:(a.x + 2*b.x + p.x)/4, y:(a.y + 2*b.y + p.y)/4 }
    }
  }
  points.push(p)
  return true
}
