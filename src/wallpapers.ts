type Surface = CanvasRenderingContext2D
type Colors = readonly string[]
type Palette = [light: string, bright: string, mid: string, shade: string, accent: string]
type Wallpaper = [name: string, paint: (ctx: Surface) => void]
const artboard = 1000

const collection: Wallpaper[] = [
  ['Apricot', apricot],
  ['Peony', silk(['#fff1c8', '#ffa3c8', '#fe7c9a', '#d73782', '#b28cff'])],
  ['Wisteria', mist(['#fddcfd', '#f8aeff', '#8276ff', '#6051cf', '#92eaff'])],
  ['Glacier', crest(['#e4faff', '#7fe0fb', '#539dff', '#2846ca', '#cfb9ff'])],
  ['Lagoon', mist(['#e7ffdb', '#73fbe9', '#1db9d3', '#1067a6', '#91fcff'], true)],
  ['Orchard', hills(['#f8ffb0', '#b3ed8c', '#75ce8a', '#107864', '#b9fff4'])],
  ['Ember', crest(['#fff3b4', '#ffbc55', '#ff6935', '#df164c', '#f694da'], true)],
  ['Dunes', hills(['#fff5d5', '#f8d39f', '#dfa17c', '#ab6d64', '#ffeaef'], true)],
  ['Porcelain', silk(['#ffffff', '#f9f8f2', '#dedee3', '#a8aebd', '#d7e7fe'], true)],
  ['Slate', hills(['#dde2ed', '#a4b1c6', '#60738a', '#213343', '#e1d3d9'])],
  ['Twilight', silk(['#ffd8ab', '#eb96e2', '#8751e9', '#281086', '#579cfe'])],
  ['Midnight', crest(['#495471', '#323a57', '#1c2236', '#060a10', '#635ba1'])],
]

export const wallpapers: string[] = collection.map(([name]) => name)

// Artwork uses a fixed set of paths at every zoom and output size.
const paths = new Map<string, Path2D>()
function pathFor(data: string) {
  let shape = paths.get(data)
  if (!shape) {
    shape = new Path2D(data)
    paths.set(data, shape)
  }
  return shape
}

function layer(ctx: Surface, colors: Colors, x: number, y: number, x2: number, y2: number, path?: string) {
  const gradient = ctx.createLinearGradient(x, y, x2, y2)
  colors.forEach((value, i) => gradient.addColorStop(i / (colors.length - 1), value))
  ctx.fillStyle = gradient
  if (path) ctx.fill(pathFor(path))
  else ctx.fillRect(0, 0, artboard, artboard)
}

function glow(ctx: Surface, x: number, y: number, rx: number, ry: number, color: string, opacity = 1, angle = 0) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.scale(rx, ry)
  ctx.globalAlpha *= opacity
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  light.addColorStop(0, color)
  light.addColorStop(1, color + '00')
  ctx.fillStyle = light
  ctx.fillRect(-1, -1, 2, 2)
  ctx.restore()
}

