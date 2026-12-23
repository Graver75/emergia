import type { World, Point, Tank } from './state'
import { contribute, markDrops, tracing, type Contribution } from './provenance'
import { recordLessonEvent } from './adaptive'
import { dt, tau, angle } from './state'
import { geometry } from './geometry'
import { below, stream, uniform } from './random'
import { contact } from './walls'
import { reachable } from './maps'
import { recordLiving, spawnSpore } from './cargo'
import type { LivingState } from './living'
import { huntRadius, migoPeriod, turretRate } from '../brain/migoModels'
import { decideMigo, type Motor, type Target } from './migoBrain'
import { patrolLane, patrolTarget, advancePatrol, beginPatrol, type Patrol } from './patrol'

export type Limb = Point & {
  id: number
  kind: 'gun' | 'repair' | 'sense'
  hp: number
  maxHp: number
  charge: number
  growth: number
  bend: number
}
export type Mob = Point & {
  id: number
  nest: number
  life: number
  kind: 'turret' | 'hunter' | 'repairer' | 'scout'
  motor?: Motor
  patrolSlot?: number
  hp: number
  maxHp: number
  r: number
  angle: number
  cooldown: number
  limbs: Limb[]
  target?: number
  work?: number
  attackers?: Contribution[]
}
export type Nest = Point & {
  id: number
  stock: number
  next: number
  turret: number
}
const shapes = {
  turret: { r: 22, hp: 80, min: 1, max: 3 },
  hunter: { r: 16, hp: 60, min: 2, max: 5 },
  scout: { r: 12, hp: 40, min: 1, max: 2 },
  repairer: { r: 13, hp: 40, min: 1, max: 2 },
}
const period = 120,
  cost = 4,
  stockLimit = 8,
  populationLimit = 2
const offset = (p: Point, a: number, d: number) => ({
  x: p.x + d * Math.cos(a),
  y: p.y + d * Math.sin(a),
})
const point = (p: Point) => ({ x: p.x, y: p.y })

function grow(m: Mob, l: Limb, ticks: number, now: number, init = false) {
  if (l.hp === 0) {
    // No collision, charge or function until regrowth finishes.
    l.growth = Math.min(1, l.growth + ticks / 720)
    if (l.growth >= 1 - 1e-8) {
      l.hp = l.maxHp
      l.growth = 1
    }
  }
  const front = l.kind !== 'sense'
  const length = m.r + (front ? 34 : 27) * l.growth
  const axis = m.angle + (front ? 0 : Math.PI + l.bend * 0.34 + Math.sin(0.042 * now + l.id) * 0.18)
  const target = offset(m, axis, length)
  const alpha = init || !l.hp ? 1 : 1 - Math.pow(front ? 0.81 : 0.91, ticks)
  l.x += (target.x - l.x) * alpha
  l.y += (target.y - l.y) * alpha
}
function organism(w: World, nest: Nest, p: Point, kind: Mob['kind'], previous?: Mob): Mob {
  const { hp, r } = shapes[kind]
  const m: Mob = {
    ...point(p),
    kind,
    r,
    hp,
    maxHp: hp,
    life: (previous?.life ?? 0) + 1,
    id: previous?.id ?? w.obj++,
    nest: nest.id,
    angle: 0,
    cooldown: 30,
    limbs: [],
  }
  if (kind === 'repairer') {
    m.target = nest.turret
    m.work = 0
  }
  for (const role of [kind === 'repairer' ? 'repair' : 'gun', 'sense'] as const) {
    const l: Limb = {
      ...point(p),
      id: w.obj++,
      hp: 20,
      maxHp: 20,
      kind: role,
      charge: 0,
      growth: 1,
      bend: role === 'sense' ? 1 : -1,
    }
    grow(m, l, 0, w.ticks, true)
    m.limbs.push(l)
  }
  recordLiving(w, {
    type: previous ? 'migo-repair' : 'migo-spawn',
    mob: m.id,
    life: m.life,
    kind,
    nest: nest.id,
    ...point(m),
  })
  return m
}

