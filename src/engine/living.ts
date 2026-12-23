import { type World, type Tank, type Point, type Ore, damage, dt, rates, reward, tau } from './state'
import { geometry } from './geometry'
import { objectiveEvent } from './objectives'
import { contribute, markDrops, tracing } from './provenance'
import { recordLessonEvent } from './adaptive'
import { escortTarget } from './escort'
import { worldRules } from '../beta/worlds'
import { extent } from './design'
import { value } from './rules'
import { below, stream, uniform } from './random'
import { contact, tileAt, visible } from './walls'
import { reachable } from './maps'
import { launch, mote } from './physics'
import { replenish } from './terrain'
import { load, recordLiving, spawnSpore } from './cargo'
import { type Mob, type Nest, initNests, stepNests, occupiedLane } from './migo'
import { initPatrols, type Patrol } from './patrol'
import { addLargeVeins, practiceCrystals, renewalDelay, renewVeins } from './deposits'

export { migoHit, damageMigo, type Mob, type Limb, type Nest } from './migo'
export type Meteor = Point & {
  id: number
  at: number
  inner: number
  outer: number
  force: number
  damage: number
  chunks: Point[]
}
export type LivingState = {
  chase?: boolean
  rulesVersion?: number
  meteors: Meteor[]
  nextRain: number
  oreCap: number
  /** Laboratories without structured terrain still need to remember mined tunnels. */
  spent?: Point[]
  mobs: Mob[]
  nests: Nest[]
  patrols?: Patrol[]
}
type Driver = Point & {
  hp?: number
  vx?: number
  vy?: number
  collisionRadius?: number
  anchored?: boolean
}

