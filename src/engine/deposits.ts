import type { Ore, World, Point } from './state'
import { stream, uniform, type Stream } from './random'
import { geometry } from './geometry'
import { contact, tileAt } from './walls'
import { reachable } from './maps'
import { occupiedLane } from './migo'
import { extent } from './design'
import { center } from './ore'
import { recordLessonEvent } from './adaptive'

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

export const practiceCrystals = () => largeVein(stream(900))({ x: 1100, y: 800 }, Math.PI / 2)

export const renewalDelay = 15 * 60

// Only upgrade real maps on the server, never a replay or a player's fog-of-war
// copy. The first point in a large vein's reserve is its central crystal.
export function upgradeExpeditionVeins(w: World) {
  if (w.renewingVeins || !w.worldId || !w.terrain || !w.deposits) return
  w.renewingVeins = []
  for (const { id, reserve } of w.terrain.veins) {
    const active = w.ores.find((o) => o.id === id)?.chunks ?? []
    if (active.length >= reserve.length) continue
    const large = w.terrain.largeVeins?.includes(id)
    const chunks: Ore['chunks'] = []
    let spore: number | undefined
    for (const p of reserve) {
      if (active.some((c) => c.x === p.x && c.y === p.y)) continue
      const { x, y } = p
      if (!large || p !== reserve[0]) {
        chunks.push({ x, y })
        continue
      }
      const event = w.livingEvents
        ?.slice()
        .reverse()
        .find((e) => e.type === 'drill' && e.ore === id && e.x === x && e.y === y)
      if (event?.spores && Array.isArray(event.loot)) spore = event.loot.at(-1)
      chunks.push({ x, y, core: true, hasSpore: event ? !!event.spores : undefined })
    }
    if (chunks.length) w.renewingVeins.push({ id, chunks, spore, at: w.ticks + renewalDelay })
  }
}

// Old practice saves only recorded the coordinates of mined crystals. Match
// the fixed lesson layout, never infer hidden cores from a surveyed map.
export function upgradePracticeVeins(w: World) {
  if (
    w.renewingVeins ||
    !w.living ||
    w.deposits ||
    w.chart ||
    w.worldId !== 'cradle' ||
    !w.id.startsWith('living-')
  )
    return
  const shape = practiceCrystals()
  const matches = (p: Point) => shape.some((c) => p.x === c.x && p.y === c.y)
  const ore = w.ores.find((o) => o.chunks.some(matches))
  const spent = w.living.spent ?? []
  const chunks = shape.filter((p) => spent.some((c) => c.x === p.x && c.y === p.y))
  if (!ore && !chunks.length) return
  w.living.spent = spent.filter((p) => !matches(p))
  const spore = chunks.some((c) => c.core) ? w.loot.find((m) => m.spores)?.id : undefined
  w.renewingVeins = chunks.length
    ? [{ id: ore?.id ?? w.obj++, chunks, spore, at: w.ticks + renewalDelay }]
    : []
}

// Loose material can stop in the excavated tunnel. Move only pieces that
// would be buried to a free spot on the rim, preserving their IDs and amounts.
function clearTunnelLoot(w: World, chunks: Point[]) {
  const { dist, wrap } = geometry(w.side)
  let moved = false
  next: for (const m of w.loot) {
    if (m.spores || m.lure || !chunks.some((c) => dist(m, c) < 16)) continue
    for (let r = 16; r < w.side / 2; r += 16) {
      for (let i = 0; i < 8; i++) {
        const angle = (((i + m.id) % 8) * Math.PI) / 4
        const p = { x: wrap(m.x + r * Math.cos(angle)), y: wrap(m.y + r * Math.sin(angle)) }
        if (
          contact(w, p, 6) ||
          w.ores.some((o) => o.chunks.some((c) => dist(c, p) < 18)) ||
          w.tanks.some((t) => dist(t, p) < extent(t.l.b.s.kit) + 8) ||
          w.loot.some((q) => q !== m && dist(q, p) < 12)
        )
          continue
        Object.assign(m, p)
        moved = true
        continue next
      }
    }
  }
  // The expedition's stationary material index is keyed by this array.
  if (moved) w.loot = w.loot.slice()
}

export function renewVeins(w: World, drivers: (Point & { collisionRadius?: number })[] = []) {
  const pending = w.renewingVeins
  if (!pending?.length) return
  for (let i = pending.length - 1; i >= 0; i--) {
    const vein = pending[i]
    if (w.ticks < vein.at) continue
    // Keep an escape route for the miner and a return route for a full bag.
    // Retry once a second rather than scanning the whole tunnel every tick.
    vein.at = w.ticks + 60
    vein.blocked = true
    const spores = w.loot.filter((m) => m.spores)
    if (vein.spore != null && spores.some((m) => m.id === vein.spore)) continue
    const { dist } = geometry(w.side)
    if (
      vein.chunks.some(
        (c) =>
          w.tanks.some((t) => dist(t, c) < extent(t.l.b.s.kit) + 32) ||
          drivers.some((d) => dist(d, c) < (d.collisionRadius ?? 24) + 32) ||
          w.living?.mobs.some((m) => dist(m, c) < m.r + 12) ||
          (w.operator && dist(w.operator, c) < 56) ||
          contact(w, c, 10) ||
          spores.some((m) => dist(m, c) < 16),
      )
    )
      continue
    let ore = w.ores.find((o) => o.id === vein.id)
    if (!ore) {
      ore = { id: vein.id, chunks: [] }
      w.ores.push(ore)
    }
    ore.chunks.push(...vein.chunks)
    if (vein.miner !== undefined) {
      const miner = w.tanks.find((t) => t.id === vein.miner)
      if (miner) recordLessonEvent(w, miner, 'regrown', 1, center(ore, w.side))
    }
    clearTunnelLoot(w, vein.chunks)
    pending.splice(i, 1)
    if (w.terrain) w.terrain.revision++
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
