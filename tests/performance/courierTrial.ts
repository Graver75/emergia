declare const process: { argv: string[] }
export const holdout = process.argv.includes('--holdout')
const first = holdout ? 8800 : 500
import { init, tick, physics } from '../../src/engine/loop'
import { world, rates } from '../../src/engine/state'
import { execute } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { act, type Net, type Spec } from '../../src/brain/net'

import { standard } from '../../src/engine/design'
import { deliveryPreset } from '../../src/engine/rules'
// No import of courier weights. Same architecture as the laboratory species.
export const spec: Spec = {
  name: 'Trial',
  inputs: ['body', 'ring', 'point'],
  wires: [55, 56, 57, 58, 59, 63, 66, 67, 68, 93, 94, 95, 96],
  outputs: ['fx', 'fy'],
  hidden: [12, 8],
  activations: ['tanh', 'tanh'],
  color: [241, 181, 70],
  population: 1,
  kit: { ...standard(), ring: process.argv.includes('--wide') ? 512 : 240, core: 5000 },
}
export function evaluate(b: Net, materials = 64) {
  const scores = []
  for (let seed = first; seed < first + 12; seed++) {
    const net = structuredClone(b)
    net.s.population = 3
    const w = world(seed, 'material', 'trial', [net])
    for (const k of w.sheet.factors) {
      k.on = k.key === 'matFloor'
      if (k.on) k.value = materials
    }
    w.home = { x: 800, y: 800 }
    init(w)
    const p = rates(w)
    for (let i = 0; i < 600; i++) {
      for (const t of w.tanks) execute(w, t, act(t.l.b, observe(w, t, 1), t.rng, w.time).action, p)
      for (let j = 0; j < 6; j++) physics(w, p)
    }
    scores.push(+w.delivered.toFixed(2))
  }
  return scores
}
export function laboratory(b: Net) {
  const scores = []
  for (let seed = first; seed < first + 12; seed++) {
    const net = structuredClone(b)
    net.s.population = 3
    const w = world(seed, 'material', 'lab', [net])
    w.home = { x: 800, y: 800 }
    Object.assign(w.groups[0].overrides, deliveryPreset)
    init(w)
    for (let i = 0; i < 3600; i++) tick(w)
    scores.push(+w.delivered.toFixed(2))
  }
  return scores
}
