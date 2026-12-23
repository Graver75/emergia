import type { DemoLeg } from '../assistant/demoRoute'

type Project = (x: number, y: number) => [number, number]

// Screen-space symbols keep the same weight while the map zooms or wraps.
export function paintTrail(
  ctx: CanvasRenderingContext2D,
  legs: DemoLeg[],
  project: Project,
  active: number,
  fraction?: number,
  live = false,
) {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const weight = live ? 0.6 : 1
  const order = legs.map((_, i) => i).filter((i) => i !== active)
  if (legs[active]) order.push(active)
  for (const i of order) {
    const { points, color } = legs[i]
    const path = points.map((p) => project(p.x, p.y))
    const focus = i === active
    const lengths = path.slice(1).map(([x, y], j) => Math.hypot(x - path[j][0], y - path[j][1]))
    let left = lengths.reduce((a, b) => a + b, 0) * (fraction ?? 0)
    ctx.globalAlpha = focus ? 1 : 0.56
    ctx.setLineDash([])
    ctx.beginPath()
    for (const [x, y] of path) ctx.lineTo(x, y)
    ctx.lineWidth = (focus ? 9 : 6) * weight
    ctx.strokeStyle = '#04111cda'
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = (focus ? 4 : 2.8) * weight
    ctx.setLineDash(focus ? [] : [8 * weight, 8 * weight])
    ctx.stroke()
    ctx.setLineDash([])
    let ghost
    for (let j = 0; j < lengths.length; j++) {
      const [x, y] = path[j],
        [u, v] = path[j + 1]
      const len = lengths[j],
        angle = Math.atan2(v - y, u - x)
      if (!len) continue
      if (focus && fraction != null && !ghost && (left <= len || j === lengths.length - 1))
        ghost = [x + ((u - x) * left) / len, y + ((v - y) * left) / len, angle]
      left -= len
      for (let d = 0.5 * (len % (96 * weight) || 96 * weight); d < len - 14 * weight; d += 96 * weight) {
        if (d < 19 * weight) continue
        ctx.save()
        ctx.translate(x + ((u - x) * d) / len, y + ((v - y) * d) / len)
        ctx.rotate(angle)
        ctx.scale(weight, weight)
        ctx.beginPath()
        ctx.moveTo(-5, -7)
        ctx.lineTo(3, 0)
        ctx.lineTo(-5, 7)
        ctx.lineWidth = 7
        ctx.strokeStyle = '#061a27'
        ctx.stroke()
        ctx.lineWidth = 3.5
        ctx.strokeStyle = focus ? '#f5ffff' : color
        ctx.stroke()
        ctx.restore()
      }
    }
    const [ex, ey] = path[path.length - 1]
    ctx.beginPath()
    ctx.arc(ex, ey, (focus ? 8 : 5) * weight, 0, Math.PI * 2)
    ctx.fillStyle = '#091825'
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = 3 * weight
    ctx.stroke()
    if (ghost) {
      ctx.save()
      ctx.translate(ghost[0], ghost[1])
      ctx.rotate(ghost[2])
      ctx.shadowColor = color
      ctx.shadowBlur = 14
      ctx.fillStyle = 'white'
      ctx.lineWidth = 4
      ctx.strokeStyle = '#072032'
      ctx.beginPath()
      ctx.moveTo(16, 0)
      ctx.lineTo(-11, 11)
      ctx.lineTo(-6, 0)
      ctx.lineTo(-11, -11)
      ctx.closePath()
      ctx.stroke()
      ctx.fill()
      ctx.restore()
    }
  }
  ctx.restore()
}
