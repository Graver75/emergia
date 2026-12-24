import type { DecisionFrame } from '../analysis/decision'
import { automatic, type Goal } from '../analysis/goals'
import { kinds, placeObjects, type Placement } from '../assistant/lessonMap'
import { labCapacity, starter } from '../beta/policy'
import { worldRules, type WorldId } from '../beta/worlds'
import { create, type Net } from '../brain/net'
import { boostCooldown, boostDuration } from '../engine/boost'
import { spawnSpore } from '../engine/cargo'
import { extent } from '../engine/design'
import { geometry } from '../engine/geometry'
import { initLiving } from '../engine/living'
import { reachable } from '../engine/maps'
import { north, spawn, world, type Point, type World } from '../engine/state'
import { contact, visible } from '../engine/walls'
import type { Model } from '../ui/speciesStore'

export type Initial = {
  material?: number
  spores?: number
  hp?: number
  vx?: number
  vy?: number
  angle?: number
  boostTicks?: number
  gunHeat?: number
  gunLocked?: boolean
  gunCooldown?: number
  drillHeat?: number
  drillLocked?: boolean
}
export type Actor = { version: string; initial: Initial; prior?: number[] }
export type Item = Placement | (Point & { kind: 'marker' | 'nest' | 'spore' })
export type LessonDraft = {
  layout?: Placement[]
  initial?: Initial
  loaded?: boolean
  distance?: number
  actors?: Actor[]
  goal?: Goal
}
export type Scene = {
  format: 1
  name: string
  id: string
  revision: number
  seed: number
  worldId: WorldId
  origin: string
  layout: Item[]
  actors: Actor[]
  goal: Goal
  duration: number
}
export type Context = {
  frame?: DecisionFrame
  title: string
  goal?: Goal
  lesson?: LessonDraft
  scene?: Scene
  uid?: string
  tech?: string[]
  version?: string | number
  model?: Model
  clip?: any
  world?: World
  start?: number
  onSave?: (data: { scene: Scene; lesson: LessonDraft }) => void
}
export type Models = Record<string, Model>
export const toModel = (net: Net): Model => ({
  spec: structuredClone(net.s),
  weights: Object.fromEntries(Object.entries(net.p).map(([k, v]) => [k, Array.from(v)])),
})
export const factory = 'factory'
export const personal = 'personal'
export const defaultModels = (): Models => ({ [factory]: starter as Model })
export const spawnPoints = (scene: Scene) => scene.layout.filter((p) => p.kind === 'spawn')
export const at = (p: Point) => ({ x: p.x + 800, y: p.y + 800 })
export function inLab(p: Point) {
  return Math.abs(p.x) <= 720 && Math.abs(p.y) <= 720
}
const shared = (p: Item): p is Placement =>
  p.kind !== 'marker' && p.kind !== 'nest' && p.kind !== 'spore'
