import { expect, test } from 'vitest'
import { create, type Spec } from '../../src/brain/net'
import { session, command } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { tick } from '../../src/engine/loop'
import { mote, observeTransfers } from '../../src/engine/physics'
import { spawn, world } from '../../src/engine/state'
import { starter } from '../../src/beta/policy'
import { stats } from '../../src/engine/design'
import { deploy, join, newArena, step } from '../../src/beta/arena'
import { decisionExperiment } from '../../src/analysis/decision'
import { activeTargets, mergeTrace, recordedStart, watchExpedition } from '../../src/analysis/telemetry'

function lab(gru = false) {
  const s = session()
  const spec: Spec = structuredClone(starter.spec)
  spec.population = 1
  spec.inputs.push('field')
  spec.wires.push(124)
  spec.outputs.push('boost')
  if (gru) spec.activations[0] = 'gru'
  const policy = create(spec, { seed: 777 })
  const w = world(80, 'material', 'Тест', [policy])
  s.runs[0] = w
  w.mode = 'frozen'
  const t = spawn(w, 0, { x: 620, y: 440 })!
  t.l.b.p['policy_mean.bias'][0] = 2
  t.l.b.p['policy_binary.bias'][0] = 2
  command(s, { op: 'inspect', kind: 'tank', id: t.id })
  const frame = () => {
    const data = structuredClone(snapshot(s).inspect)
    if (!data?.inputs || !data.decisionCopy) throw Error('Нет юнита')
    return { ...data, decisionCopy: data.decisionCopy }
  }
  return { s, w, t, frame }
}

test('one personal decision has the pre-scan memory and timers, actual commands and a replayable world', () => {
  const { w, t, frame } = lab(true)
  const prior = new Float32Array(t.l.b.s.hidden[0]).fill(0.35)
  t.l.b.memory = prior.slice()
  t.material = 8
  tick(w)
  const view = frame()
  const copy = view.decisionCopy
  const { current, history, run } = copy.telemetry
  expect(current?.material).toBe(8)
  expect(current?.boostTicks).toBe(0)
  expect(current?.boostStarted).toBe(true)
  expect(current?.boostAt).toBe(1)
  expect(t.boostTicks).toBe(335)
  expect(copy.prior).toEqual(prior)
  expect(current?.prior).toEqual(Array.from(prior))
  expect(current?.inputs).toEqual(view.inputs.map((i) => i.value))
  expect(current?.action).toEqual(Array.from(t.action))
  expect(decisionExperiment(view).before.outputs.map((o) => o.value)).toEqual(
    view.commands.map((c) => c.value),
  )
  expect(frame().decisionCopy.telemetry.history).toEqual(history)
  const replay = structuredClone(recordedStart(w, run!, t.id, copy.tick))!
  expect(replay.ticks).toBe(0)
  tick(replay)
  expect(replay.tanks[0].action).toEqual(t.action)
  expect(replay.tanks[0].x).toBe(t.x)
  expect(replay.tanks[0].boostTicks).toBe(t.boostTicks)
  expect(replay.tanks[0].l.b.memory).toEqual(t.l.b.memory)
  const secondMemory = t.l.b.memory!.slice()
  while (w.ticks <= stats(t.l.b.s).period) tick(w)
  const second = frame()
  expect(second.decisionCopy.telemetry.run).toBe(run)
  expect(second.decisionCopy.prior).toEqual(secondMemory)
  expect(second.decisionCopy.net.memory).toEqual(secondMemory)
  expect(second.decisionCopy.telemetry.history).toHaveLength(2)
  // A weight update or a timer change after the decision cannot rewrite it.
  t.l.b.p['policy_mean.bias'][0] = -3
  t.boostTicks = 77
  expect(frame().commands).toEqual(second.commands)
  expect(frame().decisionCopy.telemetry.current?.boostTicks).toBe(336 - stats(t.l.b.s).period)
  while (w.ticks <= 2 * stats(t.l.b.s).period) tick(w)
  expect(frame().decisionCopy.telemetry.run).not.toBe(run)
  expect(frame().decisionCopy.telemetry.history).toHaveLength(1)
})

test('a pickup and unload in one physics step are distinct and do not replace the training observer', () => {
  const { s, w, t, frame } = lab()
  w.home = { x: t.x, y: t.y }
  mote(w, w.home)
  const events: string[] = []
  const stop = observeTransfers(w, (_t, kind) => events.push(kind))
  tick(w)
  expect(events).toEqual(['picked', 'delivered'])
  expect(t.material).toBe(0)
  expect(w.delivered).toBeGreaterThan(0)
  expect(frame().decisionCopy.telemetry.current).toMatchObject({ picked: 1, delivered: w.delivered })
  stop()
  command(s, { op: 'inspect', kind: 'species', id: 0 })
  const species = frame().decisionCopy
  expect(species.telemetry.mode).toBe('species')
  expect(species.telemetry.current).toBeUndefined()
  expect(species.net.p['policy_mean.bias'][0]).toBe(0)
  expect(activeTargets(w)).toBeUndefined()
})

test('expedition history replaces partial decisions, isolates observers and expires', () => {
  const a = newArena(71831, 'cradle')
  const p = join(a, 'A', 'Alpha')
  deploy(a, p, 0, 2)
  const [unit, second] = a.w.tanks
  const read = (since = 0) => structuredClone(watchExpedition(a.w, unit, p.key, since))
  expect(read().history).toHaveLength(0)
  for (let i = 0; i < 30; i++) step(a)
  const initial = mergeTrace(undefined, read())
  expect(initial.current?.decision).toBe(unit.decisionNo)
  const cursor = initial.current!.tick
  const priorRows = initial.history.length
  expect(mergeTrace(initial, read(cursor)).history).toHaveLength(priorRows)
  for (let i = 0; i < 7; i++) step(a)
  const more = mergeTrace(initial, read(cursor))
  expect(more.history.length).toBeGreaterThan(priorRows)
  expect(more.history[priorRows - 1].endTick).toBe(more.history[priorRows].tick)
  expect(mergeTrace(more, { ...more, arena: 'other', history: [] }).history).toHaveLength(0)
  const changed = watchExpedition(a.w, second, p.key, 0)
  expect(mergeTrace(more, changed).history).toHaveLength(0)
  for (let i = 0; i < 121; i++) step(a)
  expect(activeTargets(a.w)).toBeUndefined()
})
