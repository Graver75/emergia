import { validateAdaptive, type Adaptive, type AdaptiveRule } from '../assistant/adaptive'
import { type World, type Tank, type Point, reward, hull, angle } from './state'
import { geometry } from './geometry'
import { load, spawnSpore, recordLiving } from './cargo'
import { noteCrewEvent, prepareLaunch, launchMember } from './crew'
import { contact, addWall, tileAt } from './walls'
import { mote } from './physics'
import { initNests } from './migo'
import { reachable } from './maps'
import { boosting } from './boost'
import { escortTarget } from './escort'

type Counts = Record<string, number>
type Position = Point & { hp: number; shots: number; boost: boolean; hot: boolean; wall: boolean }
type Progress = {
  count: number
  seconds: number
  latched: boolean
  active?: boolean
  suppressed?: boolean
  satisfied?: boolean
  blocked?: boolean
  since: Counts
  base?: Counts
}
export type AdaptiveState = {
  config: Adaptive
  start: number
  turn: number
  passed: boolean
  missed: string
  events: Counts
  actors: Record<number, Counts>
  progress: Progress[]
  log: { tick: number; title: string }[]
  last: Record<number, Position>
  best: Record<number, Counts>
  paid: Counts
  visited: Record<string, boolean>
  warnings?: Record<number, Counts>
  pilotVelocity?: Point
  boostPath?: Counts
  orientation?: Counts
  drift?: Point
  marker?: Point
  markerTick?: number
  demo: boolean
  visible: Record<number, Counts>
  danger: Counts
}
function fresh(config: Adaptive, start: number, turn: number, demo: boolean): AdaptiveState {
  return {
    config,
    start,
    turn,
    passed: false,
    missed: config.rules.find((r) => r.required)?.title ?? '',
    events: {},
    actors: {},
    progress: config.rules.map(() => ({ count: 0, seconds: 0, latched: false, since: {} })),
    log: [],
    last: {},
    best: {},
    paid: {},
    visited: {},
    demo,
    visible: {},
    danger: {},
  }
}
export function installAdaptive(w: World, input: unknown, ids: string[], turn = 0) {
  if (w.deposits) throw Error('Сценарии доступны только в лаборатории')
  const config = validateAdaptive(input, ids)
  for (const r of config.rules) {
    if (r.scope === 'self' && (r.actor ?? 0) >= w.groups.length)
      throw Error('Нет участника для «' + r.title + '»')
    if (
      (r.action === 'faster' ||
        r.action === 'slower' ||
        r.metric === 'toOperator' ||
        r.metric === 'operatorTurn') &&
      !w.escort
    )
      throw Error('Нужен учебный оператор')
    if (r.metric === 'toBase' && !w.home) throw Error('Нужна база для «' + r.title + '»')
    if (r.metric === 'toAlly' && w.tanks.length < 2 && w.crewState?.omit == null)
      throw Error('Добавь напарника')
  }
  if (config.initialHp !== undefined)
    for (const unit of w.tanks) if (unit.species === 0) unit.hp = config.initialHp
  for (const r of config.rules) if (r.action === 'launch') prepareLaunch(w, r.participant!)
  w.adaptive = fresh(config, w.ticks, turn, false)
}
function log(w: World, title: string) {
  const a = w.adaptive!
  a.log.push({ tick: w.ticks, title })
  if (a.log.length > 20) a.log.shift()
}
function increment(c: Counts, k: string, n: number) {
  c[k] = (c[k] ?? 0) + n
}
function record(c: Counts, key: string, n: number) {
  increment(c, key, n)
  if (key === 'deliver') {
    c.trip = Math.max(c.trip ?? 0, n)
    c.firstTrip ??= n
    increment(c, 'trips', 1)
  }
}
export function recordLessonEvent(w: World, t: Tank, key: string, amount = 1, where?: Point) {
  if (amount <= 0 || !Number.isFinite(amount)) return
  const demo = w.teacher !== null || w.piloting || w.mode === 'random' || w.mode === 'manual'
  if (w.crewState && !demo) noteCrewEvent(w, t, key, amount)
  const a = w.adaptive
  if (!a || a.demo !== demo) return
  const actor = (a.actors[t.species] ??= {})
  function note(name: string) {
    record(a!.events, name, amount)
    record(actor, name, amount)
    for (const [i, r] of a!.config.rules.entries()) {
      if (r.metric === name && r.zone && geometry(w.side).dist(where ?? t, point(w, r)) <= r.zone) {
        record(a!.events, 'zone' + i, amount)
        record(actor, 'zone' + i, amount)
      }
    }
  }
  note(key)
  if (key === 'deliver' || key === 'deliverSpore') {
    for (const c of [actor, a.events]) {
      c.sameTrip = (t.spores ?? 0) > 0 ? t.material : 0
      c.tripSpores = t.spores ?? 0
    }
  }
  if (
    where &&
    (key === 'cut' || key === 'pickup') &&
    w.marker.active &&
    geometry(w.side).dist(where, w.marker) <= 110
  )
    note(key === 'cut' ? 'remoteCut' : 'remotePickup')
  if (key === 'deliver' || key === 'cut' || key === 'pickup') {
    delete a.best[t.id]
    a.paid[t.id] = 0
  }
}
function rotate(w: World, r: AdaptiveRule) {
  let x = r.x ?? 0,
    y = r.y ?? 0
  for (let i = 0; i < w.adaptive!.turn; i++) [x, y] = [-y, x]
  return { x, y }
}
function point(w: World, r: AdaptiveRule) {
  const { x, y } = rotate(w, r)
  return { x: x + w.side / 2, y: y + w.side / 2 }
}
function act(w: World, r: AdaptiveRule) {
  const p = point(w, r),
    action = r.action
  if (action === 'none') return true
  if (action === 'removeMarker') {
    w.marker.active = false
    delete w.adaptive!.drift
    return true
  }
  if (action === 'slower' || action === 'faster') {
    if (!w.escort) return false
    w.escort.config = {
      ...w.escort.config,
      speed: Math.max(20, Math.min(120, w.escort.config.speed + (action === 'faster' ? 10 : -10))),
    }
    return true
  }
  if (Math.min(p.x, p.y, w.side - p.x, w.side - p.y) < 16) return false
  if (action === 'launch') return launchMember(w, r.participant!, p)
  if (action === 'open') {
    const id = tileAt(w, p)
    if (!w.walls.includes(id)) return false
    w.walls = w.walls.filter((q) => q !== id)
    return true
  }
  if (contact(w, p, 6)) return false
  if (action === 'marker') {
    const v = rotate(w, { ...r, x: r.vx ?? 0, y: r.vy ?? 0 })
    w.adaptive!.drift = v.x || v.y ? v : undefined
    w.marker = { ...p, active: true, at: w.ticks, vx: v.x, vy: v.y, targets: null }
    return true
  }
  if (action === 'close') {
    const old = w.walls
    if (!addWall(w, p)) return false
    if (
      w.tanks.some(
        (t) =>
          hull(t, w.side).some((q) => contact({ side: w.side, walls: [tileAt(w, p)] }, q, q.r)) ||
          (w.home && !reachable(w, t, t.l.b.s.kit?.radius ?? 16)(w.home)),
      )
    ) {
      w.walls = old
      return false
    }
    return true
  }
  const { dist } = geometry(w.side)
  if (action === 'meteor' || action === 'nest' || action === 'patrol') {
    const s = (w.living ??= { meteors: [], nextRain: 2147483647, oreCap: 256, mobs: [], nests: [] })
    if (action === 'meteor') {
      if (s.meteors.length >= 8) return false
      const meteor = {
        id: w.obj++,
        ...p,
        at: w.ticks + 180,
        inner: 48,
        outer: 96,
        damage: 40,
        force: 200,
        chunks: [],
      }
      s.meteors.push(meteor)
      recordLiving(w, { type: 'meteor-warning', meteor })
    } else {
      if (
        s.nests.length >= 4 ||
        contact(w, p, 115) ||
        w.tanks.some((t) => dist(t, p) < 120) ||
        (w.home && dist(w.home, p) < 140)
      )
        return false
      const turret = { x: geometry(w.side).wrap(p.x + 80), y: p.y }
      initNests(w, s, { nest: p, turret })
      if (action === 'patrol') {
        const nest = s.nests.at(-1)!.id
        ;(s.patrols ??= []).push({
          nest,
          seed: w.seed ^ Math.imul(nest, 0x259c34ab),
          next: 0,
          travelled: 0,
        })
      }
    }
    return true
  }
  if (
    w.loot.length >= 500 ||
    w.ores.length >= 300 ||
    w.tanks.some((t) => hull(t, w.side).some((q) => dist(q, p) < q.r + 11)) ||
    w.ores.some((o) => o.chunks.some((c) => dist(c, p) < 16)) ||
    w.loot.some((m) => dist(m, p) < 8) ||
    (w.home && dist(w.home, p) < 50)
  )
    return false
  if (action === 'ore') w.ores.push({ id: w.obj++, chunks: [p] })
  else if (action === 'spore') return !!spawnSpore(w, p)
  else mote(w, p)
  return true
}
function match(v: number, r: AdaptiveRule) {
  if (!Number.isFinite(v)) return false
  switch (r.op) {
    case '<':
      return v < r.value
    case '>':
      return v > r.value
    case '==':
      return Math.abs(v - r.value) < 1e-8
    case '<=':
      return v <= r.value + 1e-8
    case '>=':
      return v >= r.value - 1e-8
  }
}
function value(w: World, t: Tank, r: AdaptiveRule) {
  const { dist } = geometry(w.side),
    a = w.adaptive!
  switch (r.metric) {
    case 'sporeAvailable':
      return Number(w.loot.some((item) => item.spores))
    case 'oreAvailable':
      return Number(w.ores.some((ore) => ore.chunks.length))
    case 'powered':
      return Number(t.fuel > 0)
    case 'boostDistance':
      return a.boostPath?.[t.id] ?? 0
    case 'toTurret':
    case 'toPatrol':
      return Math.min(
        ...(w.living?.mobs ?? [])
          .filter((m) => m.kind === (r.metric === 'toTurret' ? 'turret' : 'scout') && m.hp > 0)
          .map((m) => dist(t, m)),
      )
    case 'turretDown':
      return Number(
        w.living?.mobs.some(
          (m) => m.kind === 'turret' && m.hp <= 0 && (!r.zone || dist(point(w, r), m) <= r.zone),
        ) ?? false,
      )
    case 'boosting':
      return Number(boosting(t.boostTicks))
    case 'moving':
      return Number(Math.hypot(t.vx, t.vy) > 3)
    case 'hp':
      return t.hp
    case 'fuel':
      return t.fuel
    case 'seconds':
      return (w.ticks - a.start) / 60
    case 'speed':
      return Math.hypot(t.vx, t.vy)
    case 'load':
      return load(t)
    case 'material':
      return t.material
    case 'spores':
      return t.spores ?? 0
    case 'heat':
      return t.drillHeat ?? 0
    case 'marker':
      return Number(w.marker.active)
    case 'toMarker':
      return w.marker.active ? dist(t, w.marker) : NaN
    case 'toOperator':
      return w.operator ? dist(t, w.operator) : NaN
    case 'toPoint':
      return dist(t, point(w, r))
    case 'toBase':
      return w.home ? dist(t, w.home) : NaN
    case 'toOre':
    case 'toMaterial':
      return a.visible[t.id]?.[r.metric] ?? NaN
    case 'toAlly':
      return Math.min(...w.tanks.filter((u) => u !== t).map((u) => dist(t, u)))
    case 'danger':
      return Number(a.danger[t.id] === 1)
    case 'outside':
      return a.danger[t.id] === 0 ? 1 : 0
    default:
      return a.actors[t.species]?.[r.metric] ?? 0
  }
}
const measured = new Set([
  'sporeAvailable',
  'oreAvailable',
  'powered',
  'boostDistance',
  'toTurret',
  'toPatrol',
  'turretDown',
  'boosting',
  'moving',
  'seconds',
  'hp',
  'fuel',
  'speed',
  'load',
  'material',
  'spores',
  'heat',
  'marker',
  'toMarker',
  'toOperator',
  'toPoint',
  'toBase',
  'toOre',
  'toMaterial',
  'toAlly',
  'danger',
  'outside',
])
const records = new Set(['trip', 'firstTrip', 'sameTrip', 'tripSpores'])
const crossings = new Set(['crossX', 'crossY'])
function reading(w: World, r: AdaptiveRule, i: number, t?: Tank): number {
  const a = w.adaptive!
  if (measured.has(r.metric)) {
    if (!t) {
      if (['seconds', 'marker', 'sporeAvailable', 'oreAvailable'].includes(r.metric))
        return value(w, w.tanks[0], r)
      return w.tanks.filter((u) => u.hp > 0).reduce((sum, u) => sum + reading(w, r, i, u), 0)
    }
    if (r.zone && r.metric !== 'turretDown' && geometry(w.side).dist(t, point(w, r)) > r.zone) return NaN
    return value(w, t, r)
  }
  const key = crossings.has(r.metric)
    ? 'cross' + i
    : r.zone && !records.has(r.metric) && r.metric !== 'trips'
      ? 'zone' + i
      : r.metric
  return (t ? a.actors[t.species] : a.events)?.[key] ?? 0
}
function snapshot(w: World, r: AdaptiveRule, i: number) {
  const base: Counts = {}
  if (r.scope === 'team') base[-1] = reading(w, r, i)
  else for (const t of w.tanks) base[t.species] = reading(w, r, i, t)
  return base
}
function cumulative(r: AdaptiveRule) {
  return !measured.has(r.metric) && !records.has(r.metric)
}
// Use a single world snapshot. Resolve exclusive priorities before committing effects.
function evaluate(w: World) {
  const a = w.adaptive!,
    rules = a.config.rules,
    live = w.tanks.filter((t) => t.hp > 0)
  if (!live.length) {
    a.passed = false
    for (const p of a.progress) {
      p.active = false
      p.since = {}
    }
    return
  }
  const winners = new Map<string, number>(),
    ready: { i: number; who: Tank[] }[] = []
  for (const [i, r] of rules.entries()) {
    const p = a.progress[i]
    p.seconds = 0
    p.active = false
    if ((r.after && !a.progress[r.after - 1].count) || (r.while && !a.progress[r.while - 1].active)) {
      p.since = {}
      p.latched = false
      if (r.while && cumulative(r)) p.base = snapshot(w, r, i)
      continue
    }
    const participants = r.scope === 'self' ? live.filter((t) => t.species === (r.actor ?? 0)) : live
    const held = (key: number, v: number, subject = key) => {
      if (!match(v - (p.base?.[subject] ?? 0), r)) {
        delete p.since[key]
        return false
      }
      const ticks = w.ticks - (p.since[key] ??= w.ticks) + 1
      p.seconds = Math.max(p.seconds, ticks / 60)
      return ticks >= Math.ceil(r.hold * 60)
    }
    const who =
      r.scope === 'team'
        ? held(-1, reading(w, r, i))
          ? live
          : []
        : participants.filter((t) => held(t.id, reading(w, r, i, t), t.species))
    const total = w.crewState?.members.filter((m) => !m.waiting).length ?? 1
    const enough =
      r.scope !== 'all' ||
      (who.length === participants.length &&
        new Set(who.map((t) => t.species)).size >= total - Number(w.crewState?.omit != null))
    if (!who.length || !enough) {
      p.latched = false
      continue
    }
    p.active = true
    if (r.group) {
      const current = winners.get(r.group)
      if (current === undefined || rules[current].priority < r.priority) winners.set(r.group, i)
    }
    if (!p.latched && p.count < r.limit) ready.push({ i, who })
  }
  for (const { i, who } of ready) {
    const r = rules[i],
      p = a.progress[i]
    if (r.group && winners.get(r.group) !== i) {
      if (!p.suppressed)
        log(w, r.title + ' · уступает цели «' + rules[winners.get(r.group)!].title + '»')
      p.suppressed = true
      continue
    }
    p.suppressed = false
    p.latched = true
    if (!act(w, r)) {
      if (r.action === 'launch') p.latched = false
      if (!p.blocked) log(w, r.title + ' · действие недоступно в этой точке')
      p.blocked = true
      continue
    }
    p.blocked = false
    p.count++
    if (p.count === 1)
      for (const [j, next] of rules.entries()) {
        if (next.after === i + 1 && cumulative(next)) a.progress[j].base = snapshot(w, next, j)
      }
    if (
      p.count < r.limit &&
      cumulative(r) &&
      r.value > 0 &&
      (r.op === '>=' || r.op === '==' || r.op === '>')
    ) {
      p.base = snapshot(w, r, i)
      p.since = {}
      p.latched = false
    }
    if (r.reward && w.mode === 'train' && w.teacher === null && !a.demo) {
      const targets = r.scope === 'any' ? who.slice(0, 1) : who
      for (const t of targets) reward(w, t, r.reward / targets.length, 'урок_' + (i + 1))
    }
    const credited = r.reward && w.mode === 'train' && w.rewardsEnabled && !a.demo
    log(w, r.title + ' · ' + p.count + (credited ? ' · ' + (r.reward > 0 ? '+' : '') + r.reward : ''))
  }
  const alternatives = new Set<string>()
  for (const [i, r] of rules.entries()) {
    const p = a.progress[i]
    const safety = cumulative(r) && (r.op === '<' || r.op === '<=' || (r.op === '==' && r.value === 0))
    p.satisfied = p.count > 0 && (!(r.current || safety) || !!p.active)
    if (r.required && r.either && p.satisfied) alternatives.add(r.either)
  }
  a.missed =
    rules.find(
      (r, i) => r.required && !a.progress[i].satisfied && !(r.either && alternatives.has(r.either)),
    )?.title ?? ''
  a.passed = !a.demo && !a.missed && rules.some((r) => r.required)
}
function position(t: Tank, wall = false): Position {
  return {
    x: t.x,
    y: t.y,
    hp: t.hp,
    shots: t.shots,
    boost: boosting(t.boostTicks),
    hot: !!t.drillLocked,
    wall,
  }
}
export function beforeLessonTick(w: World) {
  let a = w.adaptive!
  const demo = w.teacher !== null || w.piloting || w.mode === 'random' || w.mode === 'manual'
  if (a.demo !== demo) {
    if (!demo)
      for (const r of a.config.rules)
        if (r.action === 'launch' && w.tanks.some((t) => t.species === r.participant))
          prepareLaunch(w, r.participant!)
    w.adaptive = a = fresh(a.config, w.ticks - 1, a.turn, demo)
  }
  if (a.drift && w.marker.active) {
    const { wrap } = geometry(w.side)
    const p = { x: wrap(w.marker.x + a.drift.x / 60), y: wrap(w.marker.y + a.drift.y / 60) }
    if (contact(w, p, 1)) {
      a.drift.x *= -1
      a.drift.y *= -1
    } else Object.assign(w.marker, p)
    Object.assign(w.marker, { at: w.ticks, vx: a.drift.x, vy: a.drift.y })
    if (a.marker) a.marker = { x: w.marker.x, y: w.marker.y }
  }
  if (
    a.marker?.x !== (w.marker.active ? w.marker.x : undefined) ||
    a.marker?.y !== (w.marker.active ? w.marker.y : undefined)
  ) {
    for (const best of Object.values(a.best)) {
      delete best.marker
      delete best.pointMarker
    }
    a.markerTick = w.ticks
    a.marker = w.marker.active ? { x: w.marker.x, y: w.marker.y } : undefined
  }
  for (const t of w.tanks) {
    a.last[t.id] ??= position(t)
    ;(a.orientation ??= {})[t.id] ??= t.angle
  }
  a.visible = {}
}
export function afterLessonTick(w: World) {
  const a = w.adaptive!,
    { dist } = geometry(w.side)
  if (w.escort && w.operator) {
    const { vx, vy } = w.operator
    if (a.pilotVelocity && vx * a.pilotVelocity.x + vy * a.pilotVelocity.y < 0 && w.tanks.length)
      recordLessonEvent(w, w.tanks[0], 'operatorTurn')
    if (vx || vy) a.pilotVelocity = { x: vx, y: vy }
  }
  for (const t of w.tanks) {
    const last = a.last[t.id] ?? position(t)
    const wall = !!w.walls.length && hull(t, w.side).some((c) => contact(w, c, c.r))
    if (wall && !last.wall) recordLessonEvent(w, t, 'wall')
    if (boosting(t.boostTicks) && !last.boost) recordLessonEvent(w, t, 'boost')
    if (t.drillLocked && !last.hot) recordLessonEvent(w, t, 'overheat')
    if (t.shots > last.shots) recordLessonEvent(w, t, 'shots', t.shots - last.shots)
    if (last.hp > t.hp) recordLessonEvent(w, t, 'damage', last.hp - t.hp)
    const distance = dist(last, t)
    if (a.orientation && Math.abs(angle(t.angle - a.orientation[t.id])) >= Math.PI / 4) {
      recordLessonEvent(w, t, 'turn')
      a.orientation[t.id] = t.angle
    }
    const burst = (a.boostPath ??= {})
    burst[t.id] = boosting(t.boostTicks)
      ? (last.boost ? (burst[t.id] ?? 0) : 0) + (distance < 40 ? distance : 0)
      : 0
    if (distance > 0 && distance < 40) recordLessonEvent(w, t, 'travel', distance)
    // Test the swept segment in the unrotated exercise to avoid skipping a checkpoint.
    if (distance > 0 && distance < 40) {
      const { delta } = geometry(w.side)
      for (const [i, r] of a.config.rules.entries()) {
        if (!crossings.has(r.metric)) continue
        const c = point(w, r)
        let x = delta(last.x - c.x),
          y = delta(last.y - c.y),
          dx = delta(t.x - last.x),
          dy = delta(t.y - last.y)
        for (let n = 0; n < a.turn + Number(r.metric === 'crossY'); n++)
          [x, y, dx, dy] = [y, -x, dy, -dx]
        if (x < 0 && x + dx >= 0 && Math.abs(y - (x * dy) / dx) <= (r.zone ?? 40))
          recordLessonEvent(w, t, 'cross' + i)
      }
    }
    const tile = t.species + '_' + tileAt(w, t)
    if (!a.visited[tile]) {
      a.visited[tile] = true
      recordLessonEvent(w, t, 'tiles')
    }
    let danger = false
    for (const meteor of w.living?.meteors ?? []) {
      if (dist(meteor, t) > meteor.outer + (t.l.b.s.kit?.radius ?? 16)) continue
      danger = true
      const warnings = ((a.warnings ??= {})[meteor.id] ??= {})
      if (!warnings[t.id]) {
        recordLessonEvent(w, t, 'threats', 1, meteor)
        warnings[t.id] = 1
      }
    }
    if (danger || a.danger[t.id] === 1) a.danger[t.id] = Number(danger)
    const full = load(t) >= 12
    if (a.config.hints && !a.demo && w.mode === 'train' && w.rewardsEnabled && !full) {
      const scale = 1 - (w.ticks - a.start) / (60 * a.config.fade)
      if (scale > 0) {
        let near = Infinity,
          goal: Point | undefined
        const mines = w.course?.goal === 'mining' || (!w.course && w.ores.length > 0)
        if (mines && a.visible[t.id]?.toOre == null) {
          for (const o of w.ores)
            for (const c of o.chunks) {
              const d = dist(t, c)
              if (d < near && escortTarget(w, t, c)) {
                near = d
                goal = c
              }
            }
        } else if (
          !mines &&
          (w.course?.goal === 'pickup' || (w.course?.goal === 'delivery' && !load(t))) &&
          a.visible[t.id]?.toMaterial == null
        ) {
          for (const m of w.loot) {
            const d = dist(t, m)
            if (m.kind === 'material' && !m.spores && d < near) {
              near = d
              goal = m
            }
          }
        }
        if (goal && distance < 40) {
          const gain = guardProgress(w, t, 'hint', dist(last, goal), near)
          if (gain > 0) reward(w, t, gain * 0.001 * scale, 'подсказка', undefined, true)
        }
      }
    }
    a.last[t.id] = position(t, wall)
  }
  if (a.config.rules.length) evaluate(w)
  if (w.ticks % 120 === 0) {
    const ids = new Set(w.tanks.map((t) => t.id))
    for (const id of Object.keys(a.last).map(Number))
      if (!ids.has(id)) {
        if (a.boostPath) delete a.boostPath[id]
        if (a.orientation) delete a.orientation[id]
        delete a.last[id]
        delete a.paid[id]
        delete a.best[id]
        delete a.danger[id]
        for (const p of a.progress) delete p.since[id]
      }
  }
}
// The same patch of ground earns a travel bonus once until actual work or unloading.
export function guardProgress(w: World, t: Tank, key: string, previous: number, next: number) {
  const a = w.adaptive
  if (!a?.config.guard) return previous - next
  const best = (a.best[t.id] ??= {})
  const from = Math.min(previous, best[key] ?? previous)
  best[key] = Math.min(next, from)
  return next > previous ? previous - next : Math.max(0, from - next)
}
