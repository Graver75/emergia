import { expect, test } from 'vitest'
import {
  type Net,
  type Params,
  type Step,
  act,
  create,
  forwardInput,
  resetMemory,
  zeros,
} from '../../src/brain/net'
import { adam, apply } from '../../src/brain/ppo'
import { channels, standard } from '../../src/engine/design'
import { addSelfSymmetry } from '../../src/training/selfSymmetry'

function network(wires: number[], outputs: string[], activation = 'tanh') {
  const b = create(
    {
      name: 'Повороты',
      population: 1,
      color: [10, 20, 30],
      kit: standard(),
      inputs: [...channels],
      wires,
      hidden: [4],
      activations: [activation],
      outputs,
    },
    { seed: 80 },
  )
  // Keep the hidden layer informative but start each policy head at zero.
  b.p['policy_mean.weight']?.fill(0)
  b.p['policy_binary.weight']?.fill(0)
  return b
}

function decision(b: Net, input: number[], controls: number[], time = 0) {
  const obs = new Float32Array(125)
  b.s.wires.forEach((wire, i) => (obs[wire] = input[i]))
  return act(b, obs, { seed: 1 }, time, {
    noise: controls.map((x, i) => Math.atanh(x) / Math.exp(b.p.log_std[i])),
    samples: b.bin.map(() => 0.1),
  }).step
}

function mirror(b: Net, s: Step, advantage = 1) {
  const g = zeros(b.p)
  expect(addSelfSymmetry(b, g, [s], [advantage], [0], { seed: 2 }, false, true)).toBe(1)
  return g
}

// For one decision, the bias gradient times the hidden activity gives the
// weight gradient. This checks which input actually reached backpropagation.
function checkInput(g: Params, h: Float32Array, key = 'policy_mean', index = 0) {
  const d = g[key + '.bias'][index]
  expect(Math.abs(d)).toBeGreaterThan(0.01)
  h.forEach((x, i) => expect(g[key + '.weight'][index * h.length + i]).toBeCloseTo(d * x, 4))
}

test('fixed mirror respects compact wire and output order, applied thrust, scalars and deferred pickup', () => {
  const b = network(
    [107, 103, 99, 67, 68, 96, 95, 119, 120, 56, 109],
    ['heal', 'fy', 'fx', 'drill', 'drillPower', 'pickup'],
  )
  b.s.gains = b.s.wires.map((_, j) => 0.5 + j / 8)
  const s = decision(b, [0.2, 0.1, 0.8, 0.6, 0.8, -0.8, 0.6, 0.5, 0.7, 0, 0], [0.9, 0.9, 0.4])
  const expected = [0.2, 0.8, 0.1, -0.6, 0.8, -0.8, -0.6, -0.5, 0.7, 0, 0]
  const noContact = mirror(b, s)
  expect(noContact['policy_binary.bias'][2]).toBe(0)
  const input = Float32Array.from(s.obs)
  input[10] = 1
  s.pickups!.push({ input, take: true })
  const original = structuredClone({ b, s })
  const g = mirror(b, s)
  checkInput(g, forwardInput(b, expected).h)
  expected[10] = 1
  checkInput(g, forwardInput(b, expected).h, 'policy_binary', 2)
  const [dy, dx, power] = g['policy_mean.bias']
  expect(dx).toBeGreaterThan(0)
  expect(dy).toBeCloseTo(-dx)
  expect(power / dy).toBeCloseTo(0.4 * Math.SQRT2)
  expect(g['policy_binary.bias'].every((d) => d < 0)).toBe(true)
  expect(g.log_std).toEqual(new Float32Array(3))
  expect(g['value_head.weight']).toEqual(new Float32Array(4))
  expect(g['value_head.bias'][0]).toBe(0)
  expect({ b, s }).toEqual(original)
  expect(mirror(b, { ...s, logp: -10000, value: 500 }, 1000)).toEqual(g)
})

test('turning mirror flips lateral signals, local angles, steering and world Y together', () => {
  const b = network([56, 57, 6, 27, 67, 68, 58, 59, 105], ['turn', 'fx', 'fy', 'fire'])
  const s = decision(b, [0.6, 0.8, 0.3, -0.6, 0.2, 0.9, 0.1, -0.3, 1], [0.4, 0.2, -0.6])
  const g = mirror(b, s)
  checkInput(g, forwardInput(b, [0.6, -0.8, -0.3, 0.6, -0.2, 0.9, 0.1, 0.3, 1]).h)
  expect(Array.from(g['policy_mean.bias'], Math.sign)).toEqual([1, -1, -1])
  expect(g['policy_binary.bias'][0]).toBeLessThan(0)
  const failed = mirror(b, s, -1)
  for (const key of ['policy_binary.bias', 'policy_mean.bias'])
    g[key].forEach((v, j) => expect(failed[key][j]).toBeCloseTo(-0.5 * v))
})

