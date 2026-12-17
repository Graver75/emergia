import type { Player, newArena } from './arena'
import { contact } from '../engine/walls'
import type { Point } from '../engine/state'

type Arena = ReturnType<typeof newArena>
export type Pilot = Point & {
  angle: number
  hp: number
  phase: 'launch' | 'active' | 'exit'
  ticks: number
}
type Control = Pilot & { driver: string; dx: number; dy: number; last: number; nextImpact: number }
const pilots = new WeakMap<Player, Control>()
export function equipment(tech: string[]) {
  return {
    range: tech.includes('optics2') ? 576 : tech.includes('optics1') ? 400 : 280,
    speed: tech.includes('drive2') ? 240 : tech.includes('drive1') ? 190 : 150,
    relay: tech.includes('relay'),
  }
}
export function position(p: Player): Pilot | undefined {
  const op = pilots.get(p)
  if (op) return { x: op.x, y: op.y, angle: op.angle, hp: op.hp, phase: op.phase, ticks: op.ticks }
}
export function release(p: Player, driver?: string) {
  if (driver !== undefined) {
    const op = pilots.get(p)
    if (!op || op.driver !== driver) return
    if (op.phase !== 'exit') {
      op.phase = 'exit'
      op.ticks = 300
      op.dx = op.dy = 0
      p.marker = null
    }
    return
  }
  if (p.operatorHp !== undefined && !p.repairStarted) p.repairStarted = Date.now()
  pilots.delete(p)
  p.marker = null
}
export function control(
  a: Arena,
  p: Player,
  driver: string,
  m: { op: string; action?: string; x: number; y: number; clear?: boolean },
) {
  const op = pilots.get(p)
  if (!p.slots.length || !p.tech.includes('operator'))
    throw Error('Изучи Оператора и отправь рой на карту')
  if (op && op.driver !== driver) throw Error('Оператор уже на другом устройстве')
  if (m.op === 'operator' && m.action === 'launch') {
    if (!op) {
      const remaining = repairSeconds(p)
      if (remaining) throw Error('Оператор восстанавливается · ' + remaining + ' с')
      const now = Date.now()
      const hp = p.pilotReadyAt
        ? 100
        : Math.min(
            100,
            (p.operatorHp ?? 100) + Math.max(0, Math.floor((now - (p.repairStarted ?? now)) / 200)),
          )
      p.operatorHp = hp
      delete p.repairStarted
      delete p.pilotReadyAt
      const { x, y } = a.map.bases[a.players.indexOf(p)]
      pilots.set(p, {
        driver,
        hp,
        phase: 'launch',
        ticks: 180,
        nextImpact: 0,
        x,
        y,
        angle: -Math.PI / 2,
        dx: 0,
        dy: 0,
        last: a.w.time,
      })
      p.marker = null
    }
  } else {
    if (!op) throw Error('Сначала выпусти Оператора с базы')
    if (m.action === 'move' && m.op === 'operator' && op.phase !== 'active') {
      op.last = a.w.time
      return
    }
    if (m.op === 'operator' && m.action === 'cancel' && op.phase === 'exit') {
      op.phase = 'active'
      op.ticks = 0
      op.last = a.w.time
    } else if (op.phase !== 'active') throw Error('Дождись завершения манёвра')
    else if (m.op === 'marker') {
      if (!p.tech.includes('marker')) throw Error('Изучи Маяк')
      if (m.clear) p.marker = null
      else {
        const { x, y } = m,
          { range, relay } = equipment(p.tech)
        if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n < a.w.side))
          throw Error('За границей карты')
        if (
          Math.hypot(x - op.x, y - op.y) > range &&
          !(
            relay &&
            a.w.tanks.some((t) => {
              if (!p.slots.some((s) => s.id === t.species)) return false
              const spec = a.w.groups[t.species].b.s
              return (
                spec.inputs.includes('ring') && Math.hypot(x - t.x, y - t.y) <= (spec.kit?.ring ?? 64)
              )
            })
          )
        )
          throw Error('Ставь метку в зоне видимости')
        p.marker = { x, y }
      }
    } else if (m.action === 'exit') release(p, driver)
    else if (m.action === 'move') {
      if (![m.x, m.y].every((n) => Number.isFinite(n) && Math.abs(n) <= 1))
        throw Error('Некорректное направление')
      const n = Math.max(1, Math.hypot(m.x, m.y))
      op.dx = m.x / n
      op.dy = m.y / n
      op.last = a.w.time
      return
    } else throw Error('Неизвестная команда')
  }
  return { pilot: position(p) ?? null, marker: p.marker }
}
export function advance(a: Arena, p: Player) {
  const op = pilots.get(p)
  if (!op) {
    if (p.marker) p.marker = null
    return
  }
  const w = a.w
  if (!p.slots.length) return release(p)
  if (w.time - op.last > 5 && op.phase !== 'exit') release(p, op.driver)
  if (op.phase !== 'active') {
    if (--op.ticks === 0) {
      if (op.phase === 'exit') return release(p)
      op.phase = 'active'
    }
    return
  }
  if (w.time - op.last > 0.35 || (!op.dx && !op.dy)) return
  const step = equipment(p.tech).speed / 60
  const angle = Math.atan2(op.dy, op.dx)
  if (clearHull(a, { ...op, angle })) op.angle = angle
  for (const axis of ['x', 'y'] as const) {
    const next = Math.max(19, Math.min(w.side - 19, op[axis] + step * (axis === 'x' ? op.dx : op.dy)))
    if (clearHull(a, { ...op, [axis]: next })) op[axis] = next
  }
}

export function repairSeconds(p: Player) {
  return p.pilotReadyAt ? Math.max(0, Math.ceil((p.pilotReadyAt - Date.now()) / 1000)) : 0
}

// Two overlapping discs approximate the tapered chassis.
function hull(op: Pilot) {
  const dx = Math.cos(op.angle) * 7,
    dy = Math.sin(op.angle) * 7
  return [
    { x: op.x - dx, y: op.y - dy },
    { x: op.x + dx, y: op.y + dy },
  ]
}
function clearHull(a: Arena, op: Pilot) {
  return hull(op).every((q) => !contact(a.w, q, 12))
}
export function resolveImpacts(a: Arena) {
  const hits: Player[] = []
  for (const [index, p] of a.players.entries()) {
    const op = pilots.get(p)
    if (!op || op.nextImpact > a.w.ticks) continue
    const base = a.map.bases[index]
    if (Math.hypot(base.x - op.x, base.y - op.y) <= 64) continue
    const body = hull(op)
    const overlaps = (q: Point, r: number) =>
      body.some((b) => Math.hypot(q.x - b.x, q.y - b.y) < 12 + r)
    const ram = a.w.tanks.some(
      (t) => !p.slots.some((s) => s.id === t.species) && overlaps(t, t.l.b.s.kit?.radius ?? 16),
    )
    if (
      ram ||
      a.players.some((other) => {
        const tank = pilots.get(other)
        return tank && other !== p && hull(tank).some((part) => overlaps(part, 12))
      })
    )
      hits.push(p)
  }
  // Resolve simultaneously, including a mutual knockout.
  for (const p of hits) {
    const op = pilots.get(p)!
    op.nextImpact = a.w.ticks + 60
    p.operatorHp = op.hp = Math.max(0, op.hp - 20)
    if (!op.hp) {
      p.pilotReadyAt = Date.now() + 30000
      release(p)
    }
  }
}
