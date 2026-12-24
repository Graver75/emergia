import { recordExam } from './examRecording'
import type { Net } from '../brain/net'
import { hull, spawn, world, type Point, type World } from '../engine/state'
import { advanceDrill, tick } from '../engine/loop'
import { contact, visible } from '../engine/walls'
import { wallScene } from '../engine/wallScene'
import { resetObjectives, startObjectives } from '../engine/objectives'
import { startEscort } from '../engine/escort'
import { addCrew, crewNet, omitMember } from '../engine/crew'
import { installAdaptive } from '../engine/adaptive'
import { defaultAdaptive, type Adaptive } from './adaptive'
import { examGeometry, NoExamStart, varyExamStart } from './examLayout'
import { practiceStarts } from './examPractice'
import { examSettings, examVerdict, overallVerdict, type ExamSettings, type Verdict } from './examPolicy'
import { escortStage } from './escort'
import {
  arrange,
  checkRoute,
  initialCargo,
  lessonGoals,
  type MapGoal,
  type Placement,
} from './lessonMap'
import { examTurns, lessonChecks, missedLabel } from './checks'
import type { ScienceLesson } from './protocol'

export type Exercise = Partial<ScienceLesson> & {
  goal: MapGoal
  layout?: Placement[]
  title?: string
  scoring?: Record<string, number>
  turns?: number[]
  required?: boolean
}
type Comparison = {
  passed: boolean
  seconds: number
  delivered: number
  losses: number
  perMinute: number
}
type Moment = Point & { seconds: number; cargo: number; hp: number }
export type Attempt = {
  turn: number
  seconds: number
  passed: boolean
  missed: string
  cuts: number
  picked: number
  delivered: number
  idle: number
  fullContacts: number
  seed?: number
  reason?: string
  moment?: Moment
  actor?: number
  recording?: string
  trace?: Moment[]
  log?: { tick: number; title: string }[]
  conditions?: boolean[]
  start?: Point[]
  losses?: number
  perMinute?: number
  before?: Comparison
  without?: (Comparison & { member: number; name: string })[]
  members?: { name: string; events: Record<string, number> }[]
}
export type Skill = {
  index: number
  trials: Attempt[]
  passed: boolean
  issue: string
  status?: Verdict
  required?: boolean
  exam?: ExamSettings & { seed: number }
  criteria?: Adaptive
  maps?: number[]
  practiceMap?: number
  reason?: string
  suggestion?: string
  practice?: Exercise & { warning: string }
}
type History = {
  ticks: number
  status: Verdict
  skills: (Omit<Skill, 'trials' | 'practice'> & { wins: number; count: number })[]
}
export type Review = {
  final: boolean
  skills: Skill[]
  done: number
  total: number
  expectedSkills?: number
  ticks: number
  status: 'running' | Verdict | 'error'
  history?: History[]
  error?: string
}
export function passedLesson(w: World) {
  const c = w.course
  if (!c) return false
  if (w.mode === 'train' && (c.demonstrations ?? 0) < (w.practiceStage?.shows ?? 0)) return false
  if (w.adaptive?.config.replace) return w.adaptive.passed
  if (w.adaptive?.config.rules.some((r) => r.required) && !w.adaptive.passed) return false
  if (w.objectives) return w.objectives.passed
  switch (c.goal) {
    case 'mining':
      return c.cuts > 0 && (!c.returnHome || c.delivered >= 12) && (!c.followMarker || c.reached)
    case 'delivery':
      return c.delivered > 0
    case 'pickup':
      return c.picked > 0
    case 'wall':
      return c.reached
    default:
      return false
  }
}

