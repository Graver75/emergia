import { test, expect } from 'vitest'
import data from '../fixtures/ppo.json'
import { create, evaluate, forward, type Params } from '../../src/brain/net'
import { adam, update } from '../../src/brain/ppo'
const b = create(data.model.spec, { seed: 1 }, data.model.weights)
test('128 PyTorch decisions and all 12 minibatches', () => {
  for (const s of data.rows) {
    const f = forward(b, s.obs)
    expect(Math.abs(f.value - s.value)).toBeLessThan(1e-5)
    expect(Math.abs(evaluate(b, f, s.pre, s.binary).logp - s.logp)).toBeLessThan(1e-5)
  }
  function compare(p: Params, ref: Record<string, number[]>) {
    for (const [k, v] of Object.entries(p))
      expect(Math.max(...v.map((x, i) => Math.abs(x - ref[k][i]))), k).toBeLessThan(1e-4)
  }
  let i = 0
  const loss = update(b, adam(b), data.rows, 0.3, { seed: 0 }, data.orders, (g) => {
    compare(g, data.steps[i].grad)
    compare(b.p, data.steps[i++].weights)
  })
  expect(i).toBe(12)
  expect(Math.abs(loss - data.stats.loss)).toBeLessThan(1e-4)
})
