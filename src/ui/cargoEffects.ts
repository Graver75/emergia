import type { CargoTotals } from '../engine/cargo'
import type { Camera } from './cockpit'

type Transfer = { kind: keyof CargoTotals; amount: number }
const colors = { material: '#ffca54', spores: '#eb9bff', delivered: '#56f3da' }
const labels = { material: 'Груз захвачен', spores: 'Образцы собраны', delivered: 'Сдано на базу' }
const tau = Math.PI * 2

export function transfers(before: CargoTotals, after: CargoTotals): Transfer[] {
  const events: Transfer[] = []
  for (const kind of ['material', 'spores', 'delivered'] as const) {
    const amount = after[kind] - before[kind]
    if (amount > 1e-8) events.push({ kind, amount })
  }
  return events
}

function paint(
  c: CanvasRenderingContext2D,
  w: number,
  h: number,
  event: Transfer,
  t: number,
  reduced: boolean,
) {
  const { kind, amount } = event,
    color = colors[kind],
    out = kind === 'delivered'
  const s = Math.min(w / 440, h / 285, 1.35)
  const x = w / 2,
    bottom = h * 0.79,
    top = h * 0.37
  c.save()
  c.globalAlpha = Math.min(1, t * 12, (1 - t) * 6)
  const opacity = c.globalAlpha
  c.fillStyle = color
  c.strokeStyle = color
  c.lineWidth = 1.5 * s
  // A fan of particles converges on the central intake or rises into the station.
  if (!reduced) {
    const target = out ? top : bottom
    const glow = c.createRadialGradient(x, target, 0, x, target, 68 * s)
    glow.addColorStop(0, color + 'c0')
    glow.addColorStop(0.4, color + '42')
    glow.addColorStop(1, color + '00')
    c.fillStyle = glow
    c.fillRect(x - 70 * s, target - 70 * s, 140 * s, 140 * s)
    c.save()
    c.translate(x, target)
    c.scale(s, s * (out ? 0.72 : 0.36))
    for (let i = 0; i < 3; i++) {
      const progress = (t * 1.6 + i / 3) % 1
      c.globalAlpha = opacity * (1 - progress)
      c.beginPath()
      c.arc(0, 0, 14 + progress * 52, 0, tau)
      c.stroke()
    }
    c.restore()
    c.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 26; i++) {
      const delay = (i % 7) * 0.043,
        p = Math.min(1, Math.max(0, (t - delay) / 0.58))
      if (p === 0 || p === 1) continue
      const angle = i * 2.4,
        spread = Math.min(w * 0.33, 165 * s)
      const point = (u: number) => {
        const travel = out ? 1 - (1 - u) ** 2 : u * u
        const radius = out ? Math.sin(u * Math.PI) * 0.52 : 1 - travel
        return [
          x + Math.sin(angle + u * 0.85) * radius * spread,
          (out ? bottom : top) +
            (out ? top - bottom : bottom - top) * travel +
            Math.cos(angle) * radius * 42 * s,
        ]
      }
      const [a, b] = point(p)
      c.globalAlpha = opacity * Math.min(1, p * 8, (1 - p) * 9)
      c.beginPath()
      for (let j = 0; j <= 5; j++) {
        const [u, v] = point(Math.max(0, p - j * 0.022))
        c.lineTo(u, v)
      }
      c.lineWidth = (i % 5 === 0 ? 2 : 1) * s
      c.strokeStyle = color + '85'
      c.stroke()
      c.save()
      c.translate(a, b)
      c.rotate(p * 2 + angle)
      const size = (i % 5 === 0 ? 7 : 2.1) * s
      c.shadowBlur = 10 * s
      c.shadowColor = color
      c.fillStyle = color
      c.fillRect(-size, -size, size * 2, size * 2)
      c.fillStyle = '#fffd'
      c.beginPath()
      c.moveTo(-size, -size)
      c.lineTo(size, -size)
      c.lineTo(-size, size)
      c.fill()
      c.restore()
    }
    c.globalCompositeOperation = 'source-over'
    c.globalAlpha = opacity
  }
  // Compact instrument readout above the reticle.
  c.translate(x, w < 460 ? Math.max(78, h * 0.22) : h * 0.22)
  c.scale(Math.max(0.85, s), Math.max(0.85, s))
  c.fillStyle = '#061522ef'
  c.strokeStyle = color + '98'
  c.lineWidth = 1
  c.beginPath()
  c.roundRect(-111, -17, 222, 34, 10)
  c.fill()
  c.stroke()
  c.fillStyle = color
  c.font = '600 13px system-ui'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const n = amount < 0.01 ? '<0,01' : String(+amount.toFixed(2)).replace('.', ',')
  c.fillText(labels[kind] + '   ' + (out ? '↑ ' : '+ ') + n, 0, 0, 206)
  c.restore()
}

export function cargoEffects(canvas: HTMLCanvasElement, gauge: HTMLElement) {
  const c = canvas.getContext('2d')!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let last: CargoTotals | undefined, prior: { load: number; spores: number } | undefined
  let raf = 0,
    start = 0
  const queue: Transfer[] = []
  function run(now: number) {
    const event = queue[0]
    const rect = canvas.getBoundingClientRect()
    const ratio = Math.min(2, devicePixelRatio)
    const w = rect.width,
      h = rect.height
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
    }
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    c.clearRect(0, 0, w, h)
    if (!event || document.hidden) {
      resetEffects()
      return
    }
    if (!start) {
      start = now
      canvas.dataset.transfer = event.kind
      gauge.style.setProperty('--cargo-color', colors[event.kind])
      gauge.classList.add('transferring')
    }
    const t = (now - start) / (queue.length > 2 ? 620 : 1150)
    if (t < 1 && w && h) paint(c, w, h, event, t, reduce.matches)
    if (t >= 1) {
      queue.shift()
      start = 0
      if (!queue.length) {
        resetEffects()
        return
      }
    }
    raf = requestAnimationFrame(run)
  }
  function resetEffects() {
    cancelAnimationFrame(raf)
    raf = start = 0
    queue.length = 0
    delete canvas.dataset.transfer
    gauge.classList.remove('transferring')
    c.clearRect(0, 0, canvas.width, canvas.height)
  }
  return {
    reset() {
      last = prior = undefined
      resetEffects()
    },
    update(totals: CargoTotals | undefined, cam?: Camera) {
      const events = totals && last ? transfers(last, totals) : []
      // Older expedition servers only send inventory. Never treat gradual healing as a delivery.
      if (!totals && prior && cam) {
        const gain = cam.load - prior.load,
          spores = cam.spores - prior.spores
        if (spores > 0) events.push({ kind: 'spores', amount: spores })
        if (gain > Math.max(0, spores))
          events.push({ kind: 'material', amount: gain - Math.max(0, spores) })
        if (cam.atBase && !cam.healing && !cam.load && prior.load > 0)
          events.push({ kind: 'delivered', amount: prior.load })
      }
      last = totals
      prior = cam ? { load: cam.load, spores: cam.spores } : undefined
      if (cam) gauge.style.setProperty('--cargo-fill', Math.min(100, (cam.load * 100) / 12) + '%')
      for (const event of events) {
        const tail = queue.at(-1)
        if (queue.length > 1 && tail?.kind === event.kind) tail.amount += event.amount
        else {
          if (queue.length >= 5) queue.splice(1, 1)
          queue.push(event)
        }
      }
      if (!raf && queue.length) raf = requestAnimationFrame(run)
    },
  }
}
