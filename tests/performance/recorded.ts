import { command, session } from '../../src/protocol/session'
import { forward, type Net, create } from '../../src/brain/net'
import { world } from '../../src/engine/state'
import { tick } from '../../src/engine/loop'
import { deliveryPreset } from '../../src/engine/rules'
import { evaluate, laboratory, spec, holdout } from './courierTrial'
// Hand-selected direction keys for the 240 fixed scenes (numeric keypad layout).
// This is test data only. No target selection function, no input during evaluation.
import {recorded} from './directions'
for (const seed of holdout ? [903, 904, 905] : [31, 32, 33]) {
  const s = session(821)
  const initial = create(structuredClone(spec), { seed })
  const src = (s.runs[0] = world(821, 'material', 'lab', [initial]))
  if (!holdout) Object.assign(src.groups[0].overrides, deliveryPreset)
  else for (const row of [...src.sheet.rewards, ...src.sheet.penalties]) row.on = false
  command(s, { op: 'drill', index: 0, loaded: false, distance: 100, auto: true, flash: true })
  const w = s.runs[1],
    g = w.groups[0],
    t = w.tanks[0]
  command(s, { op: 'start' })

  for (let i = 0; i < 240; i++) {
    const key = Number(recorded.join('')[i])
    command(s, { op: 'control', control: { fx: 0, fy: 0 } })
    tick(w)
    command(s, {
      op: 'control',
      control: { fx: ((key - 1) % 3) - 1, fy: 1 - Math.floor((key - 1) / 3) },
    })
    for (let j = 0; j < 30; j++) tick(w)
  }
  if (recorded.join('').length !== 240 || w.drill!.attempts !== 240) throw Error('Incomplete recording')
  command(s, { op: 'teach', id: t.id, on: false })
  const live = structuredClone(g.b),
    start = performance.now()
  while (g.demo.practice.remaining) tick(w)
  const ms = Math.round(performance.now() - start)
  console.log(
    JSON.stringify({
      seed,
      ms,
      probe: cargoProbe(g.b),
      rawProbe: cargoProbe(initial),
      count: g.demo.count,
      initial: evaluate(initial),
      live: evaluate(live),
      replay: evaluate(g.b),
      sparse: evaluate(g.b, 6),
      defaultLab: laboratory(g.b),
      rawLab: laboratory(initial),
      rawSparse: evaluate(initial, 6),
    }),
  )
}

function cargoProbe(b: Net) {
  const counts = [0, 0]
  let both = 0
  for (let i = 0; i < 96; i++) {
    const a = (i * Math.PI) / 48,
      heading = 1.911 * i
    const x = Math.cos(a),
      y = Math.sin(a)
    let correct = 0
    for (const loaded of [0, 1]) {
      const obs = [
        loaded / 12,
        Math.cos(heading),
        Math.sin(heading),
        0,
        0,
        1,
        0.65,
        Math.sin(a - heading),
        Math.cos(a - heading),
        1,
        0.36,
        -x,
        -y,
      ]
      const { mean } = forward(b, obs)
      const dot = Math.tanh(mean[0]) * x + Math.tanh(mean[1]) * y
      if ((loaded ? -1 : 1) * dot > 0.15) {
        counts[loaded]++
        correct++
      }
    }
    if (correct === 2) both++
  }
  return { counts, both }
}
