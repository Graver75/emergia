import {
  advance,
  operatorHealth,
  position,
  release,
  resolveImpacts,
  settlePilot,
  repairSeconds,
  pilotRadius,
} from './operator'
import { boosting } from '../engine/boost'
import { capacity, emptyUsage, swarmLimit, usageWith } from './swarm'
import { geometry } from '../engine/geometry'
import { repairQuote, secondsLeft, stopped } from './economy'
import { appearance } from './appearance'
import { world, spawn, rates, type Point } from '../engine/state'
import { physics } from '../engine/loop'
import { sensingIndex } from '../engine/spatial'
import { execute, mote } from '../engine/physics'
import { observe, scanDue } from '../engine/senses'
import { deterministic } from '../brain/net'
import { group } from '../training/population'
import { stats, extent } from '../engine/design'
import { generate, recipe } from '../engine/maps'
import { byId, legacy, ready, type Trial } from './tree'
import { budget, unpack, starter } from './policy'
import originalCourier from '../protocol/courier-v1.json'
import { worldRules, type WorldId } from './worlds'
import { initLiving } from '../engine/living'
import { spawnSpore, recordLiving } from '../engine/cargo'

export function newArena(seed = 71831, worldId?: WorldId) {
  const w = world(seed, 'shared', 'Месторождение', [], 4096)
  w.worldId = worldId
  w.mode = 'frozen'
  w.rewardsEnabled = false
  w.bases = []
  w.deposits = []
  const config = recipe(seed)
  if (worldId) config.resources = worldRules(worldId).resources
  const map = generate(w, config)
  if (worldId) initLiving(w)
  for (const f of w.sheet.factors) f.on = false
  return { w, map, players: [] as Player[], events: [] as [string, string, Record<string, unknown>][] }
}
type Arena = ReturnType<typeof newArena>
export type Player = {
  key: string
  name: string
  level?: number
  tech: string[]
  revision: number
  proofs: Proof[]
  pin?: string
  bank: number
  spores?: number
  migoDiscovered?: boolean
  worlds?: WorldId[]
  lastArena?: string
  total: number
  earned?: number
  personal?: number
  deliveries?: number[]
  expeditionNo?: number
  expeditionSerial?: number
  expeditionStartedAt?: number
  lives?: {
    expedition: number
    startedAt?: number
    tank: number
    version: number
    seconds: number
    distance: number
    collected: number
    delivered: number
    trips: number
    full: number
    idle: number
    contacts: number
    lost?: number
  }[]
  custom?: boolean[]
  models: (typeof starter)[]
  operatorHp?: number
  repairStarted?: number
  pilotReadyAt?: number
  operating?: boolean
  freeAt?: number
  locks?: number[]
  repairSeq?: number
  marker: Point | null
  slots: {
    id: number
    version: number
    until: number
    launchAt?: number
    repair?: { token: number; price: number; due: number }
  }[]
}
export function join(a: Arena, key: string, name: string) {
  if (a.players.length >= 4) throw Error('Арена заполнена')
  const p: Player = {
    key,
    name,
    tech: [],
    revision: 0,
    proofs: [],
    bank: 0,
    spores: 0,
    migoDiscovered: false,
    total: 0,
    models: [structuredClone(starter)],
    marker: null,
    slots: [],
  }
  a.players.push(p)
  return p
}
export type Proof = { version: number; scenario: number; passed: Trial[]; summary: string }
export function migrate(p: Player) {
  p.spores ??= 0
  if (p.spores > 0) p.migoDiscovered = true
  if (!p.tech) {
    p.tech = [
      ...new Set([
        ...legacy(p.level ?? 0),
        'parallel',
        'walls',
        'procedural',
        'geometry',
        'density',
        'repeat',
        'mirror',
        'rotate',
        'interval',
        ...((p.level ?? 0) >= 2 ? ['mixed'] : []),
        ...((p.level ?? 0) >= 4 ? ['memory'] : []),
      ]),
    ]
    p.revision = 0
    p.proofs = []
    delete p.level
  }
}
function swarmUsage(a: Arena, p: Player) {
  return p.slots.reduce((sum, s) => usageWith(sum, stats(a.w.groups[s.id].b.s), 1), emptyUsage)
}
export function account(a: Arena, p: Player) {
  const { key, models, lives: _lives, ...profile } = p
  const i = a.players.indexOf(p)
  return {
    used: swarmUsage(a, p),
    ...profile,
    migoDiscovered: p.migoDiscovered === true,
    repair: repairSeconds(p),
    health: operatorHealth(p),
    freeIn: secondsLeft(p.freeAt),
    blocked: stopped(p.locks).map((t) => secondsLeft(t)),
    owner: i,
    base: a.map.bases[i],
    budget: budget(p.tech),
    versions: models.map((m) => m.spec.name),
    time: a.w.time,
  }
}
// A re-imported copy of the previous factory remains a factory, too.
function factoryWeights(model: typeof starter) {
  return model.weights['hidden.0.weight']?.length === originalCourier.weights['hidden.0.weight'].length
    ? originalCourier.weights
    : starter.weights
}
export function isPersonal(model: typeof starter) {
  const factory = factoryWeights(model)
  return Object.entries(model.weights).some(([k, v]) => {
    if (k.startsWith('value_head') || k === 'log_std') return false
    const initial = (factory as Record<string, number[]>)[k]
    return !initial || initial.length !== v.length || v.some((x, i) => Math.abs(x - initial[i]) > 1e-5)
  })
}
// Tiny edits to a factory file must not qualify as a trained submission.
export function candidate(model: typeof starter) {
  const factory = factoryWeights(model)
  let distance = 0
  for (const [key, values] of Object.entries(model.weights)) {
    if (key.startsWith('value_head') || key === 'log_std') continue
    const base = (factory as Record<string, number[]>)[key]
    if (!base || base.length !== values.length) return true
    for (let i = 0; i < values.length; i++) distance += (base[i] - values[i]) ** 2
  }
  return distance >= 0.05 ** 2
}
export function publish(p: Player, model: typeof starter, libraryChecked = false) {
  if (!libraryChecked && p.models.length >= 32) throw Error('Лимит публикаций')
  const b = unpack(model, p.tech)
  const custom = (p.custom ??= [])
  custom[p.models.length] = isPersonal(model)
  p.models.push({
    version: 1,
    kind: 'model',
    spec: b.s,
    weights: Object.fromEntries(
      Object.entries(b.p).map(([k, v]) => [k, Array.from(v)]),
    ) as typeof starter.weights,
  })
}
export function unlock(p: Player, id: string, revision: number) {
  const item = byId.get(id)
  if (
    !item ||
    (item.currency === 'spores' && p.migoDiscovered !== true) ||
    revision !== p.revision ||
    p.tech.includes(id)
  )
    throw Error('Обновите список исследований')
  if (
    !ready(
      item,
      p.tech,
      p.proofs.filter((t) => t.scenario === 1).flatMap((t) => t.passed),
    )
  )
    throw Error('Нужны зависимости или испытание')
  if (item.currency === 'spores') {
    if ((p.spores ?? 0) < item.cost) throw Error('Недостаточно спор Ми-Го')
    p.spores = (p.spores ?? 0) - item.cost
  } else {
    if (p.bank < item.cost) throw Error('Недостаточно груза')
    p.bank -= item.cost
  }
  p.tech.push(id)
  if (p.pin === id) delete p.pin
  p.revision++
}
function respawn(a: Arena, id: number) {
  const w = a.w,
    b = w.bases![id],
    { dist, wrap } = geometry(w.side)
  const radius = extent(w.groups[id].b.s.kit)
  const drivers = a.players.map(position)
  // Search outward, in deterministic order. Explicit spawn points only check walls.
  for (const [r, n] of [
    [48, 8],
    [88, 15],
    [128, 22],
    [168, 29],
  ]) {
    for (let j = 0; j < n; j++) {
      const angle = id * 2.399963 + (j * Math.PI * 2) / n
      const pos = { x: wrap(b.x + r * Math.cos(angle)), y: wrap(b.y + r * Math.sin(angle)) }
      if (
        w.tanks.some((t) => dist(t, pos) < radius + extent(t.l.b.s.kit) + 1) ||
        drivers.some((d) => d && dist(d, pos) < radius + pilotRadius + 1) ||
        w.ores.some((o) => o.chunks.some((c) => dist(c, pos) < radius + 10))
      )
        continue
      const born = spawn(w, id, pos)
      if (born) {
        // Keep old clips on phase zero. New fleets share the same 60 Hz clock
        // but spread their observations and decisions over the whole period.
        if (w.groups.length > 8) born.decisionOffset = id % stats(born.l.b.s).period
        born.vx = 50 * Math.cos(angle)
        born.vy = 50 * Math.sin(angle)
        return true
      }
    }
  }
  return false
}
function drop(w: Arena['w'], t: Arena['w']['tanks'][number]) {
  const cargo = t.material
  for (let j = 0; j < (t.spores ?? 0); j++) spawnSpore(w, t)
  if (t.spores) recordLiving(w, { type: 'sporeDrop', unit: t.id, amount: t.spores })
  t.spores = 0
  for (let j = 0; j < cargo; j++) mote(w, t, false, false, 0, 0, undefined, Math.min(1, cargo - j))
  t.material = 0
  return cargo
}
export function recover(a: Arena, p: Player, token: number, price: number) {
  const slot = p.slots.find((s) => s.repair?.token === token)
  if (!slot?.repair || slot.until <= a.w.time || slot.repair.due <= a.w.time)
    throw Error('Ремонт уже завершён')
  if (slot.repair.price !== price || p.bank < price) throw Error('Проверь стоимость ремонта и баланс')
  if (!respawn(a, slot.id)) throw Error('На базе пока нет места')
  p.bank -= price
  delete slot.repair
  a.events.push([p.key, 'tank_recovery', { version: slot.version, price, token }])
}
export function deploy(a: Arena, p: Player, version: number, count: number) {
  if (
    !Number.isInteger(version) ||
    !p.models[version] ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > swarmLimit
  )
    throw Error('Проверь версию и численность')
  const b = unpack(p.models[version], p.tech),
    w = a.w,
    lim = budget(p.tech)
  if (!p.tech.includes('mixed') && p.slots.some((s) => s.version !== version))
    throw Error('Для разных версий нужен «Смешанный рой». Сначала отзови экспедицию.')
  p.locks = stopped(p.locks)
  if (p.slots.length + count + p.locks.length > lim.count && p.locks.length)
    throw Error('Часть мест на ремонте')
  const free = capacity(lim, swarmUsage(a, p), p.slots.length + p.locks.length, stats(b.s))
  if (count > free.count)
    throw Error('Бюджет колонии исчерпан. Уменьши численность или отзови экспедицию.')
  if (!p.slots.length) {
    p.expeditionNo = Math.max(p.expeditionSerial ?? 0, p.expeditionNo ?? 0) + 1
    p.expeditionSerial = p.expeditionNo
  }
  for (let j = 0; j < count; j++) {
    let id = w.groups.findIndex((g) => g.b.s.removed)
    if (id < 0) id = w.groups.length
    const g = group(structuredClone(b))
    g.cap = 1
    g.quota = 0
    w.groups[id] = g
    w.bases![id] = a.map.bases[a.players.indexOf(p)]
    w.deposits![id] = 0
    if (w.sporeDeposits) w.sporeDeposits[id] = 0
    const slot: Player['slots'][number] = { id, version, until: w.time + 7200 }
    p.slots.push(slot)
    const delay = Math.floor(j / 8) * 0.5
    if (delay || !respawn(a, id)) slot.launchAt = w.time + (delay || 0.25)
  }
}
export function recall(a: Arena, p: Player, expired = false, version?: number, count?: number) {
  if (version !== undefined && (!Number.isInteger(version) || !p.tech.includes('mixed')))
    throw Error('Нужен смешанный рой')
  const w = a.w
  let selected: Set<Player['slots'][number]> | undefined
  if (count !== undefined) {
    const eligible = p.slots.filter(s => version === undefined || s.version === version)
    if (!p.tech.includes('split') || !Number.isInteger(count) || count < 1 || count > eligible.length)
      throw Error('Проверь число юнитов для отзыва и исследование «Разделение роя»')
    // Return empty units first. A slot in repair cannot immediately be reused.
    const cargo = new Map(w.tanks.map(t => [t.species, t.material + (t.spores ?? 0) * 100]))
    const loss = (s: Player['slots'][number]) => s.repair ? Infinity : (cargo.get(s.id) ?? 0)
    selected = new Set(eligible.sort((a,b) => loss(a)-loss(b)).slice(0, count))
  }
  if (!expired && position(p) && p.slots.every(s => selected ? selected.has(s) : version === undefined || s.version === version))
    throw Error('Сначала заверши эвакуацию Оператора')
  p.slots = p.slots.filter((s) => {
    if (selected && !selected.has(s)) return true
    if (version !== undefined && s.version !== version) return true
    if (expired && s.until > w.time) return true
    const t = w.tanks.find((t) => t.species === s.id)
    if (t) drop(w, t)
    if (!expired && s.repair && s.repair.due > w.time)
      (p.locks ??= []).push(Date.now() + (s.repair.due - w.time) * 1000)
    w.tanks = w.tanks.filter((t) => t.species !== s.id)
    w.groups[s.id].b.s.removed = true
    return false
  })
  if (!p.slots.length) {
    release(p)
    if (expired) delete p.freeAt
  }
}
export function step(
  a: Arena,
  decide?: (t: Arena['w']['tanks'][number], obs: Float32Array) => ArrayLike<number> | undefined,
  onDelivery?: (species: number, value: number) => void,
) {
  const w = a.w,
    p = rates(w)
  let ix: ReturnType<typeof sensingIndex> | undefined
  const drivers = []
  const owners: Player[] = []
  const existing = w.ticks % 180 === 0 ? new Set(w.tanks.map((t) => t.species)) : null
  for (const player of a.players) {
    if (player.slots.some((s) => s.until <= w.time)) recall(a, player, true)
    const driver = advance(a, player)
    if (driver) drivers.push(driver)
    for (const s of player.slots) {
      owners[s.id] = player
      if (s.repair) {
        if (w.time + 1e-8 >= s.repair.due && (s.launchAt ?? 0) <= w.time) {
          if (respawn(a, s.id)) {
            delete s.repair
            delete s.launchAt
          } else s.launchAt = w.time + 0.25
        }
      } else if (s.launchAt !== undefined || (existing && !existing.has(s.id))) {
        if ((s.launchAt ?? 0) > w.time + 1e-8) continue
        if (respawn(a, s.id)) delete s.launchAt
        else s.launchAt = w.time + 0.25
      }
    }
  }
  const alive = w.tanks.slice()
  if (w.worldId) for (const t of alive) t.colony = a.players.indexOf(owners[t.species])
  for (const t of alive) {
    const owner = owners[t.species]
    const mark = owner.marker
    w.marker.active = !!mark
    if (mark) Object.assign(w.marker, mark)
    const due = w.ticks % stats(t.l.b.s).period === (t.decisionOffset ?? 0)
    if (!due && t.decisionOffset !== undefined && !t.samples) continue
    if (due || scanDue(w, t)) {
      const obs = observe(w, t, 1, true, (ix ??= sensingIndex(w)), true)
      if (due) {
        t.decisionInput = obs
        t.decisionNo = (t.decisionNo ?? 0) + 1
        execute(w, t, decide?.(t, obs) ?? deterministic(t.l.b, obs), p)
      }
    }
  }
  physics(w, p, drivers, drivers.length ? () => resolveImpacts(a) : undefined)
  if (drivers.length && w.worldId === 'frontier')
    for (const player of a.players) settlePilot(a, player, 'migo')
  const present = new Set(w.tanks)
  for (const t of alive) {
    if (present.has(t)) continue
    const owner = owners[t.species]
    const slot = owner.slots.find((s) => s.id === t.species)!
    const { price, seconds } = repairQuote(stats(t.l.b.s))
    const token = (owner.repairSeq = (owner.repairSeq ?? 0) + 1)
    slot.repair = { price, due: w.time + seconds, token }
    const spores = t.spores ?? 0
    const cargo = drop(w, t)
    const life = owner.lives?.find((x) => x.expedition === owner.expeditionNo && x.tank === t.id)
    if (life) life.lost = cargo
    a.events.push([
      owner.key,
      'tank_death',
      {
        version: slot.version,
        cause: t.deathCause ?? (drivers.some((d) => d.contacts.has(t)) ? 'contact' : 'hp'),
        spores,
        cargo,
        price,
        seconds,
        token,
      },
    ])
  }
  for (const player of a.players)
    for (const slot of player.slots) {
      const value = w.deposits![slot.id] ?? 0
      const spores = w.sporeDeposits?.[slot.id] ?? 0
      if (spores > 0) {
        // Only a colony expedition credits its owner. Lab runs never reach this branch.
        player.migoDiscovered = true
        player.spores = (player.spores ?? 0) + spores
        w.sporeDeposits![slot.id] = 0
        a.events.push([player.key, 'spore_delivery', { version: slot.version, spores }])
      }
      if (value > 0) {
        onDelivery?.(slot.id, value)
        const actor = w.tanks.find((t) => t.species === slot.id)
        const life = player.lives?.find(
          (x) => x.expedition === player.expeditionNo && x.tank === actor?.id,
        )
        if (life) {
          life.delivered += value
          life.trips++
        }
        player.earned = (player.earned ?? 0) + value
        const versions = (player.custom ??= [])
        if ((versions[slot.version] ??= isPersonal(player.models[slot.version])))
          player.personal = (player.personal ?? 0) + value
        const log = (player.deliveries ??= [])
        log[slot.version] = (log[slot.version] ?? 0) + value
      }
      player.total += value
      player.bank += value
      w.deposits![slot.id] = 0
    }
  if (w.terrain) return
  if (w.ticks % 600 === 0 && w.loot.length < 750) {
    for (const z of a.map.regions) {
      if (z.kind !== 1 && z.kind !== 4 && z.kind !== 2) continue
      const limit = z.kind === 4 ? 14 : z.kind === 1 ? 8 : 3
      if (w.loot.filter((m) => Math.hypot(m.x - z.x, m.y - z.y) < z.r).length >= limit) continue
      const angle = w.ticks * 0.031 + z.x
      const x = z.x + Math.cos(angle) * z.r * 0.65,
        y = z.kind === 2 ? z.y : z.y + Math.sin(angle) * z.r * 0.65
      if (w.ores.every((o) => o.chunks.every((c) => Math.hypot(c.x - x, c.y - y) > 18)))
        mote(w, { x, y }, true)
    }
  }
  if (w.ticks % 180 === 0)
    for (const b of a.map.bases) {
      const near = w.loot.filter((m) => Math.hypot(m.x - b.x, m.y - b.y) < 230).length
      for (let j = near; j < 12; j++) {
        const angle = j * 2.4 + w.ticks * 0.01
        mote(w, { x: b.x + Math.cos(angle) * 155, y: b.y + Math.sin(angle) * 155 }, true)
      }
    }
}
export function costumes(a: Arena) {
  return Object.fromEntries(
    a.players.flatMap((p) => p.slots.map(({ id }) => [id, appearance(a.w.groups[id].b.s)] as const)),
  )
}

