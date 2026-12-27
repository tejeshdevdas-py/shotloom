/**
 * Keep marks in source-image pixels. Apply the image's transform to the canvas
 * before calling drawMark, and invert that transform for pointer hit tests.
 * The last drawn mark is on top, so search marks in reverse when selecting.
 */
export type Point = { x: number; y: number }
export type Box = Point & { w: number; h: number }
export type MarkKind = 'arrow' | 'rect' | 'ellipse' | 'pen' | 'text' | 'number' | 'redact' | 'highlight'
export type Mark = {
  kind: MarkKind
  /** Text starts at the top left, numbers at the center. Only the pen uses intermediate points. */
  points: Point[]
  color: string
  /** Stroke width in pixels, or font size for text. */
  size: number
  text?: string
}

function boxOf(points: Point[]): Box {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (const p of points) {
    x = Math.min(x, p.x)
    y = Math.min(y, p.y)
    right = Math.max(right, p.x)
    bottom = Math.max(bottom, p.y)
  }
  return { x, y, w: right - x, h: bottom - y }
}

function expand({ x, y, w, h }: Box, amount: number): Box {
  return { x: x - amount, y: y - amount, w: w + 2 * amount, h: h + 2 * amount }
}

function frame(mark: Mark): Box {
  const first = mark.points[0]!, last = mark.points[mark.points.length - 1]!
  const box = boxOf([first, last])
  if (mark.kind !== 'redact') return box
  // Cover every source pixel touched, even when a drag ended between pixels.
  const x = Math.floor(box.x), y = Math.floor(box.y)
  return { x, y, w: Math.ceil(Math.max(first.x, last.x)) - x, h: Math.ceil(Math.max(first.y, last.y)) - y }
}

// A single silhouette keeps the arrow shaft and head seamless at any scale.
function arrowPoints(a: Point, b: Point, size: number): Point[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (!length) return [a]
  const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length
  const width = Math.min(size, length / 3)
  const head = Math.min(length * 0.78, width * 4.5)
  const at = (back: number, side: number) => ({
    x: b.x - back * dx - side * dy,
    y: b.y - back * dy + side * dx,
  })
  return [
    b, at(head, 2 * width), at(head * 0.78, width * 0.45),
    at(length, width * 0.45), at(length, -width * 0.45),
    at(head * 0.78, -width * 0.45), at(head, -2 * width),
  ]
}

const font = (size: number) => `600 ${size}px "Inter Variable", Inter, system-ui, sans-serif`
const lines = (mark: Mark) => (mark.text ?? '').split(/\r?\n/)
const leading = 1.25
let ruler: CanvasRenderingContext2D | null | undefined

function textBox(mark: Mark, start: Point): Box {
  if (ruler === undefined && typeof document !== 'undefined') {
    ruler = document.createElement('canvas').getContext('2d')
  }
  if (ruler) ruler.font = font(mark.size)
  const rows = lines(mark)
  let w = 0
  for (const row of rows) {
    const width = ruler?.measureText(row).width ?? Array.from(row).length * mark.size * 0.6
    w = Math.max(width, w)
  }
  return { ...start, w, h: rows.length * mark.size * leading }
}

/** Axis-aligned extent of the ink, including stroke and arrowhead. */
export function bounds(mark: Mark): Box {
  const { points, size, kind } = mark
  const a = points[0], b = points[points.length - 1]!
  if (!a) return { x: 0, y: 0, w: 0, h: 0 }
  switch (kind) {
    case 'text': return textBox(mark, a)
    case 'number': return expand({ ...a, w: 0, h: 0 }, size * 3.4)
    case 'pen': return expand(boxOf(points), size / 2)
    case 'arrow': {
      const shape = arrowPoints(a, b, size)
      return expand(boxOf(shape), shape.length === 1 ? size / 2 : size * 0.05)
    }
    case 'highlight':
    case 'redact': return frame(mark)
    default: return expand(frame(mark), size / 2)
  }
}

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)
  const u = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy)
}

function hitsPolygon(p: Point, polygon: Point[], tolerance: number): boolean {
  let inside = false, prev = polygon[polygon.length - 1]!
  for (const next of polygon) {
    if (segmentDistance(p, prev, next) <= tolerance) return true
    if ((prev.y > p.y) !== (next.y > p.y) &&
      p.x < prev.x + (next.x - prev.x) * (p.y - prev.y) / (next.y - prev.y)) inside = !inside
    prev = next
  }
  return inside
}