function clear(w: World, p: Point, r: number) {
  const { dist } = geometry(w.side)
  const bases = w.terrain?.bases ?? (w.home ? [w.home] : [])
  return (
    Math.min(p.x, p.y, w.side - p.x, w.side - p.y) > r &&
    !contact(w, p, r) &&
    bases.every((b) => dist(p, b) > Math.min(450, w.side * 0.24) + r) &&
    !w.ores.some((o) => o.chunks.some((c) => dist(c, p) < r + 10)) &&
    !w.tanks.some((t) => dist(t, p) < r + 25)
  )
}
export function initNests(w: World, s: LivingState, lesson?: { nest: Point; turret: Point }) {
  const place = (p: Point, q: Point) => {
    const n: Nest = { ...p, id: w.obj++, stock: 0, next: w.ticks + period, turret: 0 }
    const turret = organism(w, n, q, 'turret')
    n.turret = turret.id
    s.nests.push(n)
    s.mobs.push(turret, organism(w, n, offset(n, 0, 64), 'hunter'))
  }
  if (lesson) {
    place(lesson.nest, lesson.turret)
    return
  }
  const rng = stream((w.mapRecipe?.seed ?? w.seed) ^ 0x4d47)
  const { dist } = geometry(w.side)
  const count = Math.max(1, Math.floor(w.side / 1300))
  const origin = w.terrain?.bases[0] ?? w.home
  const accessible = origin
    ? reachable(
        w,
        origin,
        16,
        w.ores.flatMap((o) => o.chunks),
      )
    : () => true
  // Leave an open approach to each ruin so repairers can actually reach it.
  for (let i = 0; i < 800 && s.nests.length < count; i++) {
    const p = { x: uniform(rng) * w.side, y: uniform(rng) * w.side }
    if (
      !clear(w, p, 121) ||
      !accessible(p) ||
      s.nests.some((n) => dist(n, p) < Math.min(960, w.side * 0.34))
    )
      continue
    for (let trial = 0; trial < 18; trial++) {
      const a = uniform(rng) * tau
      const q = offset(p, a, 180 + uniform(rng) * 90)
      if (!clear(w, q, 67) || !accessible(q)) continue
      const lane = Array.from({ length: 7 }, (_, j) => offset(p, a, 100 + j * 20))
      if (!lane.every((k) => clear(w, k, 26))) continue
      place(p, q)
      break
    }
  }
}
export function occupiedLane(w: World, s: LivingState, p: Point) {
  const { dist } = geometry(w.side)
  if (s.patrols?.some((q) => patrolLane(w, q, p))) return true
  return s.nests.some((n) => {
    if (dist(n, p) < 135) return true
    const t = s.mobs.find((m) => m.id === n.turret)
    if (!t) return false
    const dx = t.x - n.x,
      dy = t.y - n.y
    const u = Math.min(1, Math.max(0, ((p.x - n.x) * dx + (p.y - n.y) * dy) / (dx * dx + dy * dy)))
    return dist(p, { x: n.x + dx * u, y: n.y + dy * u }) < 42
  })
}
// Render and collision both use this quadratic, including the actual muzzle.
export function tendril(m: Mob, l: Limb, t: number): Point {
  const dx = l.x - m.x,
    dy = l.y - m.y,
    bend = l.bend * 0.58 * t * (1 - t)
  return { x: m.x + t * dx - bend * dy, y: m.y + t * dy + bend * dx }
}
function entry(x: number, y: number, dx: number, dy: number, r: number) {
  const c = x * x + y * y - r * r
  if (c <= 0) return 0
  const dot = x * dx + y * dy
  const len = dx * dx + dy * dy
  const disc = dot * dot - len * c
  return dot <= 0 || disc < 0 ? Infinity : (dot - Math.sqrt(disc)) / len
}
function tube(x: number, y: number, u: number, v: number, dx: number, dy: number, r: number) {
  let k = Math.min(entry(x, y, dx, dy, r), entry(u, v, dx, dy, r))
  const a = u - x,
    b = v - y,
    len = Math.hypot(a, b)
  if (!len) return k
  const d = (a * y - b * x) / len
  const speed = (a * dy - b * dx) / len
  const t = Math.abs(d) <= r ? 0 : speed === 0 ? Infinity : (d - Math.sign(d) * r) / speed
  if (t >= 0 && t < k) {
    const f = a * (t * dx - x) + b * (t * dy - y)
    if (f >= 0 && f <= len * len) k = t
  }
  return k
}
export type MigoHit = { k: number; mob: Mob; limb?: Limb }
export function migoHit(w: World, from: Point, dx: number, dy: number, limit = 1) {
  const { delta } = geometry(w.side)
  let hit: MigoHit | undefined
  for (const m of w.living?.mobs ?? []) {
    if (m.hp <= 0) continue
    const x = delta(m.x - from.x),
      y = delta(m.y - from.y)
    if (Math.abs(x) > Math.abs(dx) + 88 || Math.abs(y) > Math.abs(dy) + 88) continue
    const k = entry(x, y, dx, dy, m.r + 3)
    if (k <= 1 && k <= limit) {
      hit = { k, mob: m }
      limit = k
    }
    for (const l of m.limbs) {
      if (!l.hp) continue
      let a = x,
        b = y
      for (let j = 1; j <= 6; j++) {
        const q = tendril(m, l, j / 6)
        const u = x + q.x - m.x,
          v = y + q.y - m.y
        const t = tube(a, b, u, v, dx, dy, 5)
        if (t <= 1 && t <= limit && (!hit || t < hit.k)) {
          hit = { k: t, mob: m, limb: l }
          limit = t
        }
        a = u
        b = v
      }
    }
  }
  return hit
}
export function damageMigo(w: World, hit: MigoHit, amount: number, owner?: Tank) {
  const { mob: m, limb: l } = hit
  const part = l ?? m
  if (!(amount > 0) || m.hp <= 0 || part.hp <= 0 || !w.living?.mobs.includes(m)) return 0
  const damage = Math.min(part.hp, amount)
  part.hp -= damage
  if (owner && tracing(w)) {
    if (!l) contribute((m.attackers ??= []), owner, damage / m.maxHp)
    recordLessonEvent(w, owner, 'hit', 1, part)
    if (l && !l.hp) {
      recordLessonEvent(w, owner, 'tentacle', 1, l)
      if (l.kind === 'gun' && l.charge > 0) recordLessonEvent(w, owner, 'chargingTentacle', 1, l)
    }
    if (!m.hp) recordLessonEvent(w, owner, 'kill', 1, m)
  }
  const details = {
    mob: m.id,
    life: m.life,
    kind: m.kind,
    limb: l?.id,
    damage,
    ...point(part),
    ...(owner && tracing(w) && { unit: owner.id }),
  }
  if (part.hp > 0) {
    recordLiving(w, { type: 'migo-hit', ...details })
  } else if (l) {
    l.growth = 0
    l.charge = 0
    recordLiving(w, { type: 'migo-sever', ...details })
  } else {
    for (const l of m.limbs) {
      l.hp = 0
      l.charge = 0
      l.growth = 0
    }
    const { min, max } = shapes[m.kind]
    const count = min + below(w.stream, max - min + 1)
    const start = w.loot.length
    const loot = Array.from({ length: count }, (_, i) =>
      spawnSpore(w, offset(m, (i * tau) / count, m.r * 0.65)),
    )
    markDrops(w, start, 'migo', m.id, m, m.attackers ?? [], m.life)
    recordLiving(w, {
      type: 'migo-death',
      ...details,
      loot,
      spores: count,
      ...(m.attackers && { attackers: m.attackers }),
    })
    if (m.kind !== 'turret') w.living.mobs = w.living.mobs.filter((body) => body !== m)
    if (m.kind === 'scout' && !w.living.mobs.some((b) => b.nest === m.nest && b.kind === 'scout')) {
      const pack = w.living.patrols?.find((p) => p.nest === m.nest)
      if (pack) {
        pack.next = w.ticks + 90 * 60
        pack.leg = pack.previous = undefined
      }
    }
  }
  return damage
}

