import type { Player, newArena } from './arena'
import { accelerate, type DriverBody } from '../engine/physics'
import { contactHit } from '../engine/combat'
import { geometry } from '../engine/geometry'
import { operatorPrice, secondsLeft } from './economy'
import type { Point, Tank } from '../engine/state'
import { baseSight, coverage, unitSight } from './visibility'

type Arena = ReturnType<typeof newArena>
export type Pilot = Point & {
  angle: number
  hp: number
  phase: 'launch' | 'active' | 'exit'
  ticks: number
}
export const pilotRadius = 24
type Control = Pilot &
  DriverBody & {
    driver: string
    dx: number
    dy: number
    last: number
    pressure: Map<Tank | DriverBody, { last: number; start: number }>
  }
const pilots = new WeakMap<Player, Control>()
// The simulator passes this signal to the owner's units only, never to the shared world.
export function operatorSignal(p: Player): (Point & { vx: number; vy: number }) | null {
  const op = pilots.get(p)
  return op?.phase === 'active' ? op : null
}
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
export function colonySight(a: Arena, p: Player) {
  const base = a.map.bases[a.players.indexOf(p)]
  const sources = [{ x: base.x, y: base.y, r: baseSight }]
  const pilot = position(p)
  if (pilot) sources.push({ x: pilot.x, y: pilot.y, r: equipment(p.tech).range })
  const own = new Set(p.slots.map((s) => s.id))
  for (const t of a.w.tanks) {
    if (own.has(t.species) && t.hp > 0) sources.push({ x: t.x, y: t.y, r: unitSight(t.l.b.s) })
  }
  return sources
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
  if (pilots.has(p) || p.operating) p.freeAt = Date.now() + 60000
  delete p.operating
  pilots.delete(p)
  p.marker = null
}
export function control(
  a: Arena,
  p: Player,
  driver: string,
  m: {
    op: string
    action?: string
    x: number
    y: number
    clear?: boolean
    pay?: boolean
    price?: number
  },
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
      const price = secondsLeft(p.freeAt, now) ? operatorPrice(p.tech) : 0
      if (price && (!m.pay || m.price !== price))
        throw Error('Повторный выпуск · ' + price + ' ◆ или подожди бесплатного старта')
      if (price > p.bank) throw Error('Не хватает материала для выпуска')
      p.bank -= price
      p.operating = true
      delete p.freeAt
      if (price) a.events.push([p.key, 'operator_launch', { price }])
      const hp = operatorHealth(p, now)
      p.operatorHp = hp
      delete p.repairStarted
      delete p.pilotReadyAt
      const { x, y } = a.map.bases[a.players.indexOf(p)]
      pilots.set(p, {
        driver,
        hp,
        phase: 'launch',
        ticks: 180,
        pressure: new Map(),
        vx: 0,
        vy: 0,
        collisionRadius: pilotRadius,
        anchored: true,
        contacts: new Map(),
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
          { dist } = geometry(a.w.side),
          { range, relay } = equipment(p.tech)
        if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n < a.w.side))
          throw Error('За границей карты')
        if (
          dist(m, op) > range &&
          !(relay && coverage(a.w.side, colonySight(a, p))(x, y))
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
// Transport only physical state and applied input. Never serialize the driver session.
export function contactSnapshot(a: Arena) {
  const bodies = [...a.w.tanks, ...a.players.map((p) => pilots.get(p))]
  return bodies.map((body) =>
    body
      ? {
          until: nextHit.get(body),
          pressure:
            'pressure' in body
              ? Array.from(
                  body.pressure,
                  ([other, v]) => [bodies.indexOf(other as Tank | Control), { ...v }] as const,
                )
              : [],
        }
      : null,
  )
}
export function restoreContacts(a: Arena, snapshot: ReturnType<typeof contactSnapshot>) {
  const bodies = [...a.w.tanks, ...a.players.map((p) => pilots.get(p))]
  snapshot.forEach((state, i) => {
    const body = bodies[i]
    if (!state || !body) return
    if (state.until) nextHit.set(body, state.until)
    if ('pressure' in body)
      for (const [j, v] of state.pressure) if (bodies[j]) body.pressure.set(bodies[j]!, { ...v })
  })
}
export function pilotSample(p: Player, time: number) {
  const op = pilots.get(p)
  if (!op) return null
  const { vx, vy, dx, dy } = op
  return {
    ...position(p)!,
    vx,
    vy,
    dx: time - op.last > 0.35 ? 0 : dx,
    dy: time - op.last > 0.35 ? 0 : dy,
    speed: equipment(p.tech).speed,
  }
}
export function replayPilot(p: Player, frame: ReturnType<typeof pilotSample>, time: number) {
  if (!frame) {
    pilots.delete(p)
    return
  }
  const { phase, ticks, dx, dy, speed } = frame
  p.tech = speed === 240 ? ['drive2'] : speed === 190 ? ['drive1'] : []
  const op = pilots.get(p)
  if (op) Object.assign(op, { phase, ticks, dx, dy, last: time })
  else
    pilots.set(p, {
      ...frame,
      last: time,
      driver: 'local',
      pressure: new Map(),
      contacts: new Map(),
      collisionRadius: pilotRadius,
      anchored: false,
    })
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

export function operatorHealth(p: Player, now = Date.now()) {
  if (p.pilotReadyAt) return now >= p.pilotReadyAt ? 100 : 0
  return Math.min(
    100,
    (p.operatorHp ?? 100) + Math.max(0, Math.floor((now - (p.repairStarted ?? now)) / 200)),
  )
}
export function repairSeconds(p: Player) {
  return p.pilotReadyAt ? Math.max(0, Math.ceil((p.pilotReadyAt - Date.now()) / 1000)) : 0
}

export function settlePilot(a: Arena, p: Player, cause: 'meteor' | 'contact' | 'migo') {
  const op = pilots.get(p)
  if (!op) return
  p.operatorHp = Math.max(0, op.hp)
  if (p.operatorHp) return
  const fine = Math.min(operatorPrice(p.tech) * 2, Math.max(0, p.bank - 30))
  p.bank -= fine
  p.pilotReadyAt = Date.now() + 30000
  a.events.push([p.key, 'operator_death', { fine, cause }])
  release(p)
}
// A body can take at most one hit per second, even in a pile-up.
const nextHit = new WeakMap<object, number>()
export function resolveImpacts(a: Arena) {
  const tick = a.w.ticks
  const owners = new Map<DriverBody, Player>()
  for (const p of a.players) {
    const op = pilots.get(p)
    if (op) owners.set(op, p)
  }
  const { dist } = geometry(a.w.side)
  const safe = (q: Point, b: Point) => dist(q, b) <= 64
  const hits = new Map<Tank | Control, Point>()
  for (const [driver, p] of owners) {
    const op = driver as Control
    if (op.hp <= 0) {
      hits.set(op, op)
      continue
    }
    p.operatorHp = op.hp
    const base = a.map.bases[a.players.indexOf(p)]
    for (const [target, history] of op.pressure) if (tick - history.last > 13) op.pressure.delete(target)
    for (const [target, speed] of op.contacts) {
      const b =
        'species' in target
          ? a.w.bases![target.species]
          : a.map.bases[a.players.indexOf(owners.get(target)!)]
      if (safe(op, base) || safe(target, b)) {
        op.pressure.delete(target)
        continue
      }
      const history = op.pressure.get(target) ?? { start: tick, last: tick }
      history.last = tick
      op.pressure.set(target, history)
      if (speed < 80 && tick - history.start + 1 < 42) continue
      hits.set(op, target)
      hits.set(target as Tank | Control, op)
    }
  }
  for (const [body, source] of hits) {
    if ('species' in body && a.w.worldId) {
      contactHit(a.w, body, source)
      continue
    }
    const meteor = body.hp <= 0
    if (!meteor && (nextHit.get(body) ?? 0) > tick) continue
    nextHit.set(body, tick + 60)
    body.hp = Math.max(0, body.hp - 20)
    if ('species' in body) continue
    settlePilot(a, owners.get(body)!, meteor ? 'meteor' : 'contact')
  }
}
