import { drawMark, type Box } from './marks.ts'
import { clamp, layout, type Project, type Source, type Style } from './model.ts'
import { drawWallpaper } from './wallpapers.ts'

type Surface = CanvasRenderingContext2D

function layer(w: number, h: number): Surface {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not allocate a canvas for this image.')
  return ctx
}

function rounded(x: number, y: number, w: number, h: number, r: number) {
  const path = new Path2D()
  path.roundRect(x, y, w, h, r)
  return path
}

// Keep only the latest preview. Large, one-off exports paint directly into the output.
let wallpaper: { index: number, canvas: HTMLCanvasElement } | undefined

function background(ctx: Surface, style: Style) {
  const { width, height } = ctx.canvas
  if (style.background === 'gradient') {
    const index = style.wallpaper
    if (width * height > 5_000_000) {
      drawWallpaper(ctx, index, width, height)
      return
    }
    if (!wallpaper || wallpaper.index !== index ||
        wallpaper.canvas.width !== width || wallpaper.canvas.height !== height) {
      const tile = layer(width, height)
      drawWallpaper(tile, index, width, height)
      wallpaper = { index, canvas: tile.canvas }
    }
    ctx.drawImage(wallpaper.canvas, 0, 0)
  } else if (style.background === 'solid') {
    ctx.fillStyle = style.color
    ctx.fillRect(0, 0, width, height)
  } else if (style.background === 'image' && style.photo) {
    const image = style.photo
    const zoom = Math.max(width / image.width, height / image.height)
    const w = width / zoom, h = height / zoom
    ctx.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, 0, width, height)
  }
}

function drawCrop(ctx: Surface, source: Source, { x, y, w, h }: Box, left: number, top: number) {
  ctx.drawImage(source, x, y, w, h, left, top, w, h)
}

// A blurred silhouette needs far fewer pixels than the screenshot. Keeping it in
// source space lets us reuse it during annotation, resizing and export.
export type ShadowOptions = { edge:number, padding:number }
const outputShadow: ShadowOptions = { edge:1200, padding:.19 }
let shadow: { source: WeakRef<Source>, key: string, canvas: HTMLCanvasElement, margin: number } | undefined

function dropShadow(ctx: Surface, project: Project, x: number, top: number, bar: number, options:ShadowOptions) {
  const { source, style, crop } = project
  const { w, h } = crop
  const intensity = clamp(style.shadow / 100, 0, 1)
  if (!intensity) return
  const key = [crop.x, crop.y, w, h, bar, style.radius, intensity, options.edge, options.padding].join('/')
  if (!shadow || shadow.source.deref() !== source || shadow.key !== key) {
    const scale = Math.min(1, options.edge / Math.max(w, h + bar))
    const width = Math.max(1, Math.round(w * scale))
    const height = Math.max(1, Math.round((h + bar) * scale))
    const unit = Math.min(width, height * 1.6)
    const inset = Math.ceil(unit * options.padding)
    const mask = layer(width, height)
    mask.scale(width / w, height / (h + bar))
    mask.clip(rounded(0, 0, w, h + bar, style.radius))
    if (bar) mask.fillRect(0, 0, w, bar)
    drawCrop(mask, source, crop, 0, bar)

    const blur = layer(width + inset * 2, height + inset * 2)
    // Position the mask outside the bitmap so only its shadow lands inside.
    // This preserves holes and translucent edges in an imported PNG.
    blur.shadowOffsetX = blur.canvas.width
    const cast = (radius: number, offset: number, opacity: number) => {
      blur.shadowBlur = unit * radius
      blur.shadowOffsetY = unit * offset
      blur.shadowColor = `rgba(20, 13, 30, ${opacity * intensity})`
      blur.drawImage(mask.canvas, inset - blur.canvas.width, inset)
    }
    cast(.025 + .052 * intensity, .012 + .043 * intensity, .55)
    cast(.012, .006, .28)
    shadow = { source: new WeakRef(source), key, canvas: blur.canvas, margin: inset / scale }
    mask.canvas.width = mask.canvas.height = 0
  }
  const { canvas, margin } = shadow
  ctx.drawImage(canvas, x - margin, top - margin, w + margin * 2, h + bar + margin * 2)
}