// Rotate the whole exercise, including hidden navigation goals, around its centre.
// Rotating the already snapped grid keeps openings in the walls exactly the same width.
function rotate(w: World, steps: string[] | undefined, turn: number) {
  const pair = (x: number, y: number) => {
    for (let i = 0; i < turn; i++) [x, y] = [-y, x]
    return [x, y]
  }
  const mid = w.side / 2
  function move(p: Point) {
    const [x, y] = pair(p.x - mid, p.y - mid)
    p.x = mid + x
    p.y = mid + y
  }
  for (const p of [...w.tanks, ...w.loot, ...w.ground, ...w.ores.flatMap((o) => o.chunks)]) move(p)
  if (w.home) move(w.home)
  if (w.marker.active) move(w.marker)
  if (w.operator && !w.escort) move(w.operator)
  const n = w.side / 32
  w.walls = w.walls.map((id) => {
    const p = { x: ((id % n) + 0.5) * 32, y: (Math.floor(id / n) + 0.5) * 32 }
    move(p)
    return Math.floor(p.y / 32) * n + Math.floor(p.x / 32)
  })
  return steps?.map((step) => {
    const [kind, x, y, ...rest] = step.split(' ')
    if (kind !== 'via' && kind !== 'beacon') return step
    return [kind, ...pair(+x, +y), ...rest].join(' ')
  })
}

