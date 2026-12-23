import type { LivingState, Meteor, Mob } from './living'
import type { Point } from './state'
import { tendril } from './migo'
import { breakTicks, type OreBreak } from './oreBreak'

type Context = CanvasRenderingContext2D
const tau = Math.PI * 2
function circle(ctx: Context, p: Point, r: number) {
  ctx.moveTo(p.x + r, p.y)
  ctx.arc(p.x, p.y, r, 0, tau)
}
function dot(ctx: Context, p: Point, r: number, color: string) {
  ctx.fillStyle = color
  ctx.beginPath()
  circle(ctx, p, r)
  ctx.fill()
}
type VeinImage = { canvas: HTMLCanvasElement; points: Point[]; x: number; y: number }
const veinImages = new WeakMap<Context, { entries: Map<string, VeinImage>; pixels: number }>()
const pixelBudget = 4 * 1024 * 1024

// The server and lab may replace arrays even when the ore is unchanged.
// Check the actual geometry, including removed chunks inside a tunnel.
export function drawVein(ctx: Context, chunks: Point[], scale = 1) {
  if (!chunks.length) return
  if (typeof document === 'undefined' || chunks.length < 4) return paintVein(ctx, chunks, scale)
  let cache = veinImages.get(ctx)
  if (!cache) {
    cache = { entries: new Map(), pixels: 0 }
    veinImages.set(ctx, cache)
  }
  const { entries } = cache
  const resolution =
    scale <= 0.22 ? 0.25 : scale <= 0.6 ? 0.625 : scale <= 1.25 ? 1.25 : scale <= 2 ? 2 : 3
  const key = resolution + ':' + chunks[0].x + ',' + chunks[0].y
  let image = entries.get(key)
  if (image) entries.delete(key)
  if (
    !image ||
    image.points.length !== chunks.length ||
    image.points.some((p, i) => p.x !== chunks[i].x || p.y !== chunks[i].y)
  ) {
    if (image) cache.pixels -= image.canvas.width * image.canvas.height
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (const p of chunks) {
      left = Math.min(left, p.x - 14)
      top = Math.min(top, p.y - 14)
      right = Math.max(right, p.x + 14)
      bottom = Math.max(bottom, p.y + 14)
    }
    const width = Math.ceil((right - left) * resolution)
    const height = Math.ceil((bottom - top) * resolution)
    const pixels = width * height
    // A hand-drawn vein can span the whole map or wrap across its edge.
    if (pixels > pixelBudget / 2 || width > 4096 || height > 4096) return paintVein(ctx, chunks, scale)
    for (const [id, old] of entries) {
      if (cache.pixels + pixels <= pixelBudget && entries.size < 96) break
      cache.pixels -= old.canvas.width * old.canvas.height
      entries.delete(id)
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const layer = canvas.getContext('2d')
    if (!layer) return paintVein(ctx, chunks, scale)
    layer.setTransform(resolution, 0, 0, resolution, -left * resolution, -top * resolution)
    paintVein(layer, chunks, scale <= 0.22 ? 0.22 : resolution)
    cache.pixels += pixels
    image = { canvas, x: left, y: top, points: chunks.map(({ x, y }) => ({ x, y })) }
  }
  entries.set(key, image)
  const { canvas, x, y } = image
  ctx.drawImage(canvas, x, y, canvas.width / resolution, canvas.height / resolution)
}

function paintVein(ctx: Context, chunks: Point[], scale: number) {
  ctx.save()
  // Paint only inside the physical outline, even when the middle is mined.
  ctx.beginPath()
  for (const p of chunks) circle(ctx, p, 10)
  ctx.strokeStyle = '#ffae4f'
  ctx.lineWidth = Math.min(3, 1.5 / scale)
  ctx.stroke()
  ctx.fillStyle = scale <= 0.22 ? '#ffae4f' : '#723814'
  ctx.fill()
  if (scale > 0.22) {
    ctx.save()
    ctx.clip()
    ctx.beginPath()
    for (let i = 0; i < chunks.length; i++) {
      const p = chunks[i]
      for (let j = i + 1; j < Math.min(i + 24, chunks.length); j++) {
        const q = chunks[j]
        if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 > 400) continue
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(q.x, q.y)
      }
    }
    ctx.lineWidth = 7
    ctx.strokeStyle = '#c26b24'
    ctx.stroke()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = '#ffbf5b'
    ctx.stroke()
    const glints = new Path2D()
    ctx.beginPath()
    for (const p of chunks) {
      // Each facet stays in place when nearby chunks are excavated.
      const phase = p.x * 0.79 + p.y * 1.37
      const size = 6 + Math.sin(phase) * 2
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(phase * 2.35)
      ctx.moveTo(-size, 0)
      ctx.lineTo(1, -size)
      ctx.lineTo(size, 2)
      ctx.lineTo(1, size)
      ctx.closePath()
      ctx.restore()
      const cos = Math.cos(phase * 2.35),
        sin = Math.sin(phase * 2.35)
      glints.moveTo(p.x - size * cos, p.y - size * sin)
      glints.lineTo(p.x + cos + size * sin, p.y + sin - size * cos)
      glints.lineTo(p.x - 2 * sin, p.y + 2 * cos)
      glints.closePath()
    }
    ctx.fillStyle = '#e07b2a'
    ctx.fill()
    ctx.fillStyle = '#ffd480'
    ctx.fill(glints)
    ctx.restore()
  }
  ctx.restore()
}

