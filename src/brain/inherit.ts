import { layout } from './routes'
import { clearDisconnected, create, type Net, type Spec } from './net'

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
  // Match columns by their actual source, including skipped layers. A new
  // shortcut starts at zero so adding a path cannot perturb an old decision.
  const mappings = layout(next).taps.map((indices, layer) => {
    const prefix = next.hidden[layer - 1] ?? 0
    const old = layout(parent.s).taps[layer]
    return [
      ...Array.from({ length: prefix }, (_, i) => i),
      ...indices.map((i) => {
        const source = old.indexOf(columns[i])
        return source === -1 ? -1 : prefix + source
      }),
    ]
  })
  for (const [key, values] of Object.entries(b.p)) {
    const policy = key.startsWith('policy_') || key === 'log_std'
    const old = parent.p[key]
    if (key.startsWith('hidden.memory.') || (!policy && !key.endsWith('.weight'))) {
      values.set(old)
      continue
    }
    const binary = key.startsWith('policy_binary')
    const previous = binary ? parent.bin : parent.cont
    const outputs = binary ? b.bin : b.cont
    const recurrent = key === 'hidden.keep.weight' || key === 'hidden.reset.weight'
    const layer = recurrent
      ? 0
      : key.startsWith('hidden.')
        ? Number(key.split('.')[1])
        : next.hidden.length
    const rows = policy ? outputs.length : key === 'value_head.weight' ? 1 : next.hidden[layer]
    const stride = old ? old.length / (policy ? previous.length : rows) : 0
    const map = !key.endsWith('.weight')
      ? [0]
      : recurrent
        ? [
            ...mappings[0],
            ...Array.from({ length: next.hidden[0] }, (_, i) => stride - next.hidden[0] + i),
          ]
        : mappings[layer]
    for (let row = 0; row < rows; row++) {
      const source = policy ? previous.indexOf(outputs[row]) : row
      if (source < 0) {
        if (key !== 'log_std')
          values.fill(key === 'policy_binary.bias' ? -0.05 : 0, row * map.length, (row + 1) * map.length)
      } else {
        map.forEach((column, i) => {
          values[row * map.length + i] = column < 0 ? 0 : old[source * stride + column]
        })
      }
    }
  }
  clearDisconnected(next, b.p)
  return b
}
