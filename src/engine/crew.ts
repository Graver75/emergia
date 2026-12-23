import { labCapacity } from '../beta/policy'
import { resetMemory, type Net } from '../brain/net'
import { group, life } from '../training/population'
import { extent } from './design'
import { geometry } from './geometry'
import { baseLaunch, reward, spawn, type Point, type Tank, type World } from './state'
import { contact } from './walls'

// The first version uses the lesson's design. Other slots refer to the
// source lab until the first lesson has been created, then keep their order.
export type Crew = { members: number[]; share?: number }
type Events = Record<string, number>
type Member = {
  name: string
  start: { x: number; y: number; angle: number; material: number }
  personal: number
  shared: number
  events: Events
  demonstrations: number
  waiting?: { angle: number; material: number; spores: number; seed: number }
  launchedAt?: number
}
export type CrewState = {
  members: Member[]
  events: Events
  pool: number
  omit?: number
  drillLoot?: World['loot']
}

export function noteCrewEvent(w: World, t: Tank, key: string, amount = 1) {
  const state = w.crewState
  const member = state?.members[t.species]
  if (
    !state ||
    !member ||
    member.waiting ||
    state.omit === t.species ||
    w.teacher !== null ||
    w.mode === 'manual' ||
    t.replayLesson
  )
    return
  for (const events of [member.events, state.events]) {
    events[key] = (events[key] ?? 0) + amount
    if (key === 'deliver') {
      events.trips = (events.trips ?? 0) + 1
      events.firstTrip ??= amount
      events.trip = Math.max(events.trip ?? 0, amount)
    }
  }
}

const poolReason = 'награда_роя'
// A single budget for every event. Keep the personal part on its original
// decision (e.g. the firing step), credit the other actors' current steps.
export function shareReward(w: World, t: Tank, amount: number, reason: string, small = false) {
  const state = w.crewState
  const source = state?.members[t.species]
  if (!state || !source || reason === poolReason) return amount
  if (source.waiting || state.omit === t.species) return 0
  const pool = amount * (w.crew?.share ?? 0.5)
  source.personal += amount - pool
  if (!pool) return amount
  const peers = w.tanks.filter(
    (other) =>
      other !== t &&
      other.hp > 0 &&
      state.members[other.species] &&
      state.members[other.species].launchedAt !== w.ticks &&
      state.omit !== other.species,
  )
  const fraction = pool / (peers.length + 1)
  state.pool += pool
  source.shared += fraction
  for (const other of peers) {
    state.members[other.species].shared += fraction
    reward(w, other, fraction, poolReason, undefined, small)
  }
  return amount - pool + fraction
}

// A one-unit learner can have newer PPO weights than the laboratory's last
// published version. Copy them into the next stage without its Adam or GRU state.
export function crewNet(w: World, index: number): Net {
  const g = w.groups[index]
  if (!g || g.b.s.removed) throw Error('Участник роя недоступен. Выбери версию в текущей лаборатории.')
  if (w.crewState?.members[index]) {
    const current = w.tanks.find((t) => t.species === index)?.l ?? g.held[0]?.l
    if (current?.updates) return current.b
  }
  return g.b
}

export function omitMember(w: World, omit: number) {
  if (!w.crewState?.members[omit] || w.crewState.omit !== undefined)
    throw Error('Проверь номер участника')
  w.crewState.omit = omit
  delete w.crewState.members[omit].waiting
  w.tanks = w.tanks.filter((t) => t.species !== omit)
  const absent = w.groups[omit]
  absent.cap = absent.quota = absent.respawn = 0
}

// Keep only the launch conditions on the card. The group remains the single
// source of policy weights, including across saved games and stage changes.
export function prepareLaunch(w: World, participant: number) {
  const member = w.crewState?.members[participant]
  const g = w.groups[participant]
  if (!Number.isInteger(participant) || participant <= 0 || !member || !g || g.b.s.removed)
    throw Error('Для отложенного старта выбери напарника из состава роя.')
  if (member.waiting || w.crewState?.omit === participant) return
  const t = w.tanks.find((unit) => unit.species === participant)
  if (!t || t.id === w.teacher)
    throw Error('Нельзя отложить старт отсутствующего или управляемого юнита.')
  if (t.l.updates) {
    g.b = structuredClone(t.l.b)
    resetMemory(g.b)
  }
  member.waiting = { angle: t.angle, material: t.material, spores: t.spores ?? 0, seed: t.rng.seed }
  delete member.launchedAt
  w.tanks = w.tanks.filter((unit) => unit !== t)
  w.queue = w.queue.filter((id) => id !== t.id)
  if (w.objectives) delete w.objectives.units[t.id]
  g.cap = g.quota = g.respawn = 0
  g.born = Math.max(0, g.born - 1)
}

export function launchMember(w: World, participant: number, p: Point): boolean {
  const member = w.crewState?.members[participant]
  const start = member?.waiting
  const g = w.groups[participant]
  if (!start || !member || !g || g.b.s.removed || w.crewState?.omit === participant) return false
  const r = extent(g.b.s.kit)
  const { dist } = geometry(w.side)
  if (
    !Number.isFinite(p.x + p.y) ||
    Math.min(p.x, p.y, w.side - p.x, w.side - p.y) < r ||
    contact(w, p, r) ||
    w.tanks.some((t) => t.species === participant || dist(t, p) < extent(t.l.b.s.kit) + r) ||
    w.ores.some((ore) => ore.chunks.some((c) => dist(p, c) < r + 10)) ||
    w.loot.some((item) => dist(item, p) < r + 6) ||
    (w.operator && dist(w.operator, p) < r + 24) ||
    w.living?.mobs.some((m) => m.hp > 0 && dist(m, p) < r + m.r)
  )
    return false

  // The original heading was sampled when laying out the entire roster.
  // Do not advance the world's resource RNG on only one side of a paired race.
  g.cap = 1
  const staged = { ...w, stream: structuredClone(w.stream) }
  const t = spawn(staged, participant, p)
  if (!t) {
    g.cap = 0
    return false
  }
  w.next = staged.next
  t.angle = start.angle
  t.material = start.material
  t.spores = start.spores
  t.rng.seed = start.seed
  g.quota = w.mode === 'frozen' ? 0 : 1
  delete member.waiting
  member.launchedAt = w.ticks
  return true
}