function oreAtDrill(w: World, t: Tank) {
  const { delta } = geometry(w.side)
  const reach = (t.l.b.s.kit?.radius ?? 16) + 12
  let nearest = reach ** 2,
    hit: { ore: Ore; chunk: Ore['chunks'][number] } | undefined
  for (const ore of w.ores)
    for (const chunk of ore.chunks) {
      const dx = delta(chunk.x - t.x)
      if (Math.abs(dx) > reach) continue
      const distance = dx * dx + delta(chunk.y - t.y) ** 2
      if (distance <= nearest && visible(w, t, chunk)) {
        hit = { ore, chunk }
        nearest = distance
      }
    }
  return hit
}
export function drillContact(w: World, t: Tank) {
  return !!oreAtDrill(w, t)
}
export function fullDrillPenalty(w: World, t: Tank, p: Record<string, number>) {
  return load(t) >= 12 ? value(w, t, p, 'drillFull') : 0
}
const chunkWork = 36
// One supply of material per physical chunk. Wear belongs to the chunk, so
// switching miners or changing decision frequency never resets progress.
export function drill(w: World, t: Tank, power: number, p?: Record<string, number>) {
  power = Number.isFinite(power) ? Math.max(0, Math.min(1, power)) : 0
  t.sawPower = 0
  if (!power || t.drillLocked || t.hp <= 0) {
    t.drillHeat = Math.max(0, (t.drillHeat ?? 0) - 18 * dt)
    if (t.drillHeat <= 35) t.drillLocked = false
    return
  }
  // Integrate the shaft angle at the simulation rate, including partial power.
  // Changing the throttle or stopping must never snap the blade to a new phase.
  t.sawAngle = ((t.sawAngle ?? 0) + tau * dt * 1.25 * power) % tau
  t.sawPower = power
  t.drillHeat = Math.min(100, (t.drillHeat ?? 0) + 25 * dt * power ** 2)
  if (t.drillHeat >= 100 - 1e-8) {
    t.drillHeat = 100
    t.drillLocked = true
    t.sawPower = 0
  }
  const hit = oreAtDrill(w, t)
  const scoring = w.rewardsEnabled ? (p ?? rates(w)) : null
  // Locked ticks return above, so a lockout costs exactly once.
  if (scoring && t.drillLocked) reward(w, t, -value(w, t, scoring, 'drillOverheat'), 'drillOverheat')
  if (!hit) {
    if (scoring)
      reward(w, t, -value(w, t, scoring, 'drillIdle') * power * dt, 'drillIdle', undefined, true)
    return
  }
  const { ore, chunk } = hit
  const before = chunk.wear ?? 0
  chunk.wear = Math.min(chunkWork, before + power)
  const share = (chunk.wear - before) / chunkWork
  if (tracing(w)) {
    contribute((chunk.workers ??= []), t, share)
    recordLessonEvent(w, t, 'work', share, chunk)
  }
  const penalty = scoring ? fullDrillPenalty(w, t, scoring) : 0
  const credit = scoring && !penalty && escortTarget(w, t, chunk)
  if (penalty > 0) reward(w, t, -penalty * power * dt, 'drillFull', undefined, true)
  else if (credit) {
    // Credit only the remaining work, even for fractional or shared hits.
    reward(w, t, value(w, t, scoring, 'drillProgress') * share, 'drillProgress', undefined, true)
  }
  if (chunk.wear < chunkWork) return
  ore.chunks = ore.chunks.filter((c) => c !== chunk)
  // The next fragment can be farther away even if the miner never moved.
  if (scoring) for (const unit of w.tanks) delete unit.near[ore.id]
  if (!ore.chunks.length) w.ores = w.ores.filter((o) => o !== ore)
  if (w.terrain) w.terrain.revision++
  t.oreHits++
  recordLessonEvent(w, t, 'cut', 1, chunk)
  if (
    chunk.workers &&
    new Set(chunk.workers.filter((c) => c.share >= 0.25 - 1e-9).map((c) => c.species)).size >= 2
  )
    recordLessonEvent(w, t, 'sharedCut', 1, chunk)
  if (w.objectives) objectiveEvent(w, t, 'cut', 1, chunk)
  if (w.course && (t.species === 0 || w.crewState?.members[t.species]) && w.teacher === null)
    w.course.cuts++
  w.groups[t.species].oreHits++
  if (credit) reward(w, t, value(w, t, scoring, 'ore'), 'руда')
  const count = 1 + below(w.stream, 3),
    start = w.loot.length
  const { delta } = geometry(w.side)
  const a = Math.atan2(delta(t.y - chunk.y), delta(t.x - chunk.x))
  for (let i = 0; i < count; i++) {
    const n = w.loot.length
    launch(w, chunk, a, 18, t.species)
    if (n === w.loot.length) mote(w, t, false, false, 20, a, t.species)
  }
  // Only the central crystal can release a spore. It has already left the
  // collision list, even if a second miner drills on this very tick.
  const found =
    !!chunk.core && (chunk.hasSpore ?? (w.id.startsWith('living-') || below(w.stream, 3) === 0))
  const spore = found ? spawnSpore(w, chunk) : undefined
  if (chunk.workers) markDrops(w, start, 'ore', ore.id, chunk, chunk.workers)
  // Older recorded expeditions without a renewal queue retain their original rules.
  if (w.adaptive?.config.rules.some((rule) => rule.metric === 'regrown')) w.renewingVeins ??= []
  if (w.renewingVeins) {
    let pending = w.renewingVeins.find((v) => v.id === ore.id)
    if (!pending) {
      pending = { id: ore.id, chunks: [], at: 0 }
      w.renewingVeins.push(pending)
    }
    const restored: Ore['chunks'][number] = { x: chunk.x, y: chunk.y }
    if (chunk.core) {
      restored.core = true
      if (!w.id.startsWith('living-')) restored.hasSpore = found
      pending.spore = spore
    }
    pending.chunks.push(restored)
    if (tracing(w)) pending.miner = t.id
    pending.at = w.ticks + renewalDelay
    pending.blocked = false
  } else if (w.living && !w.terrain?.veins.some((v) => v.id === ore.id))
    (w.living.spent ??= []).push({ x: chunk.x, y: chunk.y })
  recordLiving(w, {
    type: 'drill',
    ...(chunk.workers && { workers: chunk.workers }),
    ...(found ? { spores: 1 } : {}),
    unit: t.id,
    ore: ore.id,
    x: chunk.x,
    y: chunk.y,
    loot: w.loot.slice(start).map((m) => m.id),
  })
}