function addressBar(ctx: Surface, style: Style) {
  const dark = style.frame === 'dark'
  ctx.fillStyle = dark ? '#45454b' : style.frame === 'glass' ? '#ffffff69' : '#eaeaec'
  ctx.fill(rounded(358, 16, 724, 43, 11))
  const address = style.address.trim()
  if (!address) return

  ctx.font = '500 19px "Inter Variable", Inter, system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const text = Array.from(address).slice(0, 120)
  if (ctx.measureText(text.join('')).width > 650) {
    while (text.length && ctx.measureText(text.join('') + '…').width > 650) text.pop()
    text.push('…')
  }
  const label = text.join('')
  const left = 720 - (ctx.measureText(label).width + 23) / 2
  ctx.fillStyle = dark ? '#efeff2' : '#48484f'
  ctx.fillText(label, left + 23, 38)
  ctx.save()
  ctx.translate(left, 29)
  ctx.fillStyle = ctx.strokeStyle = dark ? '#c1c1c5' : '#77777e'
  ctx.lineWidth = 2
  ctx.stroke(new Path2D('M2.5 8 V5 A4 4 0 0 1 10.5 5 V8'))
  ctx.fill(rounded(0, 7, 13, 10, 2.5))
  ctx.restore()
}

function browserBar(ctx: Surface, style: Style, x: number, top: number, w: number, bar: number) {
  ctx.save()
  ctx.translate(x, top)
  ctx.scale(w / 1440, bar / 75)
  const dark = style.frame === 'dark', glass = style.frame === 'glass'
  if (glass) {
    // A small downsample of just the strip diffuses detail in custom photos.
    const m = ctx.getTransform()
    const backdrop = layer(96, 5)
    backdrop.imageSmoothingQuality = 'high'
    backdrop.drawImage(ctx.canvas, m.e, m.f, m.a * 1440, m.d * 75, 0, 0, 96, 5)
    ctx.drawImage(backdrop.canvas, 0, 0, 1440, 75)
  }
  const tint = ctx.createLinearGradient(0, 0, 0, 75)
  tint.addColorStop(0, glass ? '#ffffffca' : dark ? '#323237' : '#fdfdfe')
  tint.addColorStop(1, glass ? '#ffffff9c' : dark ? '#29292e' : '#f6f6f7')
  ctx.fillStyle = tint
  ctx.fillRect(0, 0, 1440, 75)
  ctx.fillStyle = dark ? '#ffffff14' : '#11111912'
  ctx.fillRect(0, 74, 1440, 1)

  ctx.lineWidth = 1
  ctx.strokeStyle = '#00000013'
  for (const [i, color] of ['#ff5f57', '#ffbd2e', '#28c840'].entries()) {
    const circle = new Path2D()
    circle.arc(37 + i * 31, 37.5, 9.5, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill(circle)
    ctx.stroke(circle)
  }
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.lineWidth = 2.7
  ctx.strokeStyle = dark ? '#ccccd2' : '#77777f'
  ctx.stroke(new Path2D('M168 27 L157.5 37.5 L168 48'))
  ctx.stroke(new Path2D('M1399 26 V49 M1387.5 37.5 H1410.5'))
  ctx.lineWidth = 2.3
  ctx.stroke(new Path2D('M1342 40 V22 M1335 29 L1342 22 L1349 29 M1336 34 H1331 V49 Q1331 52 1334 52 H1350 Q1353 52 1353 49 V34 H1348'))
  ctx.strokeStyle = dark ? '#85858c' : '#b5b5bc'
  ctx.lineWidth = 2.7
  ctx.stroke(new Path2D('M204 27 L214.5 37.5 L204 48'))
  addressBar(ctx, style)
  ctx.restore()
}

/** Render the same composition at preview or export resolution, without editor overlays. */
export function paint(canvas: HTMLCanvasElement, project: Project, scale: number, whiteMatte = false,
  shadowOptions:ShadowOptions = outputShadow): void {
  const { width, height, x, y, bar } = layout(project)
  const { source, style, crop, marks } = project
  const outputW = Math.max(1, Math.round(width * scale))
  const outputH = Math.max(1, Math.round(height * scale))
  if (canvas.width !== outputW) canvas.width = outputW
  if (canvas.height !== outputH) canvas.height = outputH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create the image canvas.')
  ctx.save()
  try {
    ctx.resetTransform()
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (whiteMatte) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, outputW, outputH)
    } else ctx.clearRect(0, 0, outputW, outputH)
    background(ctx, style)

    ctx.scale(outputW / width, outputH / height)
    dropShadow(ctx, project, x, y - bar, bar, shadowOptions)
    ctx.clip(rounded(x, y - bar, crop.w, crop.h + bar, style.radius))
    if (bar) browserBar(ctx, style, x, y - bar, crop.w, bar)
    drawCrop(ctx, source, crop, x, y)
    if (marks.length) {
      const clip = new Path2D()
      clip.rect(x, y, crop.w, crop.h)
      ctx.clip(clip)
      ctx.translate(x - crop.x, y - crop.y)
      for (const mark of marks) drawMark(ctx, mark)
    }
  } finally {
    ctx.restore()
  }
}
