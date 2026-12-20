import { expect, test } from 'vitest'
import { Recorder } from '../server/recorder.mjs'
import { create, deterministic, forward, intervention, commands } from '../src/brain/net'
import { appliedAction } from '../src/engine/physics'
import { stats } from '../src/engine/design'
import { newArena, join, deploy, step } from '../src/beta/arena'
import { control } from '../src/beta/operator'
import { research } from '../src/beta/tree'
import { starter } from '../src/beta/policy'
import { exportModel } from '../src/storage/codec'
import { analyze } from '../src/assistant/science'
import { targets, probe, createProbe, experiment } from '../src/analysis/experiments'

function run(...args) {
  const task = experiment(...args)
  let step
  do step = task.next()
  while (!step.done)
  return step.value
}

function toy(overrides = {}) {
  const s = {
    ...structuredClone(starter.spec),
    wires: [55],
    outputs: ['fx'],
    hidden: [2],
    activations: ['linear'],
    ...overrides,
  }
  const b = create(s, { seed: 1 })
  for (const w of Object.values(b.p)) w.fill(0)
  return b
}
const modelOf = (b) => JSON.parse(exportModel(b))

test('one applied command uses network input order, gains, thresholds, diagonal thrust and discrete outputs', () => {
  const b = toy({
    wires: [95, 55],
    outputs: ['fy', 'fx', 'turn', 'fire'],
    gains: [2, 1],
    thresholds: [0.25],
  })
  b.p['hidden.0.weight'].set([1, 0, 0, 1])
  b.p['policy_mean.weight'].set([0, 2, 2, 0, 0, 1])
  b.p['policy_binary.weight'].set([1, 0])
  b.p['policy_binary.bias'][0] = -1
  const model = modelOf(b)
  const ts = targets(model)
  expect(ts.links).toHaveLength(stats(b.s).links)
  expect(ts.links.some((x) => x.matrix.includes('value'))).toBe(false)
  const obs = new Float32Array(97)
  obs[95] = 1
  obs[55] = 0.75
  const raw = deterministic(b, obs)
  const action = appliedAction(b, raw)
  expect(Math.hypot(action[0], action[1])).toBeCloseTo(1, 6)
  expect(action[2]).toBeCloseTo(Math.tanh(0.5), 6)
  expect(action[3]).toBe(1)
  const check = createProbe(model)
  const sample = { tick: 6, obs, action }
  const compact = { ...sample, tick: 12, obs: [1, 0.75] }
  const bad = { ...sample, action: action.slice() }
  bad.action[3] = 0.999999
  const report = check([sample, compact, bad], [ts.neurons[0]])
  expect(report).toMatchObject({
    count: 2,
    skipped: 1,
    mismatched: 1,
    peak: 1,
    activations: [1.75, 1.75],
  })
  expect(report.example.requested[0]).toBeGreaterThan(report.example.original[0])
  expect(report.example.changed[0]).toBe(0)
  expect(report.example.changed[3]).toBe(0)
  expect(check([sample], [ts.links.find((x) => x.zero)]).mean).toBe(0)
  expect(check([sample], [ts.links.find((x) => x.matrix === 'policy_binary')]).peak).toBe(1)
  const c = {
    tank: 1,
    start: 6,
    end: 6,
    actors: { 1: { version: 0 } },
    models: [model],
    frames: [{ k: 6, poses: [], commands: [[1, action, obs]] }],
  }
  const before = obs.slice()
  const v = analyze(c, ['diagnose'], { kind: 'input', index: 0 })
  expect(v.matched).toBe(1)
  expect(v.example.requested[0]).toBeGreaterThan(v.example.original[0])
  expect(obs).toEqual(before)
})