function fight(w: World, m: Mob, ticks: number, now: number, idle: boolean) {
  const gun = m.limbs.find((l) => l.kind === 'gun')!
  m.cooldown = Math.max(0, m.cooldown - ticks)
  if (idle) gun.charge = 0
  if (!gun.charge) {
    if (m.kind === 'turret') {
      const rate = idle ? 0.94 : m.motor!.turn * turretRate
      m.angle = angle(m.angle + ticks * dt * rate)
    }
    if (!idle && m.motor!.tick === now && m.motor!.act && m.cooldown === 0 && gun.hp > 0) {
      gun.charge = 1 / 30
    }
    return
  }
  // Heading is committed when the pulse starts. No homing after launch.
  gun.charge += ticks / 30
  if (gun.charge < 1 - 1e-8) return
  gun.charge = 0
  m.cooldown = m.kind === 'turret' ? 72 : m.kind === 'scout' ? 144 : 100
  const id = w.obj++
  w.shots.push({
    id,
    ...point(gun),
    x0: gun.x,
    y0: gun.y,
    vx: 320 * Math.cos(m.angle),
    vy: 320 * Math.sin(m.angle),
    bolt: false,
    ambient: false,
    species: -1,
    owner: -1,
    migo: true,
    damage: 20,
    left: 1,
    ended: false,
  })
  recordLiving(w, { type: 'migo-fire', mob: m.id, life: m.life, limb: gun.id, shot: id, ...point(gun) })
}
function tickNest(
  w: World,
  s: LivingState,
  n: Nest,
  ticks: number,
  now: number,
  idle: boolean,
  drivers: Target[],
) {
  const group = s.mobs.filter((m) => m.nest === n.id && m.kind !== 'scout')
  const turret = group.find((m) => m.id === n.turret)
  if (!turret) return
  if (n.next <= now) {
    const updates = 1 + Math.floor((now - n.next) / period)
    n.next += updates * period
    n.stock = Math.min(stockLimit, n.stock + updates)
    if (n.stock >= cost && group.filter((m) => m.hp > 0).length < populationLimit) {
      const rescue = turret.hp <= 0 && !group.some((m) => m.kind === 'repairer')
      if (rescue || !group.some((m) => m.kind === 'hunter')) {
        n.stock -= cost
        s.mobs.push(organism(w, n, n, rescue ? 'repairer' : 'hunter'))
      }
    }
  }
  for (const m of group) {
    if (m.hp <= 0) continue
    if (idle) delete m.motor
    else if (!m.motor || now - m.motor.tick >= migoPeriod)
      m.motor = decideMigo(w, m, n, turret, drivers, now)

    if (m.kind === 'repairer') {
      const l = m.limbs.find((l) => l.kind === 'repair')!
      m.angle = idle ? Math.atan2(turret.y - m.y, turret.x - m.x) : Math.atan2(m.motor!.y, m.motor!.x)
      const gap = Math.hypot(m.x - turret.x, m.y - turret.y) - 44
      if (gap > 0.01) {
        const p = offset(m, m.angle, Math.min(gap, dt * ticks * 42))
        if (!contact(w, p, m.r)) Object.assign(m, p)
      } else if (l.hp > 0 && (idle || m.motor!.act)) {
        m.work = (m.work ?? 0) + ticks
        l.charge = m.work / 240
        if (m.work >= 240) {
          s.mobs.splice(s.mobs.indexOf(turret), 1, organism(w, n, turret, 'turret', turret))
          s.mobs.splice(s.mobs.indexOf(m), 1)
          continue
        }
      }
    } else {
      if (m.kind === 'hunter' && (idle || !m.limbs[0].charge)) {
        if (idle) {
          // A sleeping map has no targets. Jump to the patrol instead of
          // replaying hours of inference on the next visit.
          const a = now * dt * 0.6 + n.id
          Object.assign(m, offset(n, a, 64))
          m.angle = angle(a + Math.PI * 0.5)
        } else {
          m.angle = Math.atan2(m.motor!.y, m.motor!.x)
          const p = offset(m, m.angle, dt * ticks * 58)
          if (Math.hypot(p.x - n.x, p.y - n.y) <= huntRadius && !contact(w, p, m.r)) Object.assign(m, p)
        }
      }
      fight(w, m, ticks, now, idle)
    }
    for (const l of m.limbs) grow(m, l, ticks, now)
  }
}
function tickPatrol(
  w: World,
  s: LivingState,
  q: Patrol,
  ticks: number,
  idle: boolean,
  drivers: Target[],
) {
  const n = s.nests.find((b) => b.id === q.nest)!
  const scouts = s.mobs.filter((m) => m.nest === n.id && m.kind === 'scout' && m.hp > 0)
  if (!scouts.length) {
    // Replacement costs stock. Do not top up a damaged pack in the field.
    const replacement = q.next > 0
    if (q.next > w.ticks || (replacement && n.stock < cost)) return
    const size = beginPatrol(w, q, n)
    if (!size) return
    if (replacement) n.stock -= cost
    for (let i = 0; i < size; i++) {
      const m = organism(w, n, patrolTarget(w, q, i), 'scout')
      m.patrolSlot = i
      m.angle = Math.atan2(q.leg!.dy, q.leg!.dx)
      m.cooldown += i * 18
      for (const l of m.limbs) grow(m, l, 0, w.ticks, true)
      scouts.push(m)
      s.mobs.push(m)
    }
  }
  const { dist, wrap } = geometry(w.side)
  let together = true
  for (const m of scouts) {
    if (idle) {
      delete m.motor
      m.limbs[0].charge = 0
      m.cooldown = Math.max(0, m.cooldown - ticks)
    } else {
      const goal = patrolTarget(w, q, m.patrolSlot!)
      if (!m.motor || w.ticks - m.motor.tick >= migoPeriod)
        m.motor = decideMigo(w, m, n, goal, drivers, w.ticks)
      if (!m.limbs[0].charge) {
        m.angle = angle(m.angle + dt * m.motor.turn * turretRate)
        const speed = Math.min(1, Math.hypot(m.motor.x, m.motor.y)) * 84
        const p = offset(m, Math.atan2(m.motor.y, m.motor.x), Math.min(dist(m, goal), dt * speed))
        if (!contact(w, p, m.r)) {
          m.x = wrap(p.x)
          m.y = wrap(p.y)
          // Keep the entire organism on the same image across a world seam.
          for (const l of m.limbs) {
            l.x += m.x - p.x
            l.y += m.y - p.y
          }
        }
      }
      fight(w, m, ticks, w.ticks, false)
      if (dist(m, goal) > 10) together = false
    }
    for (const l of m.limbs) grow(m, l, ticks, w.ticks)
  }
  if (together && !idle) advancePatrol(w, q)
}

export function stepNests(w: World, s: LivingState, ticks: number, idle: boolean, drivers: Target[]) {
  for (const n of s.nests) {
    let left = ticks
    // Empty maps have no new combat. Finish pending repairs before jumping
    // straight to the final stock, patrol position and cooldowns.
    while (left > 0) {
      const settled =
        idle &&
        s.mobs.filter((m) => m.nest === n.id && m.hp > 0 && (m.kind === 'turret' || m.kind === 'hunter'))
          .length === populationLimit
      const step = settled ? left : Math.min(left, 30)
      left -= step
      tickNest(w, s, n, step, w.ticks - left, idle, drivers)
    }
  }
  for (const q of s.patrols ?? []) tickPatrol(w, s, q, ticks, idle, drivers)
}
