import { create, deterministic, zeros, backward, forward, type Spec } from '../brain/net'
import { adam, apply } from '../brain/ppo'
import courier from '../protocol/courier.json'
const brain = () => create(structuredClone(courier.spec) as Spec, { seed: 518 }, courier.weights)
export function lesson(root: HTMLElement, done: () => void) {
  const b = brain(),
    opt = adam(b)
  root.innerHTML =
    '<h2>Покажи направление</h2><p>Коснись круга или потяни от центра туда, куда должен ехать юнит. Попробуй научить его объезжать жёлтую точку справа.</p><canvas width="300" height="300"></canvas><p id="meter">Жёлтая точка — материал. Серая стрелка — исходное решение.</p><button id="again">Начать заново</button><small>Пробная копия Курьера · изменения не публикуются</small>'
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
