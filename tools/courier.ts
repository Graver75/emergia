// Offline synthetic demonstrations only. No controller is exported into gameplay.
import { writeFileSync } from 'node:fs'
import { create, random, forward, backward, zeros } from '../src/brain/net'
import { adam, apply } from '../src/brain/ppo'
import { standard } from '../src/engine/design'
const [width = 5, seed = 773, curve = 0.06, speed = 0.75, steps = 24000] = process.argv
  .slice(2)
  .map(Number)
const spec = {
  name: 'Курьер',
  inputs: ['body', 'ring', 'point'],
  // Keep the material flag: without it the circle reports any nearby object.
  wires: [55, 63, 67, 68, 95, 96],
  outputs: ['fx', 'fy'],
  hidden: [width],
  activations: ['tanh'],
  color: [241, 181, 70],
  population: 3,
  kit: standard(),
}
const rng = { seed },
  u = () => random(rng),
  b = create(spec, rng),
  opt = adam(b)
for (let step = 0; step < steps; step++) {
  const g = zeros(b.p)
  let error = 0
  for (let i = 0; i < 32; i++) {
    const a = u() * 2 * Math.PI,
      h = u() * 2 * Math.PI
    const loaded = u() < 0.47,
      seen = u() < 0.5
    const cargo = loaded ? (u() < 0.67 ? 1 : 2 + Math.floor(u() * 11)) / 12 : 0
    const obs = [
      cargo * 12,
      +seen,
      seen ? Math.cos(a) : 0,
      seen ? -Math.sin(a) : 0,
      Math.cos(h),
      Math.sin(h),
    ]
    const goal = loaded ? h : seen ? a : h + Math.PI / 2 - curve
    const v = loaded ? 0.54 : seen ? 0.52 : speed
    const f = forward(b, obs)
    const dm = f.mean.map((m, j) => {
      const y = Math.tanh(m),
        d = y - v * (j ? Math.sin(goal) : Math.cos(goal))
      error += d * d
      return (d * (1 - y * y)) / 32
    })
    backward(b, g, f, dm, new Float32Array(), 0)
  }
  apply(b, g, opt, true, step < steps * 0.85 ? 0.008 : 0.001)
  if (step === steps - 1) console.log(width, seed, error / 32)
}
// Fold training units into the first column. Inference uses the ordinary raw fraction.
for (let i = 0; i < width; i++) b.p['hidden.0.weight'][i * spec.wires.length] *= 12
b.p.log_std.fill(-1.3)
const weights = Object.fromEntries(Object.entries(b.p).map(([k, v]) => [k, Array.from(v)]))
writeFileSync(process.env.COURIER_OUT || 'src/protocol/courier.json', JSON.stringify({ spec, weights }))
