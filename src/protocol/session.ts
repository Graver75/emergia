import { arrange } from '../assistant/lessonMap'
import { restartCrew } from '../engine/crew'
import { installAdaptive } from '../engine/adaptive'
import { research } from '../beta/tree'
import { seriesFinished } from '../engine/drills'
import { watchLab } from '../analysis/telemetry'
import { inherit } from '../brain/inherit'
import { wallScene } from '../engine/wallScene'
import { recording, closeReport, manualReport } from '../training/results'
import { begin, replayBudget, replaySteps, selectedExamples } from '../training/method'
import { addWall, tileAt, contact } from '../engine/walls'
import { geometry } from '../engine/geometry'
import { resetEscort, startEscort } from '../engine/escort'
import { resetObjectives, startObjectives } from '../engine/objectives'
import {
  commandTypes,
  lessonSignature,
  compatible as fitsMounts,
  switches,
  validateKit,
  invalidate,
  type Kit,
} from '../engine/design'
import courier from './courier.json'
import defaults from './defaults.json'
import preset from '../../catalog/material-hunter/world.json'
import { type Net, type Spec, resetMemory, create } from '../brain/net'
import { type World, type Mode, type Control, world, clamp, rates } from '../engine/state'
import { spawn } from '../engine/state'
import { finishShowing, complete, remember } from '../training/demo'
import { sections } from '../engine/rules'
import { group, demoState, life, counters } from '../training/population'
import { configureSelf, resetSelf, type SelfSettings } from '../training/selfLearning'
import { init, populate, kill, advanceDrill } from '../engine/loop'
import { paint } from '../engine/ore'
import { fill, mote } from '../engine/physics'
import { generate, type MapRecipe } from '../engine/maps'
import { livingLesson } from '../engine/living'
import { applyChart, type Chart } from '../engine/chart'
import { worlds, type WorldId } from '../beta/worlds'
export type Command =
  | { op: 'syncAccess' | 'leaveLab' }
  | { op: 'forget'; id: number }
  | { op: 'publish'; index: number }
  | { op: 'generate'; index: number; side: number; recipe: MapRecipe }
  | { op: 'livingLab'; index: number; worldId: WorldId; chase?: boolean }
  | { op: 'chartLab'; index: number; chart: Chart }
  | { op: 'compare'; index: number; materials: number; wall?: boolean; longWall?: boolean }
  | { op: 'wallLab'; index: number; prepareOnly?: boolean }
  | { op: 'copyLessons'; index: number; from: number; species: number }
  | { op: 'selfLearning'; index: number; settings: Partial<SelfSettings> }
  | {
      op: 'practice'
      options?: import('../training/method').Options
      index: number
      auto?: boolean
      augment?: boolean
      mirror?: boolean
      success?: boolean
      limit?: number
      selected?: number
      review?: boolean
      remaining?: number
    }
  | { op: 'series'; limited: boolean }
  | {
      op: 'drill'
      fresh?: Spec
      overrides?: Record<string, number>
      flash?: boolean
      index: number
      distance: number
      loaded: boolean
      auto: boolean
    }
  | { op: 'home'; place: { x: number; y: number } | null }
  | { op: 'equipment'; index: number; kit: Kit }
  | { op: 'resetWorld' }
  | { op: 'rewardsEnabled'; on: boolean }
  | { op: 'clearWorld' }
  | { op: 'rules'; index: number; key: string; value: number | null }
  | { op: 'lesson'; interval?: number; record?: boolean; immortal?: boolean; penalty?: number }
  | { op: 'rollback'; index: number }
  | { op: 'operator'; action: 'place' | 'pilot' | 'leave' | 'remove'; x?: number; y?: number }
  | { op: 'marker'; x?: number; y?: number; active?: boolean; targets?: number[] | null }
  | { op: 'control'; control: Control }
  | { op: 'pause'; paused?: boolean }
  | { op: 'restart' | 'networks' | 'stop' | 'save' | 'start' | 'checkpoint' | 'hidden' }
  | { op: 'drive'; fx: number; fy: number }
  | { op: 'manual'; control: Control }
  | { op: 'mode'; mode: Mode }
  | { op: 'speed' | 'budget'; speed: number }
  | { op: 'release'; spec: Spec; weights?: string; overrides?: Record<string, number> }
  | { op: 'remove'; index: number }
  | { op: 'export'; index: number; previous?: boolean }
  | { op: 'protectDelivery'; index: number; on: boolean; timed?: boolean }
  | { op: 'retitle'; index: number; name: string; color: number[] }
  | { op: 'quota' | 'cap'; index: number; value: number }
  | { op: 'env'; side?: number; key?: string; enabled?: boolean; add?: string; name?: string }
  | {
      op: 'knob' | 'world'
      group?: keyof World['sheet']
      key: string
      value?: number
      on?: boolean
      extra?: number
    }
  | { op: 'place' | 'erase'; x: number; y: number; kind?: string; species?: number }
  | { op: 'teach' | 'kill' | 'inspect'; id: number; on?: boolean; kind?: string }
  | { op: 'reference'; action: string; index: number; id: string; weights?: boolean }
  | { op: 'import'; text: string }