test('rotation uses a quarter-turn permutation for fixed lidar and only a half-turn for one axis', () => {
  const b = network([103, 67, 99, 97, 101, 68, 107], ['fx', 'fy'])
  const s = decision(b, [0.4, 0.6, 0.2, 0.1, 0.3, 0.8, 1], [0.7, 0])
  const g = zeros(b.p)
  addSelfSymmetry(b, g, [s], [1], [0], { seed: 0 }, true, false)
  checkInput(g, forwardInput(b, [0.3, 0.8, 0.1, 0.4, 0.2, -0.6, 1]).h, 'policy_mean', 1)
  expect(g['policy_mean.bias'][0]).toBeCloseTo(0)
  expect(g['policy_mean.bias'][1]).toBeLessThan(0)

  const single = network([97, 101, 95], ['fx'])
  const row = decision(single, [0.4, 0.7, -1], [0.2])
  const grad = zeros(single.p)
  addSelfSymmetry(single, grad, [row], [1], [0], { seed: 0 }, true, false)
  checkInput(grad, forwardInput(single, [0.7, 0.4, 1]).h)
  expect(grad['policy_mean.bias'][0]).toBeGreaterThan(0)
})

test('one combined transform covers all three targets, navigation, lidar and the action', () => {
  const b = network([60, 67, 68, 71, 76, 77, 81, 85, 86, 89, 90, 95, 96, 103, 99, 97, 101], ['fx', 'fy'])
  const s = decision(
    b,
    [1, 0.6, 0.8, 1, 0, -1, 1, -0.8, 0.6, 0.6, 0.8, 1, 0, 0.4, 0.2, 0.1, 0.3],
    [0.5, 0],
  )
  const g = zeros(b.p)
  // Seed 1 selects reflection followed by a clockwise quarter-turn. Ring
  // (right, forward) becomes (forward, right), world (x,y) becomes (-y,-x).
  addSelfSymmetry(b, g, [s], [1], [0], { seed: 1 }, true, true)
  const expected = [1, 0.8, 0.6, 1, -1, 0, 1, 0.6, -0.8, -0.8, -0.6, 0, -1, 0.3, 0.1, 0.2, 0.4]
  checkInput(g, forwardInput(b, expected).h, 'policy_mean', 1)
  expect(g['policy_mean.bias'][0]).toBeCloseTo(0)
  expect(g['policy_mean.bias'][1]).toBeGreaterThan(0)

  // A missing component on only the third target restricts the whole scene.
  const partial = network([67, 68, 76, 77, 85], ['fx', 'fy'])
  const row = decision(partial, [0.6, 0.8, 0, -1, -0.8], [0.7, 0])
  const grad = zeros(partial.p)
  addSelfSymmetry(partial, grad, [row], [1], [0], { seed: 0 }, true, false)
  checkInput(grad, forwardInput(partial, [-0.6, -0.8, 0, 1, 0.8]).h)
  expect(grad['policy_mean.bias'][0]).toBeGreaterThan(0)
  expect(grad['policy_mean.bias'][1]).toBeCloseTo(0)
})

test('enabling during a rollout keeps the full minibatch denominator', () => {
  const b = network([95], ['fx'])
  const s = decision(b, [0.8], [0.5])
  const g = zeros(b.p)
  addSelfSymmetry(b, g, [s], [1], [0], { seed: 1 }, false, true, 32)
  const reference = mirror(b, s)
  for (const [key, a] of Object.entries(g))
    a.forEach((v, j) => expect(v * 32).toBeCloseTo(reference[key][j]))
})