test('paired masks are order-independent across layers and cannot touch the value head or source', () => {
  const b = toy({ hidden: [2, 2], activations: ['linear', 'linear'] })
  b.p['hidden.0.weight'].set([1, 1])
  b.p['hidden.1.weight'].set([1, 0, 0, 1])
  b.p['policy_mean.weight'].set([8, 8])
  const initial = structuredClone(b)
  const model = modelOf(b)
  const { neurons } = targets(model)
  const sample = { tick: 0, obs: [1], action: commands(b, forward(b, [1])) }
  const pair = [neurons[0], neurons[3]]
  for (const unit of pair) expect(probe(model, [sample], [unit]).peak).toBeLessThan(1e-5)
  const report = probe(model, [sample], pair)
  expect(report.peak).toBeCloseTo(1, 5)
  expect(report).toEqual(probe(model, [sample], pair.slice().reverse()))
  expect(forward(b, [1], undefined, []).mean[0]).toBe(16)
  expect(forward(b, [1], undefined, pair).mean[0]).toBe(0)
  expect(() =>
    intervention(b, [{ kind: 'link', matrix: 'value_head', from: 0, index: 0, layer: 0 }]),
  ).toThrow()
  expect(() => intervention(b, [{ kind: 'neuron', index: 2, layer: 0 }])).toThrow()
  expect(b).toEqual(initial)
})

test('GRU gates and memory are addressable and disabled outputs feed only the experimental state', () => {
  const b = toy({ hidden: [1], activations: ['gru'] })
  for (const m of ['hidden.0', 'hidden.keep', 'hidden.reset', 'hidden.memory', 'policy_mean'])
    b.p[m + '.weight'].fill(1)
  const model = modelOf(b)
  const ts = targets(model)
  expect(ts.links).toHaveLength(7)
  const prev = new Float32Array([0.75]),
    input = new Float32Array([1])
  const raw = commands(b, forward(b, input, prev))
  const sample = { tick: 1, obs: input, memory: prev, action: raw }
  const check = createProbe(model)
  for (const link of ts.links) {
    const r = check([sample, { ...sample, memory: null }], [link])
    expect(r.peak).toBeGreaterThan(0)
    expect(r.skipped).toBe(1)
  }
  const clone = structuredClone(b)
  b.memory = prev
  clone.memory = prev
  const mask = intervention(clone, ts.neurons)
  for (let i = 0; i < 3; i++) {
    expect(deterministic(clone, input, mask)[0]).toBe(0)
    expect(clone.memory[0]).toBe(0)
    expect(deterministic(b, input)[0]).toBeGreaterThan(0)
  }
  expect(prev[0]).toBe(0.75)
  expect(model).toEqual(modelOf(b))
})

test('standard starts yield, stop safely and count real pickups and unloading', () => {
  const before = structuredClone(starter)
  const s = { goal: 'home', seed: 0 }
  const control = run(starter, s, [], { samples: true, frames: true })
  expect(control).toMatchObject({
    ok: true,
    valid: true,
    delivered: 12,
    group: { total: 1, success: 1 },
  })
  expect(control.firstSuccess).toBeGreaterThan(0)
  expect(control.samples).toHaveLength(70)
  expect(probe(starter, control.samples, [])).toMatchObject({ count: 70, skipped: 0, mean: 0 })
  expect(run(starter, s, [], { frames: true }).frames).toEqual(control.frames)
  const { neurons } = targets(starter)
  const stopped = run(starter, s, neurons)
  expect(stopped).toMatchObject({ ok: false, delivered: 0 })
  expect(stopped.frames).toBeUndefined()
  expect(run(starter, { goal: 'collect', seed: 0 }).picked).toBeGreaterThan(0)
  for (const goal of ['marker', 'detour']) expect(run(starter, { goal, seed: 2 }).valid).toBe(true)
  const task = experiment(starter, s, neurons)
  expect(task.next().done).toBe(false)
  task.return()
  expect(starter).toEqual(before)
})

test('redundant home direction neurons can each take over, disabling both prevents delivery', () => {
  const b = toy({ wires: [95] })
  b.p['hidden.0.weight'].fill(1)
  b.p['policy_mean.weight'].fill(2)
  const m = modelOf(b),
    s = { goal: 'home', seed: 0 },
    mask = targets(m).neurons
  for (const disabled of [[], [mask[0]], [mask[1]]]) expect(run(m, s, disabled).delivered).toBe(12)
  expect(run(m, s, mask).delivered).toBe(0)
})

