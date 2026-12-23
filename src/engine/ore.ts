import { hasBarriers, contact } from './walls'
import { geometry } from './geometry'
import { type World, type Point, type Ore, tau } from './state'
import { uniform, below, type Stream } from './random'
export function center(o: Ore, side = 1600) {
  const { delta, wrap } = geometry(side)
  const p = o.chunks[0]
  let x = 0,
    y = 0
  for (const q of o.chunks) {
    x += delta(q.x - p.x)
    y += delta(q.y - p.y)
  }
  return { x: wrap(p.x + x / o.chunks.length), y: wrap(p.y + y / o.chunks.length) }
}
function blob(r: Stream) {
  const style = below(r, 4),
    span = 48 + 42 * uniform(r),
    angle = tau * uniform(r),
    n = 40 + below(r, 25)
  const points: Point[] = []
  for (let i = 0; i < n * 3 && points.length < n; i++) {
    let x, y
    if (style === 3) {
      const a = uniform(r) - 0.5,
        bend = a * 2.4,
        side = span * 0.56 * (uniform(r) - 0.5),
        f = a * span * 2.3
      x = Math.cos(bend) * f - Math.sin(bend) * side
      y = Math.sin(bend) * f + Math.cos(bend) * side
    } else {
      const a = uniform(r) * tau,
        d = span * [1, 0.42, 0.48][style] * Math.sqrt(uniform(r))
      x =
        style === 1
          ? (uniform(r) - 0.5) * span * 2.6
          : Math.cos(a) * d + (style === 2 ? (i % 2 ? 1 : -1) * span * 0.72 : 0)
      y = Math.sin(a) * d
    }
    const q = {
      x: x * Math.cos(angle) - y * Math.sin(angle),
      y: x * Math.sin(angle) + y * Math.cos(angle),
    }
    if (points.every((c) => Math.hypot(c.x - q.x, c.y - q.y) >= 8.5)) points.push(q)
  }
  if (points.length < 8) points.push({ x: 0, y: 0 })
  return points
}
function merge(w: World) {
  const { dist } = geometry(w.side)
  for (let i = 0; i < w.ores.length; i++) {
    const a = w.ores[i]
    for (let j = i + 1; j < w.ores.length; j++) {
      const b = w.ores[j]
      if (a.chunks.some((x) => b.chunks.some((y) => dist(x, y) <= 20.75))) {
        a.chunks.push(...b.chunks)
        w.ores.splice(j, 1)
        j = i
      }
    }
  }
}
export function paint(w: World, q: Point) {
  if (contact(w, q, 10)) return
  const { dist } = geometry(w.side)
  let best: Ore | undefined,
    gap = 20.75
  for (const o of w.ores)
    for (const c of o.chunks) {
      const d = dist(q, c)
      if (d <= gap) {
        best = o
        gap = d
      }
    }
  if (best) {
    best.chunks.push(q)
    merge(w)
  } else w.ores.push({ id: w.obj++, chunks: [q] })
}
function place(w: World, local: Point[], host?: Ore) {
  const { wrap, dist } = geometry(w.side)
  const reach = Math.max(...local.map((p) => Math.hypot(p.x, p.y))) + 10
  const translate = (x: number, y: number) => local.map((p) => ({ x: wrap(x + p.x), y: wrap(y + p.y) }))
  const install = (chunks: Point[]) => {
    const o = { chunks, id: w.obj++ }
    w.ores.push(o)
    return o
  }
  function gap(points: Point[]) {
    if (hasBarriers(w) && points.some((p) => contact(w, p, 10))) return 0
    let d = Infinity
    for (const o of w.ores)
      for (const a of points)
        for (const b of o.chunks) {
          d = Math.min(d, dist(a, b))
          if (d < 38) return d
        }
    return d
  }
  for (let i = 0; i < 24; i++) {
    if (host) {
      const a = tau * uniform(w.stream),
        p = center(host, w.side)
      for (let r = 0; r < 320; r += 6) {
        const chunks = translate(p.x + r * Math.cos(a), p.y + r * Math.sin(a)),
          d = gap(chunks)
        if (d < 38) continue
        if (d <= 76) return install(chunks)
        break
      }
    } else {
      const x = reach + uniform(w.stream) * (w.side - 2 * reach),
        y = reach + uniform(w.stream) * (w.side - 2 * reach)
      if (i < 16 && w.ores.some((o) => dist(center(o, w.side), { x, y }) < 420)) continue
      const chunks = translate(x, y)
      if (gap(chunks) >= 38) return install(chunks)
    }
  }
}
export function fields(w: World) {
  for (const n of [2, 2, 3]) {
    let host: Ore | undefined
    for (let i = 0; i < n; i++) {
      const o = place(w, blob(w.stream), host)
      host = o ?? (host ? place(w, blob(w.stream)) : undefined) ?? host
    }
  }
  merge(w)
}
function extend(w: World, r: Stream, points: Point[], count: number, pos?: Point) {
  const { wrap, dist } = geometry(w.side)
  for (let j = 0; j < 60 && count; j++) {
    const base = points[below(r, points.length)],
      a = uniform(r) * tau,
      d = (pos ? 7.5 : 8) + uniform(r) * (pos ? 3.5 : 2.5)
    const q = { x: base.x + d * Math.cos(a), y: base.y + d * Math.sin(a) }
    if (pos) {
      q.x = wrap(q.x)
      q.y = wrap(q.y)
      if (contact(w, q, 10) || dist(q, pos) > 200) continue
    }
    if (points.some((c) => dist(c, q) < 7)) continue
    points.push(q)
    count--
  }
  return points
}
export function grow(w: World, p: Record<string, number>) {
  if (!p.autoOre) return
  const r = w.stream
  if (p.growEvery && w.time + 1e-9 >= w.growAt) {
    w.growAt = w.time + p.growEvery
    if (w.ores.length) {
      const o = w.ores[below(r, w.ores.length)]
      if (o.chunks.length < 80) {
        extend(w, r, o.chunks, Math.min(1 + below(r, 12), 80 - o.chunks.length), center(o, w.side))
        merge(w)
      }
    }
  }
  if (p.newEvery && w.time + 1e-9 >= w.newAt) {
    w.newAt = w.time + p.newEvery
    const room = () => !p.oreCap || w.ores.length < p.oreCap
    if (!room()) return
    const host = w.ores.length && uniform(r) < p.cluster ? w.ores[below(r, w.ores.length)] : undefined
    const sprout = () => extend(w, r, [{ x: 0, y: 0 }], below(r, 12))
    const o = place(w, sprout(), host) ?? (host ? place(w, sprout()) : undefined)
    if (o && host && room() && uniform(r) < 0.7) place(w, sprout(), o)
    merge(w)
  }
}