function apricot(ctx: Surface) {
  layer(ctx, ['#efadff', '#ffd6bd', '#ffb661', '#ff7659'], -20, 220, 810, -200)
  glow(ctx, 420, -110, 390, 320, '#fff3a7')
  glow(ctx, -30, -10, 290, 420, '#ff9281')
  glow(ctx, 22, 234, 305, 98, '#fff2de', .83, .67)
  layer(ctx, ['#ff829c', '#ff9890', '#ffb366', '#ffe69a'], 25, 490, 784, -80,
    'M-20 181 C271 659 494 123 687 -25 H1030 V1030 H-20 Z')
  glow(ctx, 146, 248, 309, 340, '#ffe6d2', .91)
  layer(ctx, ['#ffedcd', '#ffd78c', '#ff926c', '#ff6764', '#ffac94'], -10, 732, 794, -91,
    'M-15 442 C322 683 471 180 822 -31 H1030 V1030 H-15 Z')
  glow(ctx, 614, 77, 272, 217, '#ff6a42', .72)
  glow(ctx, 777, 60, 309, 74, '#ffcfa9', .82, -.78)
  glow(ctx, 51, 478, 263, 205, '#fff1aa', .81)
  layer(ctx, ['#ff7995', '#fc4362', '#ff673b', '#ffbe6e', '#fffab9'], -5, 720, 990, -40,
    'M-30 489 C363 946 551 53 1040 -37 V1050 H-30 Z')
  glow(ctx, -5, 928, 514, 371, '#ed93fc')
  glow(ctx, 101, 765, 342, 159, '#ff5432', .69, .29)
  glow(ctx, 985, 0, 383, 156, '#fffecd', .79, -.58)
  layer(ctx, ['#ff985e', '#ff6433', '#ff4356', '#ff7b82', '#ffd3b3'], 177, 1050, 942, 230,
    'M-115 1060 C430 924 409 563 1030 151 V1050 Z')
  glow(ctx, 58, 1030, 408, 224, '#ffb3cf')
  glow(ctx, 889, 353, 416, 100, '#ff3891', .85, -.71)
  layer(ctx, ['#ffcc7b', '#ff9755', '#ff4746', '#fa4882'], 432, 1050, 1040, 498,
    'M71 1030 C510 853 489 600 1060 350 V1030 Z')
  glow(ctx, 1060, 400, 304, 355, '#ff9ead', .84)
  glow(ctx, 790, 710, 606, 108, '#df1449', .72, -.45)
  layer(ctx, ['#ffd987', '#ffab92', '#ff83aa', '#d2a4ff'], 390, 1060, 1040, 863,
    'M274 1040 C650 802 874 510 1030 779 V1040 Z')
  glow(ctx, 706, 915, 374, 252, '#ffdbbc')
  glow(ctx, 184, 941, 322, 92, '#ffbccc', .77, -.62)
  glow(ctx, 1000, 424, 284, 269, '#ff986c', .76)
  glow(ctx, 831, 86, 387, 126, '#ffae4d', .88, -.53)
  glow(ctx, -63, 581, 280, 206, '#ff9781', .58)
}

function mirror(ctx: Surface) {
  ctx.translate(artboard, 0)
  ctx.scale(-1, 1)
}

function silk([light, bright, mid, shade, accent]: Palette, flip = false) {
  return (ctx: Surface) => {
    if (flip) mirror(ctx)
    layer(ctx, [accent, bright, mid], 20, 0, 620, 930)
    glow(ctx, 257, 166, 301, 813, light, .92, -.52)
    layer(ctx, [light, bright, shade, mid], 454, 0, 900, 920,
      'M100 -5 C699 328 165 807 520 1010 H1010 V-5 Z')
    glow(ctx, 642, 54, 393, 538, mid)
    glow(ctx, 775, 632, 427, 664, accent, .85, -.46)
    layer(ctx, [mid, shade, bright, light], 662, -40, 945, 1000,
      'M797 -23 C368 472 536 702 1030 960 V-23 Z')
    glow(ctx, 891, 161, 297, 665, bright, .93, .76)
    glow(ctx, 966, 461, 367, 592, light, .78, .9)
    glow(ctx, 199, 1002, 621, 325, shade, .89, .41)
    glow(ctx, -91, 594, 476, 264, bright, .89, .43)
  }
}

function mist([light, bright, mid, shade, accent]: Palette, flip = false) {
  return (ctx: Surface) => {
    if (flip) mirror(ctx)
    layer(ctx, [bright, mid, shade], 354, 10, 558, 910)
    glow(ctx, 895, 90, 553, 835, light)
    glow(ctx, 61, 190, 335, 752, shade, .54, -.73)
    glow(ctx, 322, 128, 309, 804, light, .83, -.57)
    glow(ctx, -55, 842, 768, 508, accent)
    glow(ctx, 795, 673, 450, 480, bright)
    glow(ctx, 927, 360, 232, 670, shade, .88, .75)
    glow(ctx, 803, 1031, 348, 598, light, .85, -.65)
    glow(ctx, 90, 991, 708, 321, mid, .82, -.8)
  }
}

