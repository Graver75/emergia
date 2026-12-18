import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { world } from '../../src/engine/state'
import { begin, plan, diagnose } from '../../src/training/method'
import { review } from '../../src/training/demo'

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