// Meteorites cannot spend the capacity reserved for mined crystals.
const oreCount = (w: World) =>
  w.ores.reduce((sum, o) => sum + o.chunks.length, 0) +
  (w.renewingVeins?.reduce((sum, v) => sum + v.chunks.length, 0) ?? 0)
const rainPeriod = 90 * 60
export function initLiving(w: World, lesson?: { nest: Point; turret: Point } | 'chase') {
  if (w.living || !w.worldId) return
  w.renewingVeins ??= []
  w.living = {
    rulesVersion: 1,
    meteors: [],
    nextRain: w.ticks + rainPeriod,
    oreCap: oreCount(w) + Math.max(12, Math.floor(w.side / 96)),
    mobs: [],
    nests: [],
  }
  if (lesson === 'chase') w.living.chase = true
  else if (worldRules(w.worldId).migo) {
    initNests(w, w.living, lesson)
    if (!lesson) initPatrols(w)
  }
  if (!lesson) addLargeVeins(w)
}

function basesOf(w: World) {
  return w.terrain?.bases ?? (w.home ? [w.home] : (w.bases ?? []).filter(Boolean))
}
function openSite(w: World, s: LivingState, chunks: Point[], drivers: Driver[]) {
  const { dist } = geometry(w.side)
  const bases = basesOf(w)
  const safe = Math.min(470, w.side * 0.19) + 16
  for (const p of chunks) {
    if (
      Math.min(p.x, p.y, w.side - p.x, w.side - p.y) < 15 ||
      contact(w, p, 15) ||
      bases.some((b) => dist(p, b) < safe) ||
      w.terrain?.routes?.includes(tileAt(w, p)) ||
      w.tanks.some((t) => dist(t, p) < extent(t.l.b.s.kit) + 12) ||
      drivers.some((d) => dist(d, p) < (d.collisionRadius ?? 24) + 12) ||
      (w.operator && dist(w.operator, p) < 36) ||
      w.loot.some((m) => dist(m, p) < 20) ||
      w.ores.some((o) => o.chunks.some((c) => dist(c, p) < 30)) ||
      w.renewingVeins?.some((v) => v.chunks.some((c) => dist(c, p) < 44)) ||
      w.terrain?.veins.some((v) => v.reserve.some((c) => dist(c, p) < 44)) ||
      s.spent?.some((c) => dist(c, p) < 44) ||
      s.mobs.some((m) => dist(m, p) < m.r + 56) ||
      occupiedLane(w, s, p)
    )
      return false
  }
  if (!bases.length) return true
  const canReach = reachable(w, bases[0], 16, [...w.ores.flatMap((o) => o.chunks), ...chunks])
  if (!bases.every(canReach)) return false
  const head = chunks[0]
  return [0, Math.PI / 2, Math.PI, Math.PI * 1.5].some((a) => {
    const p = { x: head.x + 64 * Math.cos(a), y: head.y + 64 * Math.sin(a) }
    return p.x > 0 && p.x < w.side && p.y > 0 && p.y < w.side && canReach(p) && visible(w, p, head)
  })
}
function warn(w: World, s: LivingState, chunks: Point[]) {
  const dangerous = !!w.worldId && worldRules(w.worldId).meteor === 'impact'
  const meteor = {
    id: w.obj++,
    ...chunks[Math.floor(chunks.length / 2)],
    at: w.ticks + 180,
    inner: 48,
    outer: 96,
    damage: dangerous ? 40 : 0,
    force: dangerous ? 200 : 0,
    chunks,
  }
  s.meteors.push(meteor)
  recordLiving(w, { type: 'meteor-warning', meteor })
}