test('disabled, unsafe and indistinguishable views leave existing PPO gradients intact', () => {
  const fixed = network([95], ['fx'])
  fixed.s.kit!.armor = 'front'
  const mounted = network([95], ['fx', 'fy'])
  mounted.s.kit!.mounts = [null, 'collector', null, null]
  for (const [b, rotate, reflect, adv] of [
    [network([95], ['fx']), false, false, 1],
    [network([95], ['fx']), true, true, 0],
    [network([98], ['fx']), true, true, 1],
    [network([6], ['fx']), true, false, 1],
    [network([55], ['fx']), true, true, -1],
    [fixed, true, false, 1],
    [mounted, true, true, 1],
  ] as const) {
    const s = decision(
      b,
      [0.3],
      b.cont.map(() => 0.6),
    )
    const g = zeros(b.p)
    for (const a of Object.values(g)) a.fill(0.125)
    const original = structuredClone(g)
    expect(addSelfSymmetry(b, g, [s], [adv], [0], { seed: 2 }, rotate, reflect)).toBe(0)
    expect(g).toEqual(original)
  }
})

test('a gradient step transfers a success and avoids a failed action in the mirrored states', () => {
  const b = network([95], ['fx'])
  const rows = [decision(b, [1], [0.8]), decision(b, [-1], [0.8])]
  const g = zeros(b.p)
  addSelfSymmetry(b, g, rows, [1, -1], [1, 0], { seed: 5 }, false, true)
  apply(b, g, adam(b))
  expect(forwardInput(b, [-1]).mean[0]).toBeLessThan(0)
  expect(forwardInput(b, [1]).mean[0]).toBeGreaterThan(0)
})

test('a mirrored policy already avoiding a mistake is never pulled back towards it', () => {
  const b = network([95], ['fx', 'heal', 'pickup'])
  b.p['hidden.0.weight'][0] = -1
  b.p['policy_mean.weight'][0] = 1
  b.p['policy_mean.bias'][0] = Math.tanh(1)
  for (const j of [0, 1]) {
    b.p['policy_binary.weight'][j * 4] = -2
    b.p['policy_binary.bias'][j] = -2 * Math.tanh(1)
  }
  // The actual failed command is +0.8, heal and accept. The mirrored
  // failure would be -0.8, heal and accept. This policy already does the
  // opposite in the second view, beyond the half-step training target.
  const row = decision(b, [1], [0.8])
  row.pickups!.push({ input: Float32Array.of(1), take: true })
  expect(row.binary[0]).toBe(1)
  const view = forwardInput(b, [-1])
  expect(Math.tanh(view.mean[0])).toBeGreaterThan(0.9)
  expect(view.logits.every((x) => x < -3)).toBe(true)
  const g = zeros(b.p)
  expect(addSelfSymmetry(b, g, [row], [-1], [0], { seed: 2 }, false, true)).toBe(0)
  expect(g).toEqual(zeros(b.p))
  // If only one output still risks repeating the error it can still learn.
  b.p['policy_binary.weight'][0] = 0
  b.p['policy_binary.bias'][0] = 0
  const partial = mirror(b, row, -1)
  expect(partial['policy_binary.bias'][0]).toBeGreaterThan(0)
  expect(partial['policy_binary.bias'][1]).toBe(0)
  expect(partial['policy_mean.bias'][0]).toBe(0)
})

test('GRU reconstructs only a known transformed prefix, isolates contacts, and skips truncated history', () => {
  const b = network([95, 109], ['fx', 'pickup'], 'gru')
  const first = decision(b, [1, 0], [0.1])
  const next = decision(b, [0, 0], [0.7], 0.1)
  first.pickups!.push({ input: Float32Array.of(1, 1), take: false })
  next.pickups!.push({ input: Float32Array.of(0, 1), take: true })
  const rows = [first, next]
  b.memory = new Float32Array(4).fill(42)
  const original = structuredClone({ b, rows })
  const g = zeros(b.p)
  expect(addSelfSymmetry(b, g, rows, [1, 1], [1], { seed: 6 }, false, true)).toBe(1)
  const prefix = forwardInput(b, [-1, 0], new Float32Array(4))
  const after = forwardInput(b, [0, 0], prefix.h)
  checkInput(g, after.h)
  checkInput(g, forwardInput(b, [0, 1], after.h).h, 'policy_binary')
  expect({ b, rows }).toEqual(original)
  const empty = zeros(b.p)
  expect(addSelfSymmetry(b, empty, [next], [1], [0], { seed: 6 }, false, true)).toBe(0)
  first.done = true
  expect(addSelfSymmetry(b, empty, rows, [1, 1], [1], { seed: 6 }, false, true)).toBe(0)
  expect(empty).toEqual(zeros(b.p))
  resetMemory(b)
  const reset = decision(b, [1, 0], [0.3], 0.2)
  addSelfSymmetry(b, empty, [first, reset], [1, 1], [1], { seed: 6 }, false, true)
  checkInput(empty, prefix.h)
})
