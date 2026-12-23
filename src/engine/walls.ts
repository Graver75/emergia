import type { World, Point } from './state'
import { geometry } from './geometry'
import { fogCell } from '../beta/visibility'
export const tile = 32
type MapData = Pick<World, 'side' | 'walls'> & Partial<Pick<World, 'terrain'>>
export function hasBarriers(w: MapData) {
  return w.walls.length > 0 || !!w.terrain?.revealed
}
const cache = new WeakMap<number[], Set<number>>()
function cells(w: MapData) {
  let set = cache.get(w.walls)
  if (!set) {
    set = new Set(w.walls)
    cache.set(w.walls, set)
  }
  return set
}
function key(x: number, y: number, n: number) {
  return (((x % n) + n) % n) + n * (((y % n) + n) % n)
}
// Only lab surveys have a fixed mask. Keep the 16-unit outline intact,
// including at world seams, without adding artificial rocks to the map.
function solid(x: number, y: number, n: number, walls: Set<number>, mask?: Uint8Array) {
  const k = key(x, y, n)
  if (!mask) return walls.has(k)
  if (!(mask[k >> 3] & (1 << (k & 7)))) return true
  const ratio = tile / fogCell
  return walls.has(key(Math.floor(x / ratio), Math.floor(y / ratio), n / ratio))
}
export function tileAt(w: MapData, q: Point) {
  return key(Math.floor(q.x / tile), Math.floor(q.y / tile), w.side / tile)
}
// Cross grid boundaries in travel order, including across world seams.
export function ray(w: MapData, p: Point, dx: number, dy: number, range: number) {
  if (!hasBarriers(w) || !Number.isFinite(dx + dy + range)) return Infinity
  const mask = w.terrain?.revealed,
    cell = mask ? fogCell : tile,
    set = cells(w),
    n = w.side / cell
  let x = Math.floor(p.x / cell),
    y = Math.floor(p.y / cell)
  if (solid(x, y, n, set, mask)) return 0
  const sx = Math.sign(dx),
    sy = Math.sign(dy)
  const stepX = cell / Math.abs(dx),
    stepY = cell / Math.abs(dy)
  let tx = dx ? ((x + Number(dx > 0)) * cell - p.x) / dx : Infinity
  let ty = dy ? ((y + Number(dy > 0)) * cell - p.y) / dy : Infinity
  while (Math.min(tx, ty) <= range) {
    const d = Math.min(tx, ty)
    if (Math.abs(tx - ty) < 1e-9 && (solid(x + sx, y, n, set, mask) || solid(x, y + sy, n, set, mask))) return d
    if (tx <= d + 1e-9) {
      x += sx
      tx += stepX
    }
    if (ty <= d + 1e-9) {
      y += sy
      ty += stepY
    }
    if (solid(x, y, n, set, mask)) return d
  }
  return Infinity
}
export function visible(w: MapData, p: Point, q: Point) {
  if (!hasBarriers(w)) return true
  const { delta } = geometry(w.side)
  return ray(w, p, delta(q.x - p.x), delta(q.y - p.y), 1) === Infinity
}
// Deepest overlap with a solid cell. Tangency also counts for the contact sensor.
export function contact(w: MapData, p: Point, r: number) {
  if (!hasBarriers(w) || !Number.isFinite(p.x + p.y + r) || Math.abs(p.x) > 1e8 || Math.abs(p.y) > 1e8)
    return
  const mask = w.terrain?.revealed,
    cell = mask ? fogCell : tile,
    n = w.side / cell,
    set = cells(w)
  let best: { x: number; y: number; depth: number } | undefined
  for (let y = Math.floor((p.y - r - 1e-6) / cell); y <= Math.floor((p.y + r + 1e-6) / cell); y++)
    for (let x = Math.floor((p.x - r - 1e-6) / cell); x <= Math.floor((p.x + r + 1e-6) / cell); x++) {
      if (!solid(x, y, n, set, mask)) continue
      const u = p.x - (x + 0.5) * cell,
        v = p.y - (y + 0.5) * cell
      let nx = Math.sign(u) * Math.max(0, Math.abs(u) - cell / 2),
        ny = Math.sign(v) * Math.max(0, Math.abs(v) - cell / 2)
      const d = Math.hypot(nx, ny)
      if (d > r + 1e-6) continue
      let depth = r - d
      if (d) {
        nx /= d
        ny /= d
      } else {
        depth += cell / 2 - Math.max(Math.abs(u), Math.abs(v))
        if (Math.abs(u) > Math.abs(v)) nx = Math.sign(u)
        else ny = Math.sign(v) || 1
      }
      if (!best || depth > best.depth) best = { x: nx, y: ny, depth }
    }
  return best
}
export function slide(
  w: MapData,
  b: Point & { vx: number; vy: number },
  parts: () => Array<Point & { r: number }>,
) {
  if (!hasBarriers(w)) return
  const { wrap } = geometry(w.side)
  for (let i = 0; i < 8; i++) {
    let hit: ReturnType<typeof contact>
    for (const c of parts()) {
      const h = contact(w, c, c.r)
      if (h && (!hit || h.depth > hit.depth)) hit = h
    }
    if (!hit) break
    const vn = Math.min(0, b.vx * hit.x + b.vy * hit.y)
    b.vx -= hit.x * vn
    b.vy -= hit.y * vn
    if (hit.depth <= 1e-8) break
    b.x = wrap(b.x + hit.x * hit.depth)
    b.y = wrap(b.y + hit.y * hit.depth)
  }
}
export function addWall(w: World, p: Point) {
  const id = tileAt(w, p)
  if (cells(w).has(id)) return true
  const test = { side: w.side, walls: [id] }
  if (
    (w.home && contact(test, w.home, 40)) ||
    (w.operator && contact(test, w.operator, 16)) ||
    w.tanks.some((t) =>
      contact(test, t, (t.l.b.s.kit?.radius ?? 16) * (t.l.b.s.kit?.mounts ? 1.75 : 1)),
    ) ||
    w.ores.some((o) => o.chunks.some((c) => contact(test, c, 10))) ||
    w.loot.some((m) => contact(test, m, 6))
  )
    return false
  w.walls = [...w.walls, id]
  return true
}
