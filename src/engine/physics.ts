import { boostDuration, boostCooldown, boosting } from './boost'
import { fogCell } from '../beta/visibility'
import { boostEvent, transferEvent } from '../analysis/telemetry'
import { hasBarriers, contact, slide, ray, visible } from './walls'
import type { Net } from '../brain/net'
import { Grid, contactPairs } from './spatial'
import { geometry } from './geometry'
import { objectiveEvent } from './objectives'
import { deliverCargo, dropCargo, packCargo, spend, tracing } from './provenance'
import { guardProgress, recordLessonEvent } from './adaptive'
import { escortDelivery, escortMotion, escortReward, escortTarget } from './escort'
import { collectSuccess } from '../training/demo'
import { pointTarget } from './senses'
import { capacity, recharge, modules, stats, extent } from './design'
import { value, protectedTank } from './rules'
import { damage } from './state'
import { uniform, below } from './random'
import { grow } from './ore'
import { accepts, healFromBag, load, recordCargo, recordLiving, unloadSpores } from './cargo'
import { armoredLoss, atBase, contactHit } from './combat'
import { damageMigo, migoHit } from './migo'
import { worldRules } from '../beta/worlds'
import {
  hull,
  type Point,
  type World,
  type Tank,
  type Ore,
  type Projectile,
  clamp,
  tau,
  point,
  spawn,
  sporeSpeed,
  dt,
  turn,
  reward,
  angle,
} from './state'
type Rates = Record<string, number>
const offset = (w: World, q: Point, a: number, d: number) => {
  const { wrap } = geometry(w.side)
  return {
    x: wrap(q.x + Math.cos(a) * d),
    y: wrap(q.y + Math.sin(a) * d),
  }
}
export function mote(
  w: World,
  q: Point,
  ambient = false,
  lure = false,
  speed = 0,
  a = 0,
  source?: number,
  amount?: number,
  droppedBy?: Tank,
) {
  if (contact(w, q, 6)) return
  if (lure) {
    w.lureAt = w.time
    const prev = w.loot.find((m) => m.lure)
    if (prev) {
      Object.assign(prev, q)
      return
    }
  }
  w.loot.push({
    x: q.x,
    y: q.y,
    id: w.obj++,
    kind: 'material',
    seenBy: [],
    takenBy: [],
    source,
    ...(amount === undefined ? {} : { amount }),
    ambient,
    lure,
    vx: Math.cos(a) * speed,
    vy: Math.sin(a) * speed,
  })
  if (droppedBy) dropCargo(w, droppedBy, w.loot.at(-1)!)
}
export function fill(w: World, p: Rates) {
  const { dist } = geometry(w.side)
  if (w.terrain) return
  for (let count = w.loot.filter((m) => m.ambient).length; count < Math.floor(p.matFloor); count++) {
    let q = point(w.stream, w.side)
    for (let j = 0; j < 24 && (contact(w, q, 6) || w.tanks.some((t) => dist(q, t) < 80)); j++)
      q = point(w.stream, w.side)
    const a = tau * uniform(w.stream)
    mote(w, q, true, false, 8 + 28 * uniform(w.stream), a)
  }
}
export function launch(w: World, origin: Point, a: number, gap: number, source: number) {
  const { dist, delta } = geometry(w.side)
  a += (uniform(w.stream) - 0.5) * 1.3
  let q = offset(w, origin, a, gap)
  // Python computes all contacts in each vein from the same incoming position.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < 5; i++) {
      let moved = false
      for (const o of w.ores) {
        const start = q
        for (const c of o.chunks) {
          const d = dist(start, c)
          if (d >= 20) continue
          if (d > 1e-6) a = Math.atan2(delta(start.y - c.y), delta(start.x - c.x))
          q = offset(w, c, a, 20)
          moved = true
        }
      }
      if (!moved) break
    }
  for (const o of w.ores) {
    const c = o.chunks.reduce((x, y) => (dist(x, q) < dist(y, q) ? x : y))
    if (dist(q, c) < 34 && Math.cos(a) * delta(c.x - q.x) + Math.sin(a) * delta(c.y - q.y) > 0) {
      a = Math.atan2(delta(q.y - c.y), delta(q.x - c.x))
      break
    }
  }
  mote(w, q, false, false, 30, a, source)
}
function emit(w: World, t: Tank | undefined, q: Point, a: number, speed: number, bolt = false) {
  const u = Math.cos(a),
    v = Math.sin(a),
    pos = t && !bolt ? offset(w, q, a, (t.l.b.s.kit?.radius ?? 16) + 4) : q
  if (!visible(w, q, pos)) return
  w.shots.push({
    x: pos.x,
    y: pos.y,
    x0: q.x,
    y0: q.y,
    vx: u * speed + (bolt ? 0 : (t?.vx ?? 0)),
    vy: v * speed + (bolt ? 0 : (t?.vy ?? 0)),
    bolt,
    ambient: !t,
    species: t?.species ?? -1,
    id: w.obj++,
    owner: t?.id ?? -1,
    demo: t?.lesson,
    decision: t?.l.rows.at(-1),
    left: bolt ? 0.45 : 1.2,
    ended: false,
  })
}
// The recorder stores the applied command, after the two thrust axes have
// shared their unit-length limit. Keep this conversion identical in replays.
export function appliedAction(b: Net, a: ArrayLike<number>) {
  const action = Float32Array.from(a)
  if (!b.cont.includes(2)) action[2] = 0
  const n = Math.max(1, Math.hypot(a[0], a[1]))
  action[0] /= n
  action[1] /= n
  return action
}