export function reviewScene(
  source: Net,
  stage: Exercise,
  ids: string[],
  turn: number,
  seed: number,
  previous?: World,
  omit?: number,
) {
  const { goal, distance = 90, loaded = false } = stage
  if (!Number.isInteger(turn) || turn < 0 || turn > 3) throw Error('Проверь направление проверки')
  if (
    !ids.includes('mentorPlan') ||
    !lessonGoals(ids).includes(goal) ||
    !['mining', 'pickup', 'wall', 'delivery'].includes(goal) ||
    !Number.isInteger(distance) ||
    distance < 60 ||
    distance > 200
  )
    throw Error('Проверь доступ к этапу и его дистанцию')
  const cargo = initialCargo(goal, loaded, stage.cargo)
  const net = structuredClone(source)
  net.s.population = net.s.seeded = 1
  const w = goal === 'wall' ? wallScene(net, seed, 0) : world(seed, 'exam', 'Проверка', [net])
  for (const f of w.sheet.factors) f.on = false
  w.mode = 'frozen'
  let checks = lessonChecks(stage, ids, cargo)
  if (stage.escort) {
    const config = { ...stage.escort, axis: (stage.escort.axis + turn) % 4 }
    const variant = escortStage(config)
    arrange(w, variant.layout, ids, distance, false, 'mining', variant)
    startEscort(w, config)
  } else {
    if (goal === 'delivery' && !stage.layout) {
      w.home = { x: 800, y: 800 }
      spawn(w, 0, w.home)
      w.drill = {
        loaded: cargo > 0,
        cargo,
        scatter: cargo === 12,
        auto: false,
        level: 0,
        distance,
        attempts: 0,
        wins: 0,
        start: 0,
        last: 0,
        flash: false,
        wait: 0,
      }
      advanceDrill(w, true)
      w.drill = null
    } else if (goal !== 'wall') {
      arrange(w, stage.layout, ids, distance, loaded, goal, stage)
    }
    checks = rotate(w, checks, turn)
  }
  if (checks) {
    checkRoute(w, checks)
    w.objectives = startObjectives(checks)
    resetObjectives(w)
  }
  w.course = {
    id: 'exam',
    thread: 'exam',
    index: 0,
    count: 1,
    goal,
    returnHome: !!stage.returnHome,
    followMarker: !!stage.followMarker,
    picked: 0,
    delivered: 0,
    cuts: 0,
    reached: false,
  }
  if (stage.crew) addCrew(w, stage.crew, ids, previous)
  if (stage.adaptive) {
    w.rewardsEnabled = false
    installAdaptive(w, { ...stage.adaptive, hints: false }, ids, turn)
    varyExamStart(w, seed)
  }
  // Both sides sample from the full layout. Never repack the remaining units.
  if (omit !== undefined) omitMember(w, omit)
  w.lessonSettings.record = false
  for (const g of w.groups) {
    g.demo.practice.auto = false
    g.quota = 0
  }
  return w
}
function obstacle(stage: Exercise, w: World, best: number, touched: boolean) {
  if (touched) return 'wall'
  if (w.adaptive?.missed && !w.adaptive.passed) return 'adaptive'
  if (w.objectives) return w.objectives.steps[best] ?? 'route'
  const c = w.course!
  if (stage.goal === 'wall') return 'marker'
  if (stage.followMarker && !c.reached) return 'marker'
  if (stage.goal === 'mining' && !c.cuts) return 'cut 1'
  if (stage.goal === 'pickup' || (!c.picked && !stage.loaded && !stage.cargo)) return 'collect 1'
  return stage.returnHome ? 'deliver 12' : 'deliver 1'
}
function* race(w: World, stage: Exercise, turn: number, record = true): Generator<void, Attempt> {
  const adaptive = w.adaptive
  const learner = w.groups[0]
  // Legacy courses get this counter from the per-item penalty latch. New
  // courses use physical events, with all scoring disabled.
  if (!adaptive) learner.overrides.fullPickup = 1
  const defaultLimit = stage.escort
    ? 60 + stage.escort.delay + stage.escort.hold
    : stage.goal === 'delivery' && !stage.layout
      ? 18
      : stage.goal === 'mining'
        ? 60
        : 30
  const limit = adaptive?.config.duration ?? defaultLimit
  const start = w.tanks.map(({ x, y }) => ({ x, y }))
  const first = w.tanks[0]
  // The only active unit can be omitted from a pair whose other members
  // are still waiting for that unit to trigger their deployment.
  if (!first)
    return {
      turn,
      seconds: 0,
      passed: false,
      missed: 'crew',
      cuts: 0,
      picked: 0,
      delivered: 0,
      idle: 0,
      fullContacts: 0,
      losses: 0,
      perMinute: 0,
    }
  const moment = (unit = first): Moment => ({
    x: Math.round(unit.x),
    y: Math.round(unit.y),
    hp: Math.max(0, Math.round(unit.hp)),
    seconds: Math.round(w.ticks / 6) / 10,
    cargo: unit.material + (unit.spores ?? 0),
  })
  // Keep small trails until the failed rule tells us whose path matters.
  const trails = new Map<number, Moment[]>()
  function sample() {
    for (const unit of w.tanks) {
      const path = trails.get(unit.species) ?? []
      path.push(moment(unit))
      if (path.length > 11) path.shift()
      trails.set(unit.species, path)
    }
  }
  const tape = record ? recordExam(w) : undefined
  if (adaptive) sample()
  let incident: Moment | undefined
  let best = 0,
    idle = 0,
    touched = false,
    passed = false,
    fullContacts = 0
  for (let i = 0; i < limit * 60; i++) {
    const hp = first.hp
    tick(w)
    if (w.ticks % 6 === 0) tape?.capture()
    // Frozen runs must not even accumulate examples for a later replay.
    for (const g of w.groups) g.obs.length = 0
    if (adaptive) {
      const contacts = adaptive.events.fullContact ?? 0
      if (!incident) {
        if (
          (first.hp < hp &&
            (first.hp <= 0 || adaptive.config.rules.some((r) => r.required && r.metric === 'damage'))) ||
          (contacts > fullContacts &&
            adaptive.config.rules.some((r) => r.required && r.metric === 'fullContact')) ||
          adaptive.progress.some((p) => p.blocked)
        ) {
          incident = moment()
        } else if (w.ticks % 30 === 0) {
          sample()
        }
      }
      fullContacts = contacts
    } else fullContacts += learner.stats.fullPickup?.pop()?.count ?? 0
    if (!w.tanks.length) break
    if (w.tanks.every((t) => Math.hypot(t.vx, t.vy) < 3)) idle++
    if (w.objectives) for (const u of Object.values(w.objectives.units)) best = Math.max(best, u.index)
    if (stage.goal === 'wall' && !adaptive?.config.replace) {
      const t = w.tanks[0]
      touched = hull(t, w.side).some((c) => contact(w, c, c.r))
      if (touched) break
      if (!visible(w, t, w.marker)) w.course!.reached = false
    }
    if (passedLesson(w)) {
      passed = true
      break
    }
    if (i % 8 === 7) yield
  }
  if (
    w.updates ||
    w.queue.length ||
    w.groups.some(
      (g) => g.demo.pending.length || g.demo.replay.length || g.demo.practice.remaining || g.merges,
    ) ||
    w.tanks.some((t) => t.l.updates || t.l.rows.length || t.lesson)
  )
    throw Error('Во время проверки обнаружено обучение. Результат отменён.')
  const c = w.course!
  const missed = passed ? '' : !w.tanks.length ? 'lost' : obstacle(stage, w, best, touched)
  const trial: Attempt = {
    turn,
    passed,
    seconds: adaptive ? Math.round((w.ticks * 100) / 60) / 100 : Math.ceil(w.ticks / 60),
    cuts: adaptive?.events.cut ?? c.cuts,
    picked: adaptive?.events.pickup ?? c.picked,
    delivered: adaptive ? w.delivered : c.delivered,
    idle: Math.floor(idle / 60),
    fullContacts,
    missed,
  }
  if (adaptive) {
    trial.start = start
    trial.seed = w.seed
    trial.losses = w.groups.reduce((sum, g) => sum + g.deaths, 0)
    trial.perMinute = Math.round((w.delivered * 360000) / w.ticks) / 100
    trial.members = w.crewState?.members.map(({ name, events }) => ({ name, events }))
    trial.conditions = adaptive.progress.map((p) => p.satisfied ?? p.count > 0)
    if (missed) {
      const rule = adaptive.config.rules.find((r) => r.required && r.title === adaptive.missed)
      const target = rule?.scope === 'self' ? (rule.actor ?? 0) : first.species
      const unit = w.tanks.find((t) => t.species === target)
      const trace = trails.get(target) ?? []
      trial.actor = target
      trial.moment =
        (target === first.species ? incident : undefined) ?? (unit ? moment(unit) : trace.at(-1))
      if (trial.moment) {
        if (trace.at(-1)?.seconds !== trial.moment.seconds) trace.push(trial.moment)
        trial.trace = trace
      }
      trial.log = adaptive.log
      trial.reason = missed === 'adaptive' ? adaptive.missed : missedLabel(missed)
    }
  }
  if (!passed && tape) trial.recording = tape.finish()
  return trial
}