// Fixed starts are local exercises. Rebuild the same encounter on restart
// without attaching a player, colony wallet or any real expedition slots.
export function livingLesson(w: World, chase = false) {
  w.home = { x: 800, y: 1170 }
  const cradle = w.worldId === 'cradle'
  const chunks = Array.from({ length: 11 }, (_, i) => ({
    x: (cradle ? 800 : 980) + (i - 5) * 18,
    y: cradle ? 750 : 710,
  }))
  w.ores.push({ id: w.obj++, chunks })
  if (cradle) w.ores.push({ id: w.obj++, chunks: practiceCrystals() })
  if (chase && w.worldId === 'frontier') {
    // Lab-only pickup exercise. No deposits, threats or timers.
    initLiving(w, 'chase')
    for (const [x, y] of [
      [728, 800],
      [850, 744],
      [878, 856],
    ])
      spawnSpore(w, { x, y })
    mote(w, { x: 800, y: 896 })
    return { x: 800, y: 800 }
  }
  for (let i = 0; i < 5; i++) mote(w, { x: 645 + 18 * i, y: 690 })
  initLiving(w, { nest: { x: 977, y: 631 }, turret: { x: 800, y: 631 } })
  if (w.worldId !== 'frontier')
    warn(
      w,
      w.living!,
      Array.from({ length: 5 }, (_, i) => ({ x: 764 + 18 * i, y: cradle ? 610 : 800 })),
    )
  return { x: 800, y: 800 }
}
function forecast(w: World, s: LivingState, drivers: Driver[]) {
  const spare = s.oreCap - oreCount(w) - s.meteors.reduce((n, m) => n + m.chunks.length, 0)
  // An exhausted ore budget stops deposition. Dangerous showers can still
  // present a hazard on a fully supplied map while expeditions are active.
  if (spare <= 0 && w.worldId === 'cradle') return
  // Sampling the weather must not alter combat or loot RNG.
  const rng = stream((w.mapRecipe?.seed ?? w.seed) ^ w.ticks)
  for (let attempt = 0; attempt < 24; attempt++) {
    const x = uniform(rng) * w.side,
      y = uniform(rng) * w.side
    let a = uniform(rng) * tau
    const len = Math.max(1, Math.min(spare, 5 + below(rng, 5)))
    const chunks = [{ x, y }]
    let p = { x, y }
    for (let i = 1; i < len; i++) {
      a += (uniform(rng) - 0.5) * 0.8
      p = { x: p.x + 18 * Math.cos(a), y: p.y + 18 * Math.sin(a) }
      chunks.push(p)
    }
    if (!openSite(w, s, chunks, drivers)) continue
    warn(w, s, chunks)
    return
  }
}
function impact(w: World, s: LivingState, m: Meteor, drivers: Driver[]) {
  const { delta, dist } = geometry(w.side)
  if (w.worldId !== 'cradle' && (m.force || m.damage)) {
    const strike = (b: Driver, r: number, t?: Tank) => {
      const d = dist(m, b)
      if (d > m.outer + r || (b.hp ?? 1) <= 0) return
      const loss = d <= m.inner + r ? Math.min(m.damage, b.hp ?? 0) : 0
      if (loss && t) {
        damage(w, t, loss)
        if (t.hp <= 0) t.deathCause = 'meteor'
      } else if (loss && b.hp !== undefined) b.hp -= loss
      const impulse = b.anchored ? 0 : m.force
      const vx = impulse * (d ? delta(b.x - m.x) / d : 1),
        vy = impulse * (d ? delta(b.y - m.y) / d : 0)
      b.vx = (b.vx ?? 0) + vx
      b.vy = (b.vy ?? 0) + vy
      recordLiving(w, {
        type: 'meteor-hit',
        meteor: m.id,
        unit: t?.id,
        operator: !t,
        x: b.x,
        y: b.y,
        damage: loss,
        vx,
        vy,
      })
    }
    for (const t of w.tanks) {
      const radius=t.l.b.s.kit?.radius??16
      const a=w.adaptive
      if(a?.warnings?.[m.id]?.[t.id]){
        const escaped=dist(t,m)>m.outer+radius
        recordLessonEvent(w,t,'impacts',1,m)
        if(escaped)recordLessonEvent(w,t,'evasion',1,m)
        else if(m.force)recordLessonEvent(w,t,'knockback',1,m)
        a.danger[t.id]=escaped?0:-1
      }
      strike(t,radius,t)
    }
    if(w.adaptive?.warnings)delete w.adaptive.warnings[m.id]
    for (const d of drivers) strike(d, d.collisionRadius ?? 24)
    if (w.operator && !drivers.length) strike(w.operator, 24)
  }
  let ore: number | undefined
  // Never apply the wave twice when placement fails, even after a reload.
  if (
    m.chunks?.length &&
    oreCount(w) + m.chunks.length <= s.oreCap &&
    openSite(w, s, m.chunks, drivers)
  ) {
    ore = w.obj++
    const chunks = m.chunks.map((c) => ({ ...c }))
    w.ores.push({ id: ore, chunks })
    if (w.terrain) {
      w.terrain.veins.push({ id: ore, reserve: m.chunks, kind: 1 })
      w.terrain.revision++
    }
  }
  recordLiving(w, { type: 'meteor-impact', id: m.id, x: m.x, y: m.y, ore })
}
function weather(w: World, s: LivingState, drivers: Driver[]) {
  if (s.nextRain <= w.ticks) {
    s.nextRain = w.ticks + rainPeriod
    forecast(w, s, drivers)
  }
  for (let i = s.meteors.length - 1; i >= 0; i--) {
    if (s.meteors[i].at > w.ticks) continue
    const [m] = s.meteors.splice(i, 1)
    impact(w, s, m, drivers)
  }
}

