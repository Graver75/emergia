import { guardProgress } from './adaptive'
import { hasBarriers, contact, ray, visible } from './walls'
import type { SensingIndex } from './spatial'
import { geometry } from './geometry'
import { drillContact, fullDrillPenalty } from './living'
import { escortTarget } from './escort'
import { load } from './cargo'
import type { RingFilter } from './design'
import { extent, widthOf, channels, spans, pointSignal, stats, operatorRange, operatorSpeed } from './design'
import { value, receives, protectedTank } from './rules'
import {
  hull,
  damage,
  angle,
  half as defaultHalf,
  turn,
  reward,
  dt,
  type World,
  type Tank,
  type Point,
  type Projectile,
} from './state'
type Target = {
  id: number
  k: number
  d: number
  a: number
  x: number
  y: number
  amount: number
  contact?: boolean
  shot?: Projectile
  kind?: RingFilter
  charge?: number
  hp?: number
}
const byDistance = (a: Target, b: Target) => a.d - b.d
function targets(
  w: World,
  t: Tank,
  scale: number,
  vision: boolean,
  index?: SensingIndex,
  ringOnly = false,
) {
  const { delta, dist } = geometry(w.side)
  const kit = t.l.b.s.kit,
    half = kit ? (kit.arc * Math.PI) / 360 : defaultHalf,
    ringRadius = kit?.ring ?? 64 * scale
  const all: Target[] = [],
    cones: Target[] = [],
    orePoints: Target[] = [],
    limit = ringOnly ? 0 : (kit?.dome ?? 288 * scale),
    search = ringOnly ? ringRadius : Math.max(limit, ringRadius, extent(kit) + 56)
  // Cull outside the largest possible observation before computing angles and ranks.
  const inRange = (q: Point, r: number) =>
    Math.abs(delta(q.x - t.x)) <= r && Math.abs(delta(q.y - t.y)) <= r && visible(w, t, q)
  const touch = t.l.b.s.wires.some((i) => (i >= 42 && i < 54) || i === 109 || i === 110)
  const parts = touch ? hull(t, w.side) : []
  function locate(q: Point, id: number, k: number, shot?: Projectile, other?: Tank) {
    const dx = delta(q.x - t.x),
      dy = delta(q.y - t.y),
      d = Math.hypot(dx, dy)
    return {
      id,
      k,
      d,
      a: angle(Math.atan2(dy, dx) - t.angle),
      x: dx / (d || 1),
      y: dy / (d || 1),
      contact:
        touch &&
        d <= extent(kit) + 56 &&
        parts.some((part) =>
          other && other.l.b.s.kit?.mounts
            ? hull(other, w.side).some((c) => dist(part, c) <= part.r + c.r + 1e-6)
            : dist(part, q) <= part.r + (other?.l.b.s.kit?.radius ?? [10, 16, 16, 6, 3][k]) + 1e-6,
        ),
      amount: 1,
      shot,
    }
  }
  for (const o of index?.veins(t, search + 10) ?? w.ores) {
    let closest: Target | undefined,
      near = Infinity
    const spans: number[][] = []
    for (const c of o.chunks) {
      if (!inRange(c, search + 10)) continue
      const q = locate(c, o.id, 0)
      if (q.d > 1e-9) orePoints.push(q)
      if (!closest || closest.d > q.d) closest = q
      if (!vision || q.d > limit + 10) continue
      const alpha = Math.asin(Math.min(1, 10 / q.d)),
        lo = Math.max(-half, q.a - alpha),
        hi = Math.min(half, q.a + alpha)
      if (hi - lo <= 1e-6) continue
      const e = Math.max(0, Math.abs(q.a) - half),
        d = q.d * Math.cos(e) - Math.sqrt(Math.max(0, 100 - (q.d * Math.sin(e)) ** 2))
      if (d <= limit) {
        near = Math.min(d, near)
        spans.push([lo, hi])
      }
    }
    if (closest) all.push(closest)
    if (closest && spans.length) {
      let end = -half,
        total = 0,
        moment = 0
      for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
        const start = Math.max(a, end)
        if (start < b) {
          moment += (b * b - start * start) / 2
          total += b - start
          end = b
        }
      }
      if (total) cones.push({ ...closest, d: near, a: moment / total, amount: total / (2 * half) })
    }
  }
  const filters = kit?.filters
  for (const m of index?.loot?.candidates(t, search) ?? w.loot) {
    if (m.kind === 'material' && inRange(m, search)) all.push(locate(m, m.id, 3))
    else if (m.spores && (touch || filters?.includes('spore')) && inRange(m, search))
      all.push({ ...locate(m, m.id, 3), kind: 'spore' })
  }
  for (const o of index?.tanks?.candidates(t, search) ?? w.tanks)
    if (o !== t && inRange(o, search))
      all.push({
        ...locate(o, o.id, (t.colony ?? t.species) === (o.colony ?? o.species) ? 1 : 2, undefined, o),
        hp: o.hp / 100,
      })
  if (filters?.includes('migo') || filters?.includes('tentacle'))
    for (const mob of w.living?.mobs ?? []) {
      if (mob.hp <= 0) continue
      if (inRange(mob, search))
        all.push({
          ...locate(mob, mob.id, 2),
          kind: 'migo',
          hp: mob.hp / mob.maxHp,
          charge: Math.max(
            0,
            ...mob.limbs.filter((l) => l.hp > 0 && l.kind === 'gun').map((l) => l.charge),
          ),
        })
      for (const limb of mob.limbs)
        if (limb.hp > 0 && inRange(limb, search))
          all.push({
            ...locate(limb, limb.id, 2),
            kind: 'tentacle',
            hp: limb.hp / limb.maxHp,
            charge: limb.charge,
          })
    }
  for (const b of index?.shots?.candidates(t, search) ?? w.shots)
    if (!b.bolt && inRange(b, Math.max(extent(kit) + 3, ringRadius))) all.push(locate(b, b.id, 4, b))
  all.sort(byDistance)
  const dome = all
    .filter(
      (q) => (!vision || q.k !== 0) && q.k !== 4 && q.d > 1e-9 && q.d <= limit && Math.abs(q.a) <= half,
    )
    .concat(cones)
    .sort(byDistance)
  return { all, orePoints, ring: all.filter((q) => q.d > 1e-6 && q.d <= ringRadius), dome }
}
function select(
  q: Target[],
  wires: number[],
  base: number,
  width: number,
  raw = false,
  filters?: RingFilter[],
) {
  const candidates = q.slice()
  if (raw && !filters?.some((f) => f !== 'any') && !wires.some((i) => i >= base && i < base + 3 * width))
    return candidates.slice(0, 3)
  return [0, 1, 2].map((i) => {
    const at = base + i * width
    const end = at + (width === 9 ? 6 : 5)
    // With only geometric channels the slot detects a target without classifying it.
    const generic =
      (raw || base === 21) &&
      wires.some((n) => n >= end && n < at + width) &&
      !wires.some((n) => n >= at && n < end)
    const filter = filters?.[i]
    const j = candidates.findIndex((x) => {
      if (x.amount <= 0.05) return false
      if (filter && filter !== 'any')
        return (x.kind ?? ['ore', 'ally', 'other', 'material', 'shot'][x.k]) === filter
      if (x.kind) return false
      return (
        generic ||
        wires.includes(at + x.k) ||
        ([1, 2].includes(x.k) && wires.includes(at + (width === 7 ? 4 : 5)))
      )
    })
    return j < 0 ? undefined : candidates.splice(j, 1)[0]
  })
}
// Sample faster sensors even between two policy decisions.
export function scanDue(w: World, t: Tank) {
  const kit = t.l.b.s.kit
  if (!kit) return false
  if (!t.samples) return true
  return stats(t.l.b.s).sensors.some(
    ({ key, count }) =>
      count && w.ticks - (t.samples?.[key] ?? -Infinity) >= 60 / (kit.scans[key] ?? 10),
  )
}
export function pointTarget(w: World, t: Tank) {
  const kit = t.l.b.s.kit
  return kit?.source === 'scout'
    ? w.reports.find((r) => r.from !== t.id && r.at < w.ticks && w.ticks - r.at <= 300)
    : kit?.source === 'marker'
      ? w.marker.active && (!w.marker.targets || w.marker.targets.includes(t.species))
        ? w.marker
        : null
      : (w.bases?.[t.species] ?? w.home)
}
// Retain the origin of a sampled scan for the focused overlay, without storing it in lessons.
export const lidarPose = new WeakMap<Float32Array, Point & { angle: number }>()
export function observe(
  w: World,
  t: Tank,
  scale: number,
  commit = true,
  index?: SensingIndex,
  connectedOnly = false,
  operator: (Point & { vx: number; vy: number }) | null = w.operator,
) {
  const { delta } = geometry(w.side)
  const kit = t.l.b.s.kit,
    half = kit ? (kit.arc * Math.PI) / 360 : defaultHalf
  if (kit && commit && !scanDue(w, t)) return t.last
  const wires = t.l.b.s.wires
  // Expedition models cannot use the dome, its memory or touch inputs.
  // Preserve generic range-only slots: those still see every class of object.
  const ringOnly = connectedOnly && !kit?.broadcast && !wires.some((i) => i < 54)
  const { all, dome, ring } = targets(w, t, scale, !ringOnly, index, ringOnly)
  const v = new Float32Array(widthOf(wires))
  if (operator && v.length >= spans.operator[1]) {
    const { x, y, vx, vy } = operator
    v.set(pointSignal(delta(x - t.x), delta(y - t.y), operatorRange), spans.operator[0])
    v[129] = vx / operatorSpeed
    v[130] = vy / operatorSpeed
  }
  if (receives(w, t)) {
    const m = w.marker,
      x = delta(m.x - t.x),
      y = delta(m.y - t.y),
      signal = pointSignal(x, y, Math.hypot(w.side / 2, w.side / 2))
    v.set([...signal, m.vx, m.vy], 87)
  }
  const oreLidar = v.length >= 147 && wires.some(i=>i>=131 && i<147)
  if (v.length >= 107) {
    const previous = t.samples?.lidar
    const cached = kit && previous !== undefined && w.ticks - previous < 60 / (kit.scans.lidar ?? 10)
    const pose = cached ? lidarPose.get(t.last) : { x: t.x, y: t.y, angle: t.angle }
    if (pose) lidarPose.set(v, pose)
  }
  if (
    v.length >= 107 &&
    (hasBarriers(w) || oreLidar) &&
    (!kit || w.ticks - (t.samples?.lidar ?? -Infinity) >= 60 / (kit.scans.lidar ?? 10))
  ) {
    const range = kit?.lidar ?? 256
    const veins = oreLidar ? (index?.veins(t, range + 10) ?? w.ores) : null
    for (let i = 0; i < 8; i++) {
      const a = t.angle + (i * Math.PI) / 4
      const dx = Math.cos(a), dy = Math.sin(a)
      const d = ray(w, t, dx, dy, range)
      v[97 + i] = Math.max(0, 1 - d / range)
      if (!veins || (!wires.includes(131 + i) && !wires.includes(139 + i))) continue
      // Intersect live chunks (radius 10) up to the first opaque surface.
      let closest = Math.min(d, range)
      for (const vein of veins) for (const c of vein.chunks) {
        const x = delta(c.x - t.x), y = delta(c.y - t.y)
        const along = x * dx + y * dy, cross = x * dy - y * dx
        if (along < -10 || along > closest + 10 || Math.abs(cross) > 10) continue
        const halfChord = Math.sqrt(100 - cross * cross)
        if (along + halfChord < 0) continue
        closest = Math.min(closest, Math.max(0, along - halfChord))
      }
      if (closest < d) v[131 + i] = 1 - closest / range
      v[139 + i] = 1 - closest / range
    }
    v[106] = Number(t.wallTicks === 30)
    v[105] = Number(hull(t, w.side).some((c) => contact(w, c, c.r)))
  }
  if (v.length >= 97) {
    const target = pointTarget(w, t)
    if (target)
      v.set(
        pointSignal(delta(target.x - t.x), delta(target.y - t.y), Math.hypot(w.side / 2, w.side / 2)),
        93,
      )
  }
  function pack(a: (Target | undefined)[], base: number, dest: Float32Array) {
    a.forEach((q, i) => {
      if (!q) return
      const ring = base === 60,
        at = base + i * (ring ? 9 : 7)
      dest[at + q.k] = q.amount
      if (q.k === 1 || q.k === 2) dest[at + (ring ? 5 : 4)] = 1
      if (ring) {
        dest[at + 6] = q.d / (kit?.ring ?? 64 * scale)
        dest[at + 7] = Math.sin(q.a)
        dest[at + 8] = Math.cos(q.a)
      } else {
        dest[at + 5] = q.d / (kit?.dome ?? 288 * scale)
        dest[at + 6] = q.a / half
      }
    })
  }
  const cones = select(dome, wires, 0, 7, true),
    nearby = select(ring, wires, 60, 9, true, kit?.filters)
  pack(cones, 0, v)
  pack(nearby, 60, v)
  if (kit?.broadcast && commit) {
    const seen: Target[] = []
    for (const [items, base, width, key] of [
      [cones, 0, 7, 'dome'],
      [nearby, 60, 9, 'ring'],
    ] as const) {
      if (w.ticks - (t.samples?.[key] ?? -Infinity) < 60 / (kit.scans[key] ?? 10)) continue
      items.forEach((q, i) => {
        if (q?.k === 0 && wires.includes(base + i * width)) seen.push(q)
      })
    }
    const ore = seen.sort(byDistance)[0]
    if (ore) {
      const theta = t.angle + ore.a
      const x = (t.x + Math.cos(theta) * ore.d + w.side) % w.side,
        y = (t.y + Math.sin(theta) * ore.d + w.side) % w.side
      const previous = w.reports.find((r) => r.from === t.id && r.at < w.ticks)
      w.reports = w.reports.filter((r) => r.from !== t.id || r === previous)
      w.reports.unshift({ x, y, from: t.id, at: w.ticks })
    }
  }
  if (wires.some((i) => i >= 21 && i < 42)) {
    for (let j = 0; j < 21; j += 7)
      if (wires.some((i) => i >= 21 + j && i < 28 + j)) v.set(t.prev.subarray(j, j + 7), 21 + j)
  } else v.set(t.prev, 21)
  const touchIndex = [0, 2, 2, 1, 3]
  const touchEnabled = wires.some((i) => (i >= 42 && i < 54) || i === 109 || i === 110)
  const contacts = all.filter((x) =>
    touchEnabled ? x.contact : x.d <= [10, 16, 16, 6, 3][x.k] + (kit?.radius ?? 16),
  )
  if (v.length >= 124) {
    const radius = kit?.ring ?? 64 * scale
    let distance = Infinity
    v.set(
      [
        t.material / 12,
        (t.spores ?? 0) / 12,
        +contacts.some((q) => q.k === 3 && !q.kind),
        +contacts.some((q) => q.kind === 'spore'),
        (t.drillHeat ?? 0) / 100,
        +!!t.drillLocked,
        +(wires.includes(113) && drillContact(w, t)),
        (t.gunHeat ?? 0) / 100,
        +!!t.gunLocked,
        t.cd[0] / 1.5,
      ],
      107,
    )
    for (const m of w.living?.meteors ?? []) {
      const x = delta(m.x - t.x),
        y = delta(m.y - t.y),
        d = Math.hypot(x, y)
      const range = Math.max(radius, m.outer + (kit?.radius ?? 16))
      if (d > range || d >= distance || m.at < w.ticks) continue
      distance = d
      v.set(
        [
          +(m.damage > 0 || m.force > 0),
          d / range,
          x / (d || 1),
          y / (d || 1),
          Math.min(1, (m.at - w.ticks) / 180),
        ],
        117,
      )
    }
    v[122] = nearby[0]?.charge ?? 0
    v[123] = nearby[0]?.hp ?? 0
    if (v.length > 124) v[124] = +(t.l.b.bin.includes(14) && !t.boostTicks)
  }
  if (wires.some((i) => i >= 42 && i < 54)) {
    for (let i = 0; i < 3; i++) {
      const n = contacts.findIndex((q) => wires.includes(42 + i * 4 + touchIndex[q.k]))
      if (n >= 0) v[42 + i * 4 + touchIndex[contacts.splice(n, 1)[0].k]] = 1
    }
  } else contacts.slice(0, 3).forEach((q, i) => (v[42 + 4 * i + touchIndex[q.k]] = 1))
  const speed = stats(t.l.b.s).speed
  v.set([t.hp / 100, load(t) / 12, Math.cos(t.angle), Math.sin(t.angle), t.vx / speed, t.vy / speed], 54)
  if (v.length >= 149) {
    v[147] = Number(load(t) >= 12)
    v[148] = Number(t.jamTicks === 30)
  }
  let memoryDue = true
  if (kit) {
    const samples = t.samples ?? {}
    for (const key of channels) {
      const [start, end] = spans[key]
      if (start >= v.length) continue
      const last = samples[key]
      if (last !== undefined && w.ticks - last < 60 / (kit.scans[key] ?? 10)) {
        v.set(t.last.subarray(start, end), start)
        if (key === 'body' && v.length >= 149) v.set(t.last.subarray(147,149),147)
        if (key === 'lidar' && v.length >= 147) v.set(t.last.subarray(131, 147), 131)
        if (key === 'memory') memoryDue = false
      } else if (commit) samples[key] = w.ticks
    }
    if (commit) t.samples = samples
  }
  if (commit) {
    if (memoryDue) {
      t.prev.fill(0)
      if (wires.some((i) => i >= 21 && i < 42)) {
        // Keep the assignments, including empty slots, of the previous memory scan.
        pack(select(dome, wires, 21, 7), 0, t.prev)
      } else pack(dome.slice(0, 3), 0, t.prev)
    }
    t.last = v
  }
  return v
}
function stopMaterialSearch(w: World, t: Tank, p: Record<string, number>) {
  const cargo = load(t)
  const limit = value(w, t, p, 'searchMax')
  return (limit > 0 && cargo >= limit) || (cargo >= 12 && (!!w.adaptive || value(w, t, p, 'fullPickup') > 0))
}

