import { catalogBase, forward, sigmoid, slots, type Net, type intervention } from '../brain/net'
import { networkDetails } from '../protocol/snapshot'

export type DecisionFrame = ReturnType<typeof networkDetails> & {
  decisionCopy: {
    net: Net
    prior?: ArrayLike<number>
    decision?: number
    tick?: number
    training?: boolean
    telemetry?: import('./telemetry').DecisionTrace
    source?: 'lab' | 'expedition' | 'species'
    version?: number
    unit?: number
    lineage?: string
    uid?: string
    tech?: string[]
  }
}

export function signalKind(i: number) {
  if (i < 42) return i % 7 === 6 ? 'axis' : [0, 5].includes(i % 7) ? 'level' : 'switch'
  if (i < 54) return 'switch'
  if (i < 60) return i < 56 ? 'level' : 'axis'
  if (i < 87) return (i - 60) % 9 < 6 ? 'switch' : (i - 60) % 9 === 6 ? 'level' : 'axis'
  if ([87, 93, 105, 106, 109, 110, 112, 113, 115, 117, 124, 125, 147, 148].includes(i)) return 'switch'
  return [89, 90, 91, 92, 95, 96, 119, 120, 127, 128, 129, 130].includes(i) ? 'axis' : 'level'
}

// The position belongs to this detection only. Other targets and other sensors
// can see the same material independently.
export function materialPosition(i: number) {
  if (i < 42 && i % 7 === 3) return [i + 2, i + 3]
  if (i >= 60 && i < 87 && (i - 60) % 9 === 3) return [i + 3, i + 4, i + 5]
  return []
}

export function decisionExperiment(frame: DecisionFrame) {
  const { net, prior } = frame.decisionCopy
  const memory = prior && Float32Array.from(prior)
  if (net.s.activations[0] === 'gru' && memory?.length !== net.s.hidden[0])
    throw new Error('В снимке отсутствует память до решения')
  const original = new Float32Array(catalogBase.wires.length)
  for (const { index, value } of frame.inputs) original[index] = value
  const values = original.slice()
  const muted = net.s.hidden.map(() => new Set<number>())
  const targets = frame.inputs.filter((t) => t.value === 1 && materialPosition(t.index).length)
  function calculate(extra: Parameters<typeof intervention>[1] = []) {
    const obs = values.slice()
    const hidden = new Set<number>()
    for (const { index } of targets) {
      if (obs[index]) continue
      for (const wire of materialPosition(index)) {
        obs[wire] = 0
        hidden.add(wire)
      }
    }
    const mask = muted.flatMap((indices, layer) => Array.from(indices, (index) => ({ layer, index })))
    // Never call act/advanceMemory here. Both branches start at exactly the same instant.
    const pass = forward(net, obs, memory, [...mask, ...extra])
    const outputs = frame.commands.map(({ key, kind }) => {
      const slot = slots.indexOf(key)
      const binary = kind === 'binary'
      const raw = binary ? pass.logits[net.bin.indexOf(slot)] : pass.mean[net.cont.indexOf(slot)]
      return { raw, value: binary ? sigmoid(raw) : Math.tanh(raw) }
    })
    const get = (key: string) => outputs[net.s.outputs.indexOf(key)]?.value ?? 0
    const x = get('fx'),
      y = get('fy')
    return {
      obs,
      hidden,
      pass,
      outputs,
      x,
      y,
      thrust: Math.hypot(x, y),
      changes:
        mask.length + frame.inputs.filter(({ index }) => values[index] !== original[index]).length,
    }
  }
  function reset() {
    values.set(original)
    muted.forEach((set) => set.clear())
  }
  return { values, muted, calculate, reset, before: calculate() }
}
export type Decision = ReturnType<typeof decisionExperiment>['before']

// Each trace is limited to one unit on one policy revision. Do not mix in
// the latest positions of particles or decisions later than the selected one.
export function atDecision(frame: DecisionFrame, tick: number): DecisionFrame {
  const copy = frame.decisionCopy,
    trace = copy.telemetry
  if (tick === copy.tick) return frame
  const current = trace?.history.find((row) => row.tick === tick)
  const b = copy.net
  if (
    !trace ||
    !current ||
    current.inputs.length !== b.s.wires.length ||
    (b.s.activations[0] === 'gru' && current.prior?.length !== b.s.hidden[0])
  )
    throw Error('Нет полного снимка этого решения.')
  const obs = new Float32Array(catalogBase.wires.length)
  b.s.wires.forEach((wire, i) => (obs[wire] = current.inputs[i]))
  const prior = current.prior && Float32Array.from(current.prior)
  const details = networkDetails(b, obs, forward(b, obs, prior), false)
  details.inputs.forEach((x, i) => (x.name = frame.inputs[i].name))
  return {
    ...details,
    decisionCopy: {
      ...copy,
      tick,
      decision: current.decision,
      prior,
      telemetry: {
        ...trace,
        current,
        loot: undefined,
        canReplay: false,
        history: trace.history.filter((row) => row.tick <= tick),
      },
    },
  }
}