// Optional diagnostics live outside world state. Cargo deltas alone cannot
// distinguish unloading, death, splitting and a pickup used to restore HP.
type Transfer = (t: Tank, kind: 'picked' | 'delivered', amount: number, item?: number) => void
const transfers = new WeakMap<World, Transfer>()
export function observeTransfers(w: World, record: Transfer) {
  transfers.set(w, record)
  return () => transfers.delete(w)
}

export function execute(w: World, t: Tank, a: ArrayLike<number>, p: Rates, manual = false) {
  const { dist, delta } = geometry(w.side)
  t.action = appliedAction(t.l.b, a)
  if (a[3] >= 0.5 && t.cd[0] <= 1e-9 && !t.gunLocked && (!w.worldId || t.l.b.bin.includes(3))) {
    t.shots++
    w.groups[t.species].shots++
    t.cd[0] = 1.5
    emit(w, t, t, t.angle, 400)
    t.vx -= 12 * Math.cos(t.angle)
    t.vy -= 12 * Math.sin(t.angle)
    if (w.worldId) {
      t.gunHeat = Math.min(100, (t.gunHeat ?? 0) + 40)
      t.gunLocked = t.gunHeat >= 100
      recordLiving(w, { type: 'fire', unit: t.id, heat: t.gunHeat })
    } else {
      damage(w, t, 1)
      reward(w, t, -value(w, t, p, 'hurt'), 'отдача')
    }
  }
  if (manual && !t.l.b.bin.includes(13) && w.control.heal && t.hp < 100 && t.material >= 1 && !t.cd[1]) {
    spend(w, t, 1, Math.min(15, 100 - t.hp))
    t.hp = Math.min(100, t.hp + 15)
    t.material--
    w.groups[t.species].heals++
    t.cd[1] = 1
  }
  if (a[4] >= 0.5 && !t.cd[2] && t.material >= 12 - 1e-6 && spawn(w, t.species, undefined, t)) {
    spend(w, t, t.material)
    t.material = 0
    t.cd[2] = 8
    t.splits++
    w.groups[t.species].splits++
    reward(w, t, value(w, t, p, 'split'), 'деление')
  }
  if (a[5] >= 0.5 && !t.cd[3] && t.material >= 2) {
    spend(w, t, 2)
    t.material -= 2
    t.cd[3] = 1
    const nearest = (a: Point, b: Point) => dist(t, a) - dist(t, b)
    const points: Point[] = [
      ...w.tanks.filter((o) => o !== t),
      ...w.ores.map((o) => o.chunks.slice().sort(nearest)[0]),
    ]
    for (const q of points
      .filter((q) => dist(t, q) <= 48)
      .sort(nearest)
      .slice(0, 2))
      emit(w, t, t, Math.atan2(delta(q.y - t.y), delta(q.x - t.x)), 600, true)
  }
}
export function powered(t: Tank, i: number) {
  const spec = t.l.b.s
  return (
    !(spec.kit?.battery && t.cooling) && (!(stats(spec).controlled & (1 << i)) || t.action[6 + i] >= 0.5)
  )
}
export function supply(t: Tank) {
  const spec = t.l.b.s,
    d = stats(spec)
  let load = 0,
    idleDrives = 0,
    mask = 0
  const mounts = spec.kit?.mounts
  if (mounts)
    for (let i = 0; i < 4; i++) {
      const id = mounts[i]
      if (!id || id === 'compute') continue
      if (powered(t, i)) {
        load += modules[id].power
        mask |= 1 << i
      } else if (id === 'drive') idleDrives++
    }
  return { load, mask, total: d.energy - d.peak + load, idleDrives }
}
const oreBounds = new WeakMap<Point[], { n: number; x: number; y: number; r: number }>()
function nearVein(q: Point, chunks: Point[], limit: number, delta: (x: number) => number) {
  let b = oreBounds.get(chunks)
  if (!b || b.n !== chunks.length) {
    const { x, y } = chunks[0]
    b = {
      n: chunks.length,
      x,
      y,
      r: Math.max(...chunks.map((c) => Math.max(Math.abs(c.x - x), Math.abs(c.y - y)))),
    }
    oreBounds.set(chunks, b)
  }
  return Math.abs(delta(q.x - b.x)) <= b.r + limit && Math.abs(delta(q.y - b.y)) <= b.r + limit
}
type Body = Point & {
  vx: number
  vy: number
  collisionRadius?: number
  anchored?: boolean
  inverseMass?: number
}
export type DriverBody = Body & {
  hp?: number
  collisionRadius: number
  contacts: Map<Tank | DriverBody, number>
  anchored: boolean
}
export function accelerate(body: Body, fx: number, fy: number, acceleration: number, speed: number) {
  body.vx += (acceleration * fx - 2 * body.vx) * dt
  body.vy += (acceleration * fy - 2 * body.vy) * dt
  const scale = Math.max(1, Math.hypot(body.vx, body.vy) / speed)
  body.vx /= scale
  body.vy /= scale
}
export function move(w: World, p: Rates, drivers: DriverBody[] = []) {
  const { wrap, dist, delta } = geometry(w.side)
  const survey = w.terrain?.revealed
  const barriers = hasBarriers(w)
  const previous = survey ? new Map<Body, Point & { angle: number }>() : undefined
  for (const t of w.tanks) {
    previous?.set(t, { x: t.x, y: t.y, angle: t.angle })
    const d = stats(t.l.b.s)
    if (t.gunHeat) {
      t.gunHeat = Math.max(0, t.gunHeat - 10 * dt)
      if (t.gunHeat <= 40 + 1e-8) t.gunLocked = false
    }
    let acceleration = d.acceleration
    const speed = d.speed
    if (d.peak && (d.controlled || t.l.b.s.kit?.battery)) {
      const kit = t.l.b.s.kit!
      if (kit.battery) {
        t.charge ??= capacity
        if (t.charge <= 1e-8) t.cooling = true
        else if (t.charge >= capacity / 4 - 1e-8) t.cooling = false
      }
      const { load, idleDrives } = supply(t)
      if (kit.battery) t.charge = Math.max(0, Math.min(capacity, t.charge! + (recharge - load) * dt))
      acceleration = (Math.max(kit.thrust, d.thrust - 120 * idleDrives) * 16) / d.mass
    }
    // Held commands also work between decisions, including manual demonstrations.
    if (
      t.action[14] >= 0.5 &&
      !t.boostTicks &&
      t.l.b.bin.includes(14) &&
      Math.hypot(t.action[0], t.action[1]) >= 0.1
    ) {
      t.boostTicks = boostDuration + boostCooldown
      boostEvent(w, t)
    }
    const active = boosting(t.boostTicks)
    accelerate(t, t.action[0], t.action[1], acceleration * (active ? 6 : 1), speed * (active ? 3 : 1))
    if (t.boostTicks) t.boostTicks--
    const gain = value(w, t, p, 'pointProgress')
    const participant = t.species === 0 || !!w.crewState?.members[t.species]
    const scout = w.objectives?.checks.some((c) => c.kind === 'beacon') && participant
    const returning = (w.miningRoute?.returnHome || scout) && participant
    const target =
      gain &&
      !(scout && w.marker.active) &&
      load(t) >= value(w, t, p, 'pointMin') &&
      (returning || t.l.b.s.wires.some((i) => i >= 94 && i <= 96))
        ? returning
          ? w.home
          : pointTarget(w, t)
        : null
    const before = target ? dist(t, target) : 0
    const pilotBefore = w.escort && w.operator ? dist(t, w.operator) : 0
    // A boosted small hull can cross the midpoint of a dark cell in one
    // tick. Resolve short steps before crediting progress towards a target.
    const steps = survey ? Math.max(1, Math.ceil((Math.hypot(t.vx, t.vy) * dt) / (fogCell / 2))) : 1
    for (let i = 0; i < steps; i++) {
      t.x = wrap(t.x + (t.vx * dt) / steps)
      t.y = wrap(t.y + (t.vy * dt) / steps)
      if (barriers) slide(w, t, () => hull(t, w.side))
    }
    // Only the agent's displacement counts, not a moving target or collision correction.
    if (target && !(target === w.marker && w.adaptive?.markerTick === w.ticks)) {
      const after = dist(t, target)
      const progress = w.adaptive?.config.guard
        ? guardProgress(w, t, target === w.marker ? 'pointMarker' : 'point', before, after)
        : before - after
      reward(w, t, (gain * progress) / 100, 'pointProgress', undefined, true)
    }
    if (w.escort && w.operator) escortReward(w, t, pilotBefore, dist(t, w.operator))
    t.angle = (t.angle + clamp(t.action[2]) * turn + tau) % tau
    t.age += dt
    if (p.hunger && ++t.hunger >= Math.round(p.hunger * 60)) {
      const loss = w.sheet.factors.find((x) => x.key === 'hunger')!.extra ?? 1
      t.hunger = 0
      damage(w, t, loss, true)
      reward(w, t, -value(w, t, p, 'hurt') * loss, 'голод')
    }
    for (let j = 0; j < t.cd.length; j++) t.cd[j] = Math.max(0, t.cd[j] - dt)
  }
  const op = w.operator
  if (op) {
    previous?.set(op, { x: op.x, y: op.y, angle: op.angle })
    if (w.escort) escortMotion(w)
    else {
      const n = Math.max(1, Math.hypot(w.control.fx, w.control.fy))
      op.vx = w.piloting ? (w.control.fx * 150) / n : 0
      op.vy = w.piloting ? (w.control.fy * 150) / n : 0
    }
    if (op.vx || op.vy) op.angle = Math.atan2(op.vy, op.vx)
    op.x = wrap(op.x + op.vx * dt)
    op.y = wrap(op.y + op.vy * dt)
  }
  if (w.ticks - w.marker.at > 6) w.marker.vx = w.marker.vy = 0

  const radius = (b: Body) =>
    b.collisionRadius ?? ('l' in b ? (b as Tank).l.b.s.kit?.radius : undefined) ?? 16
  const mounted = (b: Body) => 'l' in b && !!(b as Tank).l.b.s.kit?.mounts?.some(Boolean)
  const reach = (b: Body) => ('l' in b ? extent((b as Tank).l.b.s.kit) : radius(b))
  const circles = (b: Body) =>
    mounted(b) ? hull(b as Tank, w.side) : [{ x: b.x, y: b.y, r: radius(b) }]
  const dangerous = w.worldId && worldRules(w.worldId).collisions
  // Track resisted thrust separately from the wall-only legacy signal.
  let blocked: Set<Body> | undefined
  function pressure(body: Body, nx: number, ny: number) {
    if (!('l' in body)) return
    const t = body as Tank
    if (t.l.b.s.wires.includes(148) && nx*t.action[0]+ny*t.action[1] < -0.1)
      (blocked ??= new Set()).add(t)
  }
  function resolve(a: Point, b: Body, other?: Body) {
    const bound = reach(b) + (other ? reach(other) : 10)
    if (Math.abs(delta(a.x - b.x)) >= bound || Math.abs(delta(a.y - b.y)) >= bound) return
    let min = radius(b) + (other ? radius(other) : 10),
      d = dist(a, b),
      ca = a,
      cb: Point = b
    if (mounted(b) || (other && mounted(other))) {
      const right = circles(b)
      for (const left of other ? circles(other) : [{ ...a, r: 10 }])
        for (const part of right) {
          const gap = dist(left, part)
          if (left.r + part.r - gap > min - d) {
            min = left.r + part.r
            d = gap
            ca = left
            cb = part
          }
        }
    }
    if (d >= min) return
    const dir = d > 1e-9 ? Math.atan2(delta(cb.y - ca.y), delta(cb.x - ca.x)) : tau * uniform(w.stream),
      x = Math.cos(dir),
      y = Math.sin(dir)
    pressure(b,x,y)
    if (other) pressure(other,-x,-y)
    const vn = (b.vx - (other?.vx ?? 0)) * x + (b.vy - (other?.vy ?? 0)) * y
    if (dangerous && vn <= -80 && other && 'l' in other && 'l' in b) {
      const left = other as Tank,
        right = b as Tank
      if (!atBase(w, left) && !atBase(w, right)) {
        contactHit(w, left, right, -vn)
        contactHit(w, right, left, -vn)
      }
    }
    const mb = b.anchored ? 0 : (b.inverseMass ?? 1)
    const ma = other && !other.anchored ? (other.inverseMass ?? 1) : 0
    if (!ma && !mb) return 0
    const push = (min - d) / (mb + ma),
      impulse = vn < 0 ? (-vn * (vn > -40 ? 1 : 1.25)) / (mb + ma) : 0
    b.x = wrap(b.x + x * push * mb)
    b.y = wrap(b.y + y * push * mb)
    b.vx += x * impulse * mb
    b.vy += y * impulse * mb
    if (other) {
      other.x = wrap(a.x - x * push * ma)
      other.y = wrap(a.y - y * push * ma)
      other.vx -= x * impulse * ma
      other.vy -= y * impulse * ma
    }
    return Math.max(0, -vn)
  }
  for (const driver of drivers) {
    driver.contacts.clear()
    if (!driver.anchored) {
      driver.x = wrap(driver.x + driver.vx * dt)
      driver.y = wrap(driver.y + driver.vy * dt)
      if (barriers) slide(w, driver, () => circles(driver))
    }
  }
  const previousContacts = tracing(w) ? new Map(w.tanks.map((t) => [t, t.unitContacts])) : undefined
  const trackContacts = w.deposits || w.worldId || transfers.has(w) || previousContacts
  if (previousContacts) for (const t of w.tanks) t.unitContacts = undefined
  if (trackContacts) for (const tank of w.tanks) tank.hullContact = false
  const pair = (a: Tank, b: Tank) => {
    if (resolve(a, b, a) === undefined) return false
    if (trackContacts) a.hullContact = b.hullContact = true
    if (previousContacts) {
      if (!previousContacts.get(a)?.includes(b.id)) recordLessonEvent(w, a, 'collision', 1, b)
      if (!previousContacts.get(b)?.includes(a.id)) recordLessonEvent(w, b, 'collision', 1, a)
      ;(a.unitContacts ??= []).push(b.id)
      ;(b.unitContacts ??= []).push(a.id)
    }
    return true
  }
  if (w.tanks.length >= 64) contactPairs(w.tanks, w.side, Math.max(...w.tanks.map(reach)), pair)
  else
    for (let i = 0; i < w.tanks.length; i++)
      for (let j = i + 1; j < w.tanks.length; j++) pair(w.tanks[i], w.tanks[j])
  if (op) for (const t of w.tanks) resolve(op, t, op)
  for (const [i, driver] of drivers.entries()) {
    for (const tank of w.tanks) {
      const speed = resolve(driver, tank, driver)
      if (speed !== undefined) {
        tank.hullContact = true
        driver.contacts.set(tank, speed)
      }
    }
    for (let j = 0; j < i; j++) {
      const other = drivers[j]
      const speed = resolve(driver, other, driver)
      if (speed !== undefined) {
        driver.contacts.set(other, speed)
      }
    }
    for (const m of w.loot) {
      if (m.spores || dist(driver, m) >= driver.collisionRadius + 6) continue
      const mote = { ...m, collisionRadius: 6, inverseMass: 16 }
      resolve(driver, mote, driver)
      if (barriers) slide(w, mote, () => circles(mote))
      m.x = mote.x
      m.y = mote.y
      m.vx = mote.vx
      m.vy = mote.vy
      fixedLoot.delete(w.loot)
    }
  }
  const bodies: Body[] = drivers.length ? [...w.tanks, ...drivers] : op ? [...w.tanks, op] : w.tanks
  for (const t of bodies)
    for (const o of w.ores) {
      if (!o.chunks.length) continue
      if (w.terrain && w.deposits && !nearVein(t, o.chunks, reach(t) + 10, delta)) continue
      if (mounted(t) || 'contacts' in t) {
        for (const c of o.chunks) resolve(c, t)
        continue
      }
      let closest: Point | undefined,
        best = (radius(t) + 10) ** 2
      for (const c of o.chunks) {
        const x = delta(t.x - c.x)
        if (Math.abs(x) >= radius(t) + 10) continue
        const y = delta(t.y - c.y),
          d2 = x * x + y * y
        if (d2 < best) {
          best = d2
          closest = c
        }
      }
      if (closest) resolve(closest, t)
    }
  if (barriers) {
    for (const t of bodies) slide(w, t, () => circles(t))
    // A pile-up can push a unit across an entire strip or pin a rotating
    // pod between solid cells. Never accept that pose as the next start.
    if (previous) {
      for (const [t, start] of previous) {
        if (
          (dist(t, start) >= fogCell && !visible(w, start, t)) ||
          circles(t).some((c) => (contact(w, c, c.r)?.depth ?? 0) > 1e-6)
        )
          Object.assign(t, start, { vx: 0, vy: 0 })
      }
    }
    for (const t of w.tanks) {
      if (!t.l.b.s.wires.includes(106) && !t.l.b.s.wires.includes(148)) continue
      const stuck =
        Math.hypot(t.vx, t.vy) < 5 &&
        circles(t).some((c) => {
          const h = contact(w, c, c.r)
          return h && h.x * t.action[0] + h.y * t.action[1] < -0.1
        })
      if (stuck && t.l.b.s.wires.includes(148)) (blocked ??= new Set()).add(t)
      if (t.l.b.s.wires.includes(106)) t.wallTicks = stuck ? Math.min(30, (t.wallTicks ?? 0) + 1) : 0
    }
  }
  for (const t of w.tanks) {
    if (!t.jamTicks && !blocked?.has(t)) continue
    t.jamTicks = blocked?.has(t) && Math.hypot(t.vx,t.vy) < 5 ? Math.min(30,(t.jamTicks ?? 0)+1) : 0
  }
}
function advance(w: World, b: Projectile, p: Rates, drivers: DriverBody[]) {
  const { wrap, dist, delta } = geometry(w.side)
  if (b.ended) {
    b.left -= dt
    return b.left > 0
  }
  const owner = b.migo ? undefined : w.tanks.find((t) => t.id === b.owner)
  const ambient = b.ambient && !b.migo
  if (ambient) {
    if (!p.bulletEvery) return false
    const k = (p.bulletSpeed || 200) / Math.hypot(b.vx, b.vy)
    b.vx *= k
    b.vy *= k
  }
  let dx = b.vx * dt,
    dy = b.vy * dt
  const x = delta(b.x - b.x0),
    y = delta(b.y - b.y0),
    limit = b.bolt ? 48 : 320
  const end = !ambient && Math.hypot(x + dx, y + dy) >= limit
  if (end) {
    const a = dx * dx + dy * dy,
      d = x * dx + y * dy,
      k = (-d + Math.sqrt(Math.max(0, d * d + a * (limit ** 2 - x * x - y * y)))) / a
    dx *= k
    dy *= k
  }
  let first = Infinity,
    hit: Ore | Tank | DriverBody | undefined
  function check(q: Point, target: Ore | Tank | DriverBody, r: number) {
    const u = ambient ? q.x - b.x : delta(q.x - b.x),
      v = ambient ? q.y - b.y : delta(q.y - b.y)
    if (w.worldId) {
      if (Math.abs(u) > Math.abs(dx) + r || Math.abs(v) > Math.abs(dy) + r) return
      const speed2 = dx * dx + dy * dy,
        dot = u * dx + v * dy,
        gap = u * u + v * v - r * r
      const discriminant = dot * dot - speed2 * gap
      if (gap > 0 && (dot <= 0 || discriminant < 0)) return
      const at = gap <= 0 ? 0 : (dot - Math.sqrt(discriminant)) / speed2
      if (at <= 1 && at < first) {
        first = at
        hit = target
      }
      return
    }
    const k = clamp((u * dx + v * dy) / (dx * dx + dy * dy || 1), 0, 1)
    if (k < first && Math.hypot(u - dx * k, v - dy * k) <= r) {
      first = k
      hit = target
    }
  }
  for (const o of w.ores) for (const c of o.chunks) check(c, o, 13)
  for (const t of w.tanks)
    if (t !== owner && (!w.worldId || ambient || b.migo) && t.hp > 0) {
      if (t.l.b.s.kit?.mounts) for (const part of hull(t, w.side)) check(part, t, part.r + 3)
      else check(t, t, (t.l.b.s.kit?.radius ?? 16) + 3)
    }
  if (b.migo) for (const d of drivers) if ((d.hp ?? 0) > 0) check(d, d, d.collisionRadius + 3)
  const organism =
    w.living && !ambient && !b.migo && !b.bolt ? migoHit(w, b, dx, dy, Math.min(1, first)) : undefined
  if (organism && organism.k < first) {
    first = organism.k
    hit = undefined
  }
  if (ray(w, b, dx, dy, Math.min(first, 1)) !== Infinity) return false
  if (organism && organism.k === first && !hit) {
    const loss = damageMigo(w, organism, b.damage ?? 20, owner)
    if (owner && loss > 0) {
      owner.enemy++
      w.groups[owner.species].enemy++
      reward(w, owner, (value(w, owner, p, 'enemy') * loss) / 20, 'Ми-Го', b.demo ?? b.decision)
    }
    return false
  }
  b.x += dx * Math.min(first, 1)
  b.y += dy * Math.min(first, 1)
  if (!ambient) {
    b.x = wrap(b.x)
    b.y = wrap(b.y)
  }
  if (!b.bolt) b.left -= dt
  const expired = ambient
    ? Math.min(b.x, b.y) < -48 || Math.max(b.x, b.y) > w.side + 48
    : end || b.left <= 0
  if (!hit && !expired) return true
  if (hit && 'contacts' in hit) {
    const loss = Math.min(hit.hp ?? 0, b.damage ?? 20)
    hit.hp = (hit.hp ?? 0) - loss
    recordLiving(w, { type: 'shotHit', operator: true, migo: true, loss, hp: hit.hp })
    return false
  }
  if (hit && 'chunks' in hit) {
    // Keep the sandbox's ambient debris events, never credit a unit for them.
    if (w.worldId || !ambient) return false
    const removed = hit.chunks.filter((c) => dist(c, b) <= 16)
    hit.chunks = hit.chunks.filter((c) => dist(c, b) > 16)
    w.ores = w.ores.filter((o) => o.chunks.length)
    const count = 1 + below(w.stream, 3)
    for (let j = 0; j < count; j++)
      launch(w, removed[j % removed.length] ?? b, Math.atan2(-b.vy, -b.vx), 18, b.species)
  } else if (hit) {
    const lost = armoredLoss(hit, -b.vx, -b.vy, b.damage ?? 20, w)
    if (owner) {
      if (
        hit.species === owner.species ||
        (w.crewState?.members[hit.species] && w.crewState.members[owner.species])
      ) {
        owner.friendly++
        w.groups[owner.species].friendly++
        reward(w, owner, -value(w, owner, p, 'friendly') * lost, 'свой', b.demo ?? b.decision)
      } else {
        owner.enemy++
        w.groups[owner.species].enemy++
        reward(w, owner, value(w, owner, p, 'enemy'), 'враг', b.demo ?? b.decision)
      }
    }
    reward(w, hit, (-value(w, hit, p, 'hitLoss') * lost) / Math.max(hit.hp, 15), 'урон')
    damage(w, hit, lost)
    if (w.worldId) {
      if (hit.hp <= 0) hit.deathCause = b.migo ? 'migo' : 'shot'
      recordLiving(w, { type: 'shotHit', unit: hit.id, migo: !!b.migo, loss: lost, hp: hit.hp })
    }
  } else if (owner && !b.bolt)
    reward(w, owner, -value(w, owner, p, 'miss'), 'промах', b.demo ?? b.decision)
  b.ended = true
  return b.bolt
}
// Contact pickup has priority over fleeing. Spores have no inertia and
// don't drift in an empty world.
type Loot = World['loot']
const sporeRange = 112
function flee(w: World, m: Loot[number], units: Tank[], drivers: DriverBody[]) {
  const { wrap, delta, dist } = geometry(w.side)
  let nearest = sporeRange
  let dx = 0,
    dy = 0
  function consider(body: Point & { hp?: number }) {
    if ((body.hp ?? 1) <= 0) return
    const x = delta(m.x - body.x),
      y = delta(m.y - body.y)
    if (Math.abs(x) >= nearest || Math.abs(y) >= nearest) return
    const d = Math.hypot(x, y)
    if (d >= nearest || !visible(w, m, body)) return
    nearest = d
    dx = x
    dy = y
  }
  for (const t of units) consider(t)
  for (const driver of drivers) consider(driver)
  if (w.operator && !drivers.length) consider(w.operator)
  m.vx = m.vy = 0
  if (nearest >= sporeRange) return
  const speed = sporeSpeed * Math.min(1, (sporeRange - nearest) / 48)
  const angle = nearest ? Math.atan2(dy, dx) : m.id * 2.4
  // Slide along an obstacle if the direct escape path is blocked.
  const vx = Math.cos(angle) * speed,
    vy = Math.sin(angle) * speed
  for (const [x, y] of [
    [vx, vy],
    [vx, 0],
    [0, vy],
  ]) {
    if (Math.abs(x) + Math.abs(y) < 1e-6) continue
    const next = { x: wrap(m.x + x * dt), y: wrap(m.y + y * dt) }
    if (contact(w, next, 6)) continue
    if (
      w.ores.some(
        (o) =>
          o.chunks.length &&
          nearVein(next, o.chunks, 16, delta) &&
          o.chunks.some((c) => dist(next, c) < 16 && dist(next, c) < dist(m, c)),
      )
    )
      continue
    m.x = next.x
    m.y = next.y
    m.vx = x
    m.vy = y
    return
  }
}
// Moving spores stay outside the cached, stationary material grid.
const fixedLoot = new WeakMap<Loot, { length: number; grid: Grid<Loot[number]>; spores: Loot }>()
function nearbyLoot(w: World) {
  let entry = fixedLoot.get(w.loot)
  if (!entry || entry.length !== w.loot.length) {
    entry = {
      length: w.loot.length,
      grid: new Grid(
        w.loot.filter((m) => !m.spores),
        w.side,
      ),
      spores: w.loot.filter((m) => m.spores),
    }
    fixedLoot.set(w.loot, entry)
  }
  const candidates = new Set<Loot[number]>(entry.spores)
  const { delta } = geometry(w.side)
  for (const t of w.tanks) {
    const r = extent(t.l.b.s.kit) + 24
    for (const q of entry.grid.candidates(t, r))
      if (Math.abs(delta(t.x - q.x)) <= r && Math.abs(delta(t.y - q.y)) <= r) candidates.add(q)
  }
  return Array.from(candidates).sort((a, b) => a.id - b.id)
}
export function objects(w: World, p: Rates, drivers: DriverBody[] = []) {
  const { wrap, dist, delta } = geometry(w.side)
  if (p.bulletEvery && w.time + 1e-9 >= w.bulletAt) {
    w.bulletAt = w.time + p.bulletEvery
    let pos = point(w.stream, w.side)
    const direction = tau * uniform(w.stream)
    for (
      let i = 0;
      i < 8 &&
      w.tanks.some(
        (t) =>
          dist(t, pos) < (t.l.b.s.kit?.ring ?? 64 * p.sense) ||
          (dist(t, pos) < (t.l.b.s.kit?.dome ?? 288 * p.sense) &&
            Math.abs(angle(Math.atan2(delta(pos.y - t.y), delta(pos.x - t.x)) - t.angle)) <
              (t.l.b.s.kit ? (t.l.b.s.kit.arc * Math.PI) / 360 : 0.585)),
      );
      i++
    )
      pos = point(w.stream, w.side)
    emit(w, undefined, pos, direction, p.bulletSpeed || 200)
  }
  // Resolve the two effect queues in the same order as World.step.
  const ordinary = w.shots.filter((b) => !b.bolt && advance(w, b, p, drivers))
  w.shots = ordinary.concat(w.shots.filter((b) => b.bolt && advance(w, b, p, drivers)))
  for (const t of w.tanks) healFromBag(w, t)
  // No tank changes position during this phase. Re-query after material moves.
  const fixed = w.deposits && w.terrain && !p.matPull && !w.loot.some((q) => !q.spores && (q.vx || q.vy))
  const items = fixed ? nearbyLoot(w) : w.loot
  const grid =
    w.tanks.length >= 12 && ((!fixed && w.loot.length >= 32) || items.some((m) => m.spores))
      ? new Grid(w.tanks, w.side)
      : undefined
  const reach = grid ? w.tanks.reduce((r, t) => Math.max(r, extent(t.l.b.s.kit) + 24), 0) : 0
  for (const t of w.tanks) {
    if (!t.fullContacts) continue
    for (const id of Object.keys(t.fullContacts))
      if (t.fullContacts[+id] < w.ticks - 1) delete t.fullContacts[+id]
    if (!Object.keys(t.fullContacts).length) delete t.fullContacts
  }
  // Evaluate the simultaneous choice after all contacts, independently of
  // whether the loose material or the spore was visited first.
  const choices = tracing(w) ? new Map<Tank, { refused?: boolean; spore?: Point }>() : undefined
  const remaining = items.filter((m) => {
    if (p.matPull > 0 && !m.spores && !m.lure && w.tanks.length) {
      let t: Tank | undefined,
        d = p.matPull
      for (const candidate of grid?.candidates(m, p.matPull) ?? w.tanks) {
        const gap = dist(candidate, m)
        if (gap <= d && visible(w, m, candidate)) {
          d = gap
          t = candidate
        }
      }
      if (t && d > 1e-6) {
        m.vx += (delta(t.x - m.x) * 2.5) / d
        m.vy += (delta(t.y - m.y) * 2.5) / d
      }
    }
    if (!m.spores) {
      m.x = wrap(m.x + m.vx * dt)
      m.y = wrap(m.y + m.vy * dt)
      if (hasBarriers(w) && (m.vx || m.vy)) slide(w, m, () => [{ ...m, r: 6 }])
      m.vx *= 0.975
      m.vy *= 0.975
      if (w.deposits && w.terrain && !p.matPull && Math.abs(m.vx) + Math.abs(m.vy) < 0.3) m.vx = m.vy = 0
    }
    const nearby = grid?.candidates(m, m.spores ? Math.max(reach, sporeRange) : reach) ?? w.tanks
    for (const t of nearby) {
      if (t.hp <= 0 && !protectedTank(w, t)) continue
      const kit = t.l.b.s.kit
      const gap = dist(m, t)
      let collectedAtRange = false
      if (gap > (kit?.radius ?? 16) + 6) {
        if (!kit?.mounts || gap > extent(kit) + 24) continue
        const parts = hull(t, w.side)
        if (!parts.some((c) => dist(m, c) <= c.r + 6)) {
          if (!parts.some((c) => c.id === 'collector' && powered(t, c.index!) && dist(m, c) <= 24))
            continue
          collectedAtRange = true
        }
      }
      if (!visible(w, m, t)) continue
      const g = w.groups[t.species]
      if (m.lure && t.cd[4]) continue
      const room = Math.max(0, 12 - load(t))
      const automatic = !t.l.b.bin.includes(13)
      if (!m.lure && !accepts(w, t, m)) {
        if (choices && !m.spores && t.l.b.bin.includes(12))
          choices.set(t, { ...choices.get(t), refused: true })
        continue
      }
      // Measure a failed attempt even when its monetary penalty is disabled.
      // A held command counts once until the unit leaves this object.
      const penalty =
        !m.lure && !room && !m.spores && w.rewardsEnabled ? value(w, t, p, 'fullPickup') : 0
      if (penalty > 0 || (!m.lure && !room && tracing(w))) {
        const contacts = (t.fullContacts ??= {})
        if (contacts[m.id] == null) {
          recordLessonEvent(w, t, 'fullContact', 1, m)
          if (penalty > 0) reward(w, t, -penalty, 'fullPickup')
        }
        contacts[m.id] = w.ticks
      }
      if (m.spores) {
        if (room + 1e-9 < m.spores) continue
        if (choices && t.l.b.bin.includes(12)) choices.set(t, { ...choices.get(t), spore: m })
        if (collectedAtRange) recordLessonEvent(w, t, 'collector', m.spores, m)
        const provenance = packCargo(w, t, m, m.spores)
        t.spores = (t.spores ?? 0) + m.spores
        recordCargo(t, 'spores', m.spores)
        transfers.get(w)?.(t, 'picked', m.spores, m.id)
        transferEvent(w, t, 'pickedSpores', m.spores)
        recordLiving(w, {
          type: 'sporePickup',
          unit: t.id,
          object: m.id,
          amount: m.spores,
          ...provenance,
        })
        reward(w, t, value(w, t, p, 'material') * m.spores, 'споры')
        return false
      }
      if (!m.lure && (!automatic || t.hp >= 100) && !room) continue
      if (m.seenBy.includes(t.species) && !m.takenBy.includes(t.species)) {
        g.taken++
        m.takenBy.push(t.species)
      }
      if (m.lure) {
        t.cd[4] = 0.5
        reward(w, t, p.lure, 'приманка')
        continue
      }
      const amount = m.amount ?? 1,
        heal = automatic ? clamp(100 - t.hp, 0, 15 * amount) : 0,
        stored = Math.min(room, amount - heal / 15)
      if (stored <= 0 && heal <= 0) continue
      if (collectedAtRange && stored > 0) recordLessonEvent(w, t, 'collector', stored, m)
      if (heal) reward(w, t, (value(w, t, p, 'healGain') * heal) / Math.max(t.hp, 15), 'лечение')
      t.hp += heal
      if (heal) transferEvent(w, t, 'healed', heal)
      const credit = !penalty && escortTarget(w, t, m)
      const provenance = packCargo(w, t, m, stored, heal)
      if (provenance)
        recordLiving(w, {
          type: 'materialPickup',
          unit: t.id,
          object: m.id,
          stored,
          heal,
          ...provenance,
        })
      t.material += stored
      recordCargo(t, 'material', stored)
      if (w.objectives && stored > 0) objectiveEvent(w, t, 'collect', stored, m)
      if (
        stored > 0 &&
        w.course &&
        (t.species === 0 || w.crewState?.members[t.species]) &&
        w.teacher === null
      )
        w.course.picked += stored
      transfers.get(w)?.(t, 'picked', stored + heal / 15, m.id)
      transferEvent(w, t, 'picked', stored + heal / 15)
      g.collected += stored + heal / 15
      if (m.source === t.species) g.own += stored + heal / 15
      if (credit) reward(w, t, value(w, t, p, 'material') * (heal / 15 + stored), 'материал')
      if ((w.worldId || m.amount !== undefined || m.lots) && amount - stored - heal / 15 > 1e-9) {
        // Filling the last space is a successful pickup, not a second attempt.
        if (stored > 0 && (tracing(w) || value(w, t, p, 'fullPickup') > 0)) {
          const contacts = (t.fullContacts ??= {})
          contacts[m.id] = w.ticks
        }
        m.amount = amount - stored - heal / 15
        continue
      }
      return false
    }
    if (m.spores) flee(w, m, nearby, drivers)
    return true
  })
  if (choices)
    for (const [t, choice] of choices)
      if (choice.refused && choice.spore) recordLessonEvent(w, t, 'choiceSpore', 1, choice.spore)
  if (!fixed) w.loot = remaining
  else if (remaining.length < items.length) {
    const gone = new Set(items)
    for (const q of remaining) gone.delete(q)
    w.loot = w.loot.filter((q) => !gone.has(q))
  }
  if (w.home || w.bases)
    for (const t of w.tanks) {
      const base = w.bases?.[t.species] ?? w.home
      if (base && t.hp > 0 && load(t) > 0 && dist(t, base) <= 40) {
        const total = load(t)
        recordCargo(t, 'delivered', total)
        const participant = t.species === 0 || !!w.crewState?.members[t.species]
        const passed =
          !w.miningRoute?.returnHome || !participant || (total >= 12 && escortDelivery(w, t))
        const lots = deliverCargo(w, t, false)
        if (lots) recordLiving(w, { type: 'materialDelivery', unit: t.id, amount: t.material, lots })
        if (w.objectives) objectiveEvent(w, t, 'deliver', t.material)
        transferEvent(w, t, 'delivered', t.material)
        if (t.spores) transferEvent(w, t, 'deliveredSpores', t.spores)
        unloadSpores(w, t)
        if (w.deposits) w.deposits[t.species] = (w.deposits[t.species] ?? 0) + t.material
        // A short trip still unloads cargo but does not pass the full-bag lesson.
        if (passed && w.course && participant && w.teacher === null) w.course.delivered += total
        if (passed && w.mode === 'train') collectSuccess(w, t)
        w.delivered += t.material
        transfers.get(w)?.(t, 'delivered', total)
        if (passed) reward(w, t, value(w, t, p, 'delivery') * total, 'доставка')
        t.material = 0
      }
    }
  if (!w.terrain && !w.worldId) grow(w, p)
  fill(w, p)
}
