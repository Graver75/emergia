import { test, expect } from 'vitest'
import { Recorder } from '../server/recorder.mjs'
import { newArena, join, deploy, step } from '../src/beta/arena'
import { simulation, trial } from '../src/episodes/replay'
const json = (x) => JSON.parse(JSON.stringify(x, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)))
test('private tape, exact neutral pairs, independent learning and death window', () => {
  const a = newArena(),
    r = new Recorder()
  deploy(a, join(a, 'mine', 'A'), 0, 2)
  deploy(a, join(a, 'other', 'B'), 0, 1)
  const [t, , foreign] = a.w.tanks
  for (let n = 0; n < 360; n++) r.record(a, step)
  const c = json(r.extract('mine', { tank: t.id }))
  expect(c.actors[foreign.id].memory).toBeNull()
  expect(
    c.frames
      .flatMap((f) => f.commands)
      .filter((x) => x[0] === foreign.id)
      .every((x) => x.length === 2),
  ).toBe(true)
  expect(() => r.extract('other', { tank: t.id })).toThrow()
  const settings = { start: 62, end: 359, goal: 'free', repeat: 10, mirror: true, rotate: true }
  const first = trial(c, settings)
  expect(first.frames.at(-1).x).toBeCloseTo(t.x, 5)
  expect(trial(c, settings, c.models[0])).toEqual(first)
  const s = simulation(c, 62)
  for (let i = 0; i < 100; i++) s.next({ fx: 1, fy: 0 })
  const m = s.train(settings, () => {})
  expect(m.weights).not.toEqual(c.models[0].weights)
  expect(trial(c, settings, m).frames).not.toEqual(first.frames)
  t.hp = 0
  r.record(a, step)
  expect(r.fallen('mine')[0].id).toBe(t.id)
  expect(r.extract('mine', { tank: t.id }).dead).toBe(true)
  const slot = a.players[0].slots[0]
  slot.repair.due = a.w.time
  r.record(a, step)
  r.record(a, step)
  const restored = a.w.tanks.find((x) => x.species === t.species)
  expect(restored.id).not.toBe(t.id)
  expect(r.extract('mine', { tank: t.id }).end).toBe(360)
  expect(r.extract('mine', { tank: restored.id }).dead).toBe(false)
  r.deaths[0].until = 0
  r.record(a, step)
  expect(() => r.extract('mine', { tank: t.id })).toThrow()
})

import { research } from '../src/beta/tree'
import { create } from '../src/brain/net'
import { exportModel } from '../src/storage/codec'
import { control } from '../src/beta/operator'
test.each(['gru', 'lidar', 'marker'])('restore recorded inputs, memory and motion for %s', (type) => {
  const a = newArena(),
    r = new Recorder(),
    p = join(a, 'mine', 'A')
  p.tech = research.map((x) => x.id)
  const spec = structuredClone(p.models[0].spec)
  Object.assign(spec.kit, { core: 2500, hull: 6, radius: 12 })
  if (type === 'gru') {
    spec.hidden = [4]
    spec.activations = ['gru']
  } else if (type === 'lidar') {
    spec.inputs.push('lidar')
    spec.wires.push(...Array.from({ length: 10 }, (_, i) => 97 + i))
  } else {
    spec.inputs.push('marker')
    spec.wires.push(...Array.from({ length: 6 }, (_, i) => 87 + i))
  }
  p.models.push(JSON.parse(exportModel(create(spec, { seed: 7 }))))
  deploy(a, p, 1, 1)
  const t = a.w.tanks[0]
  if (type === 'marker') control(a, p, 'local', { op: 'operator', action: 'launch' })
  for (let i = 0; i < 320; i++) {
    if (type === 'marker' && i === 185) control(a, p, 'local', { op: 'marker', ...a.map.bases[0] })
    r.record(a, step)
  }
  const c = json(r.extract('mine', { tank: t.id }))
  const start = c.frames.findIndex((f) => f.k === 120)
  c.frames.splice(0, start)
  const snap = r.chunks[1]
  c.world = json(snap.world)
  c.contacts = snap.contacts
  c.actors[t.id].body = json(snap.actors[0].body)
  c.actors[t.id].memory = snap.actors[0].memory
  const after = trial(c, { start: 168, end: 319, goal: 'free' }, p.models[1])
  expect(after.frames.at(-1).x).toBeCloseTo(t.x, 5)
  expect(after.frames.at(-1).y).toBeCloseTo(t.y, 5)
})
