import type { Spec } from '../brain/net'
import { destinations, filteredCuts, removeNeuron, validateCuts } from '../brain/links'
import { validateRoutes, type Route } from '../brain/routes'

// Destinations use -1 for output heads, as in Route. Negative sources encode
// sensor IDs, non-negative sources are local to the preceding hidden layer.
export type Edge = { from: number; layer: number; to: string | number }
export const pathFor = (s: Spec, wire: number): Route =>
  s.routes?.find((r) => r.wire === wire) ?? { wire, to: [0] }
export function putPath(s: Spec, r: Route) {
  const routes = (s.routes ??= [])
  const index = routes.findIndex((x) => x.wire === r.wire)
  if (r.gate == null && r.to.length === 1 && r.to[0] === 0) {
    if (index >= 0) routes.splice(index, 1)
  } else if (index >= 0) routes[index] = r
  else routes.push(r)
}
export function clearRow(s: Spec, from: number, layer: number) {
  s.cuts = s.cuts?.filter(([l, f]) => l !== layer || f !== from)
}
export function rowFor(s: Spec, from: number, layer: number) {
  if (from < 0 && !pathFor(s, ~from).to.includes(layer)) return []
  const exclude = s.cuts?.find(([l, f]) => l === layer && f === from)?.[2]
  return destinations(s, layer).filter((i) => !exclude?.includes(i))
}
export function changeLink(s: Spec, edge: Edge, enable: boolean) {
  const { from, layer, to } = edge
  const keep = new Set(rowFor(s, from, layer))
  if (enable) keep.add(to)
  else keep.delete(to)
  clearRow(s, from, layer)
  if (from < 0) {
    const route = pathFor(s, ~from)
    const paths = new Set(route.to)
    if (keep.size) paths.add(layer)
    else if (paths.size > 1) paths.delete(layer)
    putPath(s, { ...route, to: [...paths] })
    if (!paths.has(layer)) return
  }
  const off = destinations(s, layer).filter((t) => !keep.has(t))
  if (off.length) (s.cuts ??= []).push([layer, from, off])
}
export function wireLayer(s: Spec, wire: number, layer: number, move = false) {
  const r = pathFor(s, wire)
  putPath(s, { ...r, to: move ? [layer] : [...new Set([...r.to, layer])] })
  clearRow(s, ~wire, layer)
}
export function moveNeuron(s: Spec, layer: number, index: number, dest: number, limit: number) {
  if (s.hidden[layer] <= 1) throw Error('В слое должен остаться хотя бы один нейрон.')
  if (s.hidden[dest] >= limit) throw Error('В этом слое уже максимум нейронов.')
  removeNeuron(s, layer, index)
  s.hidden[dest]++
}
export function finishWiring(s: Spec) {
  if (s.cuts) s.cuts = filteredCuts(s)
  if (!s.cuts?.length) delete s.cuts
  if (!s.routes?.length) delete s.routes
  validateRoutes(s)
  validateCuts(s)
}