test('four-tank jam keeps other commands fixed or disables the whole group', () => {
  const b = toy({ hidden: [1] })
  b.p['hidden.0.bias'][0] = 1
  b.p['policy_mean.weight'][0] = 1
  const model = modelOf(b)
  const mask = targets(model).neurons
  const s = { goal: 'escape', only: true, seed: 3 }
  const control = run(model, s)
  const one = run(model, s, mask, { frames: true })
  const all = run(model, { ...s, only: false }, mask, { frames: true })
  expect(control.group.total).toBe(4)
  expect(one.group.success).toBeGreaterThan(0)
  expect(all.group).toMatchObject({ total: 4, alive: 4, success: 0 })
  expect(all.frames.at(-1).poses).not.toEqual(one.frames.at(-1).poses)
})

const json = (x) => JSON.parse(JSON.stringify(x, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)))
function episode(gru = false) {
  const arena = newArena()
  const mine = join(arena, 'mine', 'First')
  const record = new Recorder()
  if (gru) {
    mine.tech = research.map((x) => x.id)
    const b = toy({ hidden: [2], activations: ['gru'] })
    b.p['hidden.0.bias'].fill(1)
    b.p['policy_mean.weight'].fill(1)
    mine.models.push(modelOf(b))
  }
  deploy(arena, mine, Number(gru), 2)
  deploy(arena, join(arena, 'foreign', 'Other'), 0, 1)
  const [focus, sibling, other] = arena.w.tanks
  focus.decisionOffset = 2
  focus.material = 12
  for (let i = 0; i < 150; i++) record.record(arena, step)
  const clip = json(record.extract('mine', { tank: focus.id }))
  const model = structuredClone(mine.models[Number(gru)])
  return {
    model,
    arena,
    focus,
    sibling,
    other,
    s: { goal: 'home', clip, start: 37, end: 149, only: true },
  }
}

test.each([false, true])(
  'replay checks pre-step poses, warmup, offset and independent group state (GRU %s)',
  (gru) => {
    const { model, s, focus, other } = episode(gru)
    const initial = structuredClone(s.clip)
    const control = run(model, s, [], { frames: true, samples: true })
    expect(control.reason).toBeUndefined()
    expect(control.valid).toBe(true)
    expect(control.samples[0].tick).toBe(38)
    expect(control.group.total).toBe(2)
    expect(control.frames.at(-1).x).toBeCloseTo(focus.x, 4)
    expect(probe(model, control.samples, []).skipped).toBe(0)
    expect(control.scene.actors[other.id].version).toBeNull()
    expect(JSON.stringify(control.scene)).not.toContain('weights')
    const { neurons } = targets(model)
    const one = run(model, s, neurons, { frames: true })
    expect(one.reason).toBeUndefined()
    expect(one.frames[0]).toEqual(control.frames[0])
    expect(one.frames.at(-1).x).not.toEqual(control.frames.at(-1).x)
    const all = run(model, { ...s, only: false }, neurons, { frames: true })
    expect(all.valid).toBe(true)
    if (gru) expect(all.frames.at(-1).poses[1]).not.toEqual(one.frames.at(-1).poses[1])
    expect(all.frames.at(-1).poses[2]).toEqual(one.frames.at(-1).poses[2])
    expect(s.clip).toEqual(initial)
  },
)

test('bad pose excludes behaviour only, missing GRU state skips the affected decision, wrong weights reject the clip', () => {
  const { model, s } = episode(true)
  s.clip.frames[42].poses[0][1] += 5
  const first = run(model, s, [], { samples: true })
  expect(first.valid).toBe(false)
  expect(first.reason).toContain('Поза')
  expect(probe(model, first.samples, []).skipped).toBe(0)
  s.clip.frames[42].poses[0][1] -= 5
  s.clip.frames[44].commands[0][3] = null
  const memory = run(model, s, [], { samples: true })
  expect(memory.valid).toBe(false)
  expect(memory.reason).toContain('GRU')
  expect(probe(model, memory.samples, []).skipped).toBe(1)
  model.weights['policy_mean.weight'][0] = -1
  expect(run(model, s, [], { samples: true })).toMatchObject({ valid: false, ok: null })
})

