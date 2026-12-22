import type { Point } from '../engine/state'
import { appearance } from '../beta/appearance'
import { starter } from '../beta/policy'
import defaults from '../protocol/defaults.json'
import { lessonScene, type LessonFrame } from './lesson'

export const mint = '#66f4d2',
  coral = '#ff927f',
  gold = '#ffd178',
  ink = '#f1f8ff',
  muted = '#a0b7cf',
  violet = '#c9aeff',
  blue = '#8ed3ff'
export const tone = (n: number) => (Math.abs(n) < 1e-5 ? muted : n < 0 ? coral : mint)
export function number(n: number, precision = 2) {
  const magnitude = Math.abs(n).toFixed(precision)
  return +magnitude ? (n < 0 ? '−' : '+') + magnitude.replace('.', ',') : '0'
}
export function direction(n: number, axis: 'x' | 'y') {
  if (Math.abs(n) < 1e-5) return 'нет тяги'
  return axis === 'x' ? (n < 0 ? 'влево' : 'вправо') : n < 0 ? 'вверх' : 'вниз'
}

type Ctx = CanvasRenderingContext2D
export function start(canvas: HTMLCanvasElement) {
  const ratio = Math.min(3, window.devicePixelRatio || 1)
  const { clientWidth: w, clientHeight: h } = canvas
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
  }
  const c = canvas.getContext('2d')!
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  c.clearRect(0, 0, w, h)
  return { c, w, h }
}
export function watchSize(signal: AbortSignal, draw: () => void, ...els: HTMLElement[]) {
  const observer = new ResizeObserver(draw)
  els.forEach((el) => observer.observe(el))
  signal.addEventListener('abort', () => observer.disconnect())
  draw()
}
export function text(
  c: Ctx,
  x: number,
  y: number,
  title: string,
  color = ink,
  size = 13,
  align: CanvasTextAlign = 'center',
  mono = false,
) {
  c.fillStyle = color
  c.textAlign = align
  c.textBaseline = 'middle'
  c.font = '600 ' + size + 'px ' + (mono ? 'Consolas, monospace' : '"Segoe UI", system-ui, sans-serif')
  c.fillText(title, x, y)
}
export function circle(c: Ctx, x: number, y: number, r: number, fill: string, stroke = '', width = 1) {
  c.beginPath()
  c.arc(x, y, r, 0, 2 * Math.PI)
  c.fillStyle = fill
  c.fill()
  if (stroke) {
    c.lineWidth = width
    c.strokeStyle = stroke
    c.stroke()
  }
}
function glow(c: Ctx, x: number, y: number, r: number, color: string) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, r)
  gradient.addColorStop(0, color + '70')
  gradient.addColorStop(1, color + '00')
  c.fillStyle = gradient
  c.fillRect(x - r, y - r, r * 2, r * 2)
}
export function line(c: Ctx, a: Point, b: Point, color: string, width = 1) {
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function arrow(c: Ctx, p: Point, angle: number, length: number, color: string, width = 2.5) {
  c.save()
  c.translate(p.x, p.y)
  c.rotate(angle)
  c.strokeStyle = color
  c.lineWidth = width
  c.lineCap = c.lineJoin = 'round'
  c.beginPath()
  c.moveTo(0, 0)
  c.lineTo(length, 0)
  c.moveTo(length - 7, -5)
  c.lineTo(length, 0)
  c.lineTo(length - 7, 5)
  c.stroke()
  c.restore()
}

function home(c: Ctx, x: number, y: number, r: number) {
  glow(c, x, y, Math.min(2 * r, 108), mint)
  c.save()
  c.translate(x, y)
  c.setLineDash([4, 3])
  circle(c, 0, 0, r, '#0e4548bb', mint)
  c.setLineDash([])
  const scale = Math.min(1.7, r / 25)
  c.scale(scale, scale)
  c.beginPath()
  for (let i = 0; i < 6; i++)
    c.lineTo(14 * Math.sin((Math.PI * i) / 3), 14 * Math.cos((Math.PI * i) / 3))
  c.closePath()
  c.lineWidth = 2.3
  c.strokeStyle = mint
  c.stroke()
  circle(c, 0, 0, 6, mint, ink)
  c.restore()
}
const look = appearance(starter.spec)
function courier(c: Ctx, p: Point, r: number, cargo: number) {
  c.save()
  c.translate(p.x, p.y)
  c.scale(r / 16, r / 16)
  const tank = { x: 0, y: 0, angle: -Math.PI / 2 }
  window.tankArt.glow(c, tank, look.color, 39)
  window.tankArt.paint(c, tank, look, look.color, true, defaults.snapshot)
  for (let i = 0; i < cargo; i++)
    circle(c, (i - 0.5 * (cargo - 1)) * 9, 14, 4, '#fff3b7', '#6c411f', 1.5)
  c.restore()
}
function crystal(c: Ctx, x: number, y: number, r: number, visible = true) {
  c.save()
  if (!visible) c.globalAlpha = 0.55
  glow(c, x, y, r * 3.1, gold)
  circle(c, x, y, r * 1.7, '#ed882211', '#ffc45055')
  c.translate(x, y)
  c.rotate(Math.PI / 4)
  c.fillStyle = gold
  c.fillRect(-r * 0.7, -r * 0.7, r * 1.4, r * 1.4)
  c.fillStyle = '#ffeca9'
  c.fillRect(-r * 0.7, -r * 0.7, r * 0.65, r * 1.4)
  c.fillStyle = '#e49a39'
  c.fillRect(r * 0.1, r * 0.1, r * 0.6, r * 0.6)
  c.restore()
}

export function paintRadar(
  canvas: HTMLCanvasElement,
  radius: number,
  cargo: number,
  seen: boolean,
  fx: number,
  fy: number,
) {
  const { c, w, h } = start(canvas)
  if (!w || !h) return
  const p = { x: w / 2, y: h / 2 },
    s = Math.min((w - 28) / 240, h / 188)
  const base = p.x - 100 * s,
    loot = p.x + 90 * s,
    font = w < 350 ? 11 : 13
  c.setLineDash([6, 5])
  circle(c, p.x, p.y, radius * s, seen ? '#167d843c' : '#25629a3d', seen ? '#46c9b8' : '#599ecc', 1.4)
  line(c, { x: p.x, y: 34 }, { x: p.x, y: h - 34 }, '#43799c99')
  line(c, { x: 10, y: p.y }, { x: w - 10, y: p.y }, '#43799c99')
  c.setLineDash([])
  text(c, p.x, 19, '↑ −Y вверх', violet, font)
  text(c, p.x, h - 17, '↓ +Y вниз', violet, font)
  text(c, Math.max(49, base), p.y - 42, '← −X влево', blue, font)
  text(c, Math.min(w - 52, loot), p.y - 42, '+X вправо →', blue, font)
  home(c, base, p.y, Math.min(25, s * 19))
  text(c, Math.max(24, base), p.y + 39, 'База', mint, font)
  crystal(c, loot, p.y, 10, seen)
  text(c, Math.min(w - 44, loot), p.y + 39, 'Материал', gold, font)
  text(c, Math.min(w - 44, loot), p.y + 55, '90 ед.', muted, font - 1)
  const angle = Math.atan2(fy, fx)
  const length = Math.min(s * 62, (h / 2 - 37) / Math.abs(Math.sin(angle)))
  arrow(c, p, angle, length, ink, 3)
  courier(c, p, Math.min(21, s * 18), cargo)
  text(c, p.x, p.y + 44, cargo ? '1 из 12 ◆' : 'Пусто', ink, font)
}

type Overlay = { target?: Point; miss?: Point; route?: boolean; guide?: Point }
const homePoint = { x: 0, y: 0 }
const landmarks = [homePoint, lessonScene.start, ...lessonScene.items]
export function paintTrack(
  canvas: HTMLCanvasElement,
  frames: LessonFrame[],
  tick: number,
  overlay?: Overlay,
  partner?: Point,
) {
  const { c, w, h } = start(canvas)
  if (!w || !h) return () => homePoint
  const frame = frames[Math.min(tick, frames.length - 1)]
  const xs = landmarks.map((a) => a.x),
    ys = landmarks.map((a) => a.y)
  const x0 = Math.min(...xs, frame.x, partner?.x ?? 0),
    x1 = Math.max(...xs, frame.x, partner?.x ?? 0)
  const y0 = Math.min(...ys, frame.y, partner?.y ?? 0),
    y1 = Math.max(...ys, frame.y, partner?.y ?? 0)
  const mini = w < 275,
    font = w < 360 ? 11 : 13
  const side = Math.min(w * 0.16, mini ? 24 : Math.max(46, w * 0.145))
  const scale = Math.max(
    0.01,
    Math.min((w - side * 2) / (x1 - x0), (h - 2 * Math.min(h * 0.36, 72)) / (y1 - y0 || 1)),
  )
  const cx = (x0 + x1) / 2,
    cy = (y0 + y1) / 2
  const project = (a: Point) => ({ x: w / 2 + (a.x - cx) * scale, y: h / 2 + (a.y - cy) * scale })
  const inverse = (x: number, y: number) => ({
    x: cx + (x - w / 2) / scale,
    y: cy + (y - h / 2) / scale,
  })
  const p = project(frame),
    base = project(homePoint)
  const radius = Math.max(mini ? 9 : 14, Math.min(scale * 16, 31))
  const docking = Math.max(4, Math.min(scale * 40, side - 4, base.y - 7))
  if (overlay) {
    if (overlay.route) {
      c.setLineDash([6, 6])
      const path = [lessonScene.start, ...lessonScene.items, homePoint].map(project)
      for (let i = 1; i < path.length; i++) line(c, path[i - 1], path[i], mint + 'b8', 2)
      c.setLineDash([])
    }
    if (overlay.miss) {
      const m = project(overlay.miss)
      circle(c, m.x, m.y, 13, '#481c30a0', coral, 1.5)
      text(c, m.x, m.y, '×', coral, 18)
    }
  }
  home(c, base.x, base.y, docking)
  text(c, base.x, Math.min(h - 13, base.y + docking + 15), 'База', mint, font)
  for (const item of lessonScene.items) {
    if (!frame.remaining.includes(item.id)) continue
    const a = project(item)
    const r = Math.min(14, Math.max(mini ? 5 : 8, scale * 6))
    crystal(c, a.x, a.y, r)
    text(c, a.x, a.y + (item.y > 0 ? 1 : -1) * (2 * r + 11), '+1 ◆', gold, font)
  }
  c.beginPath()
  for (let i = 0; i <= Math.min(tick, frames.length - 1); i++) {
    const a = project(frames[i])
    c.lineTo(a.x, a.y)
  }
  c.strokeStyle = gold + '99'
  c.lineWidth = 2
  c.stroke()
  if (overlay) {
    if (overlay.target) {
      const t = project(overlay.target)
      circle(c, t.x, t.y, 14, 'transparent', blue, 2)
      circle(c, t.x, t.y, 4, blue)
    }
    if (overlay.guide) {
      const g = project(overlay.guide)
      arrow(c, p, Math.atan2(g.y - p.y, g.x - p.x), radius + 43, mint, 2)
    }
    if (Math.hypot(frame.vx, frame.vy) > 1)
      arrow(c, p, Math.atan2(frame.vy, frame.vx), radius + 25, violet, 2)
    if (Math.hypot(frame.fx, frame.fy) > 0.01)
      arrow(c, p, Math.atan2(frame.fy, frame.fx), radius + 13, ink)
  }
  courier(c, p, radius, frame.cargo)
  if (overlay) {
    c.save()
    c.shadowColor = '#030812'
    c.shadowBlur = 5
    text(c, 10, 17, '← −X влево', blue, font, 'left')
    text(c, w - 10, 17, '+X вправо →', blue, font, 'right')
    text(c, w / 2, 17, '↑ −Y вверх', violet, font)
    text(c, w / 2, h - 15, '↓ +Y вниз', violet, font)
    c.restore()
  }
  return inverse
}
