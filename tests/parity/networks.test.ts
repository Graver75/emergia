import { test, expect } from 'vitest'
import fixtures from '../fixtures/networks.json'
import { create, forward, backward, act, evaluate, zeros } from '../../src/brain/net'
for (const ref of fixtures)
  test(ref.model.spec.name + ' shared hidden layers and reordered actions', () => {
    const r = { seed: 0 },
      b = create(ref.model.spec, r, ref.model.weights),
      obs = Float32Array.from(ref.obs),
      f = forward(b, obs)
    const { action, step } = act(b, obs, r, 0, ref)
    const compare = (x: ArrayLike<number>, y: number[]) => {
      expect(x.length).toBe(y.length)
      y.forEach((v, i) => expect(Math.abs(x[i] - v)).toBeLessThan(1e-5))
    }
    compare(f.mean, ref.mean)
    compare(f.logits, ref.logits)
    compare(step.pre, ref.pre)
    compare(step.binary, ref.binary)
    compare(action, [
      Math.tanh(ref.pre[1]),
      Math.tanh(ref.pre[2]),
      Math.tanh(ref.pre[0]),
      ref.binary[2],
      ref.binary[0],
      ref.binary[1],
    ])
    const { entropy } = evaluate(b, f, ref.pre, ref.binary)
    compare([step.logp, entropy, step.value], [ref.logp, ref.entropy, ref.value])
    const grad = zeros(b.p)
    backward(b, grad, f, new Float32Array(3).fill(1), new Float32Array(3).fill(1), 1)
    for (const [k, v] of Object.entries(ref.grad)) compare(grad[k], v)
  })