export function stepLiving(w: World, drivers: Driver[] = []) {
  if (w.renewingVeins?.length) renewVeins(w, drivers)
  const s = w.living
  if (!s || s.chase) return
  weather(w, s, drivers)
  if (s.nests.length) stepNests(w, s, 1, false, drivers)
}
export function nextLivingTick(w: World) {
  const s = w.living
  if (!s) return Infinity
  return Math.min(
    s.nextRain,
    ...nextRenewals(w),
    ...s.meteors.map((m) => m.at),
    ...s.nests.map((n) => n.next),
    ...(w.terrain?.sources ?? []).map((src) => src.next),
  )
}
function nextRenewals(w: World) {
  // Don't wake a sleeping map every second for a stationary obstacle.
  // Weather, the next visit or any active tick will retry the clearance check.
  return (w.renewingVeins ?? [])
    .filter((v) => !v.blocked && (v.spore == null || !w.loot.some((m) => m.id === v.spore)))
    .map((v) => v.at)
}
// Inactive worlds have no combatants. Jump between physical events; keep
// repair paths, cooldowns and scheduled weather, never simulate player income.
export function idleLiving(w: World, seconds: number) {
  const s = w.living
  if (!s || !(seconds > 0) || !Number.isFinite(seconds)) return
  const target = w.ticks + Math.round(seconds * 60)
  if (target === w.ticks) return
  w.shots = []
  while (w.ticks < target) {
    if (oreCount(w) >= s.oreCap && s.nextRain <= target)
      s.nextRain += (1 + Math.floor((target - s.nextRain) / rainPeriod)) * rainPeriod
    const ticks =
      Math.min(
        target,
        Math.max(w.ticks + 1, Math.min(s.nextRain, ...s.meteors.map((m) => m.at), ...nextRenewals(w))),
      ) - w.ticks
    w.ticks += ticks
    w.time += ticks * dt
    if (w.renewingVeins?.length) renewVeins(w)
    if (w.terrain) replenish(w, w.terrain, true)
    if (s.nests.length) stepNests(w, s, ticks, true, [])
    weather(w, s, [])
  }
}