export function sceneDraft(scene: Scene) {
  return structuredClone({
    scene,
    lesson: {
      layout: scene.layout.filter(shared),
      actors: scene.actors.map(({ version, initial }) => ({ version, initial })),
      initial: scene.actors[0].initial,
      goal: scene.goal,
    },
  })
}
export function fromContext(ctx: Context, version: string, model: Model): Scene {
  const d = ctx.frame?.decisionCopy
  const trace = d?.telemetry,
    current = trace?.current,
    values = new Map(ctx.frame?.inputs.map((i) => [i.index, i.value]))
  const lesson = ctx.lesson,
    previous = ctx.scene
  const side = trace?.side ?? 1600
  const relative = (p: Point) => {
    const delta = (distance: number) => Math.round(distance - side * Math.round(distance / side))
    return { x: delta(p.x - current!.x), y: delta(p.y - current!.y) }
  }
  let layout: Item[] = structuredClone(lesson?.layout ?? previous?.layout ?? [])
  if (!layout.length) {
    const x = lesson?.distance ?? 230
    layout.push({ kind: 'spawn', x: 0, y: 0 })
    const base = trace?.home && current ? relative(trace.home) : undefined
    const u = values.get(95) ?? 1,
      v = values.get(96) ?? 0
    const norm = Math.hypot(u, v)
    layout.push({
      kind: 'home',
      ...(base && inLab(base)
        ? base
        : norm > 0
          ? { x: Math.round((u * x) / norm), y: Math.round((v * x) / norm) }
          : { x, y: 0 }),
    })
    const occupied: Point[] = []
    for (const obj of trace?.loot ?? []) {
      if (!current || occupied.length >= 20) break
      const p = relative(obj)
      if (
        !inLab(p) ||
        Math.hypot(p.x, p.y) < extent(model.spec.kit) + 11 ||
        occupied.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 15)
      )
        continue
      occupied.push(p)
      layout.push({
        kind: obj.kind === 'spore' ? 'spore' : obj.kind === 'ore' ? 'ore' : 'material',
        ...p,
      })
    }
    if (!occupied.length && (!current || values.get(63))) {
      const heading = current?.angle ?? north
      const angle = heading + Math.atan2(values.get(67) ?? -1, values.get(68) ?? 0)
      const dist = Math.max(
        extent(model.spec.kit) + 12,
        (values.get(66) ?? 0.8) * (model.spec.kit?.ring ?? 80),
      )
      layout.push({
        kind: 'material',
        x: Math.round(Math.cos(angle) * dist),
        y: Math.round(Math.sin(angle) * dist),
      })
    }
  } else if (lesson?.layout && previous) {
    layout.push(...previous.layout.filter((p) => !shared(p)))
  }
  if (!layout.some((p) => p.kind === 'spawn')) {
    const base = layout.find((p) => p.kind === 'home')
    const x = base ? base.x + (base.x > 0 ? -1 : 1) * (lesson?.distance ?? 230) : 0
    layout.unshift({ kind: 'spawn', x, y: base?.y ?? 0 })
  }
  const initial: Initial = current
    ? {
        material: current.material,
        spores: current.spores,
        hp: current.hp,
        angle: current.angle,
        vx: current.vx,
        vy: current.vy,
        boostTicks: current.boostTicks,
        gunHeat: current.gunHeat,
        drillHeat: current.drillHeat,
        gunLocked: current.gunLocked,
        drillLocked: current.drillLocked,
        gunCooldown: current.gunCooldown,
      }
    : { material: (values.get(107) ?? values.get(55) ?? 0) * 12, hp: 100 }
  const starts = layout.filter((p) => p.kind === 'spawn')
  const actors = starts.map((_, i): Actor => {
    const prior = previous?.actors[i] ?? lesson?.actors?.[i]
    const actor = prior
      ? structuredClone(prior)
      : { version, initial: i ? {} : initial, prior: i || !d?.prior ? undefined : Array.from(d.prior) }
    if (!i) {
      if (lesson?.loaded != null) actor.initial.material = lesson.loaded ? 12 : 0
      if (lesson?.initial) Object.assign(actor.initial, lesson.initial)
    }
    return actor
  })
  const goal = structuredClone(ctx.goal ?? lesson?.goal ?? previous?.goal ?? automatic())
  return {
    format: 1,
    name: previous?.name ?? model.spec.name + ' · ' + (d?.decision ? '№' + d.decision : 'урок'),
    id: previous?.id ?? crypto.randomUUID(),
    revision: previous?.revision ?? 0,
    seed: previous?.seed ?? 1,
    worldId: previous?.worldId ?? trace?.worldId ?? 'cradle',
    duration: previous?.duration ?? Math.max(15, ...goal.rules.map((r) => Math.min(60, r.seconds))),
    layout,
    actors,
    goal,
    origin:
      previous?.origin ??
      (d
        ? 'Похожая ситуация · расстановка восстановлена частично'
        : lesson
          ? 'Черновик Ассистента'
          : 'Своя карта'),
  }
}
function check(v: number, min: number, max: number, name: string) {
  if (!Number.isFinite(v) || v < min || v > max)
    throw Error(name + ' · допустимо от ' + min + ' до ' + max)
}
export function startWorld(scene: Scene, models: Models, tech?: string[], candidate?: Model): World {
  const starts = spawnPoints(scene)
  if (scene.format !== 1 || !scene.actors.length || scene.actors.length !== starts.length)
    throw Error('Добавь точку старта для каждого участника')
  if (starts.length > (tech ? labCapacity(tech) : 8)) throw Error('Превышен лимит юнитов в лаборатории')
  check(scene.duration, 1, 60, 'Длительность')
  if (!Number.isSafeInteger(scene.seed) || !worldRules(scene.worldId))
    throw Error('Проверь параметры мира')
  if (scene.layout.length > 40) throw Error('Максимум 40 объектов')
  for (const key of ['home', 'marker', 'operator', 'nest'])
    if (scene.layout.filter((p) => p.kind === key).length > 1)
      throw Error('Оставь по одному объекту каждого типа — база, метка, оператор, гнездо')
  for (const item of scene.layout) {
    if (!inLab(item) || !['marker', 'nest', 'spore', ...kinds].includes(item.kind))
      throw Error('Объект за границей поля')
    if ('size' in item && item.size != null) {
      check(item.size, 1, 12, 'Размер')
      if (!Number.isInteger(item.size)) throw Error('Укажи целый размер')
    }
  }
  const nets = scene.actors.map(({ version }, i) => {
    const m = i === 0 && candidate ? candidate : models[version]
    if (!m?.spec) throw Error('Юнит №' + (i + 1) + ' · версия недоступна, выбери другую')
    const s = structuredClone(m.spec)
    s.population = s.seeded = 1
    return create(s, { seed: 1 }, m.weights)
  })
  const w = world(scene.seed, 'scenario', scene.name, nets)
  w.mode = 'frozen'
  w.rewardsEnabled = false
  // Keep the experiment's fixed layout. A normal lab replenishes material,
  // fires ambient shots and drains health, confounding a short lesson.
  for (const f of w.sheet.factors) f.on = false
  w.worldId = scene.worldId
  const home = scene.layout.find((p) => p.kind === 'home'),
    marker = scene.layout.find((p) => p.kind === 'marker')
  w.home = home ? at(home) : null
  const operator = scene.layout.find(p => p.kind === 'operator')
  if (operator) {
    if (tech && !tech.includes('operator')) throw Error('Нужен «Оператор»')
    w.operator = { ...at(operator), vx: 0, vy: 0, angle: -Math.PI / 2 }
  }
  if (marker) Object.assign(w.marker, at(marker), { active: true, at: 0 })
  const { dist } = geometry(w.side)
  scene.actors.forEach(({ initial: s, prior }, i) => {
    const pos = at(starts[i]),
      n = nets[i],
      title = 'Юнит №' + (i + 1) + ' · '
    if (w.tanks.some((t) => dist(t, pos) < extent(n.s.kit) + extent(t.l.b.s.kit) + 2))
      throw Error(title + 'раздвинь точки старта')
    const t = spawn(w, i, pos)
    if (!t) throw Error(title + 'старт занят')
    w.groups[i].quota = 0
    const {
      hp = 100,
      vx = 0,
      vy = 0,
      angle = north,
      material = 0,
      spores = 0,
      boostTicks = 0,
      gunCooldown = 0,
      drillHeat = 0,
      gunHeat = 0,
    } = s
    check(hp, 0.01, 100, title + 'здоровье')
    check(material, 0, 12, title + 'груз')
    check(spores, 0, 12, title + 'образцы')
    if (!Number.isInteger(spores) || material + spores > 12)
      throw Error(title + 'проверь состав груза, вместимость 12')
    check(boostTicks, 0, boostDuration + boostCooldown, title + 'таймер ускорителя')
    if (!Number.isInteger(boostTicks)) throw Error(title + 'нужен целый такт')
    check(gunCooldown, 0, 1.5, title + 'перезарядка')
    check(gunHeat, 0, 100, title + 'нагрев пушки')
    if ((s.gunLocked && gunHeat <= 40) || (s.drillLocked && drillHeat <= 35))
      throw Error(title + 'остывший модуль нельзя заблокировать')
    check(drillHeat, 0, 100, title + 'нагрев пилы')
    if (boostTicks && !n.bin.includes(14)) throw Error(title + 'ускоритель не установлен')
    if ((gunCooldown || gunHeat || s.gunLocked) && !n.bin.includes(3))
      throw Error(title + 'пушка не установлена')
    if ((drillHeat || s.drillLocked) && !n.bin.includes(10)) throw Error(title + 'пила не установлена')
    check(vx, -5000, 5000, title + 'скорость X')
    check(vy, -5000, 5000, title + 'скорость Y')
    if (!Number.isFinite(angle)) throw Error(title + 'проверь направление')
    Object.assign(t, {
      hp,
      material,
      spores,
      vx,
      vy,
      boostTicks,
      gunHeat,
      drillHeat,
      angle: n.cont.includes(2) ? angle : north,
      drillLocked: drillHeat === 100 || !!s.drillLocked,
      gunLocked: gunHeat === 100 || !!s.gunLocked,
    })
    t.cd[0] = gunCooldown
    if (prior?.length) {
      if (
        n.s.activations[0] !== 'gru' ||
        n.s.hidden[0] !== prior.length ||
        !prior.every(Number.isFinite)
      )
        throw Error(title + 'память несовместима')
      t.l.b.memory = Float32Array.from(prior)
    }
  })
  placeObjects(w, scene.layout.filter(shared))
  for (const item of scene.layout)
    if (item.kind === 'spore') {
      const p = at(item)
      if (
        contact(w, p, 6) ||
        w.tanks.some((t) => dist(t, p) < extent(t.l.b.s.kit) + 10) ||
        w.ores.some((o) => o.chunks.some((c) => dist(c, p) < 13)) ||
        w.loot.some((m) => dist(m, p) < 13)
      )
        throw Error('Образец пересекает препятствие, другой ресурс или юнит')
      spawnSpore(w, p)
    }
  if (operator && contact(w, at(operator), 16)) throw Error('Оператор внутри стены')
  if (marker && contact(w, at(marker), 2)) throw Error('Метка внутри стены')
  const nest = scene.layout.find((p) => p.kind === 'nest')
  if (nest) {
    if (!worldRules(scene.worldId).migo) throw Error('Для гнезда нужны «Чужие земли»')
    const pos = at(nest),
      turret = { x: pos.x + (pos.x > 800 ? -140 : 140), y: pos.y }
    for (const q of [pos, turret, { x: pos.x, y: pos.y + 64 }]) {
      if (
        contact(w, q, 24) ||
        w.tanks.some((t) => dist(t, q) < extent(t.l.b.s.kit) + 24) ||
        w.ores.some((o) => o.chunks.some((c) => dist(c, q) < 36)) ||
        (w.home && dist(w.home, q) < 64)
      )
        throw Error('Передвинь гнездо дальше от препятствий, базы и юнитов')
    }
    initLiving(w, { nest: pos, turret })
  }
  return w
}
export function checkGoal(scene: Scene, w: World) {
  const required = scene.goal.rules.filter((r) => r.required)
  const t = w.tanks[0]
  const needsHome = ['delivery', 'return', 'group']
  const supply =
    w.living || (w.ores.length && w.tanks.some((t) => t.l.b.bin.includes(10)))
      ? Infinity
      : w.loot.reduce((sum, m) => sum + (m.spores ?? m.amount ?? 1), 0)
  const load = (t: World['tanks'][number]) => t.material + (t.spores ?? 0)
  const total = w.tanks.reduce((s, t) => s + load(t), 0)
  const problems = required.map((r) => {
    if (needsHome.includes(r.kind) && !w.home) return 'Добавь базу для разгрузки'
    if (r.kind === 'return' && r.target > 12) return 'За рейс можно доставить до 12 ◆'
    if (needsHome.includes(r.kind) && supply + (r.kind === 'group' ? total : load(t)) + 1e-6 < r.target)
      return 'Для такой доставки не хватает груза на старте и на карте'
    if (r.kind === 'marker' && !w.marker.active) return 'Поставь метку'
    if (r.kind === 'boost' && !t.l.b.bin.includes(14)) return 'Установи ускоритель'
    if (r.kind === 'drill' && (!t.l.b.bin.includes(10) || !w.ores.length)) return 'Нужны пила и руда'
    if (r.kind === 'detour' && (!w.walls.length || (!w.home && !w.marker.active)))
      return 'Нужны стена и метка или база'
    if (r.kind === 'detour' && visible(w, t, w.marker.active ? w.marker : w.home!))
      return 'Поставь стену между юнитом и целью объезда'
    if (r.kind === 'pickup' && supply + 1e-6 < r.target) return 'Добавь материал'
    if (
      w.walls.length &&
      w.home &&
      needsHome.includes(r.kind) &&
      !reachable(w, t, extent(t.l.b.s.kit))(w.home)
    )
      return 'Проверь доступ к базе через стены'
  })
  if (scene.goal.mode === 'all' || problems.every(Boolean)) {
    const problem = problems.find(Boolean)
    if (problem) throw Error(problem)
  }
}