function crest([light, bright, mid, shade, accent]: Palette, flip = false) {
  return (ctx: Surface) => {
    if (flip) mirror(ctx)
    layer(ctx, [shade, mid, bright], 0, 559, 779, 43)
    glow(ctx, 1026, 286, 576, 741, light)
    glow(ctx, 181, 30, 828, 413, accent, .88, -.76)
    layer(ctx, [light, bright, mid, shade], 1005, 48, 30, 990,
      'M0 767 C446 712 205 79 790 -5 H-5 V767 Z')
    glow(ctx, 190, 183, 389, 444, bright, .67)
    layer(ctx, [shade, mid, bright, light], 143, 790, 877, 87,
      'M-10 868 C493 1031 528 37 1089 153 V1050 H-10 Z')
    glow(ctx, 550, 645, 345, 729, accent, .63, .83)
    layer(ctx, [mid, bright, shade], 260, 1000, 987, 584,
      'M169 1010 C619 860 784 420 1010 332 V1010 Z')
    glow(ctx, 981, 811, 369, 807, mid, .88, .65)
    glow(ctx, 33, 947, 343, 781, shade, .86, 1)
  }
}

function hills([light, bright, mid, shade, accent]: Palette, flip = false) {
  return (ctx: Surface) => {
    if (flip) mirror(ctx)
    layer(ctx, [bright, light, mid], 35, 18, 852, 680)
    glow(ctx, 950, 47, 756, 421, accent)
    layer(ctx, [accent, mid, bright, light], 0, 402, 995, 540,
      'M-30 445 C510 593 586 79 1030 236 V1030 H-30 Z')
    glow(ctx, 886, 420, 713, 246, bright, .86, -.4)
    layer(ctx, [mid, bright, light], 14, 502, 919, 955,
      'M-10 271 C456 312 519 878 1010 524 V1010 H-10 Z')
    glow(ctx, 87, 546, 473, 288, shade, .57, .29)
    glow(ctx, 955, 593, 333, 372, light, .88)
    layer(ctx, [shade, mid, shade], 4, 606, 960, 962,
      'M-5 634 C274 474 489 1039 1020 589 V1020 H-5 Z')
    glow(ctx, 332, 671, 768, 263, bright, .74, .44)
    glow(ctx, 40, 1040, 481, 414, shade)
  }
}

// Keep the grain independent of the artwork scale and reuse a tiny seeded tile.
let grain: CanvasPattern | null = null
function texture(ctx: Surface, width: number, height: number) {
  if (width < 96 || height < 96 || typeof document === 'undefined') return
  if (!grain) {
    const tile = document.createElement('canvas')
    tile.width = tile.height = 151
    const g = tile.getContext('2d')
    if (!g) return
    const pixels = g.createImageData(tile.width, tile.height)
    let seed = 7943
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = seed >>> 24
      pixels.data[i + 3] = 255
    }
    g.putImageData(pixels, 0, 0)
    grain = ctx.createPattern(tile, 'repeat')
    if (!grain) return
  }
  ctx.globalAlpha *= .04
  ctx.fillStyle = grain
  ctx.fillRect(0, 0, width, height)
}

/** Paint a full-bleed wallpaper in the caller's coordinate space. */
export function drawWallpaper(ctx: Surface, index: number, width: number, height: number): void {
  if (width <= 0 || height <= 0) return
  ctx.save()
  ctx.scale(width / artboard, height / artboard)
  ctx.clip(pathFor('M0 0 H1000 V1000 H0 Z'))
  const [, paint] = collection[index] ?? collection[0]
  paint(ctx)
  ctx.restore()
  ctx.save()
  texture(ctx, width, height)
  ctx.restore()
}
