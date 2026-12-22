import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { world } from '../../src/engine/state'
import { begin, plan, diagnose, replaySteps } from '../../src/training/method'
import { review, collectSuccess } from '../../src/training/demo'
import { command, session } from '../../src/protocol/session'
import { tick } from '../../src/engine/loop'

test('auto preserves trained policies and keeps full training for new weights', () => {
  expect(plan({ mode: 'retrain', keep: 30, steps: 5000, rate: 0.005, frozen: [0] }, [])).toMatchObject({
    mode: 'correct',
    steps: 64,
    keep: 0,
    rate: 0.0003,
    frozen: [],
  })
  expect(plan({}, [], false)).toMatchObject({ mode: 'retrain', steps: 2400 })
  expect(plan({ mode: 'extend' }, ['extend', 'retain'])).toMatchObject({
    mode: 'extend',
    steps: 320,
    keep: 50,
  })
})
test('many repeats cannot exceed correction budget or change a frozen hidden layer', () => {
  const b = create(structuredClone(starter.spec), { seed: 1 }, starter.weights)
  const w = world(1, 'lesson', 'lesson', [b]),
    g = w.groups[0],
    d = g.demo
  const obs = new Float32Array(107)
  obs[95] = 1
  d.replay.push({ obs, force: [-1, 0, 0], reward: 0 })
  begin(g, { frozen: [0], steps: 320 }, ['repeat', 'freeze', 'retain'], true)
  const base = d.guard!
  d.practice.remaining = 320
  review(w, g, 320)
  let sum = 0
  for (const [k, p] of Object.entries(g.b.p)) {
    if (k.startsWith('hidden')) expect(p).toEqual(base.p[k])
    for (let i = 0; i < p.length; i++) sum += (p[i] - base.p[k][i]) ** 2
  }
  expect(sum).toBeGreaterThan(0)
  expect(Math.sqrt(sum)).toBeLessThan(0.12001)
  expect(diagnose(b, [...d.replay, { obs, force: [1, 0, 0], reward: 0 }]).join(' ')).toContain(
    'противоположные',
  )
})

test('auto scales live replay with the recording without switching to destructive retraining', () => {
  const tech = ['repeat', 'correct', 'extend', 'retrain']
  const auto = plan({ mode: 'auto' }, tech, true)
  expect(auto.mode).toBe('correct')
  expect([5, 500, 1108, 4096].map((n) => replaySteps(auto, n))).toEqual([64, 1200, 2400, 2400])
  expect(replaySteps(plan({}, tech, false), 5)).toBe(2400)
  expect(replaySteps(plan({ mode: 'correct' }, tech), 1108)).toBe(64)
  expect(replaySteps(plan({ mode: 'extend' }, tech), 1108)).toBe(320)
  expect(replaySteps(plan({ steps: 2400 }, []), 5)).toBe(64)
  expect(replaySteps(plan({ steps: 2400 }, tech), 5)).toBe(2400)
  expect(replaySteps(plan({ steps: 1 }, tech), 1108)).toBe(1)
  expect(replaySteps(plan({ steps: 6000 }, tech), 5)).toBe(5000)
})

test('a short correction ignores old examples, manual replay uses the selection and respects 2400', () => {
  const s = session(),
    w = s.runs[0],
    t = w.tanks[0],
    index = t.species,
    g = w.groups[index]
  const tech = ['repeat', 'correct']
  const d = g.demo,
    k = d.practice
  d.trained = true
  command(s, { op: 'lesson', immortal: true })
  const show = (examples = 10) => {
    command(s, { op: 'teach', id: t.id })
    begin(g, d.options ?? {}, tech, true)
    command(s, { op: 'control', control: { fx: 1, fy: 0 } })
    for (let i = 0; i < examples * 6; i++) tick(w)
    command(s, { op: 'teach', id: t.id, on: false })
  }
  show(1108)
  expect(k.samples[1]).toBe(1108)
  expect(k.remaining).toBe(2400)
  show()
  expect(k.remaining).toBe(64)
  command(s, { op: 'practice', index, selected: 1, review: true }, tech)
  expect(d.report?.examples).toBe(1108)
  expect(k.remaining).toBe(2400)
  command(s, { op: 'practice', index, selected: 2, review: true }, tech)
  expect(k.remaining).toBe(64)
  command(s, { op: 'practice', index, remaining: 0, options: { steps: 2400 } }, tech)
  command(s, { op: 'practice', index, options: { mode: 'correct' } }, tech)
  show()
  expect(k.remaining).toBe(2400)
  command(s, { op: 'practice', index, selected: 2, review: true }, tech)
  expect(d.method).toMatchObject({ mode: 'correct', steps: 2400 })
  expect(k.remaining).toBe(2400)
  review(w, g, 2400)
  expect(d.report).toMatchObject({ state: 'done', steps: 2400 })
  command(s, { op: 'practice', index, options: { steps: undefined }, review: true }, tech)
  expect(k.remaining).toBe(64)
  command(s, { op: 'practice', index, remaining: 2400 }, tech)
  expect(k.remaining).toBe(2400)
})

test('a successful delivery does not reset the final steps of an active replay', () => {
  const w = session().runs[0],
    t = w.tanks[0],
    d = w.groups[t.species].demo
  Object.assign(d.practice, { success: true, remaining: 3 })
  t.trail = [{ obs: new Float32Array(124), force: [1, 0], reward: 0, time: w.time, lessonId: 0 }]
  collectSuccess(w, t)
  expect(d.practice.remaining).toBe(3)
})
