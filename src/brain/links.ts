import type { Spec } from './net'
import { layout } from './routes'

// Sparse exceptions to a dense path. Incoming edges are identified by their
// stable sensor ID (~wire) or the neuron in the previous layer. Output cuts
// use command keys so adding or reordering commands never redirects them.
export type Cut = [layer: number, source: number, targets: (number | string)[]]
type Shape = Pick<Spec, 'hidden' | 'wires' | 'outputs' | 'routes' | 'cuts'>
export function destinations(s: Shape, layer: number): (string | number)[] {
  return layer === -1 ? s.outputs : Array.from({ length: s.hidden[layer] }, (_, i) => i)
}
function validSource(s: Shape, dest: number, source: number) {
  if (!Number.isInteger(dest) || dest < -1 || dest >= s.hidden.length || !Number.isInteger(source))
    return false
  if (source < 0)
    return (
      s.wires.includes(~source) &&
      source >= -256 &&
      (s.routes?.find((r) => r.wire === ~source)?.to ?? [0]).includes(dest)
    )
  return source < (s.hidden[(dest === -1 ? s.hidden.length : dest) - 1] ?? 0)
}
export function validateCuts(s: Shape) {
  plans.delete(s)
  if (s.cuts === undefined) return
  const fail = () => {
    throw Error('Проверь отдельные связи нейросхемы')
  }
  if (!Array.isArray(s.cuts) || s.cuts.length > (s.wires.length + 32) * (s.hidden.length + 1)) fail()
  const seen = new Set<string>()
  for (const cut of s.cuts) {
    if (!Array.isArray(cut) || cut.length !== 3) fail()
    const [layer, from, targets] = cut
    const key = layer + ':' + from
    if (
      seen.has(key) ||
      !validSource(s, layer, from) ||
      !Array.isArray(targets) ||
      !targets.length ||
      targets.length > 32 ||
      new Set(targets).size !== targets.length
    )
      fail()
    const all = destinations(s, layer)
    if (!targets.every((i) => all.includes(i))) fail()
    seen.add(key)
  }
}
export function filteredCuts(s: Shape): Cut[] {
  const result: Cut[] = []
  for (const [layer, from, off] of s.cuts ?? []) {
    if (!validSource(s, layer, from)) continue
    const all = destinations(s, layer)
    const keep = off.filter((i) => all.includes(i))
    if (keep.length) result.push([layer, from, keep])
  }
  return result
}
export function removeNeuron(s: Pick<Spec, 'hidden' | 'cuts'>, layer: number, index: number) {
  if (s.hidden[layer] <= 1) return
  const next = layer === s.hidden.length - 1 ? -1 : layer + 1
  s.hidden[layer]--
  if (!s.cuts) return
  s.cuts = s.cuts.filter((c) => {
    if (c[0] === next && c[1] >= 0) {
      if (c[1] === index) return false
      if (c[1] > index) c[1]--
    }
    if (c[0] === layer)
      c[2] = c[2].filter((v) => v !== index).map((v) => (typeof v === 'number' && v > index ? v - 1 : v))
    return c[2].length
  })
}
export function removeLayer(s: Pick<Spec, 'hidden' | 'activations' | 'cuts' | 'routes'>, index: number) {
  if (s.hidden.length <= 1) return
  const next = index === s.hidden.length - 1 ? -1 : index + 1
  s.hidden.splice(index, 1)
  s.activations.splice(index, 1)
  for (const r of s.routes ?? []) {
    r.to = r.to.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i))
    if (!r.to.length) r.to = [0]
  }
  if (s.cuts)
    s.cuts = s.cuts.filter((c) => {
      if (c[0] === index || (c[0] === next && c[1] >= 0)) return false
      if (c[0] > index) c[0]--
      return true
    })
}

// Build only affected matrix rows. Keep dense tensor shapes for old files,
// optimiser state, transfer and the diagnostic tools' column numbering.
type Plan = Record<string, (number[] | undefined)[]>
const plans = new WeakMap<Shape, Plan>()
export function linkPlan(s: Spec, binary: (key: string) => boolean) {
  if (!s.cuts?.length) return
  const saved = plans.get(s)
  if (saved) return saved
  const plan: Plan = {}
  for (const [dest, source, targets] of s.cuts) {
    const layer = dest === -1 ? s.hidden.length : dest
    const prior = s.hidden[layer - 1] ?? 0
    const taps = layout(s).taps[layer]
    const column = source < 0 ? prior + taps.indexOf(s.wires.indexOf(~source)) : source
    const exclude = (k: string, row: number, extra = 0) => {
      const rows = (plan[k] ??= [])
      const indices = (rows[row] ??= Array.from({ length: prior + taps.length + extra }, (_, i) => i))
      indices.splice(indices.indexOf(column), 1)
    }
    for (const target of targets) {
      if (typeof target === 'string') {
        const bin = binary(target)
        exclude(
          bin ? 'policy_binary' : 'policy_mean',
          s.outputs.filter((k) => binary(k) === bin).indexOf(target),
        )
      } else {
        exclude('hidden.' + layer, target)
        if (!layer && s.activations[0] === 'gru') {
          exclude('hidden.keep', target, s.hidden[0])
          exclude('hidden.reset', target, s.hidden[0])
        }
      }
    }
  }
  plans.set(s, plan)
  return plan
}