// In a frozen expedition with material-only ring slots, steering can affect
// health and discovery, but cannot grant rewards. Use the same nearest visible
// material, tie order, search cutoff and cruise damage without scanning ore,
// walls behind distant objects, projectiles or the other 199 hulls.
function materialSteering(w: World, t: Tank, p: Record<string, number>, index?: SensingIndex) {
  const { wires, kit } = t.l.b.s
  const slots = Number(wires.includes(63)) + Number(wires.includes(72)) + Number(wires.includes(81))
  if (!slots) return
  const range = kit?.ring ?? 64 * p.sense
  const { delta } = geometry(w.side)
  const nearest: { d: number; x: number; y: number; m: World['loot'][number] }[] = []
  for (const m of index?.loot?.candidates(t, range) ?? w.loot) {
    if (m.kind !== 'material') continue
    const x = delta(m.x - t.x),
      y = delta(m.y - t.y)
    if (Math.abs(x) > range || Math.abs(y) > range) continue
    const d = Math.hypot(x, y)
    if (
      d <= 1e-6 ||
      d > range ||
      (nearest.length === slots && nearest[slots - 1].d <= d) ||
      !visible(w, t, m)
    )
      continue
    let at = nearest.length
    while (at && nearest[at - 1].d > d) at--
    nearest.splice(at, 0, { d, x: x / d, y: y / d, m })
    if (nearest.length > slots) nearest.pop()
  }
  const speed = stats(t.l.b.s).speed
  let away = 0
  for (const q of nearest) {
    if (!q.m.seenBy.includes(t.species)) {
      q.m.seenBy.push(t.species)
      w.groups[t.species].seen++
    }
    away += Math.max(0, -(t.vx * q.x + t.vy * q.y) / speed / nearest.length)
  }
  if (stopMaterialSearch(w, t, p)) return
  if (!nearest.length) {
    const v = Math.hypot(t.vx, t.vy)
    if (v >= 20) away = v / speed
  }
  const lost = Math.min(
    protectedTank(w, t) ? Infinity : t.hp,
    (value(w, t, p, 'cruise') / 0.4) * away * dt,
  )
  if (lost > 0) damage(w, t, lost, true)
}
function materialOnly(i: number) {
  if (i < 54) return false
  if (i < 60 || i >= 87) return true
  const channel = (i - 60) % 9
  return channel === 3 || channel >= 6
}
export function steering(w: World, t: Tank, p: Record<string, number>, index?: SensingIndex) {
  if (
    w.deposits &&
    w.rewardsEnabled === false &&
    !t.l.b.s.kit?.filters &&
    t.l.b.s.wires.every(materialOnly)
  )
    return materialSteering(w, t, p, index)
  const { delta } = geometry(w.side)
  const kit = t.l.b.s.kit,
    speedLimit = stats(t.l.b.s).speed
  const ringOnly = Boolean(
    w.deposits && w.rewardsEnabled === false && t.l.b.s.wires.every((i) => i >= 54),
  )
  const { dome, ring, orePoints } = targets(w, t, p.sense, !ringOnly, index, ringOnly),
    wires = t.l.b.s.wires
  // Use observe's actual slot allocation, including anonymous geometry slots.
  // Never score a hidden class, or mistake a filtered spore for material.
  const detected = (base: number, width: number) => (q: Target | undefined, i: number): q is Target =>
    !!q && !q.kind && wires.includes(base + i * width + q.k)
  const ringSlots = select(ring, wires, 60, 9, true, kit?.filters),
    domeSlots = select(dome, wires, 0, 7, true),
    close = ringSlots.filter(detected(60, 9)),
    far = domeSlots.filter(detected(0, 7))
  const sensed = [...close, ...far]
  const relevant = (q: Target) =>
    !w.escort || escortTarget(w, t, { x: t.x + q.x * q.d, y: t.y + q.y * q.d })
  const mat = sensed.filter((q) => q.k === 3 && relevant(q)),
    shots = sensed.filter((q) => q.k === 4 && q.shot!.species !== t.species)
  const drip = (v: number, key: string) => reward(w, t, v, key, undefined, true)
  const rate = (key: string) => value(w, t, p, key)
  // Keep the marker visible on the way home, but stop rewarding trips back to the mine.
  const lesson=w.adaptive
  if(lesson){
    const row=lesson.visible[t.id]={} as Record<string,number>
    for(const q of sensed) {
      if (q.k !== 0 && q.k !== 3) continue
      const k=q.k===0?'toOre':'toMaterial'
      row[k]=Math.min(row[k]??Infinity,q.d)
    }
  }
  if (receives(w, t) && (!lesson || (lesson.marker?.x===w.marker.x && lesson.marker?.y===w.marker.y && lesson.markerTick!==w.ticks)) &&
      !(lesson && w.home && load(t)>=12) && !(w.miningRoute?.followMarker && (t.species === 0 || w.crewState?.members[t.species]) && stopMaterialSearch(w, t, p))) {
    const m = w.marker,
      dx = delta(m.x - t.x),
      dy = delta(m.y - t.y),
      d = Math.hypot(dx, dy)
    // Hold the marker still across this physics step, including boundary crossings.
    const previous = Math.hypot(delta(dx + t.vx * dt), delta(dy + t.vy * dt))
    const progress = Math.max(-dt, Math.min(dt, guardProgress(w,t,'marker',previous,d) / 150))
    if (progress > 0) {
      drip(rate('markerToward') * progress, 'markerToward')
      drip(-rate('markerAvoid') * progress, 'markerAvoid')
    } else {
      drip(-rate('markerAway') * progress, 'markerAway')
      drip(rate('markerLeave') * progress, 'markerLeave')
    }
    if (Math.abs(d - rate('markerRadius')) <= rate('markerBand'))
      drip(rate('markerStay') * dt, 'markerStay')
  }
  const next: Record<number, number> = {},
    angles: Record<number, number> = {}
  for (const k of [3, 0]) {
    if (k && stopMaterialSearch(w, t, p)) continue
    if (!k && ((lesson && load(t)>=12) || (t.l.b.bin.includes(10) && fullDrillPenalty(w,t,p)>0))) continue
    if (!k && w.escort && w.objectives && !lesson?.config.replace) {
      const cursor = w.objectives.showing ? w.escort.demo : w.objectives.units[t.id]
      const stage = w.objectives.steps[cursor?.index ?? 0]
      if (stage !== 'localCut' && stage !== 'remoteCut') continue
    }
    const gain = k ? rate('approachMaterial') : rate('approachOre')
    const nr = [60, 69, 78].filter((i) => wires.includes(i + k)).length,
      nd = [0, 7, 14].filter((i) => wires.includes(i + k)).length
    if (!(nr + nd)) continue
    for (const list of [close, far]) {
      const radius = list === close ? (kit?.ring ?? 64 * p.sense) : (kit?.dome ?? 288 * p.sense)
      const selected = list.filter((q) => q.k === k)
      const visible = k
        ? selected
        : orePoints
            .filter(
              (q) =>
                selected.some((o) => o.id === q.id) &&
                q.d <= radius &&
                (list === close || Math.abs(q.a) <= (kit ? (kit.arc * Math.PI) / 360 : defaultHalf)),
            )
            .sort(byDistance)
            .slice(0, list === close ? nr : nd)
      for (const q of visible) {
        if (!relevant(q)) continue
        if (!(q.id in next) && q.id in t.near && q.d < radius) {
          const previous = t.near[q.id]
          const delta = guardProgress(w,t,(k?'m':'o')+q.id,previous,q.d)
          // Sample the same weight in both directions so oscillating earns nothing.
          const distance = k ? q.d : (previous + q.d) / 2
          const progress = delta * (2 - (1.65 * distance) / radius)
          if (delta > 0) drip(gain * progress, k ? 'подход_материал' : 'подход_руда')
          else if (!k && delta < 0) drip(rate('awayOre') * progress, 'от_руды')
        }
        next[q.id] = Math.min(next[q.id] ?? Infinity, q.d)
        if (k && list === far) {
          const change = Math.abs(t.bearings[q.id]) - Math.abs(q.a)
          if (change)
            drip(
              Math.sign(change) *
                Math.min(1, Math.abs(change) / turn) *
                (change > 0 ? rate('domeCenter') : rate('domeOff')) *
                dt,
              change > 0 ? 'к_центру' : 'от_центра',
            )
          angles[q.id] = q.a
        }
      }
    }
    if (k) {
      let away = 0,
        toward = 0
      for (const q of mat) {
        const speed = (t.vx * q.x + t.vy * q.y) / speedLimit / mat.length
        toward += Math.max(0, speed)
        away += Math.max(0, -speed)
      }
      drip(toward * rate('aim') * dt, 'к_материалу')
      drip(-away * rate('aimAway') * dt, 'от_материала')
      const speed = Math.hypot(t.vx, t.vy)
      if (!mat.length && speed >= 20) away = speed / speedLimit
      const lost = Math.min(protectedTank(w, t) ? Infinity : t.hp, (rate('cruise') / 0.4) * away * dt)
      if (lost > 0) {
        drip((-40 * lost) / Math.max(15, t.hp), mat.length ? 'ход_от_куска' : 'ход_без_куска')
        damage(w, t, lost, true)
      }
    }
  }
  t.near = next
  t.bearings = angles
  for (const q of shots) {
    const s = q.shot!,
      rel =
        ((((s.vx - t.vx) * q.x + (s.vy - t.vy) * q.y) / 550) *
          (2 - (1.65 * q.d) / (kit?.ring ?? 64 * p.sense))) /
        shots.length
    drip(
      rel * dt * (rel > 0 ? rate('dodgeBullet') : rate('chaseBullet')),
      rel > 0 ? 'уклонение' : 'на_пулю',
    )
  }
  const species = t.species
  const ringOn = [63, 72, 81].some((i) => wires.includes(i)),
    domeOn = [3, 10, 17].some((i) => wires.includes(i))
  for (const m of w.loot)
    if (
      !m.seenBy.includes(species) &&
      ((ringOn && close.some((q) => q.k === 3 && q.id === m.id)) ||
        (domeOn && far.some((q) => q.k === 3 && q.id === m.id)))
    ) {
      w.groups[species].seen++
      m.seenBy.push(species)
    }
}
