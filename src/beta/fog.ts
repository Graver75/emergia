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
  ctx.rotate(p.angle)
  const scale = Math.max(1, 0.45 / zoom)
  ctx.scale(scale, scale)
  ctx.strokeStyle = color
  ctx.shadowColor = color
  ctx.shadowBlur = 10
  ctx.lineWidth = 2
  ctx.fillStyle = '#0a1828'
  ctx.beginPath()
  ctx.arc(0, 0, 16, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(12, 0)
  ctx.lineTo(-8, -8)
  ctx.lineTo(-4, 0)
  ctx.lineTo(-8, 8)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}
