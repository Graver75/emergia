import type { World, Point } from './state'
import { geometry } from './geometry'
export const tile = 32
type MapData = Pick<World, 'side' | 'walls'>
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
export function tileAt(w: MapData, q: Point) {
  return key(Math.floor(q.x / tile), Math.floor(q.y / tile), w.side / tile)
}
// Cross grid boundaries in travel order, including across world seams.
export function ray(w: MapData, p: Point, dx: number, dy: number, range: number) {
  if (!w.walls.length || !Number.isFinite(dx + dy + range)) return Infinity
  const set = cells(w),
    n = w.side / tile
  let x = Math.floor(p.x / tile),
    y = Math.floor(p.y / tile)
  if (set.has(key(x, y, n))) return 0
  const sx = Math.sign(dx),
    sy = Math.sign(dy)
  const stepX = tile / Math.abs(dx),
    stepY = tile / Math.abs(dy)
  let tx = dx ? ((x + Number(dx > 0)) * tile - p.x) / dx : Infinity
  let ty = dy ? ((y + Number(dy > 0)) * tile - p.y) / dy : Infinity
  while (Math.min(tx, ty) <= range) {
    const d = Math.min(tx, ty)
    if (Math.abs(tx - ty) < 1e-9 && (set.has(key(x + sx, y, n)) || set.has(key(x, y + sy, n)))) return d
    if (tx <= d + 1e-9) {
      x += sx
      tx += stepX
    }
    if (ty <= d + 1e-9) {
      y += sy
      ty += stepY
    }
    if (set.has(key(x, y, n))) return d
  }
  return Infinity
}
export function visible(w: MapData, p: Point, q: Point) {
  if (!w.walls.length) return true
  const { delta } = geometry(w.side)
  return ray(w, p, delta(q.x - p.x), delta(q.y - p.y), 1) === Infinity
}
// Deepest overlap with a solid cell. Tangency also counts for the contact sensor.
export function contact(w: MapData, p: Point, r: number) {
  if (!w.walls.length || !Number.isFinite(p.x + p.y + r) || Math.abs(p.x) > 1e8 || Math.abs(p.y) > 1e8)
    return
  const n = w.side / tile,
    set = cells(w)
  let best: { x: number; y: number; depth: number } | undefined
  for (let y = Math.floor((p.y - r - 1e-6) / tile); y <= Math.floor((p.y + r + 1e-6) / tile); y++)
    for (let x = Math.floor((p.x - r - 1e-6) / tile); x <= Math.floor((p.x + r + 1e-6) / tile); x++) {
      if (!set.has(key(x, y, n))) continue
      const u = p.x - (x + 0.5) * tile,
        v = p.y - (y + 0.5) * tile
      let nx = Math.sign(u) * Math.max(0, Math.abs(u) - tile / 2),
        ny = Math.sign(v) * Math.max(0, Math.abs(v) - tile / 2)
      const d = Math.hypot(nx, ny)
      if (d > r + 1e-6) continue
      let depth = r - d
      if (d) {
        nx /= d
        ny /= d
      } else {
        depth += tile / 2 - Math.max(Math.abs(u), Math.abs(v))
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
  if (!w.walls.length) return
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