export function session(seed = 1) {
  return {
    runs: [init(world(seed))],
    active: 0,
    speed: 1,
    paused: true,
    budget: 65,
    reference: null as Net | null,
    watch: null as { kind: string; id: number } | null,
    notice: '',
  }
}
export type Session = ReturnType<typeof session>
export function release(w: World, b: Net) {
  if (w.crewState) throw Error('Состав роя выбирается в редакторе урока.')
  if (w.escort) throw Error('Урок сопровождения рассчитан на одного юнита. Для выпуска открой свободную карту.')
  w.groups.push(group(b))
  populate(w, w.groups.length - 1)
}
function compatible(a: Spec, b: Spec) {
  for (const k of ['wires', 'outputs', 'hidden', 'activations'] as const)
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k]))
      throw Error('Порядок входов, слои или команды не совпадают')
}
export function endTeaching(w: World) {
  w.piloting = false
  w.pressed = {}
  const t = w.tanks.find((t) => t.id === w.teacher)
  if (t) {
    finishShowing(w, t)
    if (w.drill?.flash) {
      w.drill.flash = false
      w.drill.wait = 0
      advanceDrill(w, true)
    }
    t.action.fill(0)
    if (t.hp <= 0) kill(w, t)
  }
  w.teacher = null
  if (w.objectives?.showing) resetObjectives(w)
  w.control = { fx: 0, fy: 0 }
}
function switchMode(w: World, mode: Mode) {
  endTeaching(w)
  w.mode = mode
  w.popups = []
  w.queue = []
  for (const t of w.tanks) {
    t.drip = {}
    t.dripTime = {}
    t.l.rows = []
    t.action.fill(0)
    delete t.samples
    delete t.decisionInput
  }
  for (const s of w.shots) delete s.decision
}
export function replace(w: World, i: number, b: Net) {
  const g = w.groups[i]
  resetSelf(g)
  Object.assign(g, {
    b,
    teacher: group(b).teacher,
    demo: demoState(),
    held: [],
    obs: [],
    history: {},
    sharing: undefined,
    merges: 0,
    rejected: 0,
  })
  w.queue = w.queue.filter((id) => !w.tanks.some((t) => t.id === id && t.species === i))
  for (const t of w.tanks)
    if (t.species === i) {
      t.l = life(b)
      delete t.trail
      delete t.lesson
    }
  for (const s of w.shots) if (s.species === i) delete s.decision
}
function resume(s: Session) {
  // Advancing a course parks the previous map. Explicit play wakes just the selected map.
  s.runs[s.active].enabled = true
  s.paused = false
  s.speed ||= 1
}
export function command(s: Session, m: Command, tech?: string[]) {
  const w = s.runs[s.active]
  const { wrap, dist, delta } = geometry(w.side)
  if (w.crewState && ['cap','quota','remove'].includes(m.op))
    throw Error('Состав роя выбирается в редакторе урока.')
  if (w.escort && ['operator','marker','place','erase','home','cap','quota','resetWorld'].includes(m.op)) {
    s.notice = 'На этом полигоне состав, расстановку и сигналы задаёт урок сопровождения'
    return
  }
  switch (m.op) {
    case 'forget': {
      const t = w.tanks.find((t) => t.id === m.id)
      if (t) {
        resetMemory(t.l.b)
        if (t.l.rows.length) t.l.rows.at(-1)!.done = true
        if (w.teacher === t.id) w.groups[t.species].demo.practice.serial++
      }
      break
    }
    case 'clearWorld': {
      const empty = world(w.seed, w.id, w.name, [], w.side)
      for (const key of ['matFloor', 'autoOre', 'bulletEvery', 'lure'] as const) {
        const factor = empty.sheet.factors.find((x) => x.key === key)
        if (factor) factor.on = false
      }
      s.runs[s.active] = empty
      s.watch = null
      s.paused = true
      s.notice = 'Мир полностью очищен'
      break
    }
    case 'copyLessons': {
      const target = w.groups[m.index],
        source = s.runs[m.from]?.groups[m.species]
      if (!target || !source || target === source || target.b.s.removed || source.b.s.removed) break
      if (lessonSignature(source.b.s) !== lessonSignature(target.b.s))
        throw Error('Для переноса нужны одинаковые входы, выходы и управляемые модули')
      closeReport(w, target, true)
      target.demo.practice.remaining = 0
      const id = ++target.demo.practice.serial
      const copy = source.demo.replay
        .slice(-target.demo.practice.limit)
        .map((x) => ({ ...structuredClone(x), lessonId: id }))
      remember(target, copy)
      if (copy.length) target.demo.practice.selected = id
      break
    }
    case 'selfLearning': {
      const g = w.groups[m.index]
      if (g && !g.b.s.removed) configureSelf(g, m.settings, tech)
      break
    }
    case 'practice': {
      const g = w.groups[m.index]
      if (!g || g.b.s.removed) break
      const d = g.demo,
        k = d.practice
      if (m.options) {
        d.options = { ...d.options, ...m.options }
        // During a showing only the future replay length can change. Keep the
        // learning method chosen before the first recorded action.
        if ('steps' in m.options && d.recording && d.method && tech?.includes('repeat'))
          Object.assign(d.method, replayBudget(d.method.mode, d.options, tech))
      }
      if (m.augment !== undefined) d.options = { ...d.options, rotate: m.augment }
      if (m.mirror !== undefined) d.options = { ...d.options, mirror: m.mirror }
      for (const field of ['auto', 'augment', 'mirror', 'success'] as const)
        if (typeof m[field] === 'boolean') k[field] = m[field]
      if (m.success === false) for (const t of w.tanks) if (t.species === m.index) delete t.trail
      if (m.limit && [1024, 4096, 16384].includes(m.limit)) {
        k.limit = m.limit
        remember(g, [])
      }
      if (k.selected >= 0 && !k.samples[k.selected]) k.selected = -1
      if (m.selected != null && (m.selected === -1 || k.samples[m.selected])) k.selected = m.selected
      if (m.review || (m.remaining != null && Number.isInteger(m.remaining))) {
        closeReport(w, g, true)
        const examples = selectedExamples(k)
        k.remaining = examples ? clamp(m.remaining ?? 0, 0, 5000) : 0
        if (examples && (m.review || (tech && k.remaining))) {
          const opts = m.review ? (d.options ?? {}) : { ...d.options, steps: m.remaining }
          begin(g, opts, tech ?? [], d.trained || !!d.count || !!g.merges)
          const method = d.method!
          method.steps = replaySteps(method, examples)
          k.remaining = method.steps
        }
        if (k.remaining) manualReport(g)
      }
      if (!k.remaining) closeReport(w, g, true)
      break
    }
    case 'chartLab': {
      const g = w.groups[m.index]
      if (!g || g.b.s.removed || w.teacher != null) throw Error('Выбери вид и заверши показ')
      const net = structuredClone(g.b)
      net.s.population = net.s.seeded = 1
      const next = world(
        731,
        'chart-' + s.runs.length,
        'Разведка · ' + m.chart.name,
        [net],
        m.chart.side,
      )
      for (const f of next.sheet.factors) f.on = false
      next.groups[0].demo.options = structuredClone(g.demo.options)
      next.groups[0].demo.trained = true
      next.groups[0].lineage = g.lineage
      next.groups[0].overrides = { ...g.overrides }
      next.groups[0].selfLearning = { ...g.selfLearning }
      next.sheet.rewards = structuredClone(w.sheet.rewards)
      next.sheet.penalties = structuredClone(w.sheet.penalties)
      applyChart(next, m.chart)
      if (!spawn(next, 0)) throw Error('На разведанном участке нет свободного места для выпуска')
      s.active = s.runs.push(next) - 1
      s.watch = null
      s.paused = true
      break
    }
    case 'livingLab':
    case 'generate': {
      const g = w.groups[m.index]
      if (!g || g.b.s.removed || w.teacher != null) throw Error('Выберите вид и завершите показ')
      const living = m.op === 'livingLab'
      const scene = living ? worlds.find((x) => x.id === m.worldId) : undefined
      if (living && !scene) throw Error('Выберите учебный мир')
      if (!living) geometry(m.side)
      const b = structuredClone(g.b)
      b.s.seeded = b.s.population = 1
      const next = world(
        living ? 731 : m.recipe.seed,
        (living ? 'living-' : 'generated-') + s.runs.length,
        living
          ? 'Практика · ' + (m.chase ? 'Погоня за спорами' : scene!.title)
          : m.recipe.template + ' · ' + m.recipe.seed,
        [b],
        living ? 1600 : m.side,
      )
      for (const row of next.sheet.factors) row.on = false
      let start
      if (living) {
        next.worldId = m.worldId
        start = livingLesson(next, m.chase)
        next.groups[0].demo.trained = true
      } else {
        next.home = generate(next, m.recipe).bases[0]
        start = next.home
      }
      next.groups[0].demo.options = structuredClone(g.demo.options)
      next.groups[0].overrides = { ...g.overrides }
      next.groups[0].selfLearning = { ...g.selfLearning }
      next.groups[0].lineage = g.lineage
      next.sheet.rewards = structuredClone(w.sheet.rewards)
      next.sheet.penalties = structuredClone(w.sheet.penalties)
      spawn(next, 0, start)
      if (!next.tanks.length) throw Error('Старт занят')
      s.active = s.runs.push(next) - 1
      s.paused = true
      s.watch = null
      break
    }
    case 'wallLab': {
      const g = w.groups[m.index]
      if (!g || g.b.s.removed || w.teacher !== null) break
      const lab = wallScene(g.b, w.seed + 17 + s.runs.length, 0, 'wall-' + s.runs.length)
      lab.groups[0].overrides = { ...g.overrides }
      lab.groups[0].selfLearning = { ...g.selfLearning }
      lab.groups[0].lineage = g.lineage
      lab.sheet.rewards = structuredClone(w.sheet.rewards)
      lab.sheet.penalties = structuredClone(w.sheet.penalties)
      lab.groups[0].demo.practice.mirror = g.demo.practice.mirror
      s.active = s.runs.push(lab) - 1
      s.watch = null
      s.paused = true
      if (!m.prepareOnly) command(s, { op: 'teach', id: lab.tanks[0].id, on: true })
      break
    }
    case 'drill': {
      const g = w.groups[m.index]
      if ((!m.fresh && (!g || g.b.s.removed)) || !Number.isFinite(m.distance)) break
      const net = m.fresh
        ? create(structuredClone(m.fresh), { seed: w.seed + s.runs.length * 65537 })
        : structuredClone(g.b)
      endTeaching(w)
      net.s.population = net.s.seeded = 1
      const lab = world(
        w.seed + 17 + s.runs.length,
        'practice-' + s.runs.length,
        'Урок · ' + net.s.name,
        [net],
      )
      lab.home = { x: 800, y: 800 }
      for (const factor of lab.sheet.factors) factor.on = false
      lab.sheet.rewards = structuredClone(w.sheet.rewards)
      lab.sheet.penalties = structuredClone(w.sheet.penalties)
      if (!m.fresh) {
        lab.groups[0].overrides = { ...g.overrides }
        lab.groups[0].selfLearning = { ...g.selfLearning }
        lab.groups[0].lineage = g.lineage
      }
      lab.drill = {
        series: m.flash ? undefined : [],
        flash: !!m.flash,
        wait: 0,
        distance: clamp(m.distance, 60, 200),
        loaded: !!m.loaded,
        auto: !!m.auto,
        attempts: 0,
        wins: 0,
        level: 0,
        start: 0,
        last: 0,
      }
      init(lab)
      advanceDrill(lab, true)
      s.active = s.runs.push(lab) - 1
      s.watch = null
      s.paused = true
      if (m.fresh)
        for (const [key, value] of Object.entries(m.overrides ?? {}))
          command(s, { op: 'rules', index: 0, key, value })
      if (m.flash) {
        command(s, { op: 'teach', id: lab.tanks[0].id, on: true })
        lab.groups[0].demo.practice.auto = true
        advanceDrill(lab, true)
      }
      break
    }
    case 'home':
      if (m.place && contact(w, m.place, 40)) break
      w.home = m.place ? { x: wrap(m.place.x), y: wrap(m.place.y) } : null
      break
    case 'rewardsEnabled':
      if (w.rewardsEnabled !== m.on) w.groups.forEach(resetSelf)
      w.rewardsEnabled = m.on
      break
    case 'resetWorld': {
      w.groups.forEach(resetSelf)
      w.rewardsEnabled = true
      w.sheet = world(w.seed, w.id, w.name, []).sheet
      w.growAt = w.time + 12
      w.newAt = w.time + 30
      w.bulletAt = w.time + 2
      fill(w, rates(w))
      break
    }
    case 'control':
      if (w.teacher !== null && !s.paused)
        // Only one-shot controls wait for the next policy tick. Held tools can
        // be released again before that tick, even at 2 Hz.
        for (const key of ['fire', 'divide', 'bolt', ...switches] as const)
          if (m.control[key] && !w.control[key]) w.pressed[key] = true
      if (w.teacher !== null || w.piloting) w.control = m.control
      break
    case 'lesson': {
      const k = w.lessonSettings
      if (m.interval != null) k.interval = clamp(m.interval, 0.5, 30)
      if (m.penalty != null) k.penalty = clamp(m.penalty, 0, 20)
      if (m.immortal != null) k.immortal = m.immortal
      if (m.record != null) {
        const teacher = w.tanks.find((t) => t.id === w.teacher)
        if (teacher && !m.record) complete(w, teacher)
        if (teacher && m.record && !k.record) {
          const g = w.groups[teacher.species]
          if (
            !g.demo.practice.samples[g.demo.practice.serial] &&
            !g.demo.pending.some((x) => x.lessonId === g.demo.practice.serial)
          )
            g.demo.backup = structuredClone(g.b)
        }
        k.record = m.record
      }
      const t = w.tanks.find((t) => t.id === w.teacher)
      if (t && !k.immortal && t.hp <= 0) kill(w, t)
      break
    }
    case 'protectDelivery': {
      const g = w.groups[m.index]
      if (g && !g.b.s.removed) {
        g.protectDelivery = !!m.on
        if (m.timed != null) g.timedDelivery = !!m.timed
      }
      break
    }
    case 'rules': {
      const g = w.groups[m.index]
      const row = [...w.sheet.rewards, ...w.sheet.penalties].find((r) => r.key === m.key)
      if (!g || !row || !Object.values(sections).flat().includes(m.key)) break
      resetSelf(g)
      if (m.value == null) delete g.overrides[m.key]
      else if (Number.isFinite(m.value)) g.overrides[m.key] = clamp(m.value, 0, row.max)
      break
    }
    case 'rollback': {
      const g = w.groups[m.index],
        b = g?.demo.backup
      if (b) {
        endTeaching(w)
        replace(w, m.index, { ...b, s: g.b.s })
        g.demo.trained = true
      }
      break
    }
    case 'operator': {
      if (m.action === 'remove' || m.action === 'leave') {
        if (m.action === 'remove') w.operator = null
        if (w.piloting) endTeaching(w)
        break
      }
      if (w.mode === 'manual') throw Error('Сначала завершите ручной режим')
      if (m.action === 'place' && contact(w, { x: m.x ?? w.side / 2, y: m.y ?? w.side / 2 }, 16)) break
      if (m.action === 'place')
        w.operator = { x: wrap(m.x ?? w.side / 2), y: wrap(m.y ?? w.side / 2), vx: 0, vy: 0, angle: 0 }
      if (w.operator) {
        endTeaching(w)
        w.piloting = true
      }
      break
    }
    case 'marker': {
      const a = w.marker
      if (m.targets !== undefined) a.targets = m.targets
      if (m.x != null && m.y != null) {
        const dt = Math.max(1, w.ticks - a.at)
        const moving = a.active && dt <= 6
        a.vx = moving ? clamp(delta(m.x - a.x) / dt / 2.5) : 0
        a.vy = moving ? clamp(delta(m.y - a.y) / dt / 2.5) : 0
        a.at = w.ticks
        a.x = wrap(m.x)
        a.y = wrap(m.y)
        a.active = true
      }
      if (m.active != null) a.active = m.active
      break
    }
    case 'series':
      if (w.drill && !w.drill.flash && m.limited !== !!w.drill.series) {
        w.drill.series = m.limited ? [] : undefined
      }
      break
    case 'pause':
      w.pressed = {}
      if (m.paused ?? (!s.paused && w.enabled)) s.paused = true
      else resume(s)
      break
    case 'start':
      resume(s)
      break
    case 'stop':
    case 'hidden':
      w.pressed = {}
      s.paused = true
      for (const x of s.runs) x.control = { fx: 0, fy: 0 }
      break
    case 'speed':
      s.speed = clamp(m.speed, 0, 40)
      if (s.speed) resume(s)
      else s.paused = true
      break
    case 'budget':
      s.budget = clamp(m.speed, 10, 95)
      break
    case 'mode':
      if (w.mode !== m.mode) {
        switchMode(w, m.mode)
        s.paused = true
      }
      break
    case 'manual':
      w.control = m.control
      break
    case 'drive':
      if (w.teacher != null) w.control = { fx: clamp(m.fx), fy: clamp(m.fy) }
      break
    case 'teach': {
      if (m.on === false && w.teacher !== m.id) break
      endTeaching(w)
      if (m.on === false) break
      const t = w.tanks.find((t) => t.id === m.id)
      if (!t || w.mode !== 'train') throw Error('Выберите живого агента в режиме обучения')
      w.teacher = t.id
      if (w.objectives) resetObjectives(w)
      w.nextPenalty = 0
      const g = w.groups[t.species]
      resetSelf(g)
      closeReport(w, g, true)
      g.demo.recording = recording()
      if (w.lessonSettings.record) g.demo.backup = structuredClone(g.b)
      g.demo.practice.serial++
      g.demo.practice.remaining = 0
      g.demo.practice.selected = -1
      delete t.trail
      g.demo.at = w.time
      g.demo.sent = 0
      t.l.rows = []
      w.queue = w.queue.filter((id) => id !== t.id)
      break
    }
    case 'inspect':
      s.watch = m.kind && m.kind !== 'close' ? { kind: m.kind, id: m.id } : null
      watchLab(s, w, s.watch?.kind === 'tank' ? w.tanks.find((t) => t.id === m.id) : undefined)
      break
    case 'kill': {
      const t = w.tanks.find((t) => t.id === m.id)
      if (t) kill(w, t)
      break
    }
    case 'networks':
      endTeaching(w)
      w.groups.forEach((g, i) => {
        if (!g.b.s.removed) replace(w, i, create(g.b.s, w.rng))
      })
      break
    case 'restart': {
      endTeaching(w)
      const access = tech ?? research.map(item => item.id)
      const next = world(w.chart ? w.seed : w.seed + 1 + w.ticks, w.id, w.name, [], w.side)
      next.groups = w.crewState ? structuredClone(w.groups) : w.groups
      next.walls = w.walls.slice()
      next.home = w.home
      if (w.drill)
        next.drill = {
          ...w.drill,
          series: w.drill.series ? [] : undefined,
          attempts: 0,
          wins: 0,
          start: 0,
          last: 0,
          level: 0,
        }
      next.mode = w.mode
      next.enabled = w.enabled
      next.sheet = w.sheet
      next.rewardsEnabled = w.rewardsEnabled
      for (const g of next.groups) {
        resetSelf(g)
        g.respawn = 0
        g.stats = {}
        g.sharing = undefined
        g.demo.pending = []
        g.held = []
        Object.assign(g, counters())
      }
      if (w.course) {
        next.course = {...w.course,picked:0,delivered:0,cuts:0,reached:false}
        next.curriculum = w.curriculum
        next.practiceStage = w.practiceStage
        next.examBefore = w.examBefore
        next.examSeed = w.examSeed
      }
      if (w.escort && w.objectives) {
        next.objectives = startObjectives(w.objectives.steps)
        const own = next.groups[0].overrides
        startEscort(next, w.practiceStage?.escort ?? w.escort.config)
        next.groups[0].overrides = own
        if (w.escort.rates) next.escort!.rates = {...w.escort.rates}
        spawn(next,0,{x:800,y:800})
        resetEscort(next,true)
        s.paused = true
      } else if (next.practiceStage && (next.practiceStage.goal === 'mining' || next.practiceStage.layout)) {
        const p = next.practiceStage
        const own = next.groups[0].overrides
        arrange(next,p.layout,access,p.distance ?? 90,!!p.loaded,p.goal,p)
        next.groups[0].overrides = own
        if (w.objectives) {
          next.objectives = startObjectives(w.objectives.steps)
          resetObjectives(next)
        }
        s.paused = true
      } else if (w.chart) {
        applyChart(next, w.chart)
        s.paused = true
      } else if (w.worldId && w.id.startsWith('living-')) {
        next.worldId = w.worldId
        next.walls = []
        const start = livingLesson(next, w.living?.chase)
        const i = next.groups.findIndex((g) => g.quota > 0 && !g.b.s.removed)
        if (i >= 0) spawn(next, i, start)
        s.paused = true
      } else if (w.mapRecipe) {
        const map = generate(next, w.mapRecipe)
        next.home = map.bases[0]
        const i = next.groups.findIndex((g) => g.quota > 0 && !g.b.s.removed)
        if (i >= 0) spawn(next, i, next.home)
      }
      if (w.id.startsWith('wall-')) {
        next.marker = { ...w.marker, at: -1, vx: 0, vy: 0 }
        spawn(next, 0, { x: 680, y: 816 })
      }
      if (w.crewState) restartCrew(next,w)
      if (w.adaptive) {
        installAdaptive(next, w.adaptive.config, access, w.adaptive.turn)
        s.paused = true
      }
      s.runs[s.active] = init(next)
      if (next.drill) advanceDrill(next, true)
      s.watch = null
      break
    }
    case 'env': {
      if (m.side !== undefined) geometry(m.side)
      if (m.enabled !== undefined) {
        const run = s.runs.find((x) => x.id === m.key)
        if (run) run.enabled = m.enabled
        break
      }
      endTeaching(w)
      s.watch = null
      const id = m.add === 'empty' ? 'empty-' + s.runs.length : (m.add ?? m.key)
      const index = s.runs.findIndex((x) => x.id === id)
      if (index >= 0) {
        s.active = index
        break
      }
      if (!m.add) break
      const arena = m.add === 'arena'
      const nets = arena
        ? undefined
        : Array.from({ length: Math.max(...s.runs.map((x) => x.groups.length)) }, (_, i) => {
            const b = structuredClone((w.groups[i] ?? s.runs.find((x) => x.groups[i])!.groups[i]).b)
            b.s.seeded = 0
            return b
          })
      const run = world(
        s.runs[0].seed + 17 + s.runs.length,
        id,
        arena ? 'арена' : m.name?.trim().slice(0, 24) || 'пустая',
        nets,
        m.side,
      )
      run.mode = w.mode
      s.active = s.runs.push(init(run)) - 1
      break
    }
    case 'cap':
    case 'quota': {
      const g = w.groups[m.index],
        n = clamp(Math.round(m.value), 0, 24)
      if (m.op === 'cap') {
        g.cap = n
        g.quota = Math.min(n, g.quota)
      } else {
        g.quota = n
        g.cap = Math.max(g.cap, n)
      }
      const teacher = w.tanks.find((t) => t.id === w.teacher)
      if (
        teacher?.species === m.index &&
        w.tanks.filter((x) => x.species === m.index).indexOf(teacher) >= g.cap
      )
        endTeaching(w)
      populate(w, m.index)
      break
    }
    case 'equipment': {
      const g = w.groups[m.index]
      if (!g || g.b.s.removed) throw Error('Вид недоступен')
      validateKit(m.kit)
      if (
        !fitsMounts(g.b.s.outputs, m.kit) ||
        JSON.stringify(commandTypes(g.b.s.outputs, m.kit)) !==
          JSON.stringify(commandTypes(g.b.s.outputs, g.b.s.kit))
      )
        throw Error('Для смены команд выпустите новый вид')
      if (JSON.stringify(g.b.s.kit) === JSON.stringify(m.kit)) break
      resetSelf(g)
      const members = w.tanks.filter((t) => t.species === m.index)
      if (members.some((t) => t.id === w.teacher)) endTeaching(w)
      for (const b of [g.b, g.demo.backup, ...members.map((t) => t.l.b), ...g.held.map((h) => h.l.b)]) {
        if (!b) continue
        b.s.kit = structuredClone(m.kit)
        invalidate(b.s)
      }
      for (const t of members) {
        t.wallTicks = 0
        t.decisionInput = undefined
        t.samples = undefined
        t.last.fill(0)
        t.prev.fill(0)
        t.near = {}
        t.bearings = {}
      }
      break
    }
    case 'retitle': {
      const spec = w.groups[m.index].b.s
      spec.name = m.name.trim().slice(0, 32) || spec.name
      spec.color = m.color
      break
    }
    case 'remove': {
      const g = w.groups[m.index]
      if (w.tanks.some((t) => t.id === w.teacher && t.species === m.index)) endTeaching(w)
      g.b.s.removed = true
      g.cap = g.quota = g.respawn = 0
      populate(w, m.index)
      break
    }
    case 'world':
    case 'knob': {
      const k = w.sheet[m.group ?? 'factors'].find((x) => x.key === m.key)
      if (!k) break
      if (m.group === 'rewards' || m.group === 'penalties') w.groups.forEach(resetSelf)
      if (m.on !== undefined) k.on = m.on
      if (m.value != null)
        k.value = clamp(k.kind === 'int' ? Math.round(m.value) : m.value, k.min, k.max)
      const factor = w.sheet.factors.find((x) => x.key === k.key)
      if (m.extra != null && factor?.extra != null)
        factor.extra = clamp(m.extra, factor.extraMin, factor.extraMax)
      if (k.key === 'newEvery') w.newAt = w.time + k.value
      if (k.key === 'growEvery') w.growAt = w.time + k.value
      if (k.key === 'bulletEvery') w.bulletAt = w.time + k.value
      if (k.key === 'matFloor') fill(w, rates(w))
      break
    }
    case 'place':
    case 'erase': {
      const q = { x: wrap(m.x), y: wrap(m.y) }
      if (!Number.isFinite(q.x + q.y)) break
      if (m.kind === 'wall' && m.op === 'place') {
        if (!addWall(w, q)) s.notice = 'Место занято. Выберите свободную клетку.'
        break
      }
      if (m.op === 'erase') {
        const cell = tileAt(w, q)
        if (w.walls.includes(cell)) {
          w.walls = w.walls.filter((i) => i !== cell)
          for (const t of w.tanks) t.wallTicks = 0
          break
        }
        function nearest<T extends { x: number; y: number }>(items: T[], radius: number) {
          let best: T | undefined
          for (const x of items) {
            const gap = dist(x, q)
            if (gap <= radius) {
              best = x
              radius = gap
            }
          }
          return best
        }
        if (w.operator && dist(w.operator, q) <= 24) {
          if (w.piloting) endTeaching(w)
          w.operator = null
          break
        }
        const t = nearest(w.tanks, 24)
        if (t) {
          const g = w.groups[t.species]
          if (t.id === w.teacher) endTeaching(w)
          w.tanks = w.tanks.filter((x) => x !== t)
          g.quota = Math.min(g.quota, w.tanks.filter((x) => x.species === t.species).length)
          g.respawn = 0
          break
        }
        const m = nearest(
          w.loot.filter((x) => !x.lure),
          14,
        )
        if (m) {
          w.loot = w.loot.filter((x) => x !== m)
          break
        }
        const c = nearest(
          w.ores.flatMap((o) => o.chunks),
          14,
        )
        if (c) for (const o of w.ores) o.chunks = o.chunks.filter((x) => x !== c)
        w.ores = w.ores.filter((o) => o.chunks.length)
        break
      }
      if (m.kind === 'tank') {
        const i = m.species ?? 0,
          t = spawn(w, i, q)
        if (t) {
          t.origin = 'brush'
          const g = w.groups[i]
          g.quota = Math.min(g.cap, g.quota + 1)
        }
      } else if (m.kind === 'material')
        mote(w, q, false, !!w.sheet.factors.find((x) => x.key === 'lure')?.on)
      else if (m.kind === 'ore') paint(w, q)
      break
    }
    case 'reference': {
      if (m.action === 'world') {
        w.groups.forEach(resetSelf)
        for (const [key, changes] of Object.entries(preset))
          for (const item of w.sheet[key as keyof World['sheet']])
            if (Object.hasOwn(changes, item.key))
              Object.assign(item, changes[item.key as keyof typeof changes])
        fill(w, rates(w))
        break
      }
      if (m.action === 'release') {
        release(
          w,
          m.weights && s.reference
            ? structuredClone(s.reference)
            : create(structuredClone(defaults.hunter), w.rng),
        )
        break
      }
      const g = w.groups[m.index]
      compatible(g.b.s, defaults.hunter)
      if (m.action === 'pin') {
        s.reference = structuredClone(g.b)
        s.notice = 'Веса сохранены локально'
      } else if (m.action === 'weights') {
        if (!s.reference) throw Error('Сначала зафиксируйте веса добытчика')
        replace(w, m.index, create(g.b.s, w.rng, s.reference.p))
        g.demo.trained = true
      }
      break
    }
    case 'release': {
      if (m.weights === 'courier') {
        release(w, inherit(create(courier.spec as Spec, { seed: 1 }, courier.weights), m.spec))
        if (!w.home) w.home = { x: w.side / 2, y: w.side / 2 }
        for (const [key, value] of Object.entries(m.overrides ?? {}))
          command(s, { op: 'rules', index: w.groups.length - 1, key, value })
        break
      }
      release(w, m.weights && s.reference ? inherit(s.reference, m.spec) : create(m.spec, w.rng))
      for (const [key, value] of Object.entries(m.overrides ?? {}))
        command(s, { op: 'rules', index: w.groups.length - 1, key, value })
      break
    }
  }
  const drill = s.runs[s.active].drill
  if (drill && seriesFinished(drill) && !s.paused) {
    if (m.op === 'start' || m.op === 'pause' || m.op === 'speed') drill.series = []
    else s.paused = true
  }
  if (w.teacher != null && !w.tanks.some((t) => t.id === w.teacher)) endTeaching(w)
}
