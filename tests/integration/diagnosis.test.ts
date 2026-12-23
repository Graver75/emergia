import { expect, test } from 'vitest'
import type { DecisionFrame } from '../../src/analysis/decision'
import { diagnose, historyMetrics } from '../../src/analysis/diagnose'
import { automatic, evaluateGoal, rule } from '../../src/analysis/goals'
import { alterInput, probeDecision } from '../../src/analysis/probes'
import type { DecisionSample, DecisionTrace } from '../../src/analysis/telemetry'
import { catalogBase, commands, create, forward, slots, type Spec } from '../../src/brain/net'
import { appliedAction } from '../../src/engine/physics'
import { standard } from '../../src/engine/design'
import { networkDetails } from '../../src/protocol/snapshot'

// Two independent channels have equal and opposite effects on thrust. The
// binary head is deliberately between two continuous outputs in display order.
function fixture(recurrent = false) {
  const spec: Spec = {
    name: 'speedy',
    color: [25, 130, 90],
    inputs: ['body', 'ring', 'field', 'point'],
    wires: [63, 67, 68, 95, 96, 55, 124, 72, 76, 77],
    hidden: [2],
    activations: [recurrent ? 'gru' : 'tanh'],
    outputs: ['fy', 'boost', 'fx'],
    population: 1,
  }
  const net = create(spec, { seed: 3 })
  for (const a of Object.values(net.p)) a.fill(0)
  net.p['hidden.0.weight'][0] = 1
  net.p['hidden.0.weight'][spec.wires.length + 3] = 1
  net.p['policy_mean.weight'].set([0, 0, 1, -1])
  net.p['policy_binary.weight'].set([2, 0])
  const obs = new Float32Array(catalogBase.wires.length)
  const inputs = [1, -1, 0, 1, 0, 0.75, 0, 1, 0.65, 0.25]
  spec.wires.forEach((v, i) => {
    obs[v] = inputs[i]
  })
  const prior = recurrent ? new Float32Array([0.6, -0.6]) : undefined
  const pass = forward(net, obs, prior)
  const action = Array.from(appliedAction(net, commands(net, pass)))
  const sample: DecisionSample = {
    tick: 0,
    endTick: 6,
    decision: 1,
    x: 0,
    y: 0,
    endX: 0,
    endY: 0,
    vx: 0,
    vy: 0,
    angle: 0,
    hp: 100,
    endHp: 100,
    material: 9,
    spores: 0,
    boostTicks: 120,
    gunHeat: 0,
    gunLocked: false,
    gunCooldown: 0,
    drillHeat: 0,
    drillLocked: false,
    contact: false,
    wall: false,
    fx: action[slots.indexOf('fx')],
    fy: action[slots.indexOf('fy')],
    boost: action[slots.indexOf('boost')],
    action,
    inputs,
    picked: 0,
    delivered: 0,
    pickedSpores: 0,
    deliveredSpores: 0,
    healed: 0,
    boostStarted: false,
    fired: false,
  }
  const telemetry: DecisionTrace = { side: 1600, current: sample, history: [sample], mode: 'frozen' }
  const frame: DecisionFrame = {
    ...networkDetails(net, obs, pass),
    decisionCopy: { net, prior, tick: 0, decision: 1, source: 'expedition', telemetry },
  }
  return { net, obs, sample, frame, telemetry }
}

test('diagnosis distinguishes an opposing pair, a blocked boost request and the recorded event', () => {
  const { frame, sample } = fixture()
  const before = structuredClone(frame)
  const { findings } = diagnose(frame, 'speedy', automatic(), false)
  expect(findings[0].id).toBe('signals')
  expect(findings[0].title).toMatch(/конфликт/)
  expect(findings[0].evidence).toHaveLength(4)
  expect(findings.find((f) => f.id === 'thrust')?.title).toMatch(/гасят/)
  expect(findings.find((f) => f.id === 'boost')?.text).toMatch(/До готовности 2 с/)
  expect(findings.some((f) => f.id === 'origin' || f.level === 'history')).toBe(false)
  expect(frame).toEqual(before)
  sample.boostTicks = 320
  expect(
    diagnose(frame, 'speedy', automatic(), false).findings.find((f) => f.id === 'boost')?.text,
  ).toMatch(/уже идёт/)
  sample.boostTicks = 0
  sample.boostStarted = true
  expect(
    diagnose(frame, 'speedy', automatic(), false).findings.find((f) => f.id === 'boost')?.title,
  ).toMatch(/начался/)
})

test('single and grouped input edits respect wire IDs, slot geometry and base source', () => {
  const { net, obs, frame } = fixture()
  const v = alterInput(net, obs, { kind: 'input', index: 63, value: 0 })
  expect(Array.from(v.slice(63, 69))).toEqual([0, 0, 0, 0, 0, 0])
  expect(v.slice(72, 78)).toEqual(obs.slice(72, 78))
  const both = alterInput(net, obs, { kind: 'both' })
  expect([63, 67, 72, 76, 77, 95].map((i) => both[i])).toEqual([0, 0, 0, 0, 0, 0])
  expect(both[55]).toBe(0.75)
  expect(obs[67]).toBe(-1)
  expect(probeDecision(frame, { kind: 'material' }).after.x).toBeLessThan(-0.6)
  expect(probeDecision(frame, { kind: 'base' }).after.x).toBeGreaterThan(0.6)
  expect(probeDecision(frame, { kind: 'both' }).after.thrust).toBe(0)
  expect(() => probeDecision(frame, { kind: 'input', index: 124, value: 0.5 })).toThrow()
  expect(() => probeDecision(frame, { kind: 'input', index: 106 })).toThrow()
  expect(() => probeDecision(frame, { kind: 'removeMaterial' })).toThrow()
  net.s.kit = { ...standard(), source: 'marker' }
  expect(() => probeDecision(frame, { kind: 'base' })).toThrow()
})

