export type Spot = { x: number; y: number }
export const home = { x: 125, y: 187 },
  gem = { x: 474, y: 148 }
const aqua = '#64f2d5',
  gold = '#ffd164',
  tau = 2 * Math.PI
type C = CanvasRenderingContext2D
function disk(c: C, x: number, y: number, r: number, color: string, stroke = 0) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  if (stroke) {
    c.lineWidth = stroke
    c.strokeStyle = color
    c.stroke()
  } else {
    c.fillStyle = color
    c.fill()
  }
}
function poly(c: C, color: string, ...p: number[]) {
  c.beginPath()
  for (let i = 0; i < p.length; i += 2) c.lineTo(p[i], p[i + 1])
  c.closePath()
  c.fillStyle = color
  c.fill()
}
function halo(c: C, x: number, y: number, r: number, col: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, col + '63')
  g.addColorStop(1, col + '00')
  c.fillStyle = g
  c.fillRect(x - r, y - r, 2 * r, 2 * r)
}
export function label(c: C, p: Spot, text: string, color: string) {
  c.font = '600 19px "Segoe UI",sans-serif'
  c.textAlign = 'center'
  c.fillStyle = color
  c.fillText(text, p.x, p.y)
}
export function landscape(c: C) {
  const bg = c.createRadialGradient(290, 162, 20, 272, 169, 352)
  bg.addColorStop(0, '#123747')
  bg.addColorStop(1, '#071626')
  c.fillStyle = bg
  c.fillRect(0, 0, 600, 350)
  for (let x = 0; x <= 600; x += 25)
    for (let y = 0; y <= 350; y += 25) {
      c.fillStyle = '#85dfec32'
      c.fillRect(x, y, 1.7, 1.7)
    }
  for (const [x, y, size] of [
    [11, 2, 52],
    [64, 9, 23],
    [37, 46, 16],
    [372, 5, 21],
    [411, 9, 12],
    [582, 274, 33],
    [607, 224, 28],
    [553, 299, 14],
    [222, 347, 34],
    [263, 348, 22],
    [16, 311, 18],
  ]) {
    c.save()
    c.translate(x, y)
    c.scale(size, size)
    poly(c, '#122333', -1, 0, -0.55, -0.83, 0.4, -1, 1, -0.23, 0.7, 0.76, -0.38, 1)
    poly(c, '#264357', -1, 0, -0.55, -0.83, 0.4, -1, 1, -0.23, 0.1, 0.34)
    poly(c, '#335669', -0.55, -0.83, 0.4, -1, 0.1, 0.34)
    poly(c, '#1b3345', 0.1, 0.34, 1, -0.23, 0.7, 0.76)
    c.restore()
  }
}
export function station(c: C, t: number, level: number) {
  c.save()
  c.translate(home.x, home.y)
  halo(c, 0, 0, 85, aqua)
  disk(c, 0, 0, 55, '#163949')
  disk(c, 0, 0, 55, '#5ee3d6', 1.5)
  disk(c, 0, 0, 40, '#071b29')
  for (let i = 0; i < 6; i++) {
    c.rotate(tau / 6)
    c.beginPath()
    c.arc(0, 0, 48, 0.09, 0.96)
    c.lineWidth = 5
    c.strokeStyle = aqua
    c.stroke()
    if (i < level) {
      poly(c, '#487187', 54, -12, 71, -9, 77, 0, 71, 9, 54, 12)
      c.fillStyle = '#102939'
      c.fillRect(55, -7, 14, 14)
      c.fillStyle = aqua
      c.fillRect(59, -5, 4, 10)
    }
  }
  c.rotate(t * 0.14)
  poly(c, '#318d99', -31, 0, -16, -27, 16, -27, 31, 0, 16, 27, -16, 27)
  poly(c, aqua, -28, -2, -14, -26, 14, -26, 28, -2, 14, 22, -14, 22)
  disk(c, 0, -2, 16, '#123446')
  disk(c, 0, -2, 9 + Math.sin(t * 3) * 1.8, aqua)
  disk(c, 0, -2, 5, '#eaffff')
  c.restore()
  label(c, { x: home.x, y: home.y + (level ? 99 : 83) }, 'База', aqua)
}
export function crystal(c: C, p: Spot, t: number, scale = 1) {
  c.save()
  c.translate(p.x, p.y)
  c.scale(scale, scale)
  halo(c, 0, 0, 52, gold)
  disk(c, 0, 0, 28 + 3 * Math.sin(t * 3), '#ffce5460', 1.5)
  c.translate(0, Math.sin(t * 3) * 3)
  poly(c, '#ffb336', 0, -24, 17, -4, 0, 22, -17, -4)
  poly(c, '#fff6b8', 0, -24, 2, -1, -17, -4)
  poly(c, '#ffdc62', 0, -24, 17, -4, 2, -1)
  poly(c, '#ec8026', 2, -1, 17, -4, 0, 22)
  c.restore()
}
export function bot(c: C, p: Spot, t: number, load: boolean, body = gold, scale = 1) {
  c.save()
  c.translate(p.x, p.y)
  c.scale(scale, scale)
  halo(c, 0, 0, 44, body)
  c.fillStyle = '#04152199'
  c.beginPath()
  c.ellipse(0, 18, 24, 7, 0, 0, tau)
  c.fill()
  c.translate(0, Math.sin(t * 4) * 1.8)
  for (const sign of [-1, 1]) {
    c.fillStyle = '#426578'
    c.beginPath()
    c.roundRect(sign * 22 - 6, -6, 12, 22, 4)
    c.fill()
    c.fillStyle = body
    c.fillRect(sign * 22 - 4, -3, 8, 7)
  }
  c.fillStyle = body
  c.fillRect(-1.5, -29, 3, 11)
  disk(c, 0, -30, 4, aqua)
  c.fillStyle = '#081826'
  c.beginPath()
  c.roundRect(-22, -21, 44, 44, 16)
  c.fill()
  c.fillStyle = body
  c.beginPath()
  c.roundRect(-21, -20, 42, 38, 15)
  c.fill()
  c.fillStyle = '#ffffff80'
  c.beginPath()
  c.roundRect(-12, -18, 24, 4, 2)
  c.fill()
  c.fillStyle = '#0b2132'
  c.beginPath()
  c.roundRect(-17, -11, 34, 22, 10)
  c.fill()
  for (const x of [-7, 7]) {
    c.fillStyle = '#acfff1'
    c.beginPath()
    c.roundRect(x - 2.5, -5, 5, t % 3.8 < 0.13 ? 2 : 10, 2.4)
    c.fill()
  }
  if (load) crystal(c, { x: 0, y: -40 }, t, 0.55)
  c.restore()
}
export function route(c: C, points: Spot[], t: number, color: string) {
  c.save()
  c.strokeStyle = color
  c.lineWidth = 3
  c.lineCap = 'round'
  c.setLineDash([6, 9])
  c.lineDashOffset = -t * 22
  c.beginPath()
  for (const p of points) c.lineTo(p.x, p.y)
  c.stroke()
  c.restore()
}
const hand = new Path2D(
  'M0 22 V4 Q0 -3 6 0 Q9 1 9 5 V17 Q12 12 17 16 Q21 13 25 18 Q32 16 32 24 L31 37 L25 48 L6 47 L-10 28 Q-11 20 -4 23 L0 27 Z',
)
export function pointer(c: C, p: Spot, t: number) {
  c.save()
  c.translate(p.x, p.y)
  disk(c, 0, 0, 12 + ((t * 18) % 15), '#ffffff8c', 2)
  c.rotate(-0.27)
  c.strokeStyle = '#092135'
  c.lineWidth = 3
  c.stroke(hand)
  c.fillStyle = '#fff'
  c.fill(hand)
  c.restore()
}
