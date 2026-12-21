import { commands, create, forwardInput } from '../brain/net'
import { huntRadius, migoModels, sightRange, turretField } from '../brain/migoModels'
import weights from '../brain/migo-v1.json'
import type { Mob, Nest } from './migo'
import { angle, type Point, type World } from './state'
import { geometry } from './geometry'
import { visible } from './walls'

// Shared read-only feed-forward policies. Only the held motor commands belong
// to the world, so a save or a replay can start between two network ticks.
const brains = {
  turret: create(migoModels.turret, { seed: 0 }, weights.turret),
  hunter: create(migoModels.hunter, { seed: 0 }, weights.hunter),
  repairer: create(migoModels.repairer, { seed: 0 }, weights.repairer),
  scout: create(migoModels.scout, { seed: 0 }, weights.scout),
}
export type Target = Point & { hp?: number; vx?: number; vy?: number }
export type Motor = { tick: number; x: number; y: number; turn: number; act: boolean }

function scan(w: World, m: Mob, drivers: Target[]) {
  const { delta } = geometry(w.side)
  const turret = m.kind === 'turret'
  const range = m.kind === 'scout' ? 230 : sightRange
  let nearest = m.limbs.some((l) => l.kind === 'sense' && l.hp) ? range : 145
  let target: { x: number; y: number; distance: number; bearing: number; speed: number } | undefined
  function see(t: Target) {
    if ((t.hp ?? 1) <= 0) return
    const dx = delta(t.x - m.x),
      dy = delta(t.y - m.y)
    if (dx * dx + dy * dy > nearest * nearest) return
    const bearing = angle(Math.atan2(dy, dx) - m.angle)
    if ((turret && Math.abs(bearing) > turretField) || !visible(w, m, t)) return
    nearest = Math.hypot(dx, dy)
    const x = dx / (nearest || 1),
      y = dy / (nearest || 1)
    const transverse = x * (t.vy ?? 0) - y * (t.vx ?? 0)
    target = {
      x,
      y,
      distance: nearest / sightRange,
      bearing: Math.sin(bearing) / Math.sin(turretField),
      speed: Math.max(-1, Math.min(1, transverse / 150)),
    }
  }
  for (const t of w.tanks) see(t)
  for (const t of drivers) see(t)
  if (!drivers.length && w.operator) see(w.operator)
  return target
}

export function decideMigo(
  w: World,
  m: Mob,
  nest: Nest,
  goal: Point,
  drivers: Target[],
  tick: number,
): Motor {
  const repair = m.kind === 'repairer'
  const t = repair ? undefined : scan(w, m, drivers)
  let inputs: number[]
  if (m.kind === 'turret') {
    inputs = t ? [1, t.bearing, t.speed] : [0, 0, 0]
  } else if (m.kind === 'scout') {
    // The squad supplies a moving waypoint, not a velocity or a firing order.
    const { delta } = geometry(w.side)
    const dx = delta(goal.x - m.x),
      dy = delta(goal.y - m.y)
    const d = Math.hypot(dx, dy) || 1
    const facing = t ? Math.atan2(t.y, t.x) : Math.atan2(dy, dx)
    inputs = [dx / d, dy / d, Number(!!t), angle(facing - m.angle) / Math.PI]
  } else {
    const p = repair ? goal : nest
    const dx = p.x - m.x,
      dy = p.y - m.y,
      d = Math.hypot(dx, dy)
    inputs = [d / (repair ? sightRange : huntRadius), d ? dx / d : 1, d ? dy / d : 0]
    if (!repair) inputs.push(Number(!!t), t?.distance ?? 0, t?.x ?? 0, t?.y ?? 0)
  }
  const b = brains[m.kind]
  const a = commands(b, forwardInput(b, inputs))
  return { tick, x: a[0], y: a[1], turn: a[2], act: repair ? !!a[13] : !!t && !!a[3] }
}
