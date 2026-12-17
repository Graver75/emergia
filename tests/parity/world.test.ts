import { test, expect } from 'vitest'
import data from '../fixtures/trajectory.json'
import { world, rates, spawn } from '../../src/engine/state'
import { observe } from '../../src/engine/senses'
import { mote, execute } from '../../src/engine/physics'
import { physics } from '../../src/engine/loop'
test('wrap, movement, reward and 87 sensor channels', () => {
  const w = world(),
    t = spawn(w, 0, { x: 1599, y: 100 })!
  t.angle = 0
  data.others.forEach(([x, y], i) => spawn(w, Math.floor((i + 1) / 4), { x, y }))
  data.loot.forEach(([x, y], i) => mote(w, { x, y }, i < 6))
  const actions = [
    [0.8, 0.2, 0.1, 0, 0, 0],
    [-0.5, 0.4, -0.2, 0, 0, 0],
  ]
  for (const [i, s] of data.path.entries()) {
    if (i) {
      execute(w, t, actions[i - 1], rates(w))
      for (let j = 0; j < 6; j++) physics(w)
    }
    for (const k of ['x', 'y', 'vx', 'vy', 'angle', 'hp'] as const) expect(t[k]).toBeCloseTo(s[k], 5)
    expect(t.score).toBeCloseTo(s.reward, 5)
    observe(w, t, 1).forEach((v, j) => expect(v, 'wire ' + j).toBeCloseTo(s.obs[j], 5))
  }
})
