import { test, expect } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { observe } from '../../src/engine/senses'
import {
  checkGoal,
  defaultModels,
  factory,
  fromContext,
  sceneDraft,
  startWorld,
  toModel,
} from '../../src/scenarios/scene'
import { compare, running, variants, run, practiceExamples } from '../../src/scenarios/trials'

function example() {
  const scene = fromContext(
    {
      title: 'Учебный рейс',
      lesson: {
        layout: [
          { kind: 'spawn', x: 0, y: 0 },
          { kind: 'home', x: 160, y: 0 },
          { kind: 'material', x: -100, y: 0 },
        ],
        initial: { material: 8 },
      },
      goal: { mode: 'all', rules: [{ kind: 'return', target: 8, seconds: 0, required: true }] },
    },
    factory,
    starter,
  )
  scene.duration = 2
  return scene
}
test('real cargo at frame zero and independent starting states for each participant', () => {
  const models = defaultModels(),
    s = example()
  s.layout[1].x = 20
  models.second = structuredClone(models[factory])
  models.second.spec.name = 'Второй'
  s.actors.push({ version: 'second', initial: { material: 0, hp: 79 } })
  s.layout.push({ kind: 'spawn', x: 40, y: 130 })
  const w = startWorld(s, models),
    [first, second] = w.tanks
  expect(first.material).toBe(8)
  expect(observe(w, first, 1)[55]).toBeCloseTo(8 / 12)
  expect(observe(w, second, 1)[55]).toBe(0)
  expect(second.hp).toBe(79)
  expect(second.l.b.s.name).toBe('Второй')
  const copy = fromContext({ title: 'Правка', ...sceneDraft(s) }, factory, models[factory])
  expect(copy.actors).toEqual(s.actors)
  expect(run(copy, models)).toEqual(run(s, models))
  expect(run(s, models).firstLoad).toBe(8)
  expect(first.material).toBe(8)
})
test('invalid starts and incompatible hardware are rejected without silently clamping', () => {
  const s = example(),
    models = defaultModels()
  const actor = s.actors[0]
  actor.initial.spores = 5
  expect(() => startWorld(s, models)).toThrow('вместимость')
  actor.initial = { boostTicks: 120 }
  expect(() => startWorld(s, models)).toThrow('ускоритель')
  actor.initial = {}
  actor.version = 'missing'
  expect(() => startWorld(s, models)).toThrow('версия')
  actor.version = factory
  s.layout.push({ kind: 'wall', x: 1, y: 1 })
  expect(() => startWorld(s, models)).toThrow('Стена')
  s.layout = s.layout.filter((p) => p.kind !== 'wall' && p.kind !== 'home')
  expect(() => checkGoal(s, startWorld(s, models))).toThrow('базу')
})
test('scenario series has separate layout families on either side of the cargo threshold', () => {
  const s = example(),
    models = defaultModels()
  const a = variants(s, models, 'practice', 5),
    b = variants(s, models, 'check', 8, 3)
  expect(a.slice(0, 3).map((u) => u.actors[0].initial.material)).toEqual([7, 8, 9])
  expect(b.length).toBe(8)
  expect(b).toEqual(variants(s, models, 'check', 8, 3))
  const radius = (item: typeof s) => Math.hypot(item.layout[0].x, item.layout[0].y)
  expect(Math.min(...b.map(radius))).toBeGreaterThan(Math.max(...a.map(radius)))
  expect(s.actors[0].initial.material).toBe(8)
  const { report } = compare({ scene: s, models, checksId: 3, options: {}, lessons: [] }, () => {})
  expect(report.checks.every((p) => JSON.stringify(p.before) === JSON.stringify(p.after))).toBe(true)
  expect(report.oldSkill?.before.load).toBe(0)
})
test('demonstration trains an isolated candidate without touching original or neighbours', () => {
  const s = example(),
    models = defaultModels()
  const original = structuredClone(models)
  const w = startWorld(s, models)
  const sim = running(w, w.tanks[0].id, s.goal, 1, true)
  while (sim.step({ fx: 0, fy: 1 })) {}
  expect(sim.examples.length).toBe(10)
  const { candidate, report } = compare(
    { scene: s, models, checksId: 5, options: { steps: 4 }, lessons: sim.examples },
    () => {},
  )
  expect(candidate.weights).not.toEqual(original[factory].weights)
  expect(models).toEqual(original)
  expect(report.original.before).toEqual(run(s, models))
})

test('GRU history and a real boost cooldown survive restoring a scenario', () => {
  const models = defaultModels(),
    s = example()
  const spec = structuredClone(starter.spec)
  spec.activations = ['gru']
  spec.inputs.push('field')
  spec.wires.push(124)
  spec.outputs.push('boost')
  models.gru = toModel(create(spec, { seed: 7 }))
  const initial = [0.1, 0.2, 0.3, 0.4, 0.5]
  s.actors[0] = { version: 'gru', prior: initial, initial: { material: 8, boostTicks: 120 } }
  const w = startWorld(s, models)
  const sim = running(w, w.tanks[0].id, s.goal, 2, true)
  const read = () => observe(w, sim.t, 1)[124]
  expect(read()).toBe(0)
  while (sim.step({ fx: 1, fy: 0 })) {}
  expect(sim.examples[0].prior).toEqual(Float32Array.from(initial))
  expect(read()).toBe(1)
  const { candidate } = compare(
    { scene: s, models, checksId: 2, options: { steps: 2 }, lessons: sim.examples },
    () => {},
  )
  expect(candidate.weights).not.toEqual(models.gru.weights)
  expect(s.actors[0].prior).toEqual(initial)
})

test('practice replay transfers only examples that actually satisfy the hard goal', () => {
  const models = defaultModels(),
    s = example()
  s.layout[1].x = 0
  const w = startWorld(s, models)
  const sim = running(w, w.tanks[0].id, s.goal, 1, true)
  while (sim.step({ fx: 1, fy: 0 })) {}
  const job = {
    scene: s,
    models,
    checksId: 1,
    options: {},
    lessons: sim.examples,
    controls: sim.controls,
  }
  const starts = variants(s, models, 'practice', 5)
  const { accepted, lessons } = practiceExamples(job, starts)
  expect(accepted).toBe(3)
  expect(lessons.length).toBe(sim.examples.length * 4)
  expect(lessons[0].obs).not.toEqual(sim.examples[0].obs)
  expect(lessons.some((l) => l.obs[55] === Math.fround(7 / 12))).toBe(false)
})