// Draw a small faceted crystal only over a known part of a large deposit.
// The client has no information about the core or the size behind the fog.
export function veinMarker(ctx: Context, chunks: Point[], scale: number) {
  if (chunks.length < 48 || scale > 0.55) return
  const { x, y } = chunks.reduce((top, p) => (p.y < top.y ? p : top))
  ctx.save()
  ctx.translate(x, y - 11)
  ctx.scale(1 / scale, 1 / scale)
  ctx.translate(0, -10)
  ctx.beginPath()
  ctx.moveTo(0, -7)
  ctx.lineTo(6, -2)
  ctx.lineTo(4, 3)
  ctx.lineTo(0, 7)
  ctx.lineTo(-5, 2)
  ctx.lineTo(-6, -2)
  ctx.closePath()
  ctx.lineJoin = 'round'
  ctx.lineWidth = 4
  ctx.strokeStyle = '#071523'
  ctx.stroke()
  ctx.fillStyle = '#ffae3d'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(0, -7)
  ctx.lineTo(1, -2)
  ctx.lineTo(-6, -2)
  ctx.closePath()
  ctx.fillStyle = '#fff5c0'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(1, -2)
  ctx.lineTo(6, -2)
  ctx.lineTo(0, 7)
  ctx.closePath()
  ctx.fillStyle = '#cd591a'
  ctx.fill()
  ctx.restore()
}

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)')

export function drawOreBreak(ctx: Context, cut: OreBreak, tick: number, scale: number) {
  const t = (tick - cut.tick) / breakTicks
  if (t < 0 || t >= 1) return
  const progress = 1 - (1 - t) ** 3
  const seed = cut.x * 0.79 + cut.y * 1.37
  const quiet = reducedMotion && reducedMotion.matches
  ctx.save()
  ctx.translate(cut.x, cut.y)
  const opacity = ctx.globalAlpha
  // A hot edge follows the fracture, then dissolves before the last chips.
  ctx.globalAlpha = opacity * (1 - t) ** 3
  ctx.beginPath()
  ctx.arc(0, 0, quiet ? 10 : 8 + 16 * progress, 0, tau)
  ctx.fillStyle = '#ffb43652'
  ctx.fill()
  ctx.lineWidth = Math.max(1.5 / scale, 2)
  ctx.strokeStyle = '#fff4bd'
  ctx.stroke()
  if (!quiet && scale > 0.22) {
    for (let i = 0; i < 9; i++) {
      const a = seed + (i * tau) / 9 + Math.sin(seed + i * 7) * 0.21
      const travel = 5 + progress * (24 + 12 * Math.cos(seed + i * 11))
      const size = (i % 3 === 0 ? 4.5 : 2.8) * (1 - t * t)
      ctx.save()
      ctx.rotate(a)
      ctx.translate(travel, 0)
      ctx.globalAlpha = opacity * (1 - t * t)
      if (i % 2 && t < 0.55) {
        ctx.fillStyle = '#ffdf8a'
        ctx.fillRect(-10 * (1 - t), -0.65, 10 * (1 - t), 1.3)
      }
      ctx.rotate((i % 2 ? 1 : -1) * (t * 5 + seed))
      ctx.beginPath()
      ctx.moveTo(-size, -size * 0.6)
      ctx.lineTo(size * 1.4, 0)
      ctx.lineTo(-size * 0.5, size)
      ctx.closePath()
      ctx.fillStyle = ['#ff9b37', '#fff1aa', '#ffbe50'][i % 3]
      ctx.fill()
      ctx.restore()
    }
  }
  ctx.restore()
}

