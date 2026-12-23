import { geometry } from './geometry'
import {
  escortBand,
  escortKinds,
  escortTransition,
  escortZone,
  resetEscort,
  type EscortKind,
} from './escort'
import type { Point, Tank, World } from './state'

type Event = 'cut' | 'collect' | 'deliver'
type Check =
  | { kind: Event; goal: number }
  | { kind: 'marker' | 'home' | EscortKind }
  | { kind: 'via' | 'beacon'; x: number; y: number; radius: number }
type Cursor = { index: number; value: number; mustLeave?: boolean }
export type Objectives = {
  steps: string[]
  checks: Check[]
  units: Record<number, Cursor>
  passed: boolean
  showing: boolean
  rehearsal?: Cursor
}

// The worker checks map and research requirements. Check syntax here as well:
// importing a checkpoint does not go through the lesson editor.
export function startObjectives(steps: string[]): Objectives {
  const invalid = 'Некорректная цель урока'
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 8) throw Error(invalid)
  let beacon = false
  const checks = steps.map((step): Check => {
    if (typeof step !== 'string' || step.length > 36) throw Error(invalid)
    if (step === 'marker' || step === 'home') return { kind: step }
    const escort = escortKinds.find((kind) => kind === step)
    if (escort) return { kind: escort }
    const [kind, ...args] = step.split(' ')
    if (!args.every((n) => /^-?\d{1,3}$/.test(n))) throw Error(invalid)
    const [x, y, radius] = args.map(Number)
    if (kind === 'via' || kind === 'beacon') {
      if (Math.abs(x) > 720 || Math.abs(y) > 720) throw Error(invalid)
      if (kind === 'via' && args.length === 3 && radius >= 16 && radius <= 120)
        return { kind, x, y, radius }
      if (kind === 'beacon' && args.length === 2 && !beacon) {
        beacon = true
        return { kind, x, y, radius: 40 }
      }
    }
    if (
      (kind === 'cut' || kind === 'collect' || kind === 'deliver') &&
      args.length === 1 &&
      x > 0 &&
      (kind === 'cut' || x <= 12)
    )
      return { kind, goal: x }
    throw Error(invalid)
  })
  return { steps: [...steps], checks, units: {}, passed: false, showing: false }
}

const showing = (w: World) => w.teacher !== null || w.mode === 'manual'
const eligible = (w: World, t: Tank) =>
  (t.species === 0 || !!w.crewState?.members[t.species]) && t.hp > 0 && !t.replayLesson

function lightBeacon(w: World, step: Check) {
  if (step.kind !== 'beacon') return
  w.marker = {
    x: w.side / 2 + step.x,
    y: w.side / 2 + step.y,
    active: true,
    vx: 0,
    vy: 0,
    at: -1,
    targets: w.crewState?.members.map((_, i) => i) ?? [0],
  }
}

function arrived(w: World, t: Tank, step: Check) {
  const { dist, delta } = geometry(w.side)
  switch (step.kind) {
    case 'via':
    case 'beacon': {
      if (step.kind === 'beacon' && ((!w.crewState && w.tanks.length !== 1) || !w.marker.active))
        return false
      const dx = delta(t.x - w.side / 2 - step.x)
      const dy = delta(t.y - w.side / 2 - step.y)
      return dx * dx + dy * dy <= step.radius * step.radius
    }
    case 'marker':
      return (
        w.marker.active &&
        (!w.marker.targets || w.marker.targets.includes(t.species)) &&
        dist(t, w.marker) <= (w.escort ? 60 : 40)
      )
    case 'regroup':
      return !!w.escort && !w.marker.active && escortBand(w, t)
    case 'home':
      return (!!w.crewState || w.tanks.length === 1) && !!w.home && dist(t, w.home) <= 40
    default:
      return false
  }
}

export function resetObjectives(w: World) {
  const o = w.objectives
  if (!o || o.passed || w.adaptive?.config.replace) return
  const wasShowing = o.showing
  o.units = {}
  o.showing = showing(w)
  o.rehearsal = o.showing && !w.escort ? { index: 0, value: 0 } : undefined
  if (w.escort) {
    resetEscort(w, wasShowing !== o.showing || !w.tanks.length)
    return
  }
  const beacon = o.checks.find((s) => s.kind === 'beacon')
  if (beacon) lightBeacon(w, beacon)
  // A demonstration ending inside the target is not an autonomous arrival.
  if (wasShowing && !o.showing)
    for (const t of w.tanks)
      if (eligible(w, t) && arrived(w, t, o.checks[0]))
        o.units[t.id] = { index: 0, value: 0, mustLeave: true }
}

