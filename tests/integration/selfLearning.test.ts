import { expect, test } from 'vitest'
import { act, create, zeros, type Net, type Step } from '../../src/brain/net'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { checkpoint, importFile } from '../../src/storage/codec'
import { tick } from '../../src/engine/loop'
import { spawn, world } from '../../src/engine/state'
import { group } from '../../src/training/population'
import {
  configureSelf,
  resetSelf,
  selfCounters,
  selfDefaults,
  selfEvent,
  selfUpdate,
  startSelfStep,
  type SelfSettings,
} from '../../src/training/selfLearning'

const none = {
  enabled: true,
  rotate: false,
  mirror: false,
  successes: false,
  mistakes: false,
  rare: false,
  share: false,
}
function setup(settings: Partial<SelfSettings>) {
  const b = create(
    {
      name: 'Проба',
      color: [20, 200, 150],
      population: 1,
      hidden: [4],
      activations: ['tanh'],
      wires: [58, 59, 88, 89, 90],
      inputs: ['body', 'marker'],
      outputs: ['fx', 'fy'],
    },
    { seed: 51 },
  )
  const g = group(b)
  configureSelf(g, { ...none, ...settings })
  return g
}

function step(g: ReturnType<typeof setup>, b: Net, reward: number) {
  const obs = new Float32Array(125)
  obs[89] = 1
  const { step } = act(b, obs, { seed: 9 }, 0, { noise: [1, 0], samples: [] })
  step.reward = reward
  step.done = true
  startSelfStep(g, step)
  return step
}

function replay(g: ReturnType<typeof setup>, b: Net, rows: Step[]) {
  const gradient = zeros(b.p)
  const adv = Float32Array.from(rows, (s) => Math.sign(s.reward))
  selfUpdate(
    g,
    b,
    rows,
    adv,
    33,
  )?.(
    gradient,
    rows.map((_, i) => i),
  )
  return gradient
}

test('success increases probability, a penalty decreases it, without a critic or noise target', () => {
  for (const sign of [1, -1]) {
    const g = setup({ successes: sign > 0, mistakes: sign < 0 })
    const sample = step(g, g.b, sign)
    const before = structuredClone(sample)
    const gradient = replay(g, g.b, [sample])
    expect(gradient['policy_mean.bias'][0] * sign).toBeLessThan(0)
    expect(gradient.log_std.every((v) => !v)).toBe(true)
    for (const [k, v] of Object.entries(gradient))
      if (k.startsWith('value')) expect(v.every((x) => !x)).toBe(true)
    expect(sample).toEqual(before)
    expect(g.selfStats).toEqual({
      ...selfCounters(),
      updates: 1,
      [sign > 0 ? 'successes' : 'mistakes']: 1,
    })
  }
})

test('independent switches, unrewarded rollouts and stale likelihoods do not train on an error as a success', () => {
  const g = setup({ successes: true })
  replay(g, g.b, [step(g, g.b, -1)])
  replay(g, g.b, [step(g, g.b, 0)])
  const stale = step(g, g.b, 1)
  stale.logp -= 10
  replay(g, g.b, [stale])
  expect(g.selfStats).toEqual(selfCounters())
})

test('rare priority distinguishes an occasional outcome from a frequent one, without crossing done', () => {
  const g = setup({ rare: true })
  const rows = Array.from({ length: 32 }, (_, i) => {
    const row = step(g, g.b, 1)
    selfEvent(g, row, i === 31 ? 'доставка' : 'материал', 1)
    return row
  })
  replay(g, g.b, rows)
  expect(g.selfStats).toEqual({ ...selfCounters(), rare: 1, updates: 1 })
})

test('sharing uses a same-species peer, never another world, matching species name or prior configuration', () => {
  const g = setup({ share: true }),
    other = setup({ share: true })
  const peer = structuredClone(g.b)
  replay(g, g.b, [step(g, g.b, 1)])
  replay(other, other.b, [step(other, other.b, 1)])
  expect(other.selfStats.shared + g.selfStats.shared).toBe(0)
  replay(g, peer, [step(g, peer, 1)])
  expect(g.selfStats.shared).toBe(1)
  const old = step(g, peer, 1)
  resetSelf(g)
  replay(g, g.b, [step(g, g.b, 1), old])
  expect(g.selfStats.updates).toBe(0)
})

