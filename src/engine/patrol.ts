import { random } from '../brain/net'
import { geometry } from './geometry'
import { contact } from './walls'
import type { Point, World } from './state'

// The first 96 units behind the lead waypoint hold two trailing slots.
// Keeping the previous leg prevents followers from cutting through a corner.
type Leg = Point & { dx: number; dy: number; length: number }
export type Patrol = {
  nest: number
  seed: number
  next: number
  travelled: number
  leg?: Leg
  previous?: Leg
}
const spacing = 48
export function initPatrols(w: World) {
  const s = w.living
  if (w.worldId !== 'frontier' || !s || s.chase || s.patrols) return
  s.rulesVersion = 2
  s.patrols = s.nests.map((n) => ({
    nest: n.id,
    seed: (w.mapRecipe?.seed ?? w.seed) ^ Math.imul(n.id, 0x259c34ab),
    next: 0,
    travelled: 0,
  }))
}

function along(w: World, leg: Leg, d: number) {
  const { wrap } = geometry(w.side)
  return { x: wrap(leg.x + d * leg.dx), y: wrap(leg.y + d * leg.dy) }
}

export function patrolTarget(w: World, q: Patrol, slot: number) {
  const d = q.travelled - slot * spacing
  return d < 0 && q.previous ? along(w, q.previous, q.previous.length + d) : along(w, q.leg!, d)
}

function distance(w: World, leg: Leg, p: Point) {
  const { delta } = geometry(w.side)
  const x = delta(p.x - leg.x),
    y = delta(p.y - leg.y)
  const d = Math.max(0, Math.min(leg.length, x * leg.dx + y * leg.dy))
  return Math.hypot(x - d * leg.dx, y - d * leg.dy)
}

// Do not drop a new vein across an occupied lane between warning and impact.
export function patrolLane(w: World, q: Patrol, p: Point) {
  return (
    (q.leg && distance(w, q.leg, p) < 40) ||
    (q.previous && q.travelled < 2 * spacing && distance(w, q.previous, p) < 40)
  )
}

function route(w: World, q: Patrol, from: Point, last?: Leg): Leg | undefined {
  const bases = w.terrain?.bases ?? (w.home ? [w.home] : (w.bases ?? []).filter(Boolean))
  const heading = last ? Math.atan2(last.dy, last.dx) : random(q) * Math.PI * 2
  // Probe short straight corridors, preferring to move on rather than retrace.
  // Distances are short enough to use the nearest image on the torus.
  const length = Math.min(w.side * 0.3, 500 + random(q) * 460)
  let best: Leg | undefined
  for (let i = 0; i < 20; i++) {
    const angle = heading + (random(q) - 0.5) * (last ? 3.6 : 2 * Math.PI)
    const leg: Leg = { x: from.x, y: from.y, dx: Math.cos(angle), dy: Math.sin(angle), length: 0 }
    // A 32-unit clearance at intervals of 20 leaves >=22 for the hull
    // and tracking error. Never plan through a base or a pending deposit.
    for (let d = 20; d <= length; d += 20) {
      const p = along(w, leg, d)
      if (contact(w, p, 32)) break
      leg.length = d
    }
    if (leg.length < 140 || (best && leg.length <= best.length)) continue
    const safe = Math.min(440, w.side * 0.22)
    if (bases.some((b) => distance(w, leg, b) < safe)) continue
    const blocked = (p: Point) => distance(w, leg, p) < 40
    if (
      w.ores.some((o) => o.chunks.some(blocked)) ||
      w.living!.meteors.some((m) => m.chunks.some(blocked))
    )
      continue
    best = leg
    if (best.length > length * 0.8) break
  }
  return best
}

export function beginPatrol(w: World, q: Patrol, nest: Point) {
  q.leg = route(w, q, nest)
  if (!q.leg) {
    q.next = w.ticks + 600
    return 0
  }
  q.previous = undefined
  q.travelled = 2 * spacing
  return 1 + Math.floor(random(q) * 3)
}

export function advancePatrol(w: World, q: Patrol) {
  const leg = q.leg!
  q.travelled += 48 / 60
  if (q.travelled < leg.length) return
  q.travelled -= leg.length
  q.previous = leg
  const end = along(w, leg, leg.length)
  q.leg = route(w, q, end, leg)
  if (!q.leg) {
    // At a dead end the rear member leads out along the clear corridor.
    // Reflect all three slots, including empty ones, without moving a body.
    q.leg = { ...end, dx: -leg.dx, dy: -leg.dy, length: leg.length }
    q.travelled += 2 * spacing
    for (const m of w.living!.mobs) {
      if (m.kind !== 'scout' || m.nest !== q.nest) continue
      m.patrolSlot = 2 - m.patrolSlot!
    }
  }
}
