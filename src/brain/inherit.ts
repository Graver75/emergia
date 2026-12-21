import { create, type Net, type Spec } from './net'

// Only extensions of the I/O interface are lossless. The units of hidden
// layers (including a GRU's previous state) must retain their identities.
export function canInherit(parent: Spec, next: Spec) {
  return (
    parent.hidden.join() === next.hidden.join() &&
    parent.activations.join() === next.activations.join() &&
    parent.wires.every((i) => next.wires.includes(i)) &&
    parent.outputs.every((key) => next.outputs.includes(key))
  )
}

export function inherit(parent: Net, spec: Spec) {
  if (!canInherit(parent.s, spec)) throw Error('Для переноса сохрани слои, входы и команды предка')
  const next = structuredClone(spec)
  const columns = next.wires.map((id) => parent.s.wires.indexOf(id))
  if (parent.s.gains) next.gains = columns.map((i) => parent.s.gains?.[i] ?? 1)
  if (parent.s.thresholds) next.thresholds = [...parent.s.thresholds]
  // create allocates independent buffers and validates the new architecture.
  // This copy has no live recurrent state, optimiser or demonstration history.
  const b = create(next, { seed: 1 })
  for (const [key, values] of Object.entries(b.p)) {
    if (key === 'hidden.0.weight' || key === 'hidden.keep.weight' || key === 'hidden.reset.weight') {
      const recurrent = key !== 'hidden.0.weight' ? next.hidden[0] : 0
      const from = parent.s.wires.length + recurrent
      const to = next.wires.length + recurrent
      const old = parent.p[key]
      for (let row = 0; row < next.hidden[0]; row++) {
        columns.forEach((source, i) => {
          values[row * to + i] = source < 0 ? 0 : old[row * from + source]
        })
        if (recurrent)
          values.set(
            old.subarray((row + 1) * from - recurrent, (row + 1) * from),
            (row + 1) * to - recurrent,
          )
      }
    } else if (key.startsWith('policy_') || key === 'log_std') {
      const binary = key.startsWith('policy_binary')
      const previous = binary ? parent.bin : parent.cont
      const outputs = binary ? b.bin : b.cont
      const stride = values.length / outputs.length
      outputs.forEach((slot, row) => {
        const source = previous.indexOf(slot)
        if (source < 0) {
          // A zero logit would activate a new binary command immediately.
          if (key !== 'log_std')
            values.fill(key === 'policy_binary.bias' ? -0.05 : 0, row * stride, (row + 1) * stride)
        } else {
          values.set(parent.p[key].subarray(source * stride, (source + 1) * stride), row * stride)
        }
      })
    } else values.set(parent.p[key])
  }
  return b
}