test('masks affect only the requested neuron or link, including the correct output head', () => {
  const { frame } = fixture()
  const before = structuredClone(frame)
  const muted = probeDecision(frame, { kind: 'neuron', layer: 0, index: 0 })
  const input = probeDecision(frame, { kind: 'link', layer: 0, from: 0, index: 0 })
  const output = probeDecision(frame, { kind: 'link', layer: 1, from: 0, index: 2 })
  const boost = probeDecision(frame, { kind: 'link', layer: 1, from: 0, index: 1 })
  expect(muted.after.x).toBeLessThan(-0.6)
  expect(input.after).toEqual(muted.after)
  expect(output.after.x).toBe(muted.after.x)
  expect(output.after.boost).toBe(output.before.boost)
  expect(boost.after.boost).toBe(0.5)
  expect(boost.after.thrust).toBe(0)
  expect(() => probeDecision(frame, { kind: 'link', layer: 1, from: 8, index: 1 })).toThrow()
  expect(() => probeDecision(frame, { kind: 'neuron', layer: 1, index: 0 })).toThrow()
  expect(() => probeDecision(frame, { kind: 'memory' })).toThrow()
  expect(frame).toEqual(before)
})

test('a GRU probe clears only the counterfactual memory', () => {
  const { frame } = fixture(true)
  const before = structuredClone(frame)
  const result = probeDecision(frame, { kind: 'memory' })
  expect(result.before.x).toBeGreaterThan(0.1)
  expect(result.after.thrust).toBe(0)
  expect(diagnose(frame, 'speedy', automatic(), false).findings.some((f) => f.id === 'memory')).toBe(
    true,
  )
  expect(frame).toEqual(before)
})

test('history respects wrapping, deduplicates events, omits unfinished intervals and flags gaps', () => {
  const { frame, sample, telemetry } = fixture()
  const first = { ...sample, x: 1598, endX: 2, picked: 2, boostStarted: true }
  const second = { ...sample, tick: 6, endTick: 12, decision: 2, x: 2, endX: 6, delivered: 2 }
  const unfinished = { ...sample, tick: 12, endTick: 12, decision: 3, delivered: 4 }
  telemetry.current = unfinished
  frame.decisionCopy.tick = unfinished.tick
  frame.decisionCopy.decision = unfinished.decision
  const future = { ...sample, tick: 18, endTick: 24, decision: 4, delivered: 9 }
  telemetry.history = [second, first, first, unfinished, future]
  const { m, path, displacement, gap, requests } = historyMetrics(telemetry)
  expect(gap).toBe(false)
  expect(path).toBe(8)
  expect(displacement).toBe(8)
  expect(requests).toBe(2)
  expect(m).toMatchObject({
    seconds: 0.2,
    picked: 2,
    delivered: 2,
    firstLoad: 2,
    firstDelivery: 0.2,
    boosts: 1,
  })
  const goal = { ...automatic(), rules: [rule('delivery', 2)] }
  expect(diagnose(frame, 'speedy', goal, true).findings.find((f) => f.id === 'goals')?.title).toMatch(
    /выполнены/,
  )
  second.decision = 4
  const { findings } = diagnose(frame, 'speedy', goal, true)
  expect(findings.some((f) => f.id === 'gap')).toBe(true)
  expect(findings.find((f) => f.id === 'goals')?.evidence[0]).toMatch(/нет данных/)
  telemetry.history = [unfinished]
  const pending = diagnose(frame, 'speedy', goal, true).findings
  expect(pending.find((f) => f.id === 'goals')?.evidence[0]).toMatch(/нет данных/)
})

test('missing history or manual control must not be presented as a verified network decision', () => {
  const { frame, telemetry } = fixture()
  telemetry.mode = 'manual'
  expect(
    diagnose(frame, 'speedy', automatic(), false).findings.find((f) => f.id === 'origin')?.text,
  ).toMatch(/игрок/)
  delete frame.decisionCopy.telemetry
  const { findings } = diagnose(frame, 'speedy', automatic(), true)
  expect(findings.some((f) => f.id === 'origin')).toBe(true)
  expect(findings.some((f) => f.id === 'need-history')).toBe(true)
  expect(findings.find((f) => f.id === 'boost')?.text).toMatch(/возможны/)
})

test('goal logic retains unknown results, timed events and optional conditions', () => {
  const pickup = { ...rule('pickup', 2), seconds: 5 }
  const optional = { ...rule('delivery', 30), required: false }
  const all = { ...automatic(), rules: [pickup, rule('marker'), optional] }
  const partial = { seconds: 8, picked: 2, delivered: 0, marker: true }
  expect(evaluateGoal(all, partial)).toEqual({ results: [null, true, false], success: null })
  expect(evaluateGoal({ ...all, mode: 'any' }, partial).success).toBe(true)
  expect(
    evaluateGoal(all, { ...partial, events: [{ time: 5, kind: 'pickup', value: 2 }] }).success,
  ).toBe(true)
  expect(
    evaluateGoal(all, { ...partial, events: [{ time: 5.1, kind: 'pickup', value: 2 }] }).success,
  ).toBe(false)
  expect(evaluateGoal(all, { seconds: 2, picked: 0, marker: false }).results).toEqual([
    null,
    false,
    null,
  ])
  expect(evaluateGoal({ ...automatic(), rules: [optional] }, partial).success).toBeNull()
  expect(
    evaluateGoal(
      { ...automatic(), rules: [{ ...rule('return', 3), seconds: 9 }] },
      { seconds: 4, firstLoad: 2, delivered: 4 },
    ).success,
  ).toBe(false)
})