test('period, wrapped coordinates and missing decisions are checked against the recorder clock', () => {
  const { model, s } = episode()
  const { clip } = s
  const pose = clip.frames[42].poses[0]
  pose[1] += clip.world.side
  expect(run(model, s).valid).toBe(true)
  const command = clip.frames[44].commands.shift()
  clip.frames[45].commands.push(command)
  const broken = run(model, s, [], { samples: true })
  expect(broken.valid).toBe(false)
  expect(broken.reason).toContain('ритм')
  const counts = probe(model, broken.samples, [])
  expect(counts.skipped).toBe(2)
  expect(analyze(clip, ['diagnose'])).toMatchObject({ skipped: 2, mismatched: 0 })
  clip.frames[45].commands.pop()
  clip.frames[44].commands.push(command)
  clip.frames[44].k++
  expect(run(model, s).reason).toContain('нумерация')
})

test('restoring a mid-recording fork retains operator, marker, lidar, private GRU memory and multiple actors', () => {
  const arena = newArena(),
    record = new Recorder(),
    p = join(arena, 'one', 'A')
  p.tech = research.map((x) => x.id)
  const b = toy({
    inputs: ['body', 'lidar', 'marker'],
    wires: [55, 88, 89, 90, 97, 105],
    hidden: [2],
    activations: ['gru'],
  })
  b.s.kit.core = 2500
  b.p['hidden.0.bias'].fill(1)
  b.p['policy_mean.weight'][0] = 1
  const model = modelOf(b)
  p.models.push(model)
  deploy(arena, p, 1, 1)
  const t = arena.w.tanks[0]
  control(arena, p, 'local', { op: 'operator', action: 'launch' })
  for (let k = 0; k < 248; k++) {
    if (k === 185) control(arena, p, 'local', { op: 'marker', ...arena.map.bases[0] })
    if (k === 205) deploy(arena, p, 1, 1)
    record.record(arena, step)
  }
  const clip = json(record.extract('one', { tank: t.id }))
  const snap = record.chunks.find((x) => x.k === 120)
  clip.frames = clip.frames.filter((f) => f.k >= 120)
  clip.start = 128
  clip.world = json(snap.world)
  clip.contacts = json(snap.contacts)
  clip.actors[t.id].body = json(snap.actors[0].body)
  clip.actors[t.id].memory = json(snap.actors[0].memory)
  const s = { goal: 'marker', clip, start: 190, end: 247, only: false }
  const base = run(model, s, [], { frames: true, samples: true })
  expect(base.reason).toBeUndefined()
  expect(base.valid).toBe(true)
  expect(base.group.total).toBe(2)
  expect(base.frames.at(-1).x).toBeCloseTo(t.x, 5)
  expect(base.frames[0].pilots[0]).toBeDefined()
  expect(base.frames[0].marker).toBeDefined()
  const neutral = targets(model).links.find((x) => x.zero)
  const replay = run(model, s, [neutral], { frames: true })
  expect(replay.frames).toEqual(base.frames)
  expect(probe(model, base.samples, [neutral]).directions.home).toBeUndefined()
})

test('a recorded death is not injected into an altered path', () => {
  const arena = newArena(),
    r = new Recorder(),
    p = join(arena, 'mine', 'First')
  deploy(arena, p, 0, 1)
  const t = arena.w.tanks[0]
  // A sandbox binary output drives a single fatal shot. Suppressing its
  // input avoids the recoil damage without modifying the death flag on tape.
  const b = toy({ hidden: [1], outputs: ['fire'] })
  b.p['hidden.0.bias'][0] = 1
  b.p['policy_binary.weight'][0] = 1
  b.p['policy_binary.bias'][0] = -0.5
  t.l.b = b
  p.models[0] = modelOf(b)
  t.hp = 1
  r.record(arena, step)
  const clip = json(r.extract('mine', { tank: t.id }))
  const s = { goal: 'survive', clip }
  expect(clip.dead).toBe(true)
  const model = p.models[0]
  expect(run(model, s, [], { frames: true })).toMatchObject({ valid: true, alive: false, ok: false })
  expect(run(model, s, targets(model).neurons, { frames: true })).toMatchObject({
    valid: true,
    alive: true,
    ok: true,
  })
  // Setting only the death flag on a healthy tape must fail neutral control.
  const healthy = episode()
  healthy.s.clip.dead = true
  expect(run(healthy.model, healthy.s, [], {})).toMatchObject({ valid: false, alive: true })
})
