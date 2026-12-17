import { test, expect } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { stats, standard, describe, frequencies, pointSignal } from '../../src/engine/design'
import { observe } from '../../src/engine/senses'
import { tick } from '../../src/engine/loop'
import { mote } from '../../src/engine/physics'
import { checkpoint, importFile, exportModel } from '../../src/storage/codec'
import { advantages } from '../../src/brain/ppo'
import { north } from '../../src/engine/state'
function fixture(hz = 10) {
  const s = session(5),
    w = s.runs[0]
  w.tanks = []
  w.groups = []
  w.loot = []
  for (const k of w.sheet.factors) k.on = false
  const kit = { ...standard(), hz, core: 10000 }
  command(s, {
    op: 'release',
    spec: {
      kit,
      inputs: ['ring', 'dome', 'memory', 'touch'],
      wires: [0, 5, 6, 21, 26, 27, 42, 60, 66, 67, 68],
      name: 'Руда',
      outputs: ['fx', 'fy'],
      hidden: [4],
      activations: ['tanh'],
      color: [2, 4, 6],
      population: 1,
    },
  })
  const t = w.tanks[0]
  Object.assign(t, { x: 800, y: 800, angle: 0 })
  return { s, w, t, kit }
}
test('ignored objects cannot hide ore in the ring, dome, touch, previous frame or HUD', () => {
  const { s, w, t } = fixture()
  for (let n = 0; n < 6; n++) mote(w, { x: t.x + 10 + n, y: t.y })
  w.ores.push({ id: 900, chunks: [{ x: 825, y: 800 }] })
  const a = observe(w, t, 1)
  expect(a[60]).toBe(1)
  expect(a[66]).toBeCloseTo(25 / 64)
  expect(a[0]).toBeGreaterThan(0.05)
  expect(a[42]).toBe(1)
  expect(a[21]).toBe(0)
  w.ticks = 6
  expect(observe(w, t, 1)[21]).toBe(a[0])
  command(s, { op: 'teach', id: t.id })
  tick(w)
  const frame = snapshot(s)
  expect(frame.telemetry?.inputs.find((x) => x.index === 60)?.value).toBe(1)
  expect(t.lesson?.obs[60]).toBe(1)
})
test('legacy world multiplier migrates to the existing fleet and preserves speed', () => {
  const s = session(),
    w = s.runs[0]
  w.sheet.factors.find((k) => k.key === 'sense')!.value = 2
  const restored = importFile(checkpoint(s), session()).runs[0]
  expect(restored.groups[0].b.s.kit?.ring).toBe(128)
  expect(restored.tanks[0].l.b.s.kit?.dome).toBe(576)
  expect(stats(restored.tanks[0].l.b.s).speed).toBe(150)
  expect(restored.sheet.factors.find((k) => k.key === 'sense')?.value).toBe(1)
})
test('individual optics, unchanged tensors and independent clocks', () => {
  const { s, w, t, kit } = fixture(20)
  command(s, {
    op: 'release',
    spec: { ...w.groups[0].b.s, kit: { ...kit, ring: 144, arc: 20, scans: { ...kit.scans, ring: 2 } } },
  })
  const other = w.tanks[1]
  Object.assign(other, { x: 800, y: 800, angle: 0 })
  w.ores.push({ id: 101, chunks: [{ x: 900, y: 850 }] })
  expect(observe(w, t, 1)[60]).toBe(0)
  expect(observe(w, t, 1, false)[0]).toBeGreaterThan(0.05)
  const a = observe(w, other, 1)
  expect(a[60]).toBe(1)
  expect(a[0]).toBe(0)
  w.ores.length = 0
  w.ticks = 12
  expect(observe(w, other, 1)[60]).toBe(1)
  w.ticks = 30
  expect(observe(w, other, 1)[60]).toBe(0)
  const prior = structuredClone(t.l.b.p)
  command(s, { op: 'equipment', index: 0, kit: { ...kit, hull: 99 } })
  expect(stats(t.l.b.s).speed).toBeLessThan(stats(other.l.b.s).speed)
  expect(t.l.b.p).toEqual(prior)
  const clone = importFile(checkpoint(s), session())
  expect(clone.runs[0].tanks[1].l.b.s.kit?.ring).toBe(144)
  const model = JSON.parse(exportModel(t.l.b))
  model.spec.kit.scans.ring = 7
  expect(() => importFile(JSON.stringify(model), s)).toThrow()
})
test.each(frequencies)('PPO and teacher record at %i Hz', (hz) => {
  const { s, w, t } = fixture(hz)
  for (let i = 0; i < 60; i++) tick(w)
  expect(t.l.rows).toHaveLength(hz)
  expect(advantages(t.l.rows.slice(-1), 1).target[0]).toBeCloseTo(
    t.l.rows.at(-1)!.reward + 0.995 ** (10 / hz),
    5,
  )
  command(s, { op: 'teach', id: t.id })
  for (let i = 0; i < 241; i++) tick(w)
  expect(w.groups[0].demo.count).toBe(4 * hz)
  expect(w.groups[0].demo.version).toBeGreaterThan(0)
  expect(snapshot(s).telemetry?.hz).toBe(hz)
})
test('large networks slow down with limited compute and speed depends on thrust', () => {
  const { t, kit } = fixture(20)
  expect(describe({ ...t.l.b.s, hidden: [32, 32] }, { ...kit, core: 100 }).hz).toBe(2)
  expect(describe(t.l.b.s, { ...kit, thrust: 600 }).speed).toBeGreaterThan(stats(t.l.b.s).speed)
  expect(pointSignal(0, 0, 100)).toEqual([1, 0, 0, 0])
})
test('a remote scout sends only detected ore for five seconds, marker and home are independent', () => {
  const { w, s, t, kit } = fixture()
  command(s, { op: 'equipment', index: 0, kit: { ...kit, broadcast: true } })
  command(s, {
    op: 'release',
    spec: {
      ...w.groups[0].b.s,
      kit: { ...kit, source: 'scout' },
      inputs: ['point'],
      wires: [93, 94, 95, 96],
    },
  })
  const receiver = w.tanks[1]
  Object.assign(receiver, { x: 480, y: 800 })
  w.ores.push({ id: 990, chunks: [{ x: 1180, y: 800 }] })
  observe(w, t, 1)
  expect(w.reports).toHaveLength(0)
  w.ticks = 6
  w.ores[0].chunks[0].x = 845
  observe(w, t, 1)
  expect(observe(w, receiver, 1, false)[93]).toBe(0)
  w.ticks = 7
  const a = observe(w, receiver, 1, false)
  expect(a[93]).toBe(1)
  expect(a[95]).toBeCloseTo(1)
  w.ores = []
  w.ticks = 307
  expect(observe(w, receiver, 1, false)[93]).toBe(0)
  command(s, { op: 'home', place: { x: 1590, y: 800 } })
  command(s, { op: 'equipment', index: 1, kit })
  receiver.x = 10
  receiver.material = 5
  expect(observe(w, receiver, 1, false)[95]).toBe(-1)
  tick(w)
  expect(w.delivered).toBe(5)
  expect(receiver.material).toBe(0)
  expect(importFile(checkpoint(s), session()).runs[0].delivered).toBe(5)
})
test('mixed rates complete PPO minibatches and recover mid-interval', () => {
  const { s, w } = fixture(2)
  // The ore fixture points east for its vision checks. Use a normal fixed hull here.
  w.tanks[0].angle = north
  const spec = w.groups[0].b.s
  for (const hz of [6, 20])
    command(s, { op: 'release', spec: { ...spec, kit: { ...standard(), core: 10000, hz } } })
  for (let i = 0; i < 3913; i++) tick(w)
  const counts = w.tanks.map((t) => t.l.updates)
  expect(counts[0]).toBeGreaterThan(0)
  expect(counts[1]).toBeGreaterThan(counts[0])
  expect(counts[2]).toBeGreaterThan(counts[1])
  const resumed = importFile(checkpoint(s), session())
  for (let i = 0; i < 190; i++) {
    tick(w)
    tick(resumed.runs[0])
  }
  expect(checkpoint(resumed) === checkpoint(s)).toBe(true)
})
test('sensors with different clocks update independently of 3 Hz decisions', () => {
  const { w, t, s, kit } = fixture(3)
  command(s, { op: 'equipment', index: 0, kit: { ...kit, scans: { ...kit.scans, ring: 15 } } })
  for (let i = 0; i < 60; i++) tick(w)
  expect(t.samples?.ring).toBe(56)
  expect(t.samples?.dome).toBe(54)
  expect(t.l.rows).toHaveLength(3)
})