function warning(ctx: Context, m: Meteor, tick: number, scale: number) {
  const danger = m.damage > 0
  const color = danger ? '#ff8b79' : '#ffce70'
  const remain = Math.max(0, (m.at - tick) / 60)
  ctx.save()
  ctx.translate(m.x, m.y)
  ctx.lineWidth = 1.6 / scale
  ctx.strokeStyle = color
  ctx.fillStyle = danger ? '#f2424840' : '#ffbe3f19'
  ctx.beginPath()
  ctx.arc(0, 0, m.inner, 0, tau)
  ctx.fill()
  ctx.stroke()
  if (danger) {
    ctx.save()
    ctx.clip()
    ctx.globalAlpha = 0.6
    ctx.beginPath()
    for (let d = -m.inner * 2; d <= m.inner * 2; d += 10) {
      ctx.moveTo(d - m.inner, m.inner)
      ctx.lineTo(d + m.inner, -m.inner)
    }
    ctx.stroke()
    ctx.restore()
    ctx.beginPath()
    ctx.arc(0, 0, m.outer, 0, tau)
    ctx.setLineDash([6, 6])
    ctx.stroke()
    ctx.setLineDash([])
    const r = m.inner + 14 + ((tick % 36) / 36) * (m.outer - m.inner - 21)
    for (let i = 0; i < 8; i++) {
      ctx.rotate(tau / 8)
      ctx.beginPath()
      ctx.moveTo(r - 6, -6)
      ctx.lineTo(r, 0)
      ctx.lineTo(r - 6, 6)
      ctx.stroke()
    }
  }
  ctx.lineWidth = 3 / scale
  ctx.beginPath()
  ctx.arc(0, 0, m.inner + 5, -tau / 4, tau * (Math.min(1, remain / 3) - 0.25))
  ctx.stroke()
  if (scale > 0.18) {
    if (danger) ctx.translate(0, -m.outer - 15 / scale)
    ctx.scale(1 / scale, 1 / scale)
    const label = (danger ? 'Удар' : 'Руда') + ' · ' + remain.toFixed(1) + ' с'
    ctx.font = '600 12px system-ui'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#081523f2'
    const width = ctx.measureText(label).width + 14
    ctx.fillRect(-width / 2, -10, width, 20)
    ctx.fillStyle = color
    ctx.fillText(label, 0, 4)
  }
  ctx.restore()
}

