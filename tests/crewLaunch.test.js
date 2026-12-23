import { test, expect } from 'vitest'
import { create } from '../src/brain/net'
import { research } from '../src/beta/tree'
import { installAdaptive } from '../src/engine/adaptive'
import { addCrew, crewNet, launchMember, omitMember, prepareLaunch } from '../src/engine/crew'
import { init, tick } from '../src/engine/loop'
import { reward, spawn, world } from '../src/engine/state'
import { command } from '../src/protocol/session'
import { checkpoint, importFile } from '../src/storage/codec'
import courier from '../src/protocol/courier.json'

const ids = research.map((r) => r.id)
const point = { x: 1000, y: 900 }
const rule = {
  title: 'После доставки',
  metric: 'deliver',
  value: 1,
  action: 'launch',
  participant: 1,
  x: 200,
  y: 100,
  reward: 5,
}
function scene() {
  const model = (seed) =>
    create({ ...structuredClone(courier.spec), population: 1, seeded: 1 }, { seed })
  const lab = world(1, 'lab', 'Источник', [model(1), model(2)])
  const w = world(2, 'practice-1', 'Урок', [model(1)])
  for (const f of w.sheet.factors) f.on = false
  spawn(w, 0, { x: 300, y: 300 })
  w.home = { x: 550, y: 550 }
  addCrew(w, { members: [1] }, ids, lab)
  return w
}
const session = (w) => ({
  runs: [w],
  active: 0,
  speed: 1,
  budget: 65,
  paused: true,
  reference: null,
  watch: null,
  notice: '',
})

test('waiting preserves the latest policy and suspends the replay queue and shared score', () => {
  const w = scene()
  const b = w.tanks[1]
  b.l.updates = 1
  b.l.b.p['hidden.0.weight'][0] = 0.71
  b.material = 4
  b.spores = 1
  const previous = structuredClone(b.l.b.p)
  installAdaptive(w, { rules: [rule] }, ids)
  const group = w.groups[1]
  group.demo.practice.remaining = 7
  init(w)
  for (let i = 0; i < 30; i++) tick(w)
  reward(w, w.tanks[0], 10, 'руда')
  expect(w.tanks).toHaveLength(1)
  expect(w.crewState.members[1]).toMatchObject({ personal: 0, shared: 0, events: {} })
  expect(group.demo.practice.remaining).toBe(7)
  expect(group.obs).toHaveLength(0)
  expect(crewNet(w, 1).p).toEqual(previous)
  group.demo.practice.remaining = 0
  const saved = importFile(checkpoint(session(w)), session(w))
  const restored = saved.runs[0]
  Object.assign(restored.tanks[0], restored.home, { material: 1 })
  const rng = structuredClone(restored.stream)
  tick(restored)
  expect(restored.stream).toEqual(rng)
  expect(restored.tanks[1]).toMatchObject({
    ...point,
    material: 4,
    spores: 1,
    age: 0,
    score: 0,
    colony: 0,
  })
  expect(restored.tanks[1].l.b.p).toEqual(previous)
  expect(restored.adaptive.progress[0].count).toBe(1)
  expect(launchMember(restored, 1, point)).toBe(false)
  for (let i = 0; i < 10; i++) tick(restored)
  expect(restored.tanks[1].l.rows.length).toBeGreaterThan(0)
  command(saved, { op: 'restart' }, ids)
  expect(saved.runs[0].tanks).toHaveLength(1)
  expect(crewNet(saved.runs[0], 1).p).toEqual(previous)
})

test('a blocked launch waits for the requested point, even when the trigger remains true', () => {
  const w = scene()
  w.mode = 'frozen'
  Object.assign(w.tanks[0], point)
  installAdaptive(w, { rules: [{ ...rule, metric: 'seconds', value: 0 }] }, ids)
  tick(w)
  expect(w.tanks).toHaveLength(1)
  expect(w.adaptive.progress[0].blocked).toBe(true)
  Object.assign(w.tanks[0], w.home)
  tick(w)
  expect(w.tanks).toHaveLength(2)
  expect(w.tanks[1]).toMatchObject({ ...point, species: 1, age: 0 })
  expect(w.groups[1].quota).toBe(0)
  expect(w.updates).toBe(0)
})

test.each([true, false])(
  'a frozen race never reintroduces its omitted participant, omit first %s',
  (before) => {
    const w = scene()
    w.mode = 'frozen'
    if (before) omitMember(w, 1)
    installAdaptive(w, { rules: [{ ...rule, metric: 'seconds', value: 0 }] }, ids)
    if (!before) omitMember(w, 1)
    for (let i = 0; i < 15; i++) tick(w)
    expect(w.tanks.map((t) => t.species)).toEqual([0])
    expect(w.adaptive.passed).toBe(false)
    expect(w.groups[1].quota).toBe(0)
    expect(w.groups[1].obs).toHaveLength(0)
  },
)

test('invalid participants and occupied coordinates never replace another policy', () => {
  const w = scene()
  expect(() => prepareLaunch(w, 0)).toThrow()
  expect(() => prepareLaunch(w, 7)).toThrow()
  prepareLaunch(w, 1)
  w.ores.push({ id: 53, chunks: [point] })
  expect(launchMember(w, 1, point)).toBe(false)
  expect(launchMember(w, 1, { x: NaN, y: 5 })).toBe(false)
  expect(launchMember(w, 1, w.tanks[0])).toBe(false)
  expect(w.tanks).toHaveLength(1)
})