/** Pass a source-space tolerance, e.g. 5 / zoom for five screen pixels. */
export function hitTest(mark: Mark, p: Point, tolerance: number): boolean {
  const { points, size, kind } = mark
  const a = points[0], b = points[points.length - 1]!
  if (!a) return false
  const margin = Math.max(0, tolerance), reach = size / 2 + margin
  if (kind === 'number') return Math.hypot(p.x - a.x, p.y - a.y) <= size * 3.4 + margin
  if (kind === 'pen') {
    let prev = a
    for (const next of points) {
      if (segmentDistance(p, prev, next) <= reach) return true
      prev = next
    }
    return false
  }
  if (kind === 'arrow') {
    const shape = arrowPoints(a, b, size)
    return hitsPolygon(p, shape, shape.length === 1 ? reach : size * 0.05 + margin)
  }
  const { x, y, w, h } = kind === 'text' ? textBox(mark, a) : frame(mark)
  const rx = w / 2, ry = h / 2
  const dx = Math.abs(p.x - x - rx), dy = Math.abs(p.y - y - ry)
  if (kind !== 'rect' && kind !== 'ellipse') return dx <= rx + margin && dy <= ry + margin
  if (!w || !h) return segmentDistance(p, a, b) <= reach
  if (kind === 'ellipse') {
    const distance = (offset: number) => Math.hypot(dx / (rx + offset), dy / (ry + offset))
    return distance(reach) <= 1 && (rx <= reach || ry <= reach || distance(-reach) >= 1)
  }
  // Signed distance to the same rounded rectangle used by the renderer.
  const r = Math.min(rx, ry, size * 1.5)
  const qx = dx - rx + r, qy = dy - ry + r
  const distance = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
  return Math.abs(distance) <= reach
}

/** Make a new mark so undo history can retain the original. */
export function translate(mark: Mark, dx: number, dy: number): Mark {
  return { ...mark, points: mark.points.map(p => ({ x: p.x + dx, y: p.y + dy })) }
}

function drawNumber(ctx: CanvasRenderingContext2D, mark: Mark, p: Point) {
  const radius = mark.size * 3.4
  const circle = new Path2D()
  circle.arc(p.x, p.y, radius, 0, Math.PI * 2)
  ctx.fill(circle)
  // Canvas normalizes opaque sRGB colors to #rrggbb.
  const hex = String(ctx.fillStyle)
  const channel = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  ctx.fillStyle = luminance > 0.179 ? '#000' : '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const label = mark.text || '1'
  ctx.font = font(radius * 1.15)
  const scale = Math.min(1, (radius * 1.65) / ctx.measureText(label).width)
  ctx.font = font(radius * 1.15 * scale)
  const m = ctx.measureText(label)
  ctx.fillText(label, p.x, p.y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2)
}

/** Draw a single mark without changing the caller's transform, styles or current path. */
export function drawMark(ctx: CanvasRenderingContext2D, mark: Mark): void {
  const { kind, points, color, size } = mark
  const a = points[0], b = points[points.length - 1]!
  if (!a) return
  ctx.save()
  try {
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.shadowColor = 'transparent'
    ctx.filter = 'none'
    if (kind === 'redact' || kind === 'highlight') {
      const { x, y, w, h } = frame(mark)
      ctx.fillStyle = kind === 'redact' ? '#000000' : color
      if (kind === 'highlight') ctx.globalAlpha = 0.36
      ctx.fillRect(x, y, w, h)
      return
    }
    ctx.fillStyle = ctx.strokeStyle = color
    if (kind === 'text') {
      ctx.font = font(size)
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      lines(mark).forEach((line, i) => ctx.fillText(line, a.x, a.y + (i + 0.5) * size * leading))
      return
    }
    if (kind === 'number') return drawNumber(ctx, mark, a)

    ctx.lineWidth = size
    ctx.setLineDash([])
    ctx.lineJoin = ctx.lineCap = 'round'
    const path = new Path2D()
    if (kind === 'pen') {
      path.moveTo(a.x, a.y)
      for (const p of points) path.lineTo(p.x, p.y)
    } else if (kind === 'arrow') {
      const shape = arrowPoints(a, b, size)
      if (shape.length === 1) {
        path.arc(a.x, a.y, size / 2, 0, Math.PI * 2)
        ctx.fill(path)
        return
      }
      path.moveTo(b.x, b.y)
      for (const p of shape) path.lineTo(p.x, p.y)
      path.closePath()
      ctx.fill(path)
      ctx.lineWidth = size * 0.1
    } else {
      const { x, y, w, h } = frame(mark)
      if (!w || !h) {
        path.moveTo(a.x, a.y)
        path.lineTo(b.x, b.y)
      } else if (kind === 'rect') {
        path.roundRect(x, y, w, h, Math.min(w / 2, h / 2, size * 1.5))
      } else {
        path.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
      }
    }
    ctx.stroke(path)
  } finally {
    ctx.restore()
  }
}
