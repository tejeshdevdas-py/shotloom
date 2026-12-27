import mountains from './dolomites.webp'

/** An example screenshot of a fictional outdoor magazine. No browser chrome is baked in. */
export async function makeSample(): Promise<HTMLCanvasElement> {
  const img = new Image()
  img.src = mountains
  await Promise.all([img.decode(), document.fonts.load('600 18px "Inter Variable"')])
  const canvas = document.createElement('canvas')
  canvas.width = 1440
  canvas.height = 810
  const c = canvas.getContext('2d')!
  c.drawImage(img, 0, 0, 1440, 810)
  const shade = c.createLinearGradient(0, 0, 0, 810)
  for (const [stop, alpha] of [[0, .28],[.28, 0],[.65, 0],[1, .4]]) {
    shade.addColorStop(stop, 'rgba(0,15,24,' + alpha + ')')
  }
  c.fillStyle = shade
  c.fillRect(0, 0, 1440, 810)
  const dark = c.createRadialGradient(170, 440, 0, 170, 440, 625)
  dark.addColorStop(0, '#00192980')
  dark.addColorStop(1, '#00162400')
  c.fillStyle = dark
  c.fillRect(0, 0, 1440, 810)
  const type = (text: string, x: number, y: number, size: number, weight = 500, tracking = 0) => {
    c.font = weight + ' ' + size + 'px "Inter Variable", Arial, sans-serif'
    c.letterSpacing = tracking + 'px'
    c.fillText(text, x, y)
  }
  function line(points: number[], stroke = 2.5) {
    c.lineWidth = stroke
    c.beginPath()
    for (let i=0; i<points.length; i+=2) c.lineTo(points[i], points[i+1])
    c.stroke()
  }
  c.fillStyle = c.strokeStyle = '#fff'
  c.lineCap = c.lineJoin = 'round'
  c.fill(new Path2D('M72 92 94 52 102 66 87 92 Z M96 92 116 54 138 92 123 92 116 79 109 92Z'))
  type('Alto', 150, 94, 52, 650, -3.1)
  type('Destinations', 864, 85, 23, 520, -.6)
  type('Journal', 1062, 85, 23, 520, -.6)
  type('About', 1205, 85, 23, 520, -.6)
  line([1324, 69, 1366, 69], 3)
  line([1324, 82, 1366, 82], 3)
  line([80, 331, 132, 331], 2)
  type('NORTHERN ITALY', 152, 339, 20, 600, 4)
  type('Dolomites', 68, 495, 160, 540, -10.3)
  c.beginPath()
  c.roundRect(78, 550, 265, 70, 40)
  c.fill()
  c.fillStyle = c.strokeStyle = '#182124'
  type('Explore region', 112, 593, 23, 560, -.7)
  line([287, 594, 305, 576])
  line([287, 576, 305, 576, 305, 594])
  c.fillStyle = c.strokeStyle = '#fff'
  type('01', 80, 744, 22, 590)
  line([128, 736, 164, 736], 4)
  c.globalAlpha = .5
  line([166, 736, 268, 736], 3)
  type('05', 290, 744, 22)
  c.globalAlpha = 1
  for (const [x, sign] of [[1250,-1],[1332,1]]) {
    c.beginPath()
    c.arc(x, 734, 33, 0, Math.PI*2)
    c.lineWidth = 1.8
    c.stroke()
    line([x-12,734,x+12,734])
    line([x+sign*2,724,x+sign*12,734,x+sign*2,744])
  }
  return canvas
}
