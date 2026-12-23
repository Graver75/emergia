import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { atDecision, decisionExperiment, type DecisionFrame } from '../../src/analysis/decision'
import { automatic, rule, outcome } from '../../src/analysis/goals'
import { recordedStart } from '../../src/analysis/telemetry'
import { runPair, standardStart, type Plan } from '../../src/analysis/paired'
import { spawn, world } from '../../src/engine/state'
import { mote } from '../../src/engine/physics'
import { tick } from '../../src/engine/loop'
import { session, command } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'

function original(gru = false) {
  const net = create(
    { ...structuredClone(starter.spec), population: 1, seeded: 1, activations: [gru ? 'gru' : 'tanh'] },
    { seed: 2 },
    gru ? undefined : starter.weights,
  )
  const s = session()
  const w = (s.runs[0] = world(101, 'test', 'Тест', [net]))
  w.home = { x: 850, y: 700 }
  w.mode = 'frozen'
  const t = spawn(w, 0, { x: 720, y: 700 })!
  t.material = 8
  mote(w, { x: 680, y: 700 })
  command(s, { op: 'inspect', kind: 'tank', id: t.id })
  tick(w)
  const frame = structuredClone(snapshot(s).inspect) as DecisionFrame
  const copy = frame.decisionCopy
  const start = recordedStart(w, copy.telemetry!.run!, t.id, copy.tick!)!
  const plan: Plan = {
    world: start,
    frame,
    goal: automatic(),
    seconds: 2,
    count: 1,
    probe: { kind: 'base' },
  }
  return { s, w, plan }
}

test.each([false, true])(
  'paired lab runs are self-contained and use the selected step with GRU %s',
  (gru) => {
    const { w, s, plan } = original(gru)
    const saved = structuredClone(plan)
    const first = runPair(plan, 0)
    expect(first).toEqual(runPair(plan, 0))
    expect(plan).toEqual(saved)
    expect(first.before.seconds).toBe(2)
    if (!gru) expect(first.before.delivered).toBeGreaterThan(0)
    while (w.ticks < 18) tick(w)
    const snapshot2 = structuredClone(snapshot(s).inspect) as DecisionFrame
    const past = atDecision(snapshot2, 0)
    expect(past.decisionCopy.telemetry?.history).toHaveLength(1)
    expect(past.decisionCopy.telemetry?.loot).toBeUndefined()
    expect(decisionExperiment(past).before.outputs).toEqual(
      decisionExperiment(plan.frame).before.outputs,
    )
    plan.frame.inputs[0].value += 0.2
    expect(() => runPair(plan, 0)).toThrow(/Входы/)
  },
)
test('seven independent layouts, including below, at and above requested cargo', () => {
  const { plan } = original()
  delete plan.world
  plan.seconds = 10
  plan.goal.rules = [rule('return', 8)]
  const units = Array.from({ length: 7 }, (_, i) => standardStart(plan, i).tanks[0])
  expect(new Set(units.map((t) => t.x)).size).toBe(7)
  expect(new Set(units.map((t) => t.material))).toEqual(new Set([7, 8, 9]))
  const pair = runPair(plan, 1)
  expect(pair.before.delivered).toBeGreaterThan(0)
  expect(
    outcome(plan.goal, { before: { seconds: 4, firstLoad: 7 }, after: { seconds: 4, firstLoad: 8 } }),
  ).toBe(1)
  expect(outcome(automatic(), { before: { seconds: 4 }, after: { seconds: 4 } })).toBeNull()
})
