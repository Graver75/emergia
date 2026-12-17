import { test, expect } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { checkpoint, exportModel, importFile, verify } from '../../src/storage/codec'
import { tick, physics, kill } from '../../src/engine/loop'
import { rates } from '../../src/engine/state'
import { execute, mote } from '../../src/engine/physics'
import { forward } from '../../src/brain/net'
test('checkpoint preserves optimizers, RNG, rollout and delayed reward links', () => {
  const s = session(),
    w = s.runs[0]
  for (let i = 0; i < 800; i++) tick(w)
  const t = w.tanks[0]
  execute(w, t, [0, 0, 0, 1, 0, 0], rates(w))
  const restored = importFile(checkpoint(s), session(2)),
    b = restored.runs[0]
  expect(b.shots.at(-1)?.decision).toBe(b.tanks[0].l.rows.at(-1))
  for (let i = 0; i < 820; i++) {
    tick(w)
    tick(b)
  }
  expect(w.updates).toBeGreaterThan(12)
  expect(checkpoint(restored) === checkpoint(s)).toBe(true)
}, 20000)
test('model round trip and incompatible import', () => {
  const s = session(),
    w = s.runs[0],
    b = w.groups[0].b
  const source = exportModel(b)
  importFile(source, s)
  const x = Float32Array.of(1, 0.5, -0.1)
  expect(forward(w.groups.at(-1)!.b, x)).toEqual(forward(b, x))
  const bad = JSON.parse(source)
  bad.spec.wires = [1, 1, 3]
  expect(() => importFile(JSON.stringify(bad), s)).toThrow()
  bad.spec.wires = [3, 5, 6]
  bad.weights.log_std.pop()
  expect(() => importFile(JSON.stringify(bad), s)).toThrow()
  expect(() => importFile('{"version":2}', s)).toThrow()
  expect(w.groups).toHaveLength(4)
})
test('world commands, lifecycle and reference isolation', () => {
  const s = session()
  command(s, { op: 'env', add: 'empty', name: 'Тест' })
  const w = s.runs[1]
  expect(w.tanks).toHaveLength(0)
  command(s, { op: 'place', kind: 'tank', x: 110, y: 90, species: 1 })
  command(s, { op: 'place', kind: 'material', x: 110, y: 90 })
  physics(w)
  expect(w.tanks[0].material).toBe(1)
  command(s, { op: 'place', kind: 'ore', x: 500, y: 400 })
  expect(snapshot(s).ores).toHaveLength(1)
  command(s, { op: 'erase', x: 500, y: 400 })
  command(s, { op: 'reference', action: 'release', id: 'material-hunter', index: 0 })
  command(s, { op: 'reference', action: 'pin', id: 'material-hunter', index: 3 })
  command(s, { op: 'reference', action: 'weights', id: 'material-hunter', index: 3 })
  expect(w.groups[3].b.s.wires).toEqual([63, 66, 67, 68])
  command(s, { op: 'cap', index: 3, value: 1 })
  command(s, { op: 'quota', index: 3, value: 2 })
  command(s, { op: 'inspect', kind: 'species', id: 3 })
  expect(snapshot(s).inspect?.live).toBe(true)
  command(s, { op: 'env', key: 'material', enabled: false })
  expect(s.runs[0].enabled).toBe(false)
  expect(s.runs[0].groups).toHaveLength(3)
  command(s, { op: 'remove', index: 3 })
  expect(w.tanks.length).toBe(1)
  command(s, { op: 'restart' })
  expect(s.runs[1].tanks).toHaveLength(1)
  verify(s)
})
test('PPO, manual mode and teaching separate state', () => {
  const s = session(),
    w = s.runs[0],
    t = w.tanks[0]
  command(s, { op: 'mode', mode: 'random' })
  tick(w)
  expect(t.l.rows).toHaveLength(0)
  command(s, { op: 'mode', mode: 'manual' })
  command(s, { op: 'manual', control: { fx: 1, fy: 0 } })
  const old = t.vx
  tick(w)
  expect(t.vx).toBeGreaterThan(old)
  command(s, { op: 'mode', mode: 'train' })
  command(s, { op: 'teach', on: true, id: t.id })
  command(s, { op: 'drive', fx: 1, fy: 0 })
  const g = w.groups[0],
    before = exportModel(g.b)
  while (w.ticks < 6) tick(w)
  mote(w, t)
  tick(w)
  for (let i = 0; i < 6; i++) tick(w)
  expect(exportModel(g.b)).toBe(before)
  for (let i = 0; i < 200; i++) tick(w)
  expect(exportModel(g.b)).not.toBe(before)
  expect(t.l.rows.length).toBe(0)
  command(s, { op: 'teach', on: false, id: t.id })
  for (let i = 0; i < 6; i++) tick(w)
  expect(t.l.rows.length).toBe(1)
})
test('last survivor resumes rollout after respawn', () => {
  const s = session(),
    w = s.runs[0]
  command(s, { op: 'cap', index: 0, value: 1 })
  tick(w)
  const t = w.tanks[0]
  kill(w, t)
  expect(w.groups[0].held.length).toBe(1)
  for (let i = 0; i < 183; i++) tick(w)
  expect(w.groups[0].held.length).toBe(0)
  expect(w.tanks.find((t) => t.species === 0)?.l.rows[0].done).toBe(true)
})
