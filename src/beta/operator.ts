import type { Player, newArena } from './arena'
import { accelerate, type DriverBody } from '../engine/physics'
import type { Point } from '../engine/state'

type Arena = ReturnType<typeof newArena>
export type Pilot = Point & {
  angle: number
  hp: number
  phase: 'launch' | 'active' | 'exit'
  ticks: number
}
export const pilotRadius = 24
type Control = Pilot &
  DriverBody & { driver: string; dx: number; dy: number; last: number; nextImpact: number }
const pilots = new WeakMap<Player, Control>()
export function equipment(tech: string[]) {
  return {
    range: tech.includes('optics2') ? 1152 : tech.includes('optics1') ? 800 : 560,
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
        vx: 0,
        vy: 0,
        collisionRadius: pilotRadius,
        anchored: true,
        contacts: new Set(),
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
export function advance(a: Arena, p: Player): DriverBody | undefined {
  const op = pilots.get(p)
  if (!op) {
    if (p.marker) p.marker = null
    return
  }
  const w = a.w
  if (!p.slots.length) {
    release(p)
    return
  }
  if (w.time - op.last > 5 && op.phase !== 'exit') release(p, op.driver)
  if (op.phase !== 'active') {
    if (--op.ticks === 0) {
      if (op.phase === 'exit') {
        release(p)
        return
      }
      op.phase = 'active'
    }
    op.vx = op.vy = 0
    op.anchored = true
    return op
  }
  op.anchored = false
  if (w.time - op.last > 0.35) op.dx = op.dy = 0
  const { speed } = equipment(p.tech)
  accelerate(op, op.dx, op.dy, speed * 2.7, speed)
  if (op.dx || op.dy) op.angle = Math.atan2(op.dy, op.dx)
  return op
}

export function repairSeconds(p: Player) {
  return p.pilotReadyAt ? Math.max(0, Math.ceil((p.pilotReadyAt - Date.now()) / 1000)) : 0
}

export function resolveImpacts(a: Arena) {
  const hits: Player[] = []
  for (const [index, p] of a.players.entries()) {
    const op = pilots.get(p)
    if (!op || op.nextImpact > a.w.ticks) continue
    const base = a.map.bases[index]
    if (Math.hypot(base.x - op.x, base.y - op.y) <= 64) continue
    if ([...op.contacts].some((id) => !p.slots.some((s) => s.id === id))) hits.push(p)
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
