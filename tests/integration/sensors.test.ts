import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { checkpoint } from '../../src/storage/codec'
import { mote } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
test('live readings agree with monitor without advancing memory or modifying simulation', () => {
  const s = session(),
    w = s.runs[0]
  command(s, {
    op: 'release',
    spec: {
      ...w.groups[0].b.s,
      inputs: ['dome', 'memory', 'body', 'touch', 'ring'],
      wires: Array.from({ length: 87 }, (_, i) => i),
      population: 1,
      seeded: 1,
    },
  })
  const t = w.tanks.at(-1)!
  w.tanks = [t]
  w.loot = []
  w.ores = []
  Object.assign(t, { x: 1590, y: 500, angle: 0, hp: 75, material: 6, vx: 30, vy: -15 })
  mote(w, { x: 10, y: 500 })
  observe(w, t, 1)
  w.loot[0].y = 505
  s.watch = { kind: 'tank', id: t.id }
  const before = checkpoint(s)
  const snap = snapshot(s, t.id)
  expect(checkpoint(s)).toEqual(before)
  expect(snap.telemetry?.inputs).toEqual(snap.inspect?.inputs)
  const a = snap.telemetry!.inputs.map((x) => x.value)
  expect(a[3]).toBe(1)
  expect(a[5]).toBeCloseTo(Math.hypot(20, 5) / snap.vision)
  expect(a[6]).toBeCloseTo(Math.atan2(5, 20) / ((33.5 * Math.PI) / 180))
  expect(a[24]).toBe(1)
  expect(a[27]).toBe(0)
  expect(a[43]).toBe(1)
  expect(a.slice(54, 58)).toEqual([0.75, 0.5, 1, 0])
  expect(a[58]).toBeCloseTo(0.2)
  expect(a[59]).toBeCloseTo(-0.1)
  expect(a[63]).toBe(1)
  expect(a[66]).toBeCloseTo(Math.hypot(20, 5) / snap.ring)
  expect(Math.atan2(a[67], a[68])).toBeCloseTo(Math.atan2(5, 20))
  expect(snapshot(s).telemetry).toBeNull()
})
test('teacher takes priority over camera and manual uses first tank', () => {
  const s = session(),
    w = s.runs[0],
    t = w.tanks[1]
  command(s, { op: 'teach', id: t.id, on: true })
  expect(snapshot(s, w.tanks[0].id).telemetry?.id).toBe(t.id)
  command(s, { op: 'mode', mode: 'manual' })
  expect(snapshot(s, t.id).telemetry?.id).toBe(w.tanks[0].id)
})
import { project } from '../../src/ui/perception'
const wires = (values: Record<number, number>) =>
  Object.entries(values).map(([i, value]) => ({ index: Number(i), value, group: 'ring', name: i }))
test('partial projections preserve missing direction, distance, type and both possible bearings', () => {
  const ring = (v: Record<number, number>) => project('ring', wires(v))[0]
  expect(ring({ 66: 0.6 })).toMatchObject({ d: 0.6, dirs: [], name: 'объект' })
  expect(ring({ 63: 1 })).toMatchObject({ d: undefined, dirs: [], name: 'материал' })
  expect(ring({ 63: 0, 66: 0 })).toBeUndefined()
  expect(ring({ 63: 1, 66: 0.6, 67: 0 }).dirs).toHaveLength(2)
  expect(ring({ 66: 0.6, 68: 0.5 }).dirs).toHaveLength(2)
  expect(ring({ 67: 1, 68: 0 })).toMatchObject({ d: undefined })
  expect(ring({ 67: 1, 68: 0 }).dirs[0]).toBeCloseTo(0)
  expect(ring({ 63: 1, 66: 0.4, 67: 0, 68: 1 }).dirs[0]).toBeCloseTo(-Math.PI / 2)
  expect(project('dome', wires({ 5: 0.2 }))[0].dirs).toEqual([])
  expect(project('memory', wires({ 26: 0.5 }))[0].dirs).toEqual([])
  expect(project('point', wires({ 94: 0.4 }))[0].dirs).toEqual([])
  expect(project('marker', wires({ 87: 0, 88: 0 }))).toEqual([])
})
test('unclassified distance is sampled, with no leak of material into ore-only slots', () => {
  const s = session(),
    w = s.runs[0]
  command(s, {
    op: 'release',
    spec: {
      ...w.groups[0].b.s,
      inputs: ['ring', 'dome', 'memory'],
      wires: [66, 5, 26, 69, 75],
      population: 1,
      seeded: 1,
    },
  })
  const t = w.tanks.at(-1)!
  w.tanks = [t]
  w.loot = []
  w.ores = []
  Object.assign(t, { x: 300, y: 300, angle: 0 })
  mote(w, { x: 332, y: 300 })
  mote(w, { x: 348, y: 300 })
  const obs = observe(w, t, 1)
  expect(obs[66]).toBeCloseTo(0.5)
  expect(obs[5]).toBeCloseTo(32 / 288)
  expect(obs[75]).toBe(0)
  expect(obs[26]).toBe(0)
  expect(observe(w, t, 1)[26]).toBeCloseTo(32 / 288)
  expect(snapshot(s, t.id).telemetry!.inputs.map((v) => v.index)).toEqual([66, 5, 26, 69, 75])
})
