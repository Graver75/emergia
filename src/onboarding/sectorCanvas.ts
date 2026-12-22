import type { SectorView } from './sector'
import { appearance } from '../beta/appearance'
import { starter } from '../beta/policy'
import defaults from '../protocol/defaults.json'

// Only interpolate two acknowledged frames. The client never advances the sector.
export function sectorCanvas(canvas: HTMLCanvasElement, first: SectorView, spec = starter.spec) {
  const ctx = canvas.getContext('2d')!
  const look = appearance(spec)
  let current = first,
    previous = first,
    frame = 0,
    start = 0,
    duration = 0
  function paint(now = performance.now()) {
    cancelAnimationFrame(frame)
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
    }
    const a = duration ? Math.min(1, Math.max(0, (now - start) / duration)) : 1
    const z = Math.min(w, h) / 313
    ctx.setTransform(ratio, 0, 0, ratio, (w * ratio) / 2, (h * ratio) / 2)
    ctx.clearRect(-w / 2, -h / 2, w, h)
    ctx.scale(z, z)
    const arc = (x: number, y: number, r: number, fill: string, stroke = '', line = 0.5) => {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      if (fill) {
        ctx.fillStyle = fill
        ctx.fill()
      }
      if (stroke) {
        ctx.lineWidth = line
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
    }
    ctx.lineWidth = 0.4
    ctx.strokeStyle = '#5eacd52c'
    ctx.beginPath()
    for (let i = -150; i <= 150; i += 25) {
      ctx.moveTo(-145, i)
      ctx.lineTo(145, i)
      ctx.moveTo(i, -145)
      ctx.lineTo(i, 145)
    }
    ctx.stroke()
    for (const r of [70, 104, 138]) arc(0, 0, r, '', '#508fa73d')
    for (let i = 0; i < 120; i++) {
      const t = (i * Math.PI) / 60
      const x = Math.cos(t),
        y = Math.sin(t),
        r = i % 10 === 0 ? 143 : 140
      ctx.beginPath()
      ctx.moveTo(137 * x, 137 * y)
      ctx.lineTo(r * x, r * y)
      ctx.strokeStyle = i % 10 === 0 ? '#84c4ef' : '#407195'
      ctx.stroke()
    }
    const { base } = current
    const items = current.items
    for (const item of items) {
      const x = item.x - base.x,
        y = item.y - base.y
      arc(x, y, 5, '#ffb24020')
      arc(x, y, 2, '#ffda79', '#ffb43e')
    }
    arc(0, 0, 40, '#46ffe30c', '#3dc6b875')
    arc(0, 0, 22, '#1ddfb419', '#52e3cd', 0.9)
    arc(0, 0, 18, '#07212a', '#55d5c6')
    ctx.beginPath()
    for (let i = 0; i <= 6; i++) {
      const t = (i * Math.PI) / 3
      ctx.lineTo(8 * Math.cos(t), 8 * Math.sin(t))
    }
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#5bf3d5'
    ctx.stroke()
    arc(0, 0, 3, '#5bf3d5')
    ctx.font = '600 6px monospace'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#78eadb'
    ctx.fillText('БАЗА', 0, 32)
    for (const [i, tank] of current.units.entries()) {
      const old = previous.units[i]
      const x = old.x + (tank.x - old.x) * a - base.x,
        y = old.y + (tank.y - old.y) * a - base.y
      const cargo = tank.cargo
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(0.79, 0.79)
      const t = { x: 0, y: 0, angle: tank.angle }
      window.tankArt.glow(ctx, t, look.color, 39)
      window.tankArt.paint(ctx, t, look, look.color, true, defaults.snapshot)
      ctx.restore()
      if (cargo) {
        arc(x + 10, y - 9, 6.1, '#ffcf6a', '#372a10')
        ctx.fillStyle = '#211200'
        ctx.font = 'bold 8px monospace'
        ctx.fillText(String(cargo), x + 10, y - 6)
      }
    }
    if (a < 1) frame = requestAnimationFrame(paint)
  }
  const ro = new ResizeObserver(() => paint())
  ro.observe(canvas)
  paint()
  return {
    update(next: SectorView, snap = false) {
      previous = current
      current = next
      start = performance.now()
      duration = snap ? 0 : Math.min(580, (Math.max(0, next.tick - previous.tick) * 1000) / 60)
      paint()
    },
    close() {
      cancelAnimationFrame(frame)
      ro.disconnect()
    },
  }
}
