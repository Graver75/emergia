import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { tick, advanceDrill } from '../../src/engine/loop'
import { remember, transform } from '../../src/training/demo'
import { checkpoint, importFile, exportModel } from '../../src/storage/codec'
import { mote, objects } from '../../src/engine/physics'
import { rates } from '../../src/engine/state'
test('turns global vectors together and reflects local angles without mutating source', () => {
  const obs = new Float32Array(97)
  obs[56] = obs[95] = obs[67] = obs[6] = 1
  obs[55] = 0.25
  const x = transform({ obs, force: [1, 0, 1, 1, 0, 0], reward: 1 }, Math.PI / 2, true)
  expect(x.force[1]).toBeCloseTo(1)
  expect(x.force[2]).toBe(-1)
  expect(x.obs[57]).toBeCloseTo(1)
  expect(x.obs[96]).toBeCloseTo(1)
  expect(x.obs[6]).toBe(-1)
  expect(x.obs[67]).toBe(-1)
  expect(x.obs[55]).toBe(0.25)
  expect(obs[67]).toBe(1)
})
test('practice waits for input and persists a bounded replay, independently from source', () => {
  const s = session()
  const before = exportModel(s.runs[0].groups[0].b)
  command(s, { op: 'drill', index: 0, loaded: true, distance: 120, auto: true, flash: true })
  const w = s.runs[1],
    g = w.groups[0]
  tick(w)
  expect(w.ticks).toBe(0)
  command(s, { op: 'control', control: { fx: 1, fy: 0 } })
  for (let i = 0; i < 60; i++) tick(w)
  expect(w.ticks).toBe(30)
  expect(g.demo.count).toBe(5)
  command(s, { op: 'teach', id: w.teacher!, on: false })
  expect(g.demo.practice.samples[1]).toBe(5)
  const restored = importFile(checkpoint(s), session())
  for (let i = 0; i < 8; i++) {
    tick(w)
    tick(restored.runs[1])
  }
  expect(g.demo.practice.steps).toBe(16)
  expect(exportModel(g.b)).toBe(exportModel(restored.runs[1].groups[0].b))
  expect(exportModel(s.runs[0].groups[0].b)).toBe(before)
  command(s, { op: 'env', key: 'material' })
  command(s, { op: 'copyLessons', index: 0, from: 1, species: 0 })
  expect(s.runs[0].groups[0].demo.replay).toHaveLength(5)
})
test('drill adapts difficulty and successful trials can be sampled separately', () => {
  const s = session()
  command(s, { op: 'drill', index: 0, distance: 120, loaded: true, auto: true })
  const w = s.runs[1],
    g = w.groups[0],
    t = w.tanks[0]
  command(s, { op: 'practice', index: 0, success: true, limit: 1024 })
  tick(w)
  Object.assign(t, w.home)
  objects(w, rates(w))
  expect(g.demo.practice.samples[0]).toBe(1)
  advanceDrill(w)
  for (let i = 0; i < 4; i++) {
    w.delivered++
    advanceDrill(w)
  }
  expect(w.drill?.level).toBe(1)
  remember(g, Array(1030).fill({ ...g.demo.replay[0], lessonId: 1 }))
  expect(g.demo.replay).toHaveLength(1024)
  expect(g.demo.practice.samples).toEqual({ 1: 1024 })
})

test('ordinary species replay recorded demonstrations automatically, never an empty showing', () => {
  const s = session(),
    w = s.runs[0],
    t = w.tanks[0],
    g = w.groups[t.species]
  const show = (on: boolean) => command(s, { op: 'teach', id: t.id, on })
  expect(g.demo.practice.auto).toBe(true)
  show(true)
  command(s, { op: 'control', control: { fx: 1, fy: 0 } })
  for (let i = 0; i < 60; i++) tick(w)
  show(false)
  expect(g.demo.practice.remaining).toBe(2400)
  tick(w)
  expect(g.demo.practice.steps).toBe(2)
  command(s, { op: 'practice', index: t.species, remaining: 0 })
  command(s, { op: 'lesson', record: false })
  show(true)
  for (let i = 0; i < 60; i++) tick(w)
  show(false)
  expect(w.lessonSettings.record).toBe(false)
  expect(g.demo.practice.remaining).toBe(0)
  command(s, { op: 'practice', index: t.species, auto: false })
  expect(importFile(checkpoint(s), session()).runs[0].groups[t.species].demo.practice.auto).toBe(false)
})