export function addCrew(w: World, crew: Crew, ids: string[], previous?: World, omit?: number) {
  const limit = labCapacity(ids)
  if (
    !Array.isArray(crew?.members) ||
    !crew.members.length ||
    !crew.members.every((i) => Number.isSafeInteger(i) && i >= 0) ||
    new Set(crew.members).size !== crew.members.length ||
    (crew.share !== undefined && (!Number.isFinite(crew.share) || crew.share < 0 || crew.share > 1))
  )
    throw Error('Выбери разные версии роя и долю общей награды от 0 до 1.')
  if (crew.members.length + 1 > limit)
    throw Error('В этом уроке доступно мест с учётом ведущего юнита — ' + limit)
  if (!previous || w.groups.length !== 1 || !w.tanks[0])
    throw Error('Сначала подготовь стартовую карту урока.')
  if (w.tanks.length > crew.members.length + 1)
    throw Error('На карте больше мест старта, чем участников роя. Убери лишние точки старта.')
  const resume =
    previous.crew && (w.mode === 'frozen' || (!!w.course && w.course.id === previous.course?.id))
  const lead = w.groups[0]
  const first = w.tanks[0]
  if (resume) {
    lead.b = structuredClone(crewNet(previous, 0))
    resetMemory(lead.b)
    first.l = life(lead.b)
  }
  lead.cap = lead.quota = lead.b.s.population = lead.b.s.seeded = lead.born = 1
  first.colony = 0
  // The single-unit drill resets the first actor and clears everyone else's loot.
  const drillLoot = w.drill ? structuredClone(w.loot) : undefined
  w.drill = null
  const starts = w.tanks.splice(1)
  const { dist } = geometry(w.side)
  for (const [slot, original] of crew.members.entries()) {
    const source = resume ? previous.crew!.members.indexOf(original) + 1 : original
    if (resume && !source) throw Error('Изменился состав роя. Верни участника из предыдущего этапа.')
    const b = structuredClone(crewNet(previous, source))
    resetMemory(b)
    b.s.population = b.s.seeded = 1
    const learner = group(b)
    learner.lineage = previous.groups[source].lineage
    learner.demo.trained = true
    learner.demo.options = structuredClone(lead.demo.options)
    learner.overrides = { ...lead.overrides }
    const index = w.groups.push(learner) - 1
    const start = starts[slot]
    const blocked = (p: { x: number; y: number }, r: number) =>
      w.loot.some((m) => dist(m, p) < r + 10) ||
      !!(w.operator && dist(w.operator, p) < r + 24) ||
      !!(!start && w.home && dist(first, w.home) > 40 && dist(p, w.home) <= 40)
    const at = start ?? baseLaunch(w, index, first, blocked)?.pos
    const radius = extent(b.s.kit)
    if (
      !at ||
      (start &&
        (blocked(start, radius) ||
          w.tanks.some((t) => dist(t, start) < radius + extent(t.l.b.s.kit)) ||
          w.ores.some((o) => o.chunks.some((c) => dist(c, start) < radius + 10))))
    )
      throw Error('Нет свободного места для «' + b.s.name + '». Раздвинь старты и ресурсы.')
    const unit = spawn(w, index, at)
    if (!unit) throw Error('Точка старта «' + b.s.name + '» пересекает стену.')
    unit.material = start?.material ?? first.material
    unit.spores = start?.spores ?? first.spores
    unit.colony = 0
  }
  w.crew = structuredClone(crew)
  w.crewState = {
    members: w.groups.map((g, i) => {
      const { x, y, angle, material } = w.tanks[i]
      return {
        name: g.b.s.name,
        start: { x, y, angle, material },
        personal: 0,
        shared: 0,
        events: {},
        demonstrations: 0,
      }
    }),
    drillLoot,
    events: {},
    pool: 0,
  }
  if (w.marker.targets?.includes(0)) w.marker.targets = w.groups.map((_, i) => i)
  if (omit !== undefined) omitMember(w, omit)
}

// Restart a training episode on its original slots. Keep each version's
// learned parameters, examples and show count, reset only episode evidence.
export function restartCrew(w: World, previous: World) {
  const old = previous.crewState!
  w.crew = structuredClone(previous.crew)
  w.crewState = {
    members: old.members.map(({ name, start, demonstrations }) => ({
      name,
      start,
      demonstrations,
      personal: 0,
      shared: 0,
      events: {},
    })),
    events: {},
    pool: 0,
    drillLoot: old.drillLoot,
  }
  if (old.drillLoot) {
    w.loot = structuredClone(old.drillLoot)
    for (const m of w.loot) w.obj = Math.max(w.obj, m.id + 1)
  }
  w.tanks = []
  for (const [i, m] of old.members.entries()) {
    const g = w.groups[i]
    g.b = structuredClone(crewNet(previous, i))
    resetMemory(g.b)
    g.cap = g.quota = g.b.s.population = g.b.s.seeded = 1
    g.born = 0
    const t = spawn(w, i, m.start)
    if (!t) throw Error('Старт участника роя перекрыт стеной.')
    Object.assign(t, m.start)
  }
  if (w.marker.targets?.includes(0)) w.marker.targets = w.groups.map((_, i) => i)
}
