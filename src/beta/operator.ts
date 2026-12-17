import type { Player, newArena } from './arena'
import { contact } from '../engine/walls'
import type { Point } from '../engine/state'

type Arena = ReturnType<typeof newArena>
export type Pilot = Point & { angle: number }
type Control = Pilot & { driver: string; dx: number; dy: number; last: number }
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
  if (op) return { x: op.x, y: op.y, angle: op.angle }
}
export function release(p: Player, driver?: string) {
  if (driver !== undefined && pilots.get(p)?.driver !== driver) return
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
      const { x, y } = a.map.bases[a.players.indexOf(p)]
      pilots.set(p, { driver, x, y, angle: -Math.PI / 2, dx: 0, dy: 0, last: a.w.time })
      p.marker = null
    }
  } else {
    if (!op) throw Error('Сначала выпусти Оператора с базы')
    if (m.op === 'marker') {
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
    } else if (m.action === 'exit') release(p)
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
  if (!p.slots.length || w.time - op.last > 5) return release(p)
  if (w.time - op.last > 0.35 || (!op.dx && !op.dy)) return
  const step = equipment(p.tech).speed / 60
  op.angle = Math.atan2(op.dy, op.dx)
  for (const axis of ['x', 'y'] as const) {
    const next = Math.max(16, Math.min(w.side - 16, op[axis] + step * (axis === 'x' ? op.dx : op.dy)))
    if (!contact(w, { x: op.x, y: op.y, [axis]: next }, 16)) op[axis] = next
  }
}
