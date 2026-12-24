import { guide } from '../../src/assistant/sensorGuide'
import { test, expect } from 'vitest'
import { create, forward, forwardInput, zeros, backward, type Spec } from '../../src/brain/net'
import { inherit } from '../../src/brain/inherit'
import { starter, unpack, validateSpecies } from '../../src/beta/policy'
import { networkDetails } from '../../src/protocol/snapshot'
import { decisionExperiment } from '../../src/analysis/decision'
import { exportModel, checkpoint, importFile } from '../../src/storage/codec'
import { describe } from '../../src/engine/design'
import { observe } from '../../src/engine/senses'
import { move } from '../../src/engine/physics'
import { rates } from '../../src/engine/state'
import { command, session } from '../../src/protocol/session'
test('guidance cannot use a muted sensor and responds to the raw gate', () => {
  const frame = {
    inputs: [{index:95,value:1},{index:96,value:0},{index:147,value:0}],
    routes: [{wire:95, to:[0],gate:147}],
    angle:0, side:1600, radius:14, ring:64, dome:288, returning:true, mining:false, saw:false,
  }
  expect(guide(frame, 'home').points).toEqual([])
  frame.inputs[2].value = 1
  expect(guide(frame, 'home').points[0].x).toBeGreaterThan(0)
})
function spec(): Spec {
  return {
    ...structuredClone(starter.spec),
    inputs: ['body', 'point'],
    wires: [55, 95, 96, 147],
    population: 1,
    hidden: [4, 3],
    activations: ['tanh', 'tanh'],
    outputs: ['fx', 'fy', 'drill'],
  }
}
test('routing cost, gate, direct outputs and inspection use the same columns', () => {
  const s = spec()
  const n = describe(s).links
  s.routes = [
    { wire: 95, to: [1, -1], gate: 147 },
    { wire: 147, to: [0, 1] },
  ]
  expect(describe(s).links).toBe(n - 4 + 3 + 3 + 3)
  const b = create(s, { seed: 12 })
  for (const x of Object.values(b.p)) x.fill(0)
  b.p['policy_mean.weight'][3] = 2
  b.p['policy_binary.weight'][3] = -2
  b.p['hidden.1.weight'][4] = 1
  const v = new Float32Array(149)
  v[95] = 0.5
  const off = forward(b, v)
  expect(off.mean[0]).toBe(0)
  expect(off.layers[1].y[0]).toBe(0)
  v[147] = 1
  const on = forward(b, v)
  expect(on.mean[0]).toBe(1)
  expect(on.logits[0]).toBe(-1)
  expect(on.layers[1].y[0]).toBeCloseTo(Math.tanh(0.5))
  const frame = networkDetails(b, v, on)
  expect(frame.commands[0].top[0].name).toContain('базе')
  expect(frame.layers[1].units[0].top[0].name).toContain('базе')
  const test = decisionExperiment({ ...frame, decisionCopy: { net: b } })
  test.values[147] = 0
  expect(test.calculate().x).toBe(0)
  expect(test.calculate([{ kind: 'link', layer: 2, index: 0, matrix: 'policy_mean', from: 3 }]).x).toBe(
    0,
  )
  test.reset()
  expect(test.calculate([{ kind: 'link', layer: 2, index: 0, matrix: 'policy_mean', from: 3 }]).x).toBe(
    0,
  )
  expect(test.calculate().x).toBeCloseTo(Math.tanh(1))
})
test.each(['tanh', 'gru'])('gradient and lossless route expansion for %s', (a) => {
  const s = spec()
  s.activations[0] = a
  s.routes = [
    { wire: 55, to: [1] },
    { wire: 95, to: [0, -1] },
  ]
  s.gains = [2, 1.2, 0.7, 1]
  const b = create(s, { seed: 25 })
  const v = new Float32Array(149)
  v[55] = 0.5
  v[95] = 0.8
  v[96] = -0.6
  v[147] = 1
  const prev = Float32Array.of(0.1, 0.2, 0.3, 0.4)
  const f = forward(b, v, prev)
  const copy = inherit(b, {
    ...s,
    wires: [147, 96, 95, 55],
    routes: [
      { wire: 55, to: [0, 1, -1] },
      { wire: 95, to: [0, 1, -1] },
      { wire: 147, to: [0, 1] },
    ],
  })
  const after = forward(copy, v, prev)
  expect(after.mean).toEqual(f.mean)
  expect(after.logits).toEqual(f.logits)
  expect(after.value).toBe(f.value)
  expect(after.layers.map((l) => l.y)).toEqual(f.layers.map((l) => l.y))
  const g = zeros(b.p)
  backward(b, g, f, Float32Array.of(1, 0.5), Float32Array.of(1), 0.2)
  const loss = () => {
    const r = forwardInput(b, f.input, prev)
    return r.mean[0] + r.mean[1] * 0.5 + r.logits[0] + r.value * 0.2
  }
  for (const [key, weights] of Object.entries(b.p)) {
    if (key === 'log_std') continue
    for (let i = 0; i < weights.length; i++) {
      const x = weights[i]
      weights[i] = x + 0.001
      const plus = loss()
      weights[i] = x - 0.001
      const minus = loss()
      weights[i] = x
      expect(g[key][i], key + i).toBeCloseTo((plus - minus) / 0.002, 3)
    }
  }
})
test('expedition model roundtrip, connected gates and route validation', () => {
  const s: Spec = {
    ...structuredClone(starter.spec),
    routes: [{ wire: 95, to: [0, -1], gate: 147, invert: true }],
  }
  s.wires.push(147)
  const b = create(s, { seed: 10 })
  const copy = unpack(JSON.parse(exportModel(b)), [])
  expect(copy.s.routes).toEqual(s.routes)
  expect(copy.p).toEqual(b.p)
  for (const route of [
    { wire: 95, to: [2] },
    { wire: 95, to: [0, 0] },
    { wire: 95, to: [0], gate: 125 },
    { wire: 95, to: [] },
    { wire: 96, to: [1.1] },
  ]) {
    expect(() => validateSpecies({ ...s, routes: [route] }, [])).toThrow()
  }
  const obs = new Float32Array(149)
  obs[95] = 1
  expect(forward(copy, obs).h.at(-1)).toBe(1)
  obs[147] = 1
  expect(forward(copy, obs).h.at(-1)).toBe(0)
})
test('body scans distinguish full cargo and sustained blocked thrust from rest', () => {
  const s = session()
  command(s, { op: 'env', add: 'empty', side: 2048 })
  const w = s.runs[s.active]
  const model = spec()
  model.wires.push(148)
  model.routes = [{ wire: 95, to: [1, -1], gate: 147 }]
  command(s, { op: 'release', spec: model })
  const t = w.tanks.at(-1)!
  Object.assign(t, { x: 200, y: 200, material: 11 })
  expect(observe(w, t, 1, false)[147]).toBe(0)
  t.material = 12
  expect(observe(w, t, 1, false)[147]).toBe(1)
  t.action[0] = 1
  w.ores.push({ id: 900, chunks: [{ x: 226, y: 200 }] })
  for (let i = 0; i < 29; i++) move(w, rates(w))
  expect(observe(w, t, 1, false)[148]).toBe(0)
  move(w, rates(w))
  expect(observe(w, t, 1)[148]).toBe(1)
  const restored = importFile(checkpoint(s), session()).runs[s.active].tanks.at(-1)!
  expect(restored.l.b.s.routes).toEqual(model.routes)
  expect(restored.last[148]).toBe(1)
  t.action[0] = 0
  move(w, rates(w))
  w.ticks += 6
  expect(observe(w, t, 1, false)[148]).toBe(0)
})
