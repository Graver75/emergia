import { test, expect } from 'vitest'
import { ancestors, research, byId, legacy, ready } from '../../src/beta/tree'
import { budget, starter, limits, unpack, validateSpecies } from '../../src/beta/policy'
import { newArena, join, publish, unlock, deploy, recall, migrate } from '../../src/beta/arena'
import { create, forwardInput, backward, zeros } from '../../src/brain/net'
import { tune, signature } from '../../src/brain/tuning'
import { session } from '../../src/protocol/session'
import { world } from '../../src/engine/state'
import { checkpoint, importFile } from '../../src/storage/codec'
const full = research.map((t) => t.id)
test('all nodes reachable and alternatives work independently', () => {
  const extra = byId.has('neuroMap') ? 3 : 0
  expect(byId.size).toBe(98 + extra)
  expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => research.filter((t) => t.branch === i).length)).toEqual([
    15, 11, 16, 12, 12, 6, 9, 13 + extra, 4,
  ])
  const p = join(newArena(), 'A', 'A')
  p.bank = 1e6
  p.spores = 1000
  for (const t of research) {
    expect(ancestors(t.id).has(t.id)).toBe(true)
    for (const k of t.needs)
      expect(
        ready(
          t,
          full.filter((id) => id !== k),
          t.trials,
        ),
      ).toBe(false)
    if (t.trials.length) {
      expect(new Set(t.trials).size).toBeGreaterThan(1)
      expect(ready(t, t.needs, [])).toBe(false)
      for (const k of t.trials) expect(ready(t, t.needs, [k])).toBe(true)
    }
    for (const id of [...ancestors(t.id)].reverse()) {
      if (p.tech.includes(id)) continue
      const node = byId.get(id)!
      if (node.trials.length) {
        p.proofs = []
        expect(() => unlock(p, id, p.revision)).toThrow()
        p.proofs = [{ version: 1, scenario: 1, passed: [node.trials[0]], summary: '' }]
      }
      const rev = p.revision,
        bank = p.bank, spores = p.spores
      unlock(p, id, rev)
      expect(() => unlock(p, id, rev)).toThrow()
      expect(p.bank).toBe(bank - (node.currency === 'spores' ? 0 : node.cost))
      expect(p.spores).toBe(spores - (node.currency === 'spores' ? node.cost : 0))
    }
  }
  expect(p.tech.length).toBe(98 + extra)
})
test('neuron analysis is purchased in stages, never granted by migration', () => {
  const env = (globalThis as { process?: { env: Record<string, string> } }).process?.env
  const enabled =
    import.meta.env.VITE_NEURO_ANALYSIS !== 'off' &&
    env?.VITE_NEURO_ANALYSIS !== 'off' &&
    env?.NEURO_ANALYSIS !== 'off'
  for (const [id, cost, needs] of [
    ['neuroMap', 9, ['intervention']],
    ['neuroTrial', 16, ['neuroMap', 'skills']],
    ['neuroDeep', 30, ['neuroTrial']],
  ] as const) {
    expect(legacy(7)).not.toContain(id)
    if (enabled) expect(byId.get(id)).toMatchObject({ branch: 7, currency: 'spores', cost, needs })
    else expect(byId.has(id)).toBe(false)
  }
})
test('independent limits and migration of all legacy saves', () => {
  expect(limits(['w1']).wires).toEqual(limits([]).wires)
  expect(limits(['w1']).layers).toBe(1)
  expect(limits(['r1']).ranges).toEqual({ ring: [16, 120] })
  expect(limits(['receptor']).outputs).toEqual(['fx', 'fy'])
  expect(limits(full).width).toBe(32)
  for (let level = 0; level <= 7; level++) {
    const arena = newArena(),
      p = join(arena, 'a', 'a')
    p.bank = 9999
    deploy(arena, p, 0, 1)
    Object.assign(p, { tech: undefined, level })
    migrate(p)
    const ids = p.tech.slice()
    migrate(p)
    expect(p.tech).toEqual(ids)
    expect(new Set(ids).size).toBe(ids.length)
    expect(legacy(level).every((k) => ids.includes(k))).toBe(true)
    expect(p.bank).toBe(9999)
    expect(p.slots.length).toBe(1)
    expect(unpack(p.models[0], p.tech).s.name).toBe(starter.spec.name)
    expect(budget(p.tech).count).toBe([3, 4, 5, 8, 8, 8, 8, 8][level])
  }
})
test('mixed deployment and separate recall, bonuses do not compound', () => {
  const arena = newArena(),
    p = join(arena, 'a', 'a')
  publish(p, structuredClone(starter))
  deploy(arena, p, 0, 1)
  expect(() => deploy(arena, p, 1, 1)).toThrow()
  expect(() => recall(arena, p, false, 0)).toThrow()
  p.tech = full
  deploy(arena, p, 1, 1)
  recall(arena, p, false, 0)
  expect(p.slots.map((s) => s.version)).toEqual([1])
  const raw = budget(['pop3'])
  for (const k of ['energy', 'mass', 'compute'] as const)
    expect(budget(['pop3','energy','mass','compute'])[k]).toBeCloseTo(raw[k] * 1.15)
})
test('neutral tuning, gain and threshold gradient, single input transform, access checks', () => {
  const b = unpack(starter, 0),
    x = Float32Array.from(b.s.wires, (_, i) => Math.sin(i + 0.4))
  const before = forwardInput(b, x)
  b.s.gains = Array.from(x, () => 1)
  b.s.thresholds = [0]
  expect(forwardInput(b, x).mean).toEqual(before.mean)
  b.s.gains[0] = 1.7
  b.s.thresholds[0] = 0.23
  expect(() => validateSpecies(b.s, [])).toThrow()
  expect(() => validateSpecies(b.s, ['gain'])).toThrow()
  validateSpecies(b.s, ['gain', 'threshold'])
  const f = forwardInput(b, x),
    g = zeros(b.p)
  expect(f.input).toEqual(x)
  expect(f.layers[0].x[0]).toBeCloseTo(1.7 * x[0], 5)
  backward(b, g, f, new Float32Array([1, 0]), new Float32Array(), 0)
  const epsilon = 0.002
  function derivative(a: number[] | Float32Array, i: number) {
    const old = a[i]
    a[i] = old + epsilon
    const plus = forwardInput(b, x).mean[0]
    a[i] = old - epsilon
    const minus = forwardInput(b, x).mean[0]
    a[i] = old
    return (plus - minus) / (2 * epsilon)
  }
  const dz = g['hidden.0.bias']
  const gainGrad = dz.reduce((sum, d, j) => sum + d * b.p['hidden.0.weight'][j * x.length] * x[0], 0)
  expect(Math.abs(derivative(b.s.gains, 0) - gainGrad)).toBeLessThan(0.0001)
  expect(Math.abs(derivative(b.s.thresholds, 0) + dz.reduce((a, d) => a + d, 0))).toBeLessThan(0.0001)
  for (const value of [Infinity, NaN, 4.01, 0.24]) {
    b.s.gains[0] = value
    expect(() => validateSpecies(b.s, full)).toThrow()
  }
  b.s.gains[0] = 1
  b.s.activations[0] = 'gru'
  expect(() => create(b.s, { seed: 1 })).toThrow()
})
test('preview has no side effects and experimental copy owns its weights', () => {
  const s = session(),
    b = unpack(starter, 0)
  s.runs = [world(80, 'test', 'test', [b])]
  const req = {
    op: 'tuning' as const,
    index: 0,
    gains: b.s.wires.map(() => 2),
    thresholds: [0],
    input: 0,
    signal: 0.5,
    copy: false,
    env: 'test',
    signature: signature(b.s),
  }
  const old = checkpoint(s)
  expect(() => tune(s, req, [])).toThrow()
  expect(tune(s, req, ['gain']).after).not.toEqual(undefined)
  expect(checkpoint(s)).toEqual(old)
  tune(s, { ...req, copy: true }, ['gain'])
  const [a, c] = s.runs[0].groups
  expect(a.b.p).toEqual(c.b.p)
  expect(a.b.p['hidden.0.weight']).not.toBe(c.b.p['hidden.0.weight'])
  expect(c.demo.count).toBe(0)
  expect(importFile(checkpoint(s), session()).runs[0].groups[1].b.s.gains).toEqual(req.gains)
})

import { researchGoal } from '../../src/beta/tree'
test('map prefers reachable research and respects pinned goals', () => {
  expect(researchGoal(['r1'], [])?.cost).toBe(60)
  expect(researchGoal(['r1'], [], 'gru')?.id).toBe('gru')
  expect(researchGoal(full, [])).toBeUndefined()
  expect(
    researchGoal(
      full.filter((id) => !['pop2', 'act2'].includes(id)),
      [],
    )?.id,
  ).toBe('act2')
})
