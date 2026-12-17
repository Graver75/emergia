import type { Pilot } from './operator'
import type { Point } from '../engine/state'
const mask = document.createElement('canvas')
const fog = mask.getContext('2d')!
export function shade(ctx: CanvasRenderingContext2D, sources: (Point & { r: number })[]) {
  const { width, height } = ctx.canvas
  if (mask.width !== width || mask.height !== height) {
    mask.width = width
    mask.height = height
  }
  fog.fillStyle = '#050c15'
  fog.fillRect(0, 0, width, height)
  fog.save()
  fog.setTransform(ctx.getTransform())
  fog.globalCompositeOperation = 'destination-out'
  for (const { x, y, r } of sources) {
    if (!r) continue
    const g = fog.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, 'black')
    g.addColorStop(0.68, 'black')
    g.addColorStop(0.86, 'rgba(0,0,0,.53)')
    g.addColorStop(1, 'transparent')
    fog.fillStyle = g
    fog.fillRect(x - r, y - r, 2 * r, 2 * r)
  }
  fog.restore()
  ctx.save()
  ctx.resetTransform()
  ctx.drawImage(mask, 0, 0)
  ctx.restore()
}

export function paintPilot(ctx: CanvasRenderingContext2D, p: Pilot, color: string, zoom: number) {
  ctx.save()
  ctx.translate(p.x, p.y)
  const scale = Math.max(1, 0.48 / zoom)
  ctx.scale(scale, scale)
  ctx.save()
  ctx.rotate(p.angle)
  ctx.strokeStyle = color
  ctx.lineWidth = 1.5
  ctx.shadowColor = color
  ctx.shadowBlur = 6
  // Tracks and shielded arrowhead
  for (const y of [-13, 6]) {
    ctx.fillStyle = '#102436'
    ctx.beginPath()
    ctx.roundRect(-16, y, 26, 7, 3)
    ctx.fill()
    ctx.stroke()
    ctx.shadowBlur = 0
    ctx.fillStyle = color
    for (let x = -13; x < 9; x += 5) ctx.fillRect(x, y + 2, 2, 3)
  }
  ctx.beginPath()
  ctx.moveTo(20, 0)
  ctx.lineTo(-5, -11)
  ctx.lineTo(-16, -7)
  ctx.lineTo(-16, 7)
  ctx.lineTo(-5, 11)
  ctx.closePath()
  ctx.fillStyle = '#102436'
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(15, 0)
  ctx.lineTo(-7, -8)
  ctx.lineTo(-2, 0)
  ctx.lineTo(-7, 8)
  ctx.closePath()
  ctx.fill()
  ctx.fillRect(-14, -4, 3, 8)
  ctx.restore()
  if (p.phase !== 'active') {
    ctx.beginPath()
    ctx.arc(
      0,
      0,
      23,
      -Math.PI / 2,
      Math.PI * (1.5 - (2 * p.ticks) / (p.phase === 'launch' ? 180 : 300)),
    )
    ctx.strokeStyle = p.phase === 'exit' ? '#ffbf69' : '#78ffe1'
    ctx.lineWidth = 2.5
    ctx.stroke()
  }
  if (zoom > 0.32) {
    ctx.fillStyle = '#040b14'
    ctx.fillRect(-19, -29, 38, 6)
    ctx.fillStyle = p.hp > 40 ? '#60f1bc' : '#ff716c'
    ctx.fillRect(-18, -28, (36 * p.hp) / 100, 4)
  }
  ctx.restore()
}
