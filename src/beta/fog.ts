import defaults from '../protocol/defaults.json'
import { pilotRadius, type Pilot } from './operator'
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
  const tank = { x: 0, y: 0, angle: p.angle }
  window.tankArt.glow(ctx, tank, color, pilotRadius * 2.8)
  window.tankArt.paint(
    ctx,
    tank,
    {
      color,
      inputs: ['ring'],
      outputs: ['fx', 'fy'],
      hidden: [],
      activations: [],
      kit: { radius: pilotRadius, ring: 0 },
    },
    color,
    true,
    defaults.snapshot,
  )
  ctx.rotate(p.angle)
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#071828'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.arc(0, 0, 16, 0, Math.PI * 2)
  ctx.fillStyle = '#102436'
  ctx.fill()
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  for (const sign of [-1, 1]) {
    ctx.beginPath()
    ctx.arc(0, 0, 26, sign * 1.95 - 0.52, sign * 1.95 + 0.52)
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.moveTo(13, 0)
  ctx.lineTo(-8, -10)
  ctx.lineTo(-4, 0)
  ctx.lineTo(-8, 10)
  ctx.closePath()
  ctx.fillStyle = '#edfffc'
  ctx.fill()
  ctx.restore()
  if (p.phase !== 'active') {
    ctx.beginPath()
    ctx.arc(
      0,
      0,
      36,
      -Math.PI / 2,
      Math.PI * (1.5 - (2 * p.ticks) / (p.phase === 'launch' ? 180 : 300)),
    )
    ctx.strokeStyle = p.phase === 'exit' ? '#ffbf69' : '#78ffe1'
    ctx.lineWidth = 2.5
    ctx.stroke()
  }
  if (zoom > 0.32) {
    ctx.fillStyle = '#040b14'
    ctx.fillRect(-19, -45, 38, 6)
    ctx.fillStyle = p.hp > 40 ? '#60f1bc' : '#ff716c'
    ctx.fillRect(-18, -44, (36 * p.hp) / 100, 4)
  }
  ctx.restore()
}