test('a peer with no reward yet benefits from a sparse success, which expires after three uses', () => {
  const g = setup({ share: true }),
    peer = structuredClone(g.b)
  replay(g, g.b, [step(g, g.b, 1)])
  for (let i = 0; i < 10; i++) replay(g, peer, [step(g, peer, 0)])
  expect(g.selfStats.shared).toBe(3)
})

test('a lidar barrier needs an event before mirroring a shortcut, even when distance improves', () => {
  const g = setup({ mirror: true })
  const b = create({ ...g.b.s, wires: [95, 105], inputs: ['point', 'lidar'] }, { seed: 5 })
  const obs = new Float32Array(125)
  obs[95] = 1
  obs[105] = 1
  const { step: row } = act(b, obs, { seed: 1 }, 0)
  row.reward = 0.3
  startSelfStep(g, row)
  replay(g, b, [row])
  expect(g.selfStats.transforms).toBe(0)
  selfEvent(g, row, 'доставка', 1)
  replay(g, b, [row])
  expect(g.selfStats.transforms).toBe(1)
})

test('self settings are per species, default off for old saves and retained by new saves', () => {
  const s = session(),
    g = s.runs[0].groups[0]
  expect(g.selfLearning).toEqual(selfDefaults())
  command(
    s,
    { op: 'selfLearning', index: 0, settings: { enabled: true, rotate: false, mirror: false } },
    ['mirror'],
  )
  expect(g.selfLearning).toMatchObject({ enabled: true, rotate: true, mirror: false })
  expect(snapshot(s).species[0].selfLearning).toEqual(g.selfLearning)
  g.selfStats.updates = 3
  expect(importFile(checkpoint(s), s).runs[0].groups[0]).toMatchObject({
    selfLearning: g.selfLearning,
    selfStats: g.selfStats,
  })
  command(s, { op: 'rewardsEnabled', on: false })
  expect(g.selfStats.updates).toBe(0)
  const old = structuredClone(s)
  Reflect.deleteProperty(old.runs[0].groups[0], 'selfLearning')
  Reflect.deleteProperty(old.runs[0].groups[0], 'selfStats')
  expect(importFile(checkpoint(old), s).runs[0].groups[0]).toMatchObject({
    selfLearning: selfDefaults(),
    selfStats: selfCounters(),
  })
})

test('real lab ticks preserve baseline weights and RNG when off, skip teacher, freeze and disabled rewards', () => {
  function run(enabled: boolean, mode: 'train' | 'frozen' | 'teacher' | 'unrewarded', all = true) {
    const w = world(11, 'test', 'test', [setup({}).b])
    const g = w.groups[0]
    for (const rows of Object.values(w.sheet)) for (const row of rows) row.on = false
    g.overrides = { markerToward: 1, markerLeave: 1 }
    Object.assign(w.marker, { active: true, x: 800, y: 800 })
    const t = spawn(w, 0, { x: 700, y: 800 })!
    configureSelf(g, { ...(all ? selfDefaults() : none), enabled })
    if (mode === 'teacher') {
      w.teacher = t.id
      w.lessonSettings.record = false
    }
    if (mode === 'frozen') w.mode = 'frozen'
    if (mode === 'unrewarded') w.rewardsEnabled = false
    for (let i = 0; i < 800; i++) tick(w)
    return { stats: g.selfStats, b: t.l.b.p, rng: t.rng }
  }
  const base = run(false, 'train')
  expect(run(true, 'train', false)).toEqual(base)
  const trained = run(true, 'train')
  expect(trained.stats.transforms).toBeGreaterThan(0)
  expect(trained.b).not.toEqual(base.b)
  expect(trained.rng).toEqual(base.rng)
  for (const mode of ['teacher', 'frozen', 'unrewarded'] as const)
    expect(run(true, mode).stats).toEqual(selfCounters())
})
