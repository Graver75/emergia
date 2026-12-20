import { create, deterministic, zeros, backward, forward, type Spec } from '../brain/net'
import { adam, apply } from '../brain/ppo'
import courier from '../protocol/courier.json'
const brain = () => create(structuredClone(courier.spec) as Spec, { seed: 518 }, courier.weights)
import { appearance } from './appearance'
import defaults from '../protocol/defaults.json'
const palette = ['#58e2ca', '#ffd172', '#a9a0ff']
export function demo(ctx: CanvasRenderingContext2D) {
  const skin = appearance(courier.spec as Spec)
  const units = palette.map((color, i) => ({
    color,
    b: brain(),
    x: Math.cos(i * 2.1) * 34,
    y: Math.sin(i * 2.1) * 34,
    load: false,
  }))
  let at = 0
  const dots = Array.from({ length: 64 }, (_, i) => ({
    x: Math.cos(i * 2.4) * (45 + i * 2.8),
    y: Math.sin(i * 2.4) * (45 + i * 2.8),
  }))
  return (now: number) => {
    const move = now - at >= 96
    if (move) at = now
    ctx.save()
    ctx.resetTransform()
    const x = innerWidth * 0.714,
      y = innerHeight * 0.49,
      scale = Math.min(innerWidth / 1440, innerHeight / 900)
    const glow = ctx.createRadialGradient(x, y, 1, x, y, 630 * scale)
    glow.addColorStop(0, '#12505a')
    glow.addColorStop(0.42, '#0d2b37')
    glow.addColorStop(1, '#06131f')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, innerWidth, innerHeight)
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    const tau = 2 * Math.PI
    function orbit(radius: number, stroke: string, start = 0, arc = tau, width = 1) {
      ctx.beginPath()
      ctx.arc(0, 0, radius, start, start + arc)
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.stroke()
    }
    function dial(radius: number, c: string, count: number) {
      orbit(radius, c + '42')
      for (let i = 0; i < count; i++) {
        const a = (tau * i) / count,
          b = radius - (i % 10 === 0 ? 12 : 5)
        ctx.beginPath()
        ctx.moveTo(radius * Math.cos(a), radius * Math.sin(a))
        ctx.lineTo(b * Math.cos(a), b * Math.sin(a))
        ctx.strokeStyle = c + (i % 10 === 0 ? 'aa' : '44')
        ctx.stroke()
      }
    }
    function ship(x: number, y: number, r: number, c: string, angle: number) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      const size = r / skin.kit.radius
      ctx.scale(size, size)
      window.tankArt.paint(ctx, { x: 0, y: 0, angle: -Math.PI / 2 }, skin, c, true, defaults.snapshot)
      ctx.restore()
    }
    function dot(x: number, y: number, r: number, c: string) {
      ctx.fillStyle = c
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    for (let i = 0; i < 580; i++)
      dot(((i * 73.9) % 1400) - 870, 480 * Math.sin(i * 3.1), i % 9 === 0 ? 1 : 0.5, '#61aac933')
    dial(315, '#75d9e8', 160)
    orbit(255, '#2b8a9644')
    orbit(195, '#77f9d588')
    dial(105, '#65ead7', 100)
    for (let i = 0; i < 4; i++) orbit(112, '#5ceed8ac', (i * Math.PI) / 2 + now * 0.0001, 0.48, 2)
    for (let i = 0; i < 11; i++) {
      const angle = i * 2.7 + now * 0.00007
      dot(195 * Math.cos(angle), 195 * Math.sin(angle), 3, '#66d6bd')
      dot(315 * Math.cos(angle * 2), 315 * Math.sin(angle * 2), 2, '#ffcb71')
    }
    for (const [x, y, c] of [
      [-220, -120, '#68afff'],
      [228, 120, '#b495fc'],
    ] as const) {
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.setLineDash([4, 5])
      ctx.quadraticCurveTo(x * 0.62, y * 1.35, x, y)
      ctx.strokeStyle = '#7edff5a6'
      ctx.stroke()
      ctx.setLineDash([])
      ship(x, y, 19, c, now * 0.0002)
      ctx.save()
      ctx.translate(x, y)
      dial(54, c, 60)
      ctx.restore()
    }
    for (const [name, x, y, targetX, targetY, color] of [
      ['РАЗВЕДЧИК', -350, -186, -220, -120, '#7acaff'],
      ['Курьер', 265, -135, 0, 0, '#ffd181'],
      ['СТАРАТЕЛЬ', 270, 234, 228, 120, '#c7abff'],
    ] as const) {
      ctx.strokeStyle = '#8bdddca0'
      ctx.beginPath()
      ctx.moveTo(targetX, targetY)
      ctx.lineTo(x < 0 ? -275 : 139, y)
      ctx.lineTo(x + Math.sign(x) * 25, y)
      ctx.stroke()
      ctx.font = name === 'Курьер' ? 'bold 16px Segoe UI' : 'bold 13px Consolas'
      ctx.fillStyle = color
      ctx.textAlign = x > 0 ? 'right' : 'left'
      ctx.fillText(name, x, y - 12)
    }
    ship(0, 0, 39, '#ffbd50', now * 0.00012)
    // Keep the live local courier demonstration around the schematic.
    for (const q of dots) if (Math.hypot(q.x, q.y) > 124) dot(q.x, q.y, 1.8, '#ffcb7180')
    for (const t of units) {
      const d = Math.hypot(t.x, t.y) || 1
      if (move) {
        const q = dots.reduce((a, z) =>
          Math.hypot(z.x - t.x, z.y - t.y) < Math.hypot(a.x - t.x, a.y - t.y) ? z : a,
        )
        const l = Math.hypot(q.x - t.x, q.y - t.y) || 1,
          obs = new Float32Array(107)
        obs[55] = +t.load / 12
        obs[95] = -t.x / d
        obs[96] = -t.y / d
        if (l < 64) {
          obs[63] = 1
          obs[66] = 1 - l / 64
          obs[67] = (q.x - t.x) / l
          obs[68] = (t.y - q.y) / l
        }
        const a = deterministic(t.b, obs)
        t.x += a[0] * 9
        t.y += a[1] * 9
        if (!t.load && l < 12) {
          t.load = true
          q.x = Math.cos(now) * 60
          q.y = Math.sin(now) * 60
        }
        if (t.load && d < 18) t.load = false
      }
      const angle = Math.atan2(t.y, t.x)
      const radius = 128 + Math.min(64, d * 0.4)
      dot(radius * Math.cos(angle), radius * Math.sin(angle), 3, t.load ? '#ffcd76' : t.color)
    }
    ctx.restore()
  }
}
export function lesson(root: HTMLElement, done: () => void) {
  const b = brain(),
    opt = adam(b)
  root.innerHTML =
    '<h2>Покажи направление</h2><p>Коснись круга или потяни от центра туда, куда должен ехать танчик. Попробуй научить его объезжать жёлтую точку справа.</p><canvas width="300" height="300"></canvas><p id="meter">Жёлтая точка — материал. Серая стрелка — исходное решение.</p><button id="again">Начать заново</button><small>Пробная копия Курьера · изменения не публикуются</small>'
  const canvas = root.querySelector('canvas')!,
    c = canvas.getContext('2d')!
  let n = 0
  const obs = new Float32Array(107)
  obs[63] = 1
  obs[66] = 0.3
  obs[68] = 1
  obs[95] = 1
  const original = deterministic(b, obs).slice()
  function arrow(x: number, y: number, col: string) {
    c.save()
    c.translate(150, 150)
    c.rotate(Math.atan2(y, x))
    c.strokeStyle = col
    c.lineWidth = 4
    const len = 105 * Math.hypot(x, y)
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(len, 0)
    c.lineTo(len - 10, -6)
    c.moveTo(len, 0)
    c.lineTo(len - 10, 6)
    c.stroke()
    c.restore()
  }
  function draw() {
    c.clearRect(0, 0, 300, 300)
    for (const [x, y, r, col] of [
      [150, 150, 146, '#173847'],
      [150, 48, 8, '#ffc860'],
      [150, 150, 9, '#52dccc'],
    ] as const) {
      c.fillStyle = col
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.fill()
    }
    arrow(original[0], original[1], '#99aeb9')
  }
  draw()
  canvas.onpointerdown = (e) => {
    const rect = canvas.getBoundingClientRect(),
      x = (e.clientX - rect.left) / rect.width - 0.5,
      y = (e.clientY - rect.top) / rect.height - 0.5,
      d = Math.hypot(x, y)
    if (d < 0.05 || d > 0.5) return
    const target = [(x / d) * 0.7, (y / d) * 0.7]
    for (let j = 0; j < 8; j++) {
      const f = forward(b, obs),
        g = zeros(b.p)
      backward(
        b,
        g,
        f,
        f.mean.map((m, i) => (Math.tanh(m) - target[i]) * (1 - Math.tanh(m) ** 2)),
        new Float32Array(),
        0,
      )
      apply(b, g, opt, true, 0.008)
    }
    draw()
    arrow(target[0], target[1], '#ffbd78')
    const after = deterministic(b, obs)
    arrow(after[0], after[1], '#54f0ca')
    const diff = (a: Float32Array) => Math.hypot(target[0] - a[0], target[1] - a[1]).toFixed(2)
    root.querySelector('#meter')!.textContent =
      'Примеров ' +
      ++n +
      ' · ошибка тяги ' +
      diff(original) +
      ' → ' +
      diff(after) +
      '. Оранжевая — твоя команда, бирюзовая — ответ сети на тот же вход. Меньше — точнее.'
    if (n === 1) done()
  }
  root.querySelector<HTMLButtonElement>('#again')!.onclick = () => lesson(root, done)
}