function minimumTrials(stage: Exercise) {
  return stage.adaptive || stage.crew ? examSettings(stage.adaptive?.strictness).min : 3
}

export function newReview(w: World): Review {
  const c = w.course!
  const final = !!c.finalRetry || c.index === c.count - 1
  const last = w.review ?? w.previousReview
  const history = last?.history?.slice() ?? []
  if (last && last.status !== 'running' && last.status !== 'error') {
    history.push({
      ticks: last.ticks,
      status: last.status,
      skills: last.skills.map(({ trials, practice: _practice, ...s }) => ({
        ...s,
        wins: trials.filter((t) => t.passed).length,
        count: trials.length,
      })),
    })
  }
  const expectedSkills = final ? c.count : 1
  const stages = w.curriculum?.filter((_, i) => final || i === c.index)
  return {
    final,
    skills: [],
    ticks: w.ticks,
    done: 0,
    expectedSkills,
    total:
      stages?.length === expectedSkills
        ? stages.reduce((n, stage) => n + minimumTrials(stage), 0)
        : expectedSkills * 3,
    status: 'running',
    ...(history.length && { history: structuredClone(history.slice(-8)) }),
  }
}

// Keep only the roster and its weights. No optimizers, GRU histories, queued
// demonstrations, pending replays or teacher commands cross this boundary.
function roster(previous: World, versions?: Net[]) {
  const models = versions ?? previous.groups.map((g, i) => (g.b.s.removed ? g.b : crewNet(previous, i)))
  const copy = world(1, 'exam-roster', 'Состав', structuredClone(models))
  copy.crew = structuredClone(previous.crew)
  return copy
}

function comparison(t: Attempt): Comparison {
  return {
    passed: t.passed,
    seconds: t.seconds,
    delivered: t.delivered,
    losses: t.losses!,
    perMinute: t.perMinute!,
  }
}

function mainFailure(trials: Attempt[]) {
  const failures = trials.filter((t) => !t.passed)
  const key = (t: Attempt) => t.reason ?? t.missed
  const count = (t: Attempt) => failures.filter((x) => key(x) === key(t)).length
  return failures.sort((a, b) => count(b) - count(a))[0]
}

