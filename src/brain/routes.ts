import type { Spec } from './net'

// Wire IDs are stable across edits. Targets are zero-based hidden layers or
// -1 for the command heads. No entry means the original first-layer wiring.
export type Route = { wire: number; to: number[]; gate?: number; invert?: boolean }
type Shape = Pick<Spec, 'wires' | 'hidden' | 'routes'>
type Layout = { taps: number[][]; gates: { index: number; control: number; invert: boolean }[] }
export const gateSignals = [147, 148, 87, 125, 105, 106, 109, 110, 112, 113, 115, 117, 124]
const layouts = new WeakMap<Shape, Layout>()
export function validateRoutes(s: Shape) {
  layouts.delete(s)
  const routes = s.routes
  if (routes === undefined) return
  const seen = new Set<number>()
  if (!Array.isArray(routes) || routes.length > s.wires.length) throw Error('Проверь маршруты входов')
  for (const r of routes) {
    if (
      !r ||
      Object.keys(r).some((k) => !['wire', 'to', 'gate', 'invert'].includes(k)) ||
      !s.wires.includes(r.wire) ||
      seen.has(r.wire) ||
      !Array.isArray(r.to) ||
      !r.to.length ||
      r.to.length > s.hidden.length + 1 ||
      new Set(r.to).size !== r.to.length ||
      r.to.some((i) => !Number.isInteger(i) || i < -1 || i >= s.hidden.length) ||
      (r.gate !== undefined &&
        (!gateSignals.includes(r.gate) || !s.wires.includes(r.gate) || r.gate === r.wire)) ||
      (r.invert !== undefined && (r.gate === undefined || typeof r.invert !== 'boolean'))
    )
      throw Error('Недопустимый маршрут входа или условие сигнала')
    seen.add(r.wire)
  }
  if (routes.length === s.wires.length && !routes.some((r) => r.to.includes(0)))
    throw Error('Оставь хотя бы один вход у первого слоя')
}
export function layout(s: Shape) {
  const saved = layouts.get(s)
  if (saved) return saved
  const taps = Array.from({ length: s.hidden.length + 1 }, () => [] as number[])
  const gates: Layout['gates'] = []
  const byWire = new Map(s.routes?.map((r) => [r.wire, r]))
  s.wires.forEach((wire, index) => {
    const r = byWire.get(wire)
    for (const dest of r?.to ?? [0]) taps[dest === -1 ? s.hidden.length : dest]?.push(index)
    if (r?.gate !== undefined)
      gates.push({ index, control: s.wires.indexOf(r.gate), invert: !!r.invert })
  })
  const result = { taps, gates }
  layouts.set(s, result)
  return result
}
// Matrices keep hidden columns first, followed by routed signals in input order.
export function inputColumn(s: Shape, layer: number, column: number) {
  const offset = column - (s.hidden[layer - 1] ?? 0)
  return offset < 0 ? undefined : layout(s).taps[layer][offset]
}
export function filteredRoutes(s: Shape) {
  return s.routes
    ?.filter((r) => s.wires.includes(r.wire))
    .map((r) => {
      const to = r.to.filter((i) => i < s.hidden.length)
      return {
        wire: r.wire,
        to: to.length ? to : [0],
        ...(r.gate !== undefined && s.wires.includes(r.gate) ? { gate: r.gate, invert: r.invert } : {}),
      }
    })
}
