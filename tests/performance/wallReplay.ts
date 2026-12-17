import { wallScene } from '../../src/engine/wallScene'
import { compareWalls } from '../../src/training/compare'
import { observe } from '../../src/engine/senses'
import { physics } from '../../src/engine/loop'
import { execute } from '../../src/engine/physics'
import { rates } from '../../src/engine/state'
import { create } from '../../src/brain/net'
import { review, remember } from '../../src/training/demo'
import { standard } from '../../src/engine/design'
import { session } from '../../src/protocol/session'
// Scripted demonstrations only. Evaluation runs the frozen policies without access to waypoints.
const spec = {
  ...session().runs[0].groups[0].b.s,
  name: 'wall',
  inputs: ['body', 'marker', 'lidar'],
  outputs: ['fx', 'fy'],
  kit: { ...standard(), core: 3000, lidar: 256 },
  hidden: [9, 5],
  activations: ['tanh', 'tanh'],
  wires: [56, 57, 87, 88, 89, 90, 91, 92, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106],
}
for (const seed of [17, 42, 81]) {
  const net = create(structuredClone(spec), { seed })
  const examples: import('../../src/training/population').Lesson[] = []
  for (let i = 0; i < 12; i++) {
    const w = wallScene(net, 570 + i, i * 10 - 55),
      t = w.tanks[0],
      p = rates(w)
    for (const [x, y] of [
      [730, 670],
      [910, 670],
      [952, w.marker.y],
    ]) {
      for (let j = 0; j < 40; j++) {
        const dx = x - t.x,
          dy = y - t.y
        if (Math.hypot(dx, dy) < 30) break
        const fx = Math.abs(dx) < 18 ? 0 : Math.sign(dx),
          fy = Math.abs(dy) < 18 ? 0 : Math.sign(dy),
          norm = Math.hypot(fx, fy)
        const force = [fx / norm, fy / norm, 0, 0, 0, 0]
        examples.push({ obs: observe(w, t, 1), force, time: w.time, reward: 0, lessonId: 1 })
        execute(w, t, force, p, true)
        for (let k = 0; k < 6; k++) physics(w, p)
      }
    }
  }
  function learn(mirror: boolean) {
    const w = wallScene(net, 33, 0),
      g = w.groups[0]
    remember(g, examples)
    Object.assign(g.demo.practice, { remaining: 2400, mirror })
    while (g.demo.practice.remaining) review(w, g)
    return g.b
  }
  const base = learn(false),
    trained = learn(true),
    blind = structuredClone(trained)
  const weight = blind.p['hidden.0.weight']
  for (let j = 0; j < weight.length; j++) if (blind.s.wires[j % blind.s.wires.length] >= 97) weight[j] = 0
  for (const [name, trial] of [
    ['mirror off/on', compareWalls(base, trained)],
    ['blind/on', compareWalls(blind, trained)],
    ['long blind/on', compareWalls(blind, trained, true)],
  ] as const) {
    let r
    do {
      r = trial.next()
    } while (!r.done)
    console.log(seed, name, examples.length, r.value)
  }
}