// Keep compact fingerprints in the bounded history. A collision simply
// selects another candidate, never accepts a previously measured layout.
function layoutKey(signature: string) {
  let key = 0
  for (let i = 0; i < signature.length; i++) key = (Math.imul(key, 31) + signature.charCodeAt(i)) | 0
  return key
}

function* adaptiveSkill(
  model: Net,
  stage: Exercise,
  index: number,
  ids: string[],
  review: Review,
  seed: number,
  current?: World,
  before?: World,
): Generator<void, Skill> {
  const criteria = stage.adaptive!
  const exam = { ...examSettings(criteria.strictness), seed }
  if (
    stage.crew &&
    (!current ||
      stage.crew.members.some((id) => {
        const slot = current.crew ? current.crew.members.indexOf(id) + 1 : id
        return (
          (current.crew && slot === 0) ||
          !current.groups[slot] ||
          current.groups[slot].b.s.removed ||
          (before && !before.groups[slot])
        )
      }))
  ) {
    review.total -= exam.min
    return {
      index,
      trials: [],
      status: 'unclear',
      passed: false,
      issue: 'crew',
      exam,
      criteria,
      reason: 'Состав роя изменился. Для сравнения не хватает исходной версии.',
      suggestion: 'Верни указанный в уроке состав и повтори проверку.',
    }
  }
  const turns = [...examTurns(stage.turns)]
  turns.push([0, 1, 2, 3].find((t) => !turns.includes(t))!)
  const maps: number[] = []
  const used = new Set(
    review.history?.flatMap((record) =>
      record.skills.flatMap((s) => {
        if (s.index !== index || s.exam?.seed === seed) return []
        return s.practiceMap === undefined ? (s.maps ?? []) : [...(s.maps ?? []), s.practiceMap]
      }),
    ),
  )
  const trials: Attempt[] = []
  let wins = 0,
    rejected = 0
  let verdict: Verdict | undefined
  let unavailable = ''
  // Bounded deterministic replacements for blocked starts and congruent maps.
  // An unusable start is never entered into the denominator as a loss.
  for (let i = 0; i < exam.max * 4 && !verdict; i++) {
    const turn = turns[trials.length % 4]
    const mapSeed = (seed + Math.imul(i + 1, 0x9e3779b1)) >>> 0
    let scene: World
    let baseline: World | undefined
    try {
      scene = reviewScene(model, stage, ids, turn, mapSeed, current)
      const signature = examGeometry(scene)
      const key = layoutKey(signature)
      if (used.has(key)) throw new NoExamStart('Расстановка повторяет уже проверенную карту')
      if (before) {
        baseline = reviewScene(before.groups[0].b, stage, ids, turn, mapSeed, before)
        if (
          examGeometry(baseline) !== signature ||
          baseline.tanks.some(
            (t, j) =>
              t.x !== scene.tanks[j]?.x ||
              t.y !== scene.tanks[j]?.y ||
              t.material !== scene.tanks[j]?.material,
          )
        )
          throw new NoExamStart('У версий различаются стартовые условия')
      }
      used.add(key)
      maps.push(key)
    } catch (e) {
      if (!(e instanceof NoExamStart)) throw e
      unavailable = e.message
      if (++rejected >= exam.max * 2) break
      yield
      continue
    }
    if (trials.length >= exam.min) review.total++
    const trial = yield* race(scene, stage, turn)
    if (baseline) trial.before = comparison(yield* race(baseline, stage, turn, false))
    if (stage.crew) {
      trial.without = []
      for (const [member, g] of scene.groups.entries()) {
        const reduced = reviewScene(model, stage, ids, turn, mapSeed, current, member)
        const result = yield* race(reduced, stage, turn, false)
        trial.without.push({ member, name: g.b.s.name, ...comparison(result) })
      }
    }
    trials.push(trial)
    review.done++
    if (trial.passed) wins++
    verdict = examVerdict(exam, wins, trials.length)
    yield
  }
  review.total -= Math.max(0, exam.min - trials.length)
  const issue = mainFailure(trials)
  const status = verdict ?? 'unclear'
  let practice: Skill['practice']
  let practiceMap: number | undefined
  const failedRule = criteria.rules.find((r) => r.required && r.title === issue?.reason)
  const timing =
    failedRule &&
    criteria.duration !== undefined &&
    (failedRule.hold > criteria.duration ||
      (failedRule.metric === 'seconds' &&
        ['>=', '>', '=='].includes(failedRule.op) &&
        failedRule.value + failedRule.hold > criteria.duration))
  if (status !== 'passed' && issue && !timing) {
    for (const candidate of practiceStarts(stage, issue, ids)) {
      try {
        const proposed = reviewScene(model, { ...candidate, adaptive: undefined }, ids, 0, 731, current)
        installAdaptive(proposed, criteria, ids)
        const key = layoutKey(examGeometry(proposed))
        if (used.has(key)) continue
        practiceMap = key
        practice = candidate
        break
      } catch {
        // A shorter approach can intersect a wall, a resource or another
        // start. Try less displacement; keep the original if none is legal.
      }
    }
  }
  const reason = !verdict
    ? 'Не хватает независимых карт. ' + unavailable
    : verdict === 'unclear'
      ? 'Лимит проверок исчерпан. До порога зачёта не хватило одного успеха.'
      : issue
        ? 'Чаще всего не выполнено условие «' + issue.reason + '».'
        : 'Цель достигнута во всех проверках.'
  const suggestion =
    status === 'passed'
      ? undefined
      : timing
        ? 'За отведённое время это условие невыполнимо. Увеличь длительность проверки или сократи время в правиле.'
        : !verdict
          ? 'Освободи место вокруг стартов или уточни расположение целей.'
          : issue?.idle === issue?.seconds
            ? 'Проверь входы и покажи движение с места к первой цели.'
            : issue?.fullContacts
              ? 'Начни с почти полным мешком и покажи возврат на базу.'
              : 'Повтори условие «' + issue?.reason + '» с другого старта на учебной карте.'
  return {
    index,
    trials,
    status,
    passed: status === 'passed',
    required: stage.required !== false,
    issue: issue?.missed ?? '',
    reason,
    suggestion,
    practice,
    practiceMap,
    maps,
    exam,
    criteria,
  }
}

