import { geometry } from './geometry'
import type { Tank, World } from './state'

type Event = 'cut' | 'collect' | 'deliver'
type Check =
  | { kind: Event; goal: number }
  | { kind: 'marker' | 'home' }
  | { kind: 'via' | 'beacon'; x: number; y: number; radius: number }
type Cursor = { index: number; value: number }
export type Objectives = {
  steps: string[]
  checks: Check[]
  units: Record<number, Cursor>
  passed: boolean
  showing: boolean
}

// The worker validates the lesson language. Parse only once, including for long runs.
export function startObjectives(steps: string[]): Objectives {
  const checks = steps.map((step): Check => {
    const [kind, a, b, r] = step.split(/\s+/)
    if (kind === 'via' || kind === 'beacon')
      return { kind, x: +a, y: +b, radius: kind === 'beacon' ? 40 : +r }
    if (kind === 'marker' || kind === 'home') return { kind }
    if (kind === 'cut' || kind === 'collect' || kind === 'deliver') return { kind, goal: +a }
    throw Error('Неизвестная цель урока')
  })
  return { steps: [...steps], checks, units: {}, passed: false, showing: false }
}

const showing = (w: World) => w.teacher !== null || w.mode === 'manual'
const eligible = (t: Tank) => t.species === 0 && t.hp > 0 && !t.replayLesson

function lightBeacon(w: World, step: Check) {
  if (step.kind !== 'beacon') return
  w.marker = {
    x: w.side / 2 + step.x,
    y: w.side / 2 + step.y,
    active: true,
    vx: 0,
    vy: 0,
    at: -1,
    targets: [0],
  }
}
export function resetObjectives(w: World) {
  const o = w.objectives
  if (!o || o.passed) return
  o.units = {}
  o.showing = showing(w)
  const beacon = o.checks.find((s) => s.kind === 'beacon')
  if (beacon) lightBeacon(w, beacon)
}

function advance(w: World, o: Objectives, unit: Cursor) {
  unit.value = 0
  unit.index++
  if (unit.index === o.steps.length) o.passed = true
  else lightBeacon(w, o.checks[unit.index])
}

// Called in simulation order: movement, saw, accepted pickups, then unloading.
// The same frame can finish several distinct steps, never reuse the same event twice.
export function objectiveEvent(w: World, t: Tank, event: Event, amount: number) {
  const o = w.objectives
  if (!o || o.passed || showing(w) || w.mode === 'random' || !eligible(t) || amount <= 0) return
  const unit = (o.units[t.id] ??= { index: 0, value: 0 })
  const step = o.checks[unit.index]
  if (step.kind !== event) return
  unit.value = event === 'deliver' ? Math.max(unit.value, amount) : unit.value + amount
  if (unit.value + 1e-9 >= step.goal) advance(w, o, unit)
}

export function objectivePositions(w: World) {
  const o = w.objectives
  if (!o || o.passed) return
  if (o.showing !== showing(w)) resetObjectives(w)
  const { dist, delta } = geometry(w.side)
  if (o.showing) {
    // Let the player demonstrate the return with the beacon off, without granting credit.
    const t = w.tanks[0]
    if (t && w.marker.active && o.checks.some((s) => s.kind === 'beacon') && dist(t, w.marker) <= 40)
      w.marker.active = false
    return
  }
  if (w.mode === 'random') return
  for (const t of w.tanks) {
    if (!eligible(t)) continue
    const unit = (o.units[t.id] ??= { index: 0, value: 0 })
    const s = o.checks[unit.index]
    if (s.kind === 'via' || s.kind === 'beacon') {
      if (s.kind === 'beacon' && (w.tanks.length !== 1 || !w.marker.active)) continue
      const dx = delta(t.x - w.side / 2 - s.x),
        dy = delta(t.y - w.side / 2 - s.y)
      if (dx * dx + dy * dy > s.radius * s.radius) continue
      if (s.kind === 'beacon') w.marker.active = false
    } else if (s.kind === 'home') {
      if (w.tanks.length !== 1 || !w.home || dist(t, w.home) > 40) continue
    } else if (s.kind === 'marker') {
      if (
        !w.marker.active ||
        (w.marker.targets && !w.marker.targets.includes(t.species)) ||
        dist(t, w.marker) > 40
      )
        continue
    } else continue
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
  return { steps: o.steps, index, value, passed: o.passed }
}
