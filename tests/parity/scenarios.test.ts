import { test, expect } from 'vitest'
import fixtures from '../fixtures/scenarios.json'
import { world, rates, type World } from '../../src/engine/state'
import { init, kill, physics } from '../../src/engine/loop'
import { angle } from '../../src/engine/state'
import { center, paint } from '../../src/engine/ore'
import { execute, mote } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { create } from '../../src/brain/net'
import { adam, teach } from '../../src/brain/ppo'
function compare(w: World, ref: Record<keyof typeof fixtures.split, number[][]>) {
  const snap = {
    tanks: w.tanks.map((t) => [t.x, t.y, t.vx, t.vy, t.angle, t.hp, t.material, t.score]),
    ores: w.ores.map((o) => [o.chunks.length, center(o).x, center(o).y]),
    loot: w.loot.map((m) => [m.x, m.y, m.vx, m.vy]),
    bullets: w.shots.filter((b) => !b.bolt).map((b) => [b.x, b.y, b.vx, b.vy]),
  }
  for (const k of Object.keys(snap) as (keyof typeof snap)[]) {
    expect(snap[k].length, k + ' count ' + w.ticks).toBe(ref[k].length)
    snap[k].forEach((a, i) =>
      a.forEach((v, j) => expect(v, [w.ticks, k, i, j].join(' ')).toBeCloseTo(ref[k][i][j], 5)),
    )
  }
}
test('arena shape, collisions, growth, ambient events', () => {
  const w = init(world(7, 'arena'))
  for (const [i, n] of [0, 1, 120, 720, 1440, 1800].entries()) {
    while (w.ticks < n) physics(w)
    compare(w, fixtures.arena[i])
  }
}, 30000)
test('all sensor groups, memory, collisions, rewards and manual movement', () => {
  const b = create(fixtures.lesson.spec, { seed: 1 }, fixtures.lesson.weights)
  const w = init(world(19, 'empty', 'test', [b]))
  const [t, u, v] = w.tanks
  Object.assign(t, { x: 100, y: 100, angle: 0, material: 2, hp: 63 })
  Object.assign(u, { x: 131, y: 100 })
  Object.assign(v, { x: 115, y: 170 })
  paint(w, { x: 142, y: 119 })
  paint(w, { x: 145, y: 120 })
  mote(w, { x: 98, y: 98 })
  for (const [i, n] of [0, 1, 6, 12].entries()) {
    while (w.ticks < n) physics(w)
    const ref = fixtures.full[i]
    compare(w, ref.state)
    observe(w, t, 1).forEach((x, j) => expect(x, 'wire ' + j + ' tick ' + n).toBeCloseTo(ref.obs[j], 5))
    if (n === 0) execute(w, t, [1, -0.7, -0.2, 1, 0, 1], rates(w))
    if (n === 6) execute(w, t, [0, 1, angle(-t.angle) / 4, 0, 0, 0], rates(w), true)
  }
})
test('demonstration Adam positive, negative and ignored', () => {
  const b = create(fixtures.lesson.spec, { seed: 1 }, fixtures.lesson.weights),
    a = adam(b)
  for (const [i, score] of [1, -0.4, 0, 0.8].entries()) {
    teach(b, a, fixtures.full[0].obs, [0.7, -0.3], score)
    for (const [k, v] of Object.entries(fixtures.after[i]))
      v.forEach((x, j) => expect(b.p[k][j]).toBeCloseTo(x, 5))
  }
})
test('division and respawn', () => {
  const w = init(world(12))
  w.mode = 'random'
  w.groups[0].cap = 5
  w.tanks[0].material = 12
  execute(w, w.tanks[0], [0, 0, 0, 0, 1, 0], rates(w))
  compare(w, fixtures.split)
  kill(w, w.tanks[4])
  for (let i = 0; i < 182; i++) physics(w)
  compare(w, fixtures.respawn)
})
