import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { world, spawn, rates } from '../../src/engine/state'
import { objects, mote } from '../../src/engine/physics'
import { tick } from '../../src/engine/loop'
import { generate, recipe, reachable } from '../../src/engine/maps'
import { create, forwardInput, backward, zeros, deterministic } from '../../src/brain/net'
import { checkpoint, importFile } from '../../src/storage/codec'
import {
  newArena,
  join,
  deploy,
  step,
  frame,
  costumes,
  recall,
  publish,
  unlock,
} from '../../src/beta/arena'
import { starter, unpack, validateSpecies, limits, research, budget } from '../../src/beta/policy'
import { remember, review } from '../../src/training/demo'

test('expedition frames reference the deployed costume without broadcasting model data', () => {
  const arena = newArena()
  const owner = join(arena, 'a', 'A')
  const custom = structuredClone(starter)
  custom.spec.color = [8, 160, 255]
  owner.tech = research.map((t) => t.id)
  publish(owner, custom)
  deploy(arena, owner, 0, 1)
  deploy(arena, owner, 1, 1)
  const looks = costumes(arena)
  const tanks = frame(arena).tanks
  expect(tanks.map((t) => looks[t[7]].color)).toEqual(['#f1b546', '#08a0ff'])
  for (const look of Object.values(looks)) {
    expect(look).not.toHaveProperty('weights')
    expect(look).not.toHaveProperty('wires')
  }
  recall(arena, owner)
  expect(costumes(arena)).toEqual({})
})

