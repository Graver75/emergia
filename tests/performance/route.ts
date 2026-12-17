import { session, command } from '../../src/protocol/session'
import { world } from '../../src/engine/state'
import { init, tick } from '../../src/engine/loop'
import { create, act, type Net, type Spec } from '../../src/brain/net'
import { deliveryPreset } from '../../src/engine/rules'
import courier from '../../src/protocol/courier.json'
import { observe } from '../../src/engine/senses'
import { execute, move } from '../../src/engine/physics'
import { rates, dist } from '../../src/engine/state'
// Frozen network, no PPO or steering rewards. Vary direction independently of the tank's nose.
function probe(b: Net, loaded: boolean) {
  const lab = init(world(440, 'material', 'probe', [structuredClone(b)]))
  const t = lab.tanks[0]
  lab.tanks = [t]
  lab.loot = []
  lab.home = { x: 800, y: 800 }
  const p = rates(lab)
  let hits = 0
  for (let j = 0; j < 24; j++) {
    const angle = (Math.PI * j) / 12
    Object.assign(t, {
      x: 800 + 180 * Math.cos(angle),
      y: 800 + 180 * Math.sin(angle),
      angle: j * 1.73,
      vx: 0,
      vy: 0,
      material: loaded ? 1 : 0,
      samples: {},
    })
    for (let i = 0; i < 60; i++) {
      const a = act(b, observe(lab, t, 1), t.rng, lab.time)
      execute(lab, t, a.action, p)
      for (let f = 0; f < 6; f++) {
        lab.ticks++
        move(lab, p)
      }
      if (dist(t, lab.home) <= 40) {
        hits++
        break
      }
    }
  }
  return hits
}
for (const seed of [500, 501, 502, 503, 504])
  for (const guided of [true, false]) {
    const s = session(seed)
    const net = create(structuredClone(courier.spec) as Spec, { seed })
    const start = (s.runs[0] = init(world(seed, 'material', 'lab', [net])))
    start.home = { x: 800, y: 800 }
    if (guided) Object.assign(start.groups[0].overrides, deliveryPreset)
    command(s, { op: 'networks' })
    command(s, { op: 'restart' })
    const w = s.runs[0]
    if (!w.home) throw Error('Missing base')
    const before = probe(w.groups[0].b, true)
    const scores = []
    for (let i = 1; i <= 108000; i++) {
      tick(w)
      if (i % 18000 === 0) scores.push(+w.delivered.toFixed(2))
    }
    console.log(seed, guided ? 'preset' : 'default', scores, {
      before,
      loaded: probe(w.groups[0].b, true),
      empty: probe(w.groups[0].b, false),
    })
  }