export function* examine(
  source: Net,
  stages: Exercise[],
  index: number,
  ids: string[],
  review: Review,
  previous?: World,
) {
  const selected = structuredClone(stages)
    .map((stage, i) => ({ stage, i }))
    .filter(({ i }) => review.final || i === index)
  if (
    !selected.length ||
    (review.expectedSkills !== undefined && selected.length !== review.expectedSkills)
  )
    throw Error('Не хватает заданий плана')
  for (const { stage } of selected) if (stage.crew) stage.adaptive ??= defaultAdaptive()
  const current = previous && selected.some(({ stage }) => stage.crew) ? roster(previous) : undefined
  const before = previous?.examBefore?.length ? roster(previous, previous.examBefore) : undefined
  const active =
    previous?.tanks.length === 1 && previous.tanks[0].species === 0
      ? previous.tanks[0].l
      : previous?.groups[0]?.held[0]?.l
  const latest = previous?.crewState ? crewNet(previous, 0) : active?.updates ? active.b : source
  const model = structuredClone(selected.some(({ stage }) => stage.adaptive) ? latest : source)
  const seed = (731 + Math.imul(previous?.examSeed ?? 1, 12761) + Math.imul(review.ticks, 0x6007)) >>> 0
  review.total = selected.reduce((n, { stage }) => n + minimumTrials(stage), 0)
  for (const { stage, i } of selected) {
    if (stage.adaptive) {
      review.skills.push(
        yield* adaptiveSkill(model, stage, i, ids, review, (seed + i * 1117) >>> 0, current, before),
      )
      continue
    }
    const trials: Attempt[] = []
    for (const turn of examTurns(stage.turns)) {
      const scene = reviewScene(model, stage, ids, turn, 731 + i * 1117 + turn * 1237, current)
      trials.push(yield* race(scene, stage, turn))
      review.done++
      yield
    }
    review.skills.push({
      index: i,
      trials,
      passed: trials.filter((t) => t.passed).length >= 2,
      issue: mainFailure(trials)?.missed ?? '',
    })
  }
  if (review.done !== review.total) throw Error('Не хватает заданий плана')
  review.status = overallVerdict(review.skills)
}