test('full tanks do not consume material or receive a fictitious reward', () => {
  const w = world(),
    t = spawn(w, 0, { x: 300, y: 300 })!
  t.material = 12
  mote(w, t)
  objects(w, rates(w))
  expect(t.score).toBe(0)
  expect(w.loot.find((m) => m.x === 300)).toBeDefined()
})
test('repeatable generator, safe bases and resource access', () => {
  for (const size of [1024, 1600, 2048, 3072, 4096])
    for (const seed of [0, 5, 701]) {
      const a = world(seed, 'shared', '', [], size),
        b = world(seed, 'shared', '', [], size)
      const plan = generate(a, recipe(seed))
      expect(generate(b, recipe(seed))).toEqual(plan)
      expect(b.walls).toEqual(a.walls)
      expect(b.loot).toEqual(a.loot)
      for (const r of [12, 16, 32]) {
        const visit = reachable(a, plan.bases[0], r)
        expect(plan.bases.every(visit)).toBe(true)
        expect(a.loot.some(visit)).toBe(true)
      }
    }
})
test('server validates limits, assigns deposits exactly once and isolates accounts', () => {
  const arena = newArena(),
    a = join(arena, 'a', 'A'),
    b = join(arena, 'b', 'B')
  deploy(arena, a, 0, 1)
  deploy(arena, b, 0, 1)
  expect(() => deploy(arena, a, 0, 3)).toThrow()
  const t = arena.w.tanks[0]
  Object.assign(t, arena.map.bases[0], { material: 4 })
  step(arena)
  step(arena)
  expect(a.bank).toBe(4)
  expect(b.bank).toBe(0)
  expect(t.l.rows).toHaveLength(0)
  recall(arena, a)
  expect(arena.w.tanks).toHaveLength(1)
  const m = structuredClone(starter)
  m.spec.kit!.thrust = 500
  expect(() => unpack(m, 0)).toThrow()
})
test('research controls the builder and preserves the exact starter design', () => {
  const s = structuredClone(starter.spec)
  expect(validateSpecies(s, 0)).toBeTruthy()
  s.hidden[0] = limits(0).width + 1
  expect(() => validateSpecies(s, 0)).toThrow()
  Object.assign(s, { inputs: ['ring'], wires: [63, 66, 67, 68], hidden: [4], activations: ['tanh'] })
  Object.assign(s.kit!, { core: 1000, ring: 64 })
  expect(validateSpecies(s, 0)).toBeTruthy()
  s.hidden = [7]
  expect(() => validateSpecies(s, 0)).toThrow()
  s.hidden = [4]
  s.kit!.hull = 8
  expect(() => validateSpecies(s, 4)).toThrow()
  expect(validateSpecies(s, 5)).toBeTruthy()
  s.kit!.ring = 100
  expect(() => validateSpecies(s, ['mass1'])).toThrow()
  expect(validateSpecies(s, 6)).toBeTruthy()
  for (let n = 0; n <= 7; n++) {
    expect(limits(n).width).toBeGreaterThan(0)
    expect(budget(n).count).toBeGreaterThan(0)
    expect(unpack(starter, n)).toBeTruthy()
  }
})
test('bank cannot skip prerequisites and unchanged copies cannot earn personal delivery credit', () => {
  const a = newArena(),
    p = join(a, 'a', 'Trial')
  p.bank = 5000
  expect(() => unlock(p, 'r2', 0)).toThrow()
  p.earned = 20
  unlock(p, 'r1', 0)
  expect(p.earned).toBe(20)
  expect(() => unlock(p, 'r1', 1)).toThrow()
  expect(() => unlock(p, 'r2', 0)).toThrow()
  p.tech.push('mixed')
  publish(p, structuredClone(starter))
  const changed = structuredClone(starter)
  changed.weights['policy_mean.bias'][0] += 0.01
  publish(p, changed)
  deploy(a, p, 1, 1)
  deploy(a, p, 2, 1)
  p.earned = 150
  Object.assign(a.w.tanks[0], a.map.bases[0], { material: 10 })
  step(a)
  expect(p.personal ?? 0).toBe(0)
  expect(() => unlock(p, 'r3', 1)).toThrow()
  Object.assign(a.w.tanks[1], a.map.bases[0], { material: 10 })
  step(a)
  expect(p.personal).toBe(10)
  unlock(p, 'r2', 1)
  expect(p.revision).toBe(2)
  expect(p.personal).toBe(10)
  expect(() => unlock(p, 'r3', 2)).toThrow()
})
function recurrent() {
  const s = structuredClone(starter.spec)
  s.hidden = [4]
  s.activations = ['gru']
  s.population = 2
  s.seeded = 2
  return create(s, { seed: 123 })
}
test('GRU unrolled gradient matches a finite difference across two decisions', () => {
  const b = recurrent(),
    g = zeros(b.p)
  const x = new Float32Array(b.s.wires.length).fill(0.4)
  const passes = () => {
    const a = forwardInput(b, x)
    return [a, forwardInput(b, x, a.h)]
  }
  const [a, z] = passes()
  const d = backward(b, g, z, new Float32Array(2), new Float32Array(0), 1)
  backward(b, g, a, new Float32Array(2), new Float32Array(0), 0, d)
  for (const k of Object.keys(b.p).filter((x) => x.startsWith('hidden'))) {
    for (const i of [0, 2]) {
      const old = b.p[k][i]
      b.p[k][i] = old + 0.001
      const plus = passes()[1].value
      b.p[k][i] = old - 0.001
      const minus = passes()[1].value
      b.p[k][i] = old
      expect(Math.abs(g[k][i] - (plus - minus) / 0.002)).toBeLessThan(0.0001)
    }
  }
})
test('GRU state is per life, round trips, resets without changing weights and runs PPO', () => {
  const s = session(),
    b = recurrent()
  b.s.kit!.core=5000
  const w = world(21, 'material', 'lab', [b])
  s.runs = [w]
  const t = spawn(w, 0, { x: 80, y: 80 })!,
    other = spawn(w, 0, { x: 200, y: 200 })!
  deterministic(t.l.b, new Float32Array(107).fill(0.4))
  expect(other.l.b.memory).toBeUndefined()
  const saved = importFile(checkpoint(s), session())
  expect(saved.runs[0].tanks[0].l.b.memory).toEqual(t.l.b.memory)
  command(s, { op: 'forget', id: t.id })
  expect(t.l.b.memory).toBeUndefined()
  expect(t.l.b.p).toEqual(b.p)
  command(s, { op: 'mode', mode: 'frozen' })
  for (let i = 0; i < 80; i++) tick(w)
  expect(t.l.rows.length).toBe(0)
  expect(t.l.b.p).toEqual(b.p)
  command(s, { op: 'mode', mode: 'train' })
  for (let i = 0; i < 900; i++) tick(w)
  expect(w.updates).toBeGreaterThan(0)
  expect(Number.isFinite(t.l.loss)).toBe(true)
})
test('sequence replay learns to remember a cue after it disappears', () => {
  const b = recurrent(),
    w = world(2, 'material', 'memory', [b]),
    g = w.groups[0]
  for (let i = 0; i < 24; i++)
    remember(
      g,
      Array.from({ length: 8 }, (_, j) => {
        const obs = new Float32Array(107),
          sign = i % 2 ? 1 : -1
        if (!j) obs[67] = sign
        return { obs, force: [sign, 0, 0, 0, 0, 0], time: j / 10, reward: 0, lessonId: i + 1 }
      }),
    )
  Object.assign(g.demo.practice, { remaining: 500, augment: false, mirror: false })
  while (g.demo.practice.remaining) review(w, g)
  for (const sign of [-1, 1]) {
    const model = structuredClone(g.b),
      obs = new Float32Array(107)
    obs[67] = sign
    deterministic(model, obs)
    obs.fill(0)
    for (let i = 0; i < 5; i++) deterministic(model, obs)
    expect(deterministic(model, obs)[0] * sign).toBeGreaterThan(0.5)
  }
})
