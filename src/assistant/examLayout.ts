import { random } from '../brain/net'
import { extent } from '../engine/design'
import { geometry } from '../engine/geometry'
import { reachable } from '../engine/maps'
import { contact, visible } from '../engine/walls'
import type { Point, World } from '../engine/state'

// Only this error is eligible for a replacement map. Invalid lessons and
// missing research must still surface as errors, even during batch exams.
export class NoExamStart extends Error {}

function checkpoints(w: World) {
  const points = (w.objectives?.checks ?? []).flatMap((step) =>
    step.kind === 'via' || step.kind === 'beacon'
      ? [{ x: step.x + w.side / 2, y: step.y + w.side / 2, r: step.radius }]
      : [],
  )
  const a = w.adaptive
  if (a)
    for (const rule of a.config.rules) {
      if (rule.metric !== 'toPoint' || !['<', '<='].includes(rule.op)) continue
      let x = rule.x ?? 0,
        y = rule.y ?? 0
      for (let i = 0; i < a.turn; i++) [x, y] = [-y, x]
      points.push({ x: x + w.side / 2, y: y + w.side / 2, r: rule.value })
    }
  return points
}

// Distances on the periodic map are invariant under all rotations, mirrors,
// translations and reorderings of like objects. A collision of two signatures
// conservatively discards a candidate, never counts it as a new challenge.
export function examGeometry(w: World) {
  const { dist } = geometry(w.side)
  const walls = w.walls.map((cell) => ({
    x: ((cell * 32) % w.side) + 16,
    y: Math.floor((cell * 32) / w.side) * 32 + 16,
  }))
  const anchors: Point[] = [
    ...walls,
    ...w.ground,
    ...w.loot,
    ...w.ores.flatMap((o) => o.chunks),
    ...checkpoints(w),
  ]
  if (w.home) anchors.push(w.home)
  if (w.marker.active) anchors.push(w.marker)
  if (w.operator) anchors.push(w.operator)
  const distances = w.tanks.flatMap((t, i) =>
    [...anchors, ...w.tanks.slice(0, i)].map((p) => Math.round(dist(t, p) * 1000)),
  )
  return distances.sort((a, b) => a - b).join('/')
}

// Starting conditions are sampled before removing a crew member. The exact
// same random draws and validity checks apply to both sides of each pair.
export function varyExamStart(w: World, seed: number) {
  const original = examGeometry(w)
  if (!original) throw new NoExamStart('На пустой карте нет независимых расстановок')
  const rng = { seed: seed ^ 0x74657374 }
  const { dist } = geometry(w.side)
  const waypoints = checkpoints(w)
  const resources = [...w.loot, ...w.ores.flatMap((o) => o.chunks)]
  const radii = w.tanks.map((t) => extent(t.l.b.s.kit))
  const paths = w.tanks.map((t, i) => (w.walls.length ? reachable(w, t, radii[i]) : undefined))
  const valid = (p: Point, i: number, starts: Point[]) => {
    const t = w.tanks[i],
      r = radii[i]
    if (p.x < r || p.y < r || p.x >= w.side - r || p.y >= w.side - r) return false
    if (contact(w, p, r) || (paths[i] && !paths[i]!(p))) return false
    if (starts.some((q, j) => j < i && dist(p, q) < r + radii[j] + 2)) return false
    if (resources.some((q) => dist(p, q) < r + 10)) return false
    if (w.operator && dist(p, w.operator) < r + 18) return false
    // Do not turn a detour into a straight line or an arrival into a free pass.
    for (const q of [w.home, w.marker.active ? w.marker : null]) {
      if (q && (dist(p, q) <= 40 || (!visible(w, t, q) && visible(w, p, q)))) return false
    }
    return !waypoints.some((q) => dist(t, q) > q.r && dist(p, q) <= q.r)
  }
  const positions = w.tanks.map(({ x, y }) => ({ x, y }))
  for (let attempt = 0; attempt < 16; attempt++) {
    const starts = positions.map(({ x, y }) => {
      const a = random(rng) * 2 * Math.PI
      const d = 14 + random(rng) * 31
      return { x: x + Math.round(d * Math.cos(a)), y: y + Math.round(d * Math.sin(a)) }
    })
    if (!starts.every(valid)) continue
    w.tanks.forEach((t, i) => Object.assign(t, starts[i]))
    if (examGeometry(w) !== original) {
      if (w.crewState)
        w.tanks.forEach((t, i) => Object.assign(w.crewState!.members[t.species].start, starts[i]))
      if (w.escort) {
        const c = w.escort.config
        c.speed = Math.max(20, Math.min(120, Math.round(c.speed * (0.85 + random(rng) * 0.3))))
      }
      return
    }
    w.tanks.forEach((t, i) => Object.assign(t, positions[i]))
  }
  throw new NoExamStart('Нет свободного старта с доступным маршрутом')
}
