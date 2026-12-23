import { expect, test } from 'vitest'
import { decisionExperiment } from '../../src/analysis/decision'
import { catalogBase, create, forward, sigmoid, type Spec } from '../../src/brain/net'
import { networkDetails, snapshot } from '../../src/protocol/snapshot'
import { session } from '../../src/protocol/session'

function example(recurrent = false) {
  const spec: Spec = {
    name: 'Test',
    color: [20, 200, 30],
    inputs: ['body', 'ring', 'field'],
    wires: [124, 67, 55, 68, 63, 66, 72, 76, 77],
    hidden: [4, 3],
    activations: [recurrent ? 'gru' : 'tanh', 'tanh'],
    gains: [2, 1, 1, 1, 2, 1, 1, 0.5, 1],
    thresholds: [0, 0.5],
    outputs: ['fy', 'boost', 'fx'],
    population: 1,
  }
  const net = create(spec, { seed: 3 })
  const obs = new Float32Array(catalogBase.wires.length)
  spec.wires.forEach((wire, i) => (obs[wire] = [0, 0.4, 0.75, 0.9, 1, 0.7, 1, 0.1, -0.9][i]))
  const prior = recurrent ? new Float32Array([-0.8, 0.2, 0.6, 0.1]) : undefined
  const pass = forward(net, obs, prior)
  net.memory = pass.layers[0].y
  const frame = {
    ...networkDetails(net, obs, pass),
    decisionCopy: { net, prior: prior && Array.from(prior) },
  }
  return { frame, net, prior, obs }
}

test('removing a detection suppresses only its own geometry and restores edits', () => {
  const { frame, obs } = example()
  const e = decisionExperiment(frame)
  e.values[67] = -0.5
  e.values[63] = 0
  const result = e.calculate()
  expect([...result.obs.slice(63, 69)]).toEqual([0, 0, 0, 0, 0, 0])
  expect(result.obs.slice(72, 78)).toEqual(obs.slice(72, 78))
  e.values[63] = 1
  expect(e.calculate().obs[67]).toEqual(-0.5)
  e.reset()
  expect(e.calculate().obs).toEqual(obs)
})

test.each([false, true])(
  'one frozen decision, including gain, threshold, previous state and masks (gru %s)',
  (recurrent) => {
    const { frame, net, obs, prior } = example(recurrent)
    const saved = structuredClone(net)
    const e = decisionExperiment(frame)
    expect(e.before.outputs.map((c) => c.value)).toEqual(frame.commands.map((c) => c.value))
    e.values[55] = obs[55] = 1
    e.values[124] = obs[124] = 1
    e.muted[0].add(1)
    e.muted[1].add(0)
    const result = e.calculate()
    const pass = forward(net, obs, prior, [
      { layer: 0, index: 1 },
      { layer: 1, index: 0 },
    ])
    expect(result.pass.h).toEqual(pass.h)
    expect(result.y).toEqual(Math.tanh(pass.mean[0]))
    expect(result.outputs[1].value).toEqual(sigmoid(pass.logits[0]))
    expect(result.x).toEqual(Math.tanh(pass.mean[1]))
    expect(result.changes).toBe(4)
    expect(e.calculate()).toEqual(result)
    e.reset()
    expect(e.calculate()).toEqual(e.before)
    expect(net).toEqual(saved)
  },
)

test('laboratory monitor includes the watched network only, in both modes', () => {
  const s = session()
  expect(snapshot(s).inspect).toBeNull()
  const unit = s.runs[0].tanks[0]
  for (const kind of ['tank', 'species']) {
    s.watch = { kind, id: kind === 'tank' ? unit.id : unit.species }
    const frame = structuredClone(snapshot(s).inspect)
    if (!frame?.inputs || !frame.decisionCopy) throw Error('Missing decision')
    const e = decisionExperiment({ ...frame, decisionCopy: frame.decisionCopy })
    expect(e.before.outputs.map((c) => c.value)).toEqual(frame.commands.map((c) => c.value))
  }
})