function drawMob(ctx: Context, m: Mob, tick: number, scale: number) {
  const r = m.r
  if (m.hp <= 0) {
    ctx.strokeStyle = '#ad92ae'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(m.x, m.y, r, 0, 2.1)
    ctx.moveTo(m.x - r, m.y)
    ctx.arc(m.x, m.y, r, Math.PI, 4.7)
    ctx.stroke()
    return
  }
  const tint = m.kind === 'repairer' ? '#86effa' : m.kind === 'scout' ? '#ffad7b' : '#ffa0d7'
  if (scale < 0.17) {
    dot(ctx, m, Math.max(r, 2 / scale), tint)
    return
  }
  ctx.lineCap = 'round'
  const aura = ctx.createRadialGradient(m.x, m.y, 2, m.x, m.y, 2.1 * r)
  aura.addColorStop(0, tint + '66')
  aura.addColorStop(1, tint + '00')
  ctx.fillStyle = aura
  ctx.fillRect(m.x - 2.1 * r, m.y - 2.1 * r, 4.2 * r, 4.2 * r)
  if (m.kind === 'turret' && m.limbs.some((l) => l.kind === 'gun' && l.hp)) {
    const start = m.angle - 0.38,
      end = m.angle + 0.38
    ctx.beginPath()
    ctx.moveTo(m.x, m.y)
    ctx.arc(m.x, m.y, r + 60, start, end)
    ctx.closePath()
    ctx.fillStyle = m.limbs.some((l) => l.charge) ? '#ff72842d' : '#fa57aa11'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(m.x, m.y, r + 60, start, end)
    ctx.strokeStyle = '#ff7eac8a'
    ctx.lineWidth = 1
    ctx.stroke()
  }
  for (const l of m.limbs) {
    if (!l.growth) continue
    ctx.beginPath()
    ctx.moveTo(m.x, m.y)
    for (let j = 1; j <= 6; j++) {
      const p = tendril(m, l, j / 6)
      ctx.lineTo(p.x, p.y)
    }
    ctx.lineWidth = 6
    ctx.strokeStyle = '#9944bc85'
    ctx.stroke()
    ctx.lineWidth = l.kind === 'sense' ? 1.5 : 2.5
    ctx.strokeStyle = tint
    ctx.stroke()
    dot(ctx, l, 2 + 2 * l.growth, l.kind === 'gun' ? '#ff6593' : tint)
    if (l.charge) {
      const p = tendril(m, l, l.charge)
      dot(ctx, p, 8, tint + '70')
      dot(ctx, p, 4, '#fff7ec')
    }
  }
  ctx.save()
  ctx.translate(m.x, m.y)
  ctx.rotate(m.angle)
  ctx.lineWidth = 1.6
  ctx.strokeStyle = '#e092ec'
  // Short sensory corona and translucent pleated membranes.
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.39
    ctx.beginPath()
    ctx.moveTo(r * 0.72 * Math.cos(a), r * 0.72 * Math.sin(a))
    ctx.lineTo((r + 6) * Math.cos(a), (r + 6) * Math.sin(a))
    ctx.stroke()
  }
  for (const side of [-1, 1]) {
    const flow = Math.sin(tick * 0.09 + m.id + side) * 4
    ctx.fillStyle = '#d275f93a'
    ctx.beginPath()
    ctx.moveTo(0, r * side)
    ctx.quadraticCurveTo(-r * 0.95, side * r * 1.6, -r * 1.94, side * r * 0.93 + flow)
    ctx.quadraticCurveTo(-r * 1.1, side * r * 0.71, -r * 0.78, 0)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
  if (m.kind === 'scout') {
    ctx.strokeStyle = tint
    for (const side of [-1, 1]) {
      ctx.beginPath()
      ctx.moveTo(-2, side * 10)
      ctx.quadraticCurveTo(-15, side * 18, -28, side * 8 + Math.sin(tick * 0.1 + m.id) * 3)
      ctx.stroke()
    }
  }
  if (m.kind === 'turret') {
    ctx.beginPath()
    ctx.moveTo(r + 12, -10)
    ctx.lineTo(r + 24, 0)
    ctx.lineTo(r + 12, 10)
    ctx.stroke()
  }
  ctx.restore()
  dot(ctx, m, r, '#321a47')
  ctx.strokeStyle = tint
  ctx.stroke()
  dot(ctx, m, r * 0.77, '#994d9d')
  dot(ctx, m, r * 0.49, m.kind === 'scout' ? tint : '#ffb2da')
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * tau + tick * 0.014
    dot(ctx, { x: m.x + r * 0.27 * Math.cos(a), y: m.y + r * 0.27 * Math.sin(a) }, r * 0.155, '#fff1c6')
  }
  if (m.hp < m.maxHp) {
    ctx.fillStyle = '#100b1f'
    ctx.fillRect(m.x - r, m.y - r - 11, 2 * r, 4)
    ctx.fillStyle = tint
    ctx.fillRect(m.x - r, m.y - r - 11, (2 * r * m.hp) / m.maxHp, 4)
  }
}
export function drawLiving(ctx: Context, state: LivingState | undefined, tick: number, scale = 1) {
  if (!state) return
  ctx.save()
  for (const n of state.nests) {
    dot(ctx, n, 40, '#cd61ff33')
    ctx.strokeStyle = '#b283e0'
    ctx.lineWidth = 2
    ctx.stroke()
    dot(ctx, n, 16, '#a559b9')
    for (let i = 0; i < 8; i++) {
      const a = (i * tau) / 8 + tick * 0.004
      const p = { x: n.x + 27 * Math.cos(a), y: n.y + 27 * Math.sin(a) }
      dot(ctx, p, 5, n.stock > i ? '#ffd3f3' : '#8346ad')
    }
  }
  for (const m of state.mobs) drawMob(ctx, m, tick, scale)
  for (const m of state.meteors) warning(ctx, m, tick, scale)
  ctx.restore()
}
