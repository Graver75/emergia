import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { standard, validateKit, describe, type Kit } from '../../src/engine/design'
import { move, mote, objects } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { dist, hull, rates } from '../../src/engine/state'
import { checkpoint, importFile } from '../../src/storage/codec'
function setup() {
  const s = session()
  const kit: Kit = { ...standard(), mounts: ['collector', 'drive', 'compute', null] }
  command(s, { op: 'equipment', index: 0, kit })
  const w = s.runs[0],
    t = w.tanks[0]
  w.tanks = [t]
  w.loot = []
  Object.assign(t, { x: 1590, y: 500, angle: -Math.PI / 4 })
  return { s, w, t, kit, p: rates(w) }
}
test('mounts affect mass, thrust, power and core and survive a checkpoint', () => {
  const { s, w, t, kit } = setup()
  const spec = w.groups[0].b.s
  const prev = describe(spec, standard()),
    now = describe(spec)
  expect(now.core).toBe(3000)
  expect(now.thrust).toBe(420)
  expect(now.mass - prev.mass).toBeCloseTo(6.5)
  expect(now.energy - prev.energy).toBeCloseTo(4.5)
  expect(hull(t)).toHaveLength(4)
  expect(importFile(checkpoint(s), session()).runs[0].groups[0].b.s.kit).toEqual(kit)
  expect(() => validateKit({ ...kit, mounts: ['drive'] })).toThrow()
  expect(() => validateKit({ ...kit, classic: true })).toThrow()
})
test('collector picks up across map seam only on its mounted side', () => {
  const { w, t, p } = setup()
  mote(w, { x: 30, y: 500 })
  mote(w, { x: 1550, y: 500 })
  objects(w, p)
  expect(t.material).toBe(1)
  expect(w.loot[0].x).toBe(1550)
})
test('off-centre ore contact resolves against attached circle and activates touch', () => {
  const { w, t, p } = setup()
  const c = { x: 25, y: 500 }
  w.ores = [{ id: 15, chunks: [c] }]
  t.l.b.s.wires.push(42)
  move(w, p)
  expect(dist(hull(t)[1], c)).toBeCloseTo(18)
  expect(observe(w, t, 1)[42]).toBe(1)
})

import { act, forward } from '../../src/brain/net'
import { supply, execute } from '../../src/engine/physics'
import { tick } from '../../src/engine/loop'
function switched() {
  const s = session(),
    w = s.runs[0]
  const kit: Kit = { ...standard(), mounts: ['collector', null, null, 'drive'], battery: true }
  const spec = {
    ...structuredClone(w.groups[0].b.s),
    kit,
    population: 1,
    outputs: ['fx', 'mount1', 'mount4'],
  }
  command(s, { op: 'release', spec })
  const t = w.tanks.at(-1)!,
    g = w.groups[t.species]
  return { s, w, t, g, p: rates(w) }
}
test('independent outputs select the actual pickup radius and drive thrust', () => {
  const { w, t, p } = switched()
  w.tanks = [t]
  w.loot = []
  Object.assign(t, { x: 1590, y: 500, angle: -Math.PI / 4 })
  const choose = (samples: number[]) => act(t.l.b, t.last, t.rng, 0, { samples, noise: [0] }).action
  const a = choose([1, 0]),
    b = choose([0, 1])
  expect([a[6], a[9], b[6], b[9]]).toEqual([0, 1, 1, 0])
  mote(w, { x: 30, y: 500 })
  a[0] = b[0] = 1
  execute(w, t, a, p)
  objects(w, p)
  expect(t.material).toBe(0)
  move(w, p)
  const vx = t.vx
  t.vx = 0
  execute(w, t, b, p)
  objects(w, p)
  expect(t.material).toBe(1)
  move(w, p)
  expect(vx / t.vx).toBeCloseTo(420 / 300)
})
test('overload sheds both modules then recovers, preserving charge in a checkpoint', () => {
  const { s, w, t, p } = switched()
  t.action[6] = t.action[9] = 1
  expect(supply(t).load).toBe(2.5)
  for (let i = 0; i < 1201; i++) move(w, p)
  expect(supply(t).load).toBe(0)
  expect(importFile(checkpoint(s), session()).runs[0].tanks.at(-1)?.charge).toBeCloseTo(t.charge!)
  for (let i = 0; i < 75; i++) move(w, p)
  expect(supply(t).load).toBe(2.5)
  expect(() => command(s, { op: 'equipment', index: t.species, kit: standard() })).toThrow()
})
test('demonstration teaches opposite commands to two binary heads and survives export', () => {
  const { s, w, t, g } = switched()
  const logits = () => forward(g.b, new Float32Array(t.last.length)).logits
  const before = logits()
  command(s, { op: 'teach', id: t.id })
  command(s, { op: 'control', control: { fx: 0, fy: 0, mount1: true, mount4: false } })
  for (let i = 0; i < 120; i++) tick(w)
  command(s, { op: 'teach', id: t.id, on: false })
  expect(g.demo.replay.length).toBeGreaterThan(0)
  expect(logits()[0]).toBeGreaterThan(before[0])
  expect(logits()[1]).toBeLessThan(before[1])
  const first = importFile(checkpoint(s), session()).runs[0].groups[t.species].demo.replay[0]
  expect([first.force[6], first.force[9]]).toEqual([1, 0])
})

test('sustained load uses only generated energy and the initial reserve', () => {
  const { w, t, p } = switched()
  t.action[6] = t.action[9] = 1
  let active = 0
  for (let i = 0; i < 60 * 120; i++) {
    move(w, p)
    if (supply(t).load) active++
  }
  expect(active / 60).toBeCloseTo(100, 2)
  expect((active / 60) * 2.5 + t.charge!).toBeCloseTo(10 + 2 * 120, 4)
})
test('swapping the function on a trained output requires a new species', () => {
  const { s, t } = switched()
  expect(() =>
    command(s, {
      op: 'equipment',
      index: t.species,
      kit: { ...standard(), mounts: ['drive', null, null, 'collector'] },
    }),
  ).toThrow()
})
