import { test, expect } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { checkpoint, exportModel, importFile, verify } from '../../src/storage/codec'
import { tick, kill, physics } from '../../src/engine/loop'
import { spawn, rates, damage } from '../../src/engine/state'
import { mote } from '../../src/engine/physics'
import { observe, steering } from '../../src/engine/senses'
import { create, forward, forwardInput, act } from '../../src/brain/net'
import { life, kl } from '../../src/training/population'
import { playerAction, processLessons } from '../../src/training/demo'
import { requires } from '../../src/engine/rules'
test.each([87, 93, 97])('all %i sensor wires respect custom order, including PPO replay', (width) => {
  const r = { seed: 7 }
  const spec = session().runs[0].groups[0].b.s
  const wires = Array.from({ length: width }, (_, i) => width - 1 - i)
  const b = create(
    { ...spec, inputs: ['dome', 'ring', 'touch', 'memory', 'body', 'marker', 'point'], wires },
    r,
  )
  const obs = Float32Array.from(wires, (_, i) => i / width)
  const { step } = act(b, obs, r, 0)
  expect(step.obs).toEqual(obs.slice().reverse())
  expect(forwardInput(b, step.obs)).toEqual(forward(b, obs))
})
function setup(outputs = ['fx', 'fy', 'turn']) {
  const s = session(22)
  command(s, { op: 'env', add: 'empty', name: 'Проверка' })
  const w = s.runs[1]
  w.groups = []
  for (const row of w.sheet.factors) row.on = false
  command(s, {
    op: 'release',
    spec: {
      name: 'A',
      inputs: ['marker', 'body'],
      wires: [54, 58, 59, 87, 88, 89, 90, 91, 92],
      hidden: [8],
      outputs,
      activations: ['tanh'],
      color: [2, 5, 7],
      population: 2,
    },
  })
  const [teacher, pupil] = w.tanks
  Object.assign(teacher, { x: 800, y: 800, angle: 0 })
  Object.assign(pupil, { x: 200, y: 200, angle: 0 })
  const g = w.groups[0]
  command(s, { op: 'teach', id: teacher.id })
  return { s, w, teacher, pupil, g }
}
test('pilot changes immediately while lesson retains average force over a decision', () => {
  const { w, g, teacher } = setup()
  w.control = { fx: 1, fy: 0 }
  for (let i = 0; i < 3; i++) tick(w)
  w.control = { fx: -1, fy: 0 }
  tick(w)
  expect(teacher.action[0]).toBe(-1)
  for (let i = 0; i < 3; i++) tick(w)
  expect(g.demo.pending).toHaveLength(1)
  expect(g.demo.pending[0].force[0]).toBeCloseTo(0, 6)
})
test('restrictions are applied independently to each axis and output', () => {
  const { w, s, teacher } = setup(['fx'])
  command(s, {
    op: 'control',
    control: { fx: 1, fy: 1, aim: { x: 800, y: 900 }, fire: true, divide: true, bolt: true },
  })
  teacher.material = 12
  tick(w)
  expect(Array.from(teacher.action)).toEqual([1, 0, 0, 0, 0, 0])
  expect(teacher.material).toBe(12)
  const x = setup(['turn'])
  x.w.control = { fx: 1, fy: 1, aim: { x: 800, y: 900 } }
  expect(playerAction(x.w, x.teacher)).toEqual([0, 0, 1, 0, 0, 0])
})
test('unrewarded demonstrations reach live students, future children and held lives only in the same species', () => {
  const { s, w, g, teacher, pupil } = setup()
  const other = w.groups.push(structuredClone(g)) - 1
  const peer = spawn(w, other, { x: 50, y: 50 })!
  const before = exportModel(g.b),
    independent = exportModel(peer.l.b),
    prior = structuredClone(g.b)
  const held = life(g.b)
  g.held.push({ l: held, rng: { seed: 11 } })
  const critic = structuredClone(g.b.p['value_head.weight']),
    std = structuredClone(g.b.p.log_std)
  w.control = { fx: 1, fy: 0, aim: { x: 800, y: 910 } }
  command(s, { op: 'lesson', interval: 0.5 })
  for (let i = 0; i < 190; i++) tick(w)
  expect(g.demo.version).toBe(1)
  expect(g.demo.sent).toBe(1)
  expect(g.demo.replay.every((x) => x.weight === 1)).toBe(true)
  expect(before).not.toBe(exportModel(g.b))
  expect(exportModel(peer.l.b)).toBe(independent)
  for (const l of [pupil.l, teacher.l, held]) {
    expect(l.b.p).toEqual(g.b.p)
    expect(l.base).toEqual(l.b.p)
  }
  expect(kl(prior, g.b, g.obs)).toBeLessThanOrEqual(0.01)
  expect(g.b.p['value_head.weight']).toEqual(critic)
  expect(g.b.p.log_std).toEqual(std)
  g.cap = 4
  const newTank = spawn(w, 0, { x: 10, y: 10 })!
  expect(exportModel(newTank.l.b)).toBe(exportModel(g.b))
  const child = spawn(w, 0, undefined, pupil)!
  expect(child.l.b.p).toEqual(pupil.l.b.p)
  command(s, { op: 'lesson', record: false })
  const total = g.demo.count
  for (let i = 0; i < 30; i++) tick(w)
  expect(g.demo.count).toBe(total)
  command(s, { op: 'rollback', index: 0 })
  expect(exportModel(g.b)).toBe(before)
  expect(w.teacher).toBeNull()
})
test('continuous steering and binary targets learn even without immediate rewards', () => {
  for (const outputs of [['turn', 'divide'], ['divide']]) {
    const { g, w, teacher, pupil } = setup(outputs)
    const obs = observe(w, teacher, 1),
      before = forward(g.b, obs)
    for (let i = 0; i < 30; i++) {
      g.demo.pending.push({ obs, force: [0, 0, 1, 0, 1, 0], time: i, reward: 0 })
      processLessons(w, teacher, true)
    }
    const after = forward(pupil.l.b, obs)
    expect(after.logits[0]).toBeGreaterThan(before.logits[0] + 0.05)
    if (outputs.includes('turn')) expect(after.mean[0]).toBeGreaterThan(before.mean[0] + 0.05)
  }
})
test('future outcomes affect earlier actions, negative lessons never invert supervision', () => {
  const { w, g, teacher } = setup()
  const obs = observe(w, teacher, 1)
  for (const [time, reward] of [
    [0, 0],
    [1, 1],
    [5, 0],
    [6, -10],
    [10, 0],
  ])
    g.demo.pending.push({ time, reward, obs, force: [1, 0, 0, 0, 0, 0] })
  processLessons(w, teacher, true)
  const weights = g.demo.replay.map((x) => x.weight!)
  expect(weights[0]).toBeGreaterThan(1)
  expect(weights[2]).toBe(0.1)
  expect(weights[4]).toBe(1)
})
test('damage at zero HP, continuous penalty limit, healing and release', () => {
  const { s, w, g, teacher } = setup()
  command(s, { op: 'lesson', immortal: true })
  damage(w, teacher, 100)
  damage(w, teacher, 1)
  damage(w, teacher, 0.1, true)
  for (let i = 0; i < 30; i++) damage(w, teacher, 0.1, true)
  expect(teacher.score).toBe(-6)
  expect(teacher.hp).toBe(0)
  physics(w)
  expect(w.teacher).toBe(teacher.id)
  expect(g.deaths).toBe(0)
  expect(w.loot.length).toBe(0)
  mote(w, teacher)
  physics(w)
  expect(teacher.hp).toBe(15)
  damage(w, teacher, 20)
  command(s, { op: 'lesson', immortal: false })
  expect(g.deaths).toBe(1)
  expect(w.teacher).toBeNull()
  expect(w.tanks).not.toContain(teacher)
})
test('student death must not flush incomplete teacher sequences', () => {
  const { w, g, pupil } = setup()
  for (let i = 0; i < 20; i++) tick(w)
  kill(w, pupil)
  expect(g.demo.version).toBe(0)
  expect(g.demo.pending.length).toBeGreaterThan(0)
})
test('short binary press survives release until decision and delayed result targets its sample', () => {
  const { s, w, teacher, g } = setup(['fire'])
  s.paused = false
  command(s, { op: 'control', control: { fx: 0, fy: 0, fire: true } })
  command(s, { op: 'control', control: { fx: 0, fy: 0, fire: false } })
  tick(w)
  const original = teacher.lesson!
  expect(original.force[3]).toBe(1)
  expect(w.shots[0].demo).toBe(original)
  const initial = original.reward
  for (let i = 0; i < 80; i++) tick(w)
  expect(g.demo.pending[0].reward).toBeLessThan(initial)
})
test('marker respects eligibility, wrap, opposing objectives and excludes movement by cursor', () => {
  const { s, w, g, teacher } = setup()
  const other = w.groups.push(structuredClone(g)) - 1
  const peer = spawn(w, other, { x: 1590, y: 500 })!
  teacher.x = 1590
  teacher.y = 600
  command(s, { op: 'marker', x: 10, y: 550 })
  expect(observe(w, teacher, 1)[89]).toBeCloseTo(20 / Math.hypot(20, 50))
  command(s, { op: 'rules', index: 0, key: 'markerToward', value: 1 })
  command(s, { op: 'rules', index: other, key: 'markerAvoid', value: 1 })
  const p = rates(w)
  for (let i = 0; i < 5; i++) {
    command(s, { op: 'marker', x: 20 + i, y: 550 })
    steering(w, teacher, p)
  }
  expect(teacher.score).toBe(0)
  teacher.vx = peer.vx = 100
  steering(w, teacher, p)
  steering(w, peer, p)
  expect(teacher.score).toBeGreaterThan(0)
  expect(peer.score).toBeLessThan(0)
  command(s, { op: 'marker', targets: [0] })
  expect([...observe(w, peer, 1).slice(87)]).toEqual([0, 0, 0, 0, 0, 0])
  command(s, { op: 'marker', active: false })
  expect([...observe(w, teacher, 1).slice(87)]).toEqual([0, 0, 0, 0, 0, 0])
  expect(w.loot).toHaveLength(0)
  expect(snapshot(s).species[0].totals.markerToward.count).toBe(1)
  w.ticks += 3600
  expect(snapshot(s).species[0].totals.markerToward.count).toBe(0)
})
test('rules use connected wires, retain independent overrides, and restore inheritance', () => {
  const { s, w, g, teacher } = setup()
  expect(requires(g.b.s, 'domeCenter')).toBeTruthy()
  expect(requires(g.b.s, 'material')).toBe('')
  expect(requires(g.b.s, 'markerAway')).toBe('')
  command(s, { op: 'world', group: 'rewards', key: 'material', on: false })
  command(s, { op: 'rules', index: 0, key: 'material', value: 3 })
  mote(w, teacher)
  physics(w)
  expect(teacher.score).toBe(3)
  command(s, { op: 'rules', index: 0, key: 'material', value: null })
  mote(w, teacher)
  physics(w)
  expect(teacher.score).toBe(3)
})
test('new checkpoints restore demonstrations without active control, migrate v1 and preserve models', () => {
  const { s, w, teacher } = setup()
  command(s, { op: 'marker', x: 55, y: 300 })
  for (let i = 0; i < 202; i++) tick(w)
  const a = importFile(checkpoint(s), session())
  expect(a.runs[1].teacher).toBeNull()
  expect(a.runs[1].marker.x).toBe(55)
  expect(a.runs[1].groups[0].demo.count).toBeGreaterThan(0)
  verify(a)
  const old = JSON.parse(checkpoint(session()))
  old.version = 1
  const run = old.state.runs[0]
  delete run.lessonSettings
  run.sheet.rewards = run.sheet.rewards.slice(0, 11)
  run.sheet.penalties = run.sheet.penalties.slice(0, 8)
  for (const group of run.groups) {
    delete group.demo
    delete group.stats
    delete group.overrides
  }
  const migrated = importFile(JSON.stringify(old), session(2))
  expect(migrated.runs[0].marker.active).toBe(false)
  expect(exportModel(migrated.runs[0].groups[0].b)).toBe(exportModel(session().runs[0].groups[0].b))
  expect(w.teacher).toBe(teacher.id)
})
