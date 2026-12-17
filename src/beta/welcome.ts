import { create, deterministic, zeros, backward, forward, type Spec } from '../brain/net'
import { adam, apply } from '../brain/ppo'
import courier from '../protocol/courier.json'
const brain = () => create(structuredClone(courier.spec) as Spec, { seed: 518 }, courier.weights)
const palette = ['#58e2ca', '#ffd172', '#a9a0ff']
export function demo(ctx: CanvasRenderingContext2D) {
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
    ctx.translate(innerWidth * 0.735, innerHeight * 0.52)
    ctx.scale(1.42, 1.42)
    for (let r = 40; r < 260; r += 50) {
      ctx.beginPath()
      ctx.arc(0, 0, r, 0, Math.PI * 2)
      ctx.strokeStyle = '#224152'
      ctx.stroke()
    }
    function dot(x: number, y: number, r: number, c: string) {
      ctx.fillStyle = c
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    for (const q of dots) dot(q.x, q.y, 2.4, '#ffcb71')
    dot(0, 0, 12, '#50dfbe')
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
      dot(t.x, t.y, 64, t.color + '12')
      dot(t.x, t.y, 10, t.load ? '#ffcd76' : '#102636')
      dot(t.x, t.y, 8, t.color)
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