function advance(w: World, o: Objectives, unit: Cursor) {
  if (w.escort) escortTransition(w, o.checks[unit.index].kind)
  unit.value = 0
  unit.index++
  if (unit.index === o.steps.length) o.passed = !o.showing
  else lightBeacon(w, o.checks[unit.index])
}

// Called in simulation order: movement, saw, accepted pickups, then unloading.
// The same frame can finish several distinct steps, never reuse the same event twice.
export function objectiveEvent(w: World, t: Tank, event: Event, amount: number, where: Point = t) {
  const o = w.objectives
  if (
    !o ||
    o.passed ||
    w.adaptive?.config.replace ||
    w.mode === 'random' ||
    !eligible(w, t) ||
    amount <= 0
  )
    return
  if (showing(w) && w.teacher !== null && w.teacher !== t.id) return
  const unit = showing(w) ? w.escort?.demo ?? o.rehearsal : (o.units[t.id] ??= { index: 0, value: 0 })
  if (!unit || unit.index === o.steps.length) return
  const step = o.checks[unit.index]
  if (w.escort && event !== 'deliver') {
    const expected = (w.marker.active ? 'remote' : 'local') + (event === 'cut' ? 'Cut' : 'Collect')
    if (step.kind === expected && escortZone(w, where)) advance(w, o, unit)
    return
  }
  if (step.kind !== event) return
  unit.value = event === 'deliver' ? Math.max(unit.value, amount) : unit.value + amount
  if (unit.value + 1e-9 >= step.goal) advance(w, o, unit)
}

export function objectivePositions(w: World) {
  const o = w.objectives
  if (!o || o.passed || w.adaptive?.config.replace) return
  if (o.showing !== showing(w)) resetObjectives(w)
  if (o.showing && !w.escort) {
    // Let the player demonstrate the return with the beacon off, without granting credit.
    const t = w.tanks.find((t) => t.id === w.teacher) ?? w.tanks[0]
    const beacon = o.checks.find((s) => s.kind === 'beacon')
    const demo = o.rehearsal
    if (t && demo && demo.index < o.steps.length && arrived(w, t, o.checks[demo.index]))
      advance(w, o, demo)
    if (t && beacon && arrived(w, t, beacon)) w.marker.active = false
    return
  }
  if (w.mode === 'random') return
  for (const t of w.tanks) {
    if (!eligible(w, t) || (o.showing && w.teacher !== null && w.teacher !== t.id)) continue
    const unit: Cursor = o.showing ? w.escort!.demo : (o.units[t.id] ??= { index: 0, value: 0 })
    if (unit.index === o.steps.length) continue
    const s = o.checks[unit.index]
    if (s.kind === 'escort' && w.escort) {
      const { speed, hold } = w.escort.config
      // The starting point is in range for the whole patrol. A stationary
      // unit must not pass simply because the operator walks past it.
      if (!escortBand(w, t)) unit.value = 0
      else if (Math.hypot(t.vx, t.vy) >= speed * 0.1 && ++unit.value >= hold * 60) advance(w, o, unit)
      continue
    }
    if (!arrived(w, t, s)) {
      if (unit.mustLeave) delete unit.mustLeave
      continue
    }
    if (unit.mustLeave) continue
    if (s.kind === 'beacon') w.marker.active = false
    advance(w, o, unit)
    if (o.passed) break
  }
}

export function lessonProgress(w: World) {
  const o = w.objectives
  if (!o) return null
  let index = o.passed ? o.steps.length : 0,
    value = 0
  for (const t of w.tanks) {
    const cur = o.units[t.id]
    if (cur && (cur.index > index || (cur.index === index && cur.value > value))) {
      index = cur.index
      value = cur.value
    }
  }
  if (w.escort) {
    const {
      config: { min, max, hold },
      signalAt,
    } = w.escort
    const { index: demoIndex, value: progress } = w.escort.demo
    const demoValue = o.steps[demoIndex] === 'escort' ? progress / 60 : progress
    const escort = {
      min,
      max,
      hold,
      remaining: signalAt === null ? 0 : Math.max(0, signalAt - w.ticks) / 60,
      marked: w.marker.active,
      showing: o.showing,
      demoIndex,
      demoValue,
    }
    if (o.steps[index] === 'escort') value /= 60
    return { steps: o.steps, index, value, passed: o.passed, escort }
  }
  return { steps: o.steps, index, value, passed: o.passed, ...(o.showing && o.rehearsal && { demoIndex: o.rehearsal.index }) }
}
