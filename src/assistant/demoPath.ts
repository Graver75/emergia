import type { Point } from '../engine/state'
import { contact, tile } from '../engine/walls'

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const along = (a: Point, b: Point, f: number) => ({
  x: a.x + (b.x - a.x) * f,
  y: a.y + (b.y - a.y) * f,
})

// The preview shows one copy of the arena. Never send the player through its edge.
// Search only when the direct path is blocked, then remove redundant grid corners.
export function demoPathfinder(scene: { side: number; walls: number[]; radius: number }, ore: Point[]) {
  const { side, radius } = scene
  const gap = radius + 10
  function free(p: Point) {
    if (p.x < radius || p.x > side - radius || p.y < radius || p.y > side - radius) return false
    if (contact(scene, p, radius + 0.15)) return false
    for (const q of ore)
      if (Math.abs(q.x - p.x) < gap && (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < gap ** 2 - 1e-6)
        return false
    return true
  }
  function clear(a: Point, b: Point) {
    const n = Math.ceil(distance(a, b) / 3)
    for (let i = 1; i < n; i++) if (!free(along(a, b, i / n))) return false
    return true
  }
  // Goals are acceptable contact positions, ordered by preference.
  return (from: Point, candidates: Point[]): Point[] | undefined => {
    const goals = candidates.filter(free)
    if (!goals.length) return
    for (const p of goals) if (clear(from, p)) return [from, p]
    const step = tile / 2,
      n = Math.floor(side / step)
    if (n > 200) return
    const point = (k: number) => ({ x: (k % n) * step, y: Math.floor(k / n) * step })
    const parent = new Int32Array(n * n).fill(-1)
    const queue: number[] = []
    function visit(k: number, prev: number, p: Point) {
      if (parent[k] !== -1) return
      const q = point(k)
      if (!free(q)) {
        parent[k] = -2
        return
      }
      if (!clear(p, q)) return
      parent[k] = prev
      queue.push(k)
    }
    const base = Math.floor(from.x / step) + Math.floor(from.y / step) * n
    for (const d of [0, 1, n, n + 1]) visit(base + d, -3, from)
    // Bucket goals by the nearby grid points, even for long, solid veins.
    const ends = new Map<number, Point[]>()
    for (const g of goals) {
      const k = Math.round(g.x / step) + Math.round(g.y / step) * n
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const key = k + j * n + i
          if (!ends.has(key)) ends.set(key, [])
          ends.get(key)!.push(g)
        }
    }
    for (let head = 0; head < queue.length; head++) {
      const k = queue[head],
        p = point(k)
      const goal = ends.get(k)?.find((g) => clear(p, g))
      if (goal) {
        const chain = [goal]
        for (let i = k; i >= 0; i = parent[i]) chain.push(point(i))
        const result = [from]
        for (let i = chain.length - 1; i > 0; i--) {
          if (!clear(result[result.length - 1], chain[i - 1])) result.push(chain[i])
        }
        return [...result, goal]
      }
      for (const d of [1, -1, n, -n, n + 1, n - 1, 1 - n, -1 - n]) {
        if (Math.abs(((k + d) % n) - (k % n)) <= 1) visit(k + d, k, p)
      }
    }
  }
}
