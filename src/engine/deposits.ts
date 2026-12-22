import type { Ore, World, Point } from './state'
import { stream, uniform, type Stream } from './random'
import { geometry } from './geometry'
import { contact, tileAt } from './walls'
import { reachable } from './maps'
import { occupiedLane } from './migo'
import { extent } from './design'

// Grow out from a single crystal. Each candidate touches its parent, but
// never sits on top of a neighbour. The envelope gives the vein a curved,
// tapering silhouette while keeping several layers around the core.
export function largeVein(rng: Stream) {
  const rand = () => uniform(rng)
  const half = 135 + 30 * rand()
  const thickness = 78 + 17 * rand()
  const bend = (rand() - 0.5) * 70
  const phase = rand() * Math.PI * 2
  const chunks: Ore['chunks'] = [{ x: 0, y: 0, core: true }]
  for (const p of chunks) {
    const start = rand() * Math.PI * 2
    for (let j = 0; j < 20; j++) {
      const a = start + j * 2.4
      const d = 14.6 + 2.8 * rand()
      const x = p.x + Math.cos(a) * d
      const y = p.y + Math.sin(a) * d
      const t = x / half
      if (Math.abs(t) >= 1) continue
      const spine = bend * Math.sin(t * 3)
      const depth = thickness * Math.sqrt(1 - t * t) * (1 + 0.18 * Math.sin(phase + 8 * t))
      if (Math.abs(y - spine) > depth) continue
      if (chunks.every((c) => (x - c.x) ** 2 + (y - c.y) ** 2 >= 14 ** 2)) chunks.push({ x, y })
    }
  }
  return (center: Point, angle: number) => {
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    return chunks.map((p) => ({
      ...p,
      x: center.x + p.x * cos - p.y * sin,
      y: center.y + p.x * sin + p.y * cos,
    }))
  }
}

// On live maps this also runs once when opening a pre-upgrade checkpoint.
// Never re-seed excavated deposits, rewrite old episodes or advance the gameplay RNG.
export function addLargeVeins(w: World) {
  const terrain = w.terrain,
    living = w.living
  if (!w.worldId || !terrain || !living || terrain.largeVeins || w.side < 3072) return
  const ids: number[] = []
  terrain.largeVeins = ids
  const { dist } = geometry(w.side)
  const rng = stream((w.mapRecipe?.seed ?? w.seed) ^ 0x5645494e)
  const rand = () => uniform(rng)
  const regions = terrain.regions.filter((z) => z.kind === 1).sort((a, b) => b.r - a.r)
  if (!regions.length) return
  const routes = new Set(terrain.routes)
  const reserved = terrain.veins.flatMap((v) => v.reserve)
  const active = w.ores.flatMap((v) => v.chunks)
  const centers: Point[] = []
  const shapes = [largeVein(rng), largeVein(rng)]
  // Prefer mineral biomes, then try open ground on crowded maps.
  for (let attempt = 0; attempt < 800 && ids.length < shapes.length; attempt++) {
    const region = regions[attempt % (attempt < 48 ? Math.min(regions.length, 2) : regions.length)]
    const a = rand() * Math.PI * 2
    const radius = (0.25 + rand() * 0.95) * region.r
    const p =
      attempt < 180
        ? { x: region.x + Math.cos(a) * radius, y: region.y + Math.sin(a) * radius }
        : { x: 220 + rand() * (w.side - 440), y: 220 + rand() * (w.side - 440) }
    if (
      Math.min(p.x, p.y, w.side - p.x, w.side - p.y) < 220 ||
      terrain.bases.some((b) => dist(p, b) < 700) ||
      centers.some((b) => dist(p, b) < 850) ||
      contact(w, p, 90) ||
      routes.has(tileAt(w, p))
    )
      continue
    const angle = rand() * Math.PI
    const chunks = shapes[ids.length](p, angle)
    const nearby = (q: Point) => dist(q, p) < 260
    const ore = reserved.filter(nearby)
    const loot = w.loot.filter(nearby)
    if (
      chunks.some(
        (c) =>
          contact(w, c, 44) ||
          routes.has(tileAt(w, c)) ||
          ore.some((v) => dist(v, c) < 65) ||
          loot.some((m) => dist(m, c) < 22) ||
          w.tanks.some((t) => dist(t, c) < extent(t.l.b.s.kit) + 20) ||
          living.meteors.some((m) => m.chunks.some((v) => dist(v, c) < 44)) ||
          living.mobs.some((m) => dist(m, c) < m.r + 56) ||
          occupiedLane(w, living, c),
      )
    )
      continue
    const canReach = reachable(w, terrain.bases[0], 16, [...active, ...chunks])
    const approach = (d: number) => ({ x: p.x - Math.sin(angle) * d, y: p.y + Math.cos(angle) * d })
    if (!terrain.bases.every(canReach) || !canReach(approach(160)) || !canReach(approach(-160))) continue
    const id = w.obj++
    w.ores.push({ id, chunks })
    terrain.veins.push({ id, kind: 1, reserve: chunks.map(({ x, y }) => ({ x, y })) })
    living.oreCap += chunks.length
    active.push(...chunks)
    ids.push(id)
    centers.push(p)
  }
}
