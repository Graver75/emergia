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
      hull: 'operator',
      inputs: ['ring', 'body'],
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
  ctx.lineCap = 'round'
  ctx.strokeStyle = 'rgba(255,255,255,.72)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3
    ctx.lineTo(11 * Math.cos(a), 11 * Math.sin(a))
  }
  ctx.closePath()
  ctx.stroke()
  ctx.strokeStyle = '#edfffc'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(15, -6)
  ctx.lineTo(20, 0)
  ctx.lineTo(15, 6)
  ctx.stroke()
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