export function frame(a: Arena) {
  const { w } = a
  const owners: number[] = []
  a.players.forEach((p, i) => {
    for (const s of p.slots) owners[s.id] = i
  })
  return {
    time: Math.floor(w.time),
    worldId: w.worldId,
    tick: w.ticks,
    living: w.living && {
      ...w.living,
      spent: undefined,
      patrols: undefined,
      mobs: w.living.mobs.map(({ motor, ...body }) => body),
      meteors: w.living.meteors.map((m) => ({ ...m, chunks: [] })),
    },
    shots: w.shots.map((b) => [b.x, b.y, b.vx, b.vy, Number(!!b.migo)]),
    sporeLoot: w.loot
      .filter((m) => m.spores)
      .map((m) => (m.vx || m.vy ? [m.x, m.y, Math.round(m.vx), Math.round(m.vy)] : [m.x, m.y])),
    players: a.players.map((p) => ({
      name: p.name,
      bank: p.bank,
      spores: p.spores ?? 0,
      migoDiscovered: p.migoDiscovered === true,
      total: p.total,
      pilot: position(p),
      repair: repairSeconds(p),
      health: operatorHealth(p),
      freeIn: secondsLeft(p.freeAt),
      blocked: stopped(p.locks).map((t) => secondsLeft(t)),
      recoveries: p.slots.flatMap((s) =>
        s.repair
          ? [
              {
                id: s.id,
                token: s.repair.token,
                price: s.repair.price,
                left: Math.max(0, Math.ceil(s.repair.due - w.time)),
              },
            ]
          : [],
      ),
      count: p.slots.length,
      launching: p.slots.filter((s) => s.launchAt !== undefined && !s.repair).length,
      revision: p.revision,
      earned: p.earned ?? 0,
      personal: p.personal ?? 0,
    })),
    tanks: w.tanks.map((t) => [
      t.id,
      Math.round(t.x),
      Math.round(t.y),
      owners[t.species],
      Math.round(t.material * 10) / 10,
      t.l.b.s.kit!.radius,
      t.angle,
      t.species,
      Math.ceil(t.hp),
      t.spores ?? 0,
      Math.round(t.drillHeat ?? 0),
      Math.round(t.gunHeat ?? 0),
      Number(t.drillLocked ?? false),
      Number(t.gunLocked ?? false),
      t.action[10] >= 0.5 ? 1 : 0,
      t.healed ?? 0,
      ...(boosting(t.boostTicks) ? [Math.atan2(t.vy, t.vx)] : []),
    ]),
    loot: w.loot.filter((m) => !m.spores).map((m) => [Math.round(m.x), Math.round(m.y)]),
  }
}
