import type { Net } from '../brain/net'
import { hull, spawn, world, type Point, type World } from '../engine/state'
import { advanceDrill, tick } from '../engine/loop'
import { contact, visible } from '../engine/walls'
import { wallScene } from '../engine/wallScene'
import { resetObjectives, startObjectives } from '../engine/objectives'
import { startEscort } from '../engine/escort'
import { escortStage } from './escort'
import {
  arrange,
  checkRoute,
  initialCargo,
  lessonGoals,
  type MapGoal,
  type Placement,
} from './lessonMap'
import { examTurns, lessonChecks } from './checks'
import type { ScienceLesson } from './protocol'

export type Exercise = Partial<ScienceLesson> & {
  goal: MapGoal
  layout?: Placement[]
  title?: string
  scoring?: Record<string, number>
  turns?: number[]
}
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
}
export type Skill = { index: number; trials: Attempt[]; passed: boolean; issue: string }
export type Review = {
  final: boolean
  skills: Skill[]
  done: number
  total: number
  ticks: number
  status: 'running' | 'passed' | 'failed' | 'error'
  error?: string
}
export function passedLesson(w: World) {
  const c = w.course
  if (!c) return false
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

export function reviewScene(source: Net, stage: Exercise, ids: string[], turn: number, seed: number) {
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
  return w
}
function obstacle(stage: Exercise, w: World, best: number, touched: boolean) {
  if (touched) return 'wall'
  if (w.objectives) return w.objectives.steps[best] ?? 'route'
  const c = w.course!
  if (stage.goal === 'wall') return 'marker'
  if (stage.followMarker && !c.reached) return 'marker'
  if (stage.goal === 'mining' && !c.cuts) return 'cut 1'
  if (stage.goal === 'pickup' || (!c.picked && !stage.loaded && !stage.cargo)) return 'collect 1'
  return stage.returnHome ? 'deliver 12' : 'deliver 1'
}
function* race(
  source: Net,
  stage: Exercise,
  ids: string[],
  turn: number,
  seed: number,
): Generator<void, Attempt> {
  const w = reviewScene(source, stage, ids, turn, seed)
  // The physics engine only emits full-bag contact events with a nonzero
  // coefficient. Enable its per-item latch on this frozen copy alone. Score
  // never participates in evaluation, and none of these events train a model.
  const learner = w.groups[0]
  learner.overrides.fullPickup = 1
  const limit = stage.escort
    ? 60 + stage.escort.delay + stage.escort.hold
    : stage.goal === 'delivery' && !stage.layout
      ? 18
      : stage.goal === 'mining'
        ? 60
        : 30
  let best = 0,
    idle = 0,
    touched = false,
    passed = false,
    fullContacts = 0
  for (let i = 0; i < limit * 60; i++) {
    tick(w)
    // Drain every tick: the rolling stats only retain 60 one-second buckets.
    fullContacts += learner.stats.fullPickup?.pop()?.count ?? 0
    if (!w.tanks.length) break
    if (w.tanks.every((t) => Math.hypot(t.vx, t.vy) < 3)) idle++
    if (w.objectives) for (const u of Object.values(w.objectives.units)) best = Math.max(best, u.index)
    if (stage.goal === 'wall') {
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
  const c = w.course!
  return {
    turn,
    passed,
    seconds: Math.ceil(w.ticks / 60),
    cuts: c.cuts,
    picked: c.picked,
    delivered: c.delivered,
    idle: Math.floor(idle / 60),
    fullContacts,
    missed: passed ? '' : !w.tanks.length ? 'lost' : obstacle(stage, w, best, touched),
  }
}

export function newReview(w: World): Review {
  const c = w.course!
  const final = !!c.finalRetry || c.index === c.count - 1
  return {
    final,
    skills: [],
    ticks: w.ticks,
    done: 0,
    total: (final ? c.count : 1) * 3,
    status: 'running',
  }
}
export function* examine(source: Net, stages: Exercise[], index: number, ids: string[], review: Review) {
  const model = structuredClone(source)
  for (const [i, stage] of stages.entries()) {
    if (!review.final && i !== index) continue
    const trials: Attempt[] = []
    for (const turn of examTurns(stage.turns)) {
      trials.push(yield* race(model, stage, ids, turn, 731 + i * 1117 + turn * 1237))
      review.done++
      yield
    }
    const failures = trials.filter((t) => !t.passed)
    const issue =
      failures.find((f) => failures.filter((x) => x.missed === f.missed).length > 1) ?? failures[0]
    review.skills.push({ index: i, trials, passed: failures.length <= 1, issue: issue?.missed ?? '' })
  }
  if (review.done !== review.total) throw Error('Не хватает заданий плана')
  review.status = review.skills.every((s) => s.passed) ? 'passed' : 'failed'
}
