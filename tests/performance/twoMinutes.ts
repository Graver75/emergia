declare const process: { argv: string[] }
import { session, command } from '../../src/protocol/session'
import { init, tick } from '../../src/engine/loop'
import { world } from '../../src/engine/state'
import { mote } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { create, random } from '../../src/brain/net'
import { review } from '../../src/training/demo'

import { deliveryPreset } from '../../src/engine/rules'
import { spec, evaluate, laboratory } from './courierTrial'
for (const seed of [31, 32, 33]) {
  const s = session(seed),
    rng = { seed: 1942 }
  const w = (s.runs[0] = world(seed, 'material', 'show', [create(structuredClone(spec), { seed })]))
  for (const k of w.sheet.factors) k.on = false
  init(w)
  const t = w.tanks[0],
    g = w.groups[0]
  Object.assign(g.overrides, deliveryPreset)
  const initial = structuredClone(g.b)
  command(s, { op: 'teach', id: t.id, on: true })
  if (process.argv.includes('--continuous')) {
    // Test-only human proxy. Once per 200 ms, press WASD towards a visible goal.
    // Never compiled into the application. No part of this logic runs during evaluation.
    w.home = { x: 800, y: 800 }
    const floor = w.sheet.factors.find((x) => x.key === 'matFloor')!
    floor.value = 64
    floor.on = true
    for (let i = 0; i < 600; i++) {
      if (process.argv.includes('--mixed')) floor.value = i < 120 ? 6 : 64
      const o = observe(w, t, 1, false)
      const x = o[55] ? o[95] : o[63] ? o[68] * o[56] - o[67] * o[57] : o[56]
      const y = o[55] ? o[96] : o[63] ? o[68] * o[57] + o[67] * o[56] : o[57]
      const key = (a: number) => (Math.abs(a) < 0.38 ? 0 : Math.sign(a))
      command(s, { op: 'control', control: { fx: key(x - 0.25 * o[58]), fy: key(y - 0.25 * o[59]) } })
      for (let j = 0; j < 12; j++) tick(w)
    }
  } else {
    // 240 independent half-second runs with varied initial momentum. Keys are fixed before the scene is created.
    const keys = [
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
      [0, -1],
      [1, -1],
    ]
    for (let j = 0; j < 240; j++) {
      const [fx, fy] = keys[j % 8]
      const angle = Math.atan2(fy, fx),
        loaded = j % 3 === 0 || (j % 3 === 1 && j % 2 === 0)
      const at = (a: number, d: number) => ({ x: 800 + d * Math.cos(a), y: 800 + d * Math.sin(a) })
      Object.assign(t, {
        x: 800,
        y: 800,
        vx: random(rng) * 110 - 55,
        vy: random(rng) * 110 - 55,
        angle: random(rng) * Math.PI * 2,
        material: loaded ? 1 : 0,
        samples: {},
        near: {},
        bearings: {},
      })
      w.loot = []
      w.home = loaded
        ? at(angle, 85 + random(rng) * 630)
        : at(random(rng) * Math.PI * 2, 200 + random(rng) * 400)
      if (!loaded) mote(w, at(angle, 75 + random(rng) * 145))
      if (loaded && j % 4 < 3) mote(w, at(angle + random(rng) * 6.28, 70 + random(rng) * 150))
      command(s, { op: 'control', control: { fx, fy } })
      for (let i = 0; i < 30; i++) tick(w)
    }
  }
  command(s, { op: 'teach', id: t.id, on: false })
  const liveTime = w.time
  const live = structuredClone(g.b)
  command(s, { op: 'practice', index: 0, remaining: 2400 })
  const start = performance.now()
  const ui = process.argv.includes('--worker')
  while (g.demo.practice.remaining) {
    if (ui) tick(w)
    else review(w, g)
  }
  const ms = Math.round(performance.now() - start)
  console.log(
    JSON.stringify({
      seed,
      seconds: liveTime,
      count: g.demo.count,
      ms,
      initial: evaluate(initial),
      live: evaluate(live),
      replay: evaluate(g.b),
      sparse: evaluate(g.b, 6),
      scratchSparse: evaluate(initial, 6),
      defaultLab: laboratory(g.b),
      baselineLab: laboratory(initial),
    }),
  )
}
