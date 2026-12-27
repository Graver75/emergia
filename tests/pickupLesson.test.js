import { expect, test } from 'vitest'
import { session, command } from '../src/protocol/session'
import { standard } from '../src/engine/design'
import { tick } from '../src/engine/loop'
import { mote } from '../src/engine/physics'
import { spawnSpore } from '../src/engine/cargo'
import { sensorFrame } from '../src/protocol/snapshot'
import { transfers } from '../src/ui/cargoEffects'
import { checkpoint, importFile, exportModel } from '../src/storage/codec'
import { actionWidth, binaryLogp, create, evaluate, forwardInput } from '../src/brain/net'
import { train } from '../src/training/population'
import { review } from '../src/training/demo'
import { agreement } from '../src/training/results'
import { newArena, join, deploy, step } from '../src/beta/arena'
import { Recorder } from '../server/recorder.mjs'
import { simulation } from '../src/episodes/replay'

function spec(activation) {
  return {
    name: 'Подбор',
    inputs: ['field'],
    wires: [109, 110],
    outputs: ['fx', 'fy', 'pickup', 'heal', 'drill'],
    hidden: [4],
    activations: [activation],
    kit: { ...standard(), hz: 2 },
    population: 1,
    color: [1, 2, 3],
  }
}

function setup(activation) {
  const s = session(1),
    w = s.runs[0]
  w.groups = []
  w.tanks = []
  w.loot = []
  for (const f of w.sheet.factors) f.on = false
  command(s, { op: 'release', spec: spec(activation) })
  const t = w.tanks[0]
  command(s, { op: 'teach', id: t.id })
  command(s, { op: 'start' })
  const control = (held) =>
    command(s, { op: 'control', control: { fx: 0, fy: 0, pickup: held, drill: held, heal: held } })
  return { s, w, t, g: w.groups[0], control }
}

test('cockpit distinguishes a same-tick pickup and delivery from healing', () => {
  const { t, w, control } = setup('tanh')
  const read = () => sensorFrame(t, t.last).cargo
  const start = read()
  w.home = {x:t.x,y:t.y}
  control(true)
  mote(w,t)
  spawnSpore(w,t)
  tick(w)
  const result = read()
  expect(transfers(start,result)).toEqual([
    {kind:'material', amount:1},
    {kind:'spores', amount:1},
    {kind:'delivered', amount:2},
  ])
  expect(t.material).toBe(0)
  w.home = null
  t.hp = 80
  t.material = 1
  tick(w)
  expect(t.material).toBeLessThan(1)
  expect(transfers(result,read())).toEqual([])
})

test.each(['tanh', 'gru'])(
  'short contacts at 2 Hz train pickup independently of movement (%s)',
  (activation) => {
    const { s, w, t, g, control } = setup(activation)
    tick(w)
    const original = t.lesson.obs.slice(),
      memory = t.l.b.memory?.slice()
    mote(w, t)
    tick(w)
    w.loot = []
    control(true)
    tick(w)
    expect(t.lesson.force[12]).toBe(0)
    spawnSpore(w, t)
    tick(w)
    control(false)
    mote(w, t)
    tick(w)
    expect(t.action.slice(10)).toEqual(new Float32Array(4))
    expect(t.material).toBe(0)
    expect(t.spores).toBe(1)
    expect(t.lesson.pickups).toEqual([
      { spore: false, take: false, material: 0, spores: 0 },
      { spore: true, take: true, material: 0, spores: 0 },
      { spore: false, take: false, material: 0, spores: 1 },
    ])
    expect(t.lesson.obs).toEqual(original)
    expect(t.l.b.memory).toEqual(memory)
    if (activation === 'gru') expect(t.l.b.history).toHaveLength(1)
    command(s, { op: 'teach', id: t.id, on: false })
    expect(g.demo.replay).toHaveLength(1)
    expect(g.demo.report.before.parts.find((p) => p.name === 'Подбор при касании').count).toBe(3)
    expect(importFile(checkpoint(s), session()).runs[0].groups[0].demo.replay).toEqual(g.demo.replay)
    g.demo.practice.remaining = 120
    while (g.demo.practice.remaining) review(w, g)
    expect(agreement(g.b, g.demo.replay).parts.find((p) => p.name === 'Подбор при касании').value).toBe(
      1,
    )
  },
)

test('changing G while still touching a resource takes effect on the next physics tick', () => {
  const { t, w, control } = setup('gru')
  mote(w, t)
  tick(w)
  tick(w)
  expect(t.material).toBe(0)
  control(true)
  tick(w)
  expect(t.material).toBe(1)
  expect(t.l.b.history).toHaveLength(1)
})

test.each(['tanh', 'gru'])(
  'PPO attributes the actual contact to the same decision (%s)',
  (activation) => {
    const { t, w, s } = setup(activation)
    command(s, { op: 'teach', id: t.id, on: false })
    const { b, rows } = t.l
    tick(w)
    const memory = b.memory?.slice()
    const row = rows[0],
      pickup = b.bin.indexOf(12)
    const f = forwardInput(b, row.obs, row.memory)
    const initial = evaluate(b, f, row.pre, row.binary, pickup).logp
    expect(row.logp).toBeCloseTo(initial, 8)
    spawnSpore(w, t)
    tick(w)
    tick(w)
    expect(rows).toHaveLength(1)
    expect(row.pickups).toHaveLength(1)
    const contact = row.pickups[0]
    expect(Array.from(contact.input)).toEqual([0, 1])
    expect(contact.take).toBe(!!t.spores)
    const logit = forwardInput(b, contact.input, memory).logits[pickup]
    expect(row.logp).toBeCloseTo(initial + binaryLogp(logit, contact.take).logp, 8)
    expect(b.memory).toEqual(memory)
    expect(importFile(checkpoint(s), session()).runs[0].tanks[0].l.rows[0].pickups).toEqual(row.pickups)
    while (w.ticks < 32) tick(w)
    rows[0].reward = 5
    const before = b.p['policy_binary.bias'][pickup]
    train(t.l, t.rng)
    expect(Number.isFinite(t.l.loss)).toBe(true)
    expect(b.p['policy_binary.bias'][pickup]).not.toBe(before)
  },
)

test('episode demonstration retains each touch and the recorded delivery counters', () => {
  const a = newArena(8, 'cradle'),
    w = a.w,
    p = join(a, 'mine', 'A')
  deploy(a, p, 0, 1)
  const t = w.tanks[0]
  w.walls = []
  w.ores = []
  w.loot = []
  Object.assign(t, w.bases[t.species], { vx: 0, vy: 0 })
  const b = (t.l.b = create(spec('gru'), { seed: 1 }))
  t.action = new Float32Array(actionWidth(b))
  t.last = new Float32Array(124)
  p.models[0] = JSON.parse(exportModel(b))
  spawnSpore(w, t)
  const recorder = new Recorder()
  for (let i = 0; i < 44; i++) recorder.record(a, step)
  const clip = JSON.parse(
    JSON.stringify(recorder.extract('mine', { tank: t.id }), (_, value) =>
      ArrayBuffer.isView(value) ? Array.from(value) : value,
    ),
  )
  const sim = simulation(clip, 0)
  sim.next({ fx: 0, fy: 0 })
  const live = sim.w.tanks[0]
  const memory = live.l.b.memory.slice()
  expect(sim.next({ fx: 0, fy: 0, pickup: true })).toMatchObject({ picked: 1, delivered: 1 })
  expect(sim.examples).toHaveLength(1)
  expect(sim.examples[0].pickups.map((x) => x.take)).toEqual([false, true])
  expect(live.l.b.memory).toEqual(memory)
})
