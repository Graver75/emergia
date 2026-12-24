import { test, expect } from 'vitest'
import { starter, unpack } from '../../src/beta/policy'
import { exportModel } from '../../src/storage/codec'
import { validateCuts, removeLayer, filteredCuts } from '../../src/brain/links'
import { backward, create, forward, zeros, type Spec } from '../../src/brain/net'
import { inherit } from '../../src/brain/inherit'
import { describe } from '../../src/engine/design'
import { changeLink, finishWiring, moveNeuron, wireLayer, rowFor } from '../../src/ui/wiring'

const spec = (): Spec => ({
  ...structuredClone(starter.spec),
  inputs: ['body', 'point'],
  wires: [55, 95, 96, 147],
  outputs: ['fx', 'fy', 'drill'],
  hidden: [4, 3],
  activations: ['tanh', 'tanh'],
})

test('port drag adds only one connection, moving a signal clears old exceptions', () => {
  const s = spec()
  const initial = describe(s).links
  changeLink(s, { layer: 1, from: ~95, to: 2 }, true)
  changeLink(s, { layer: -1, from: ~95, to: 'drill' }, true)
  finishWiring(s)
  expect(rowFor(s, ~95, 0)).toEqual([0, 1, 2, 3])
  expect(rowFor(s, ~95, 1)).toEqual([2])
  expect(rowFor(s, ~95, -1)).toEqual(['drill'])
  expect(describe(s).links).toBe(initial + 2)
  wireLayer(s, 95, 1, true)
  finishWiring(s)
  expect(s.cuts).toBeUndefined()
  expect(rowFor(s, ~95, 0)).toEqual([])
  expect(rowFor(s, ~95, -1)).toEqual([])
  expect(rowFor(s, ~95, 1)).toEqual([0, 1, 2])
  expect(describe(s).links).toBe(initial - 1)
})
test.each(['tanh', 'gru'])('disabled edges are excluded from computation and training for %s', (a) => {
  const s = spec()
  s.activations[0] = a
  s.routes = [{ wire: 95, to: [0, 1, -1] }]
  const parent = create(structuredClone(s), { seed: 32 })
  const before = describe(s).links
  s.cuts = [
    [0, ~95, [1]],
    [1, ~95, [0]],
    [1, 2, [0]],
    [-1, ~95, ['fx', 'drill']],
    [-1, 0, ['fy']],
  ]
  finishWiring(s)
  expect(describe(s).links).toBe(before - (a === 'gru' ? 8 : 6))
  const net = inherit(parent, s)
  expect(net.p['hidden.0.weight'][6]).toBe(parent.p['hidden.0.weight'][6])
  const v = new Float32Array(149).fill(0.75)
  const capture = () => forward(net, v, Float32Array.of(0.1, 0.2, 0.3, 0.4))
  const clean = capture()
  const masked: [string, number][] = [
    ['hidden.0.weight', 5],
    ['hidden.1.weight', 4],
    ['hidden.1.weight', 2],
    ['policy_mean.weight', 3],
    ['policy_mean.weight', 4],
    ['policy_binary.weight', 3],
  ]
  if (a === 'gru') masked.push(['hidden.keep.weight', 9], ['hidden.reset.weight', 9])
  for (const [key, i] of masked) {
    expect(net.p[key][i], key + i).toBe(0)
    net.p[key][i] = 99
  }
  const f = capture()
  expect(f.layers.map((l) => l.y)).toEqual(clean.layers.map((l) => l.y))
  expect(f.mean).toEqual(clean.mean)
  expect(f.logits).toEqual(clean.logits)
  const g = zeros(net.p)
  backward(net, g, f, Float32Array.of(0.2, 0.8), Float32Array.of(1), 0.2)
  for (const [key, i] of masked) expect(g[key][i], key + i).toBe(0)
  expect(g['policy_mean.weight'][7]).not.toBe(0)
})
test('moving neurons and deleting layers keep references valid', () => {
  const s = spec()
  s.cuts = [
    [0, ~95, [1, 3]],
    [1, 1, [1]],
    [1, 2, [0]],
    [-1, 2, ['fx']],
  ]
  moveNeuron(s, 0, 1, 1, 16)
  finishWiring(s)
  expect(s.hidden).toEqual([3, 4])
  expect(s.cuts).toEqual([
    [0, ~95, [2]],
    [1, 1, [0]],
    [-1, 2, ['fx']],
  ])
  removeLayer(s, 1)
  finishWiring(s)
  expect(s.cuts).toEqual([[0, ~95, [2]]])
  s.wires = s.wires.filter((w) => w !== 95)
  expect(filteredCuts(s)).toEqual([])
})
test('expedition model preserves sparse links and rejects invalid addresses', () => {
  const s: Spec = structuredClone(starter.spec)
  s.cuts = [
    [0, ~95, [0]],
    [-1, 0, [s.outputs[0]]],
  ]
  const net = create(s, { seed: 12 })
  const copy = unpack(JSON.parse(exportModel(net)), [])
  expect(copy.s.cuts).toEqual(s.cuts)
  expect(copy.p).toEqual(net.p)
  for (const cuts of [
    [[0, 0, [0]]],
    [[1, ~95, [0]]],
    [[-1, 0, ['missing']]],
    [[0, ~95, [0, 0]]],
    [
      [0, ~95, [0]],
      [0, ~95, [1]],
    ],
  ] as Spec['cuts'][]) {
    expect(() => validateCuts({ ...s, cuts })).toThrow()
  }
})
