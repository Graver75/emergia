import { beforeLessonTick, afterLessonTick, recordLessonEvent } from './adaptive'
import { ATTEMPT_SECONDS, SERIES_LENGTH } from './drills'
import {
  activeTargets,
  afterPhysics,
  beforeDecision,
  newLabAttempt,
  saveStart,
} from '../analysis/telemetry'
import { replenish } from './terrain'
import { drill, stepLiving } from './living'
import { spawnSpore } from './cargo'
import { sensingIndex } from './spatial'
import { geometry } from './geometry'
import { objectivePositions, resetObjectives } from './objectives'
import { resetEscort, retryEscort } from './escort'
import { actionWidth, isContinuous, deterministic, forward, advanceMemory } from '../brain/net'
import { stats } from './design'
import {
  finishShowing,
  complete,
  processLessons,
  playerAction,
  review,
  updateHeld,
} from '../training/demo'
import { protectedTank, value } from './rules'
import { type World, type Tank, rates, dt, spawn, angle, reward, tau, initialHeading } from './state'
import { fields } from './ore'
import { uniform } from './random'
import { random } from '../brain/net'
import { decide, finish, train } from '../training/population'
import { observe, steering, scanDue } from './senses'
import { mote, execute, fill, launch, move, objects, type DriverBody } from './physics'
export function populate(w: World, i: number) {
  if (w.crewState?.members[i]?.waiting || w.crewState?.omit === i) return
  const g = w.groups[i]
  let count = 0
  w.tanks = w.tanks.filter((t) => t.species !== i || ++count <= g.cap)
  while (count++ < g.quota) {
    if (!spawn(w, i)) {
      g.respawn = w.time + 3
      return
    }
    if (w.escort && i === 0) resetEscort(w, true)
  }
  g.respawn = 0
}
export function init(w: World) {
  if (!w.terrain && rates(w).autoOre) fields(w)
  w.groups.forEach((g, i) => populate(w, i))
  fill(w, rates(w))
  return w
}
export const retirementChecks = new WeakMap<World, (w: World, t: Tank) => void>()
// Turning off lesson rewards also disables PPO. A zero-reward rollout
// otherwise still changes the policy through entropy and value gradients.
function demonstrationsOnly(w: World) {
  return w.rewardsEnabled === false && !!(w.course || w.adaptive || w.crewState)
}
export function kill(w: World, t: Tank) {
  const p = rates(w),
    g = w.groups[t.species]
  reward(w, t, -value(w, t, p, 'death'), 'смерть')
  if (w.adaptive || w.crewState) recordLessonEvent(w, t, 'deaths')
  if (!w.deposits && (w.worldId || w.crewState || w.adaptive)) {
    for (let j = 0; j < (t.spores ?? 0); j++) spawnSpore(w, t, t)
    if (t.material > 0) mote(w, t, false, false, 0, 0, t.species, t.material, t)
  }
  for (let j = 0; !w.worldId && !w.adaptive && !w.crewState && !w.deposits && j < p.deathDrop; j++) {
    const a = (tau * j) / p.deathDrop + uniform(w.stream) * 0.4 - 0.2
    launch(w, t, a, 24, t.species)
  }
  w.tanks = w.tanks.filter((x) => x !== t)
  if (w.objectives && (t.species === 0 || w.crewState?.members[t.species])) {
    delete w.objectives.units[t.id]
    if (!w.tanks.length) resetObjectives(w)
  }
  g.deaths++
  g.retiredScore += t.score
  g.retiredAge += t.age
  g.lastDeath = 'HP · ' + t.age.toFixed(1) + ' с · ' + t.score.toFixed(2)
  const count = w.tanks.filter((x) => x.species === t.species).length
  if (count < g.quota) g.respawn = w.time + 3
  if (w.teacher === t.id) {
    finishShowing(w, t)
    w.teacher = null
    w.control = { fx: 0, fy: 0 }
  }
  if (w.mode === 'train' && !demonstrationsOnly(w)) {
    const steps = t.l.updates
    const check = retirementChecks.get(w)
    finish(g, t.l, t.origin, t.score, !count, t.rng, check && (() => check(w, t)), w.rewardsEnabled)
    w.updates += t.l.updates - steps
  }
}
export function physics(w: World, p = rates(w), drivers: DriverBody[] = [], impacts?: () => void) {
  w.ticks++
  w.time += dt
  if (w.reports.length) w.reports = w.reports.filter((r) => w.ticks - r.at <= 300)
  if (!w.deposits && (!w.sheet.factors.find((x) => x.key === 'lure')?.on || w.time - w.lureAt > 0.6))
    w.loot = w.loot.filter((m) => !m.lure)
  if (w.adaptive) beforeLessonTick(w)
  move(w, p, drivers)
  if (w.objectives) objectivePositions(w)
  if (w.worldId || w.renewingVeins?.length || (w.adaptive && w.living)) stepLiving(w, drivers)
  if (impacts || w.worldId) {
    impacts?.()
    for (const t of w.tanks.slice()) if (t.hp <= 0 && !protectedTank(w, t)) kill(w, t)
  }
  for (const t of w.tanks) {
    if (!t.l.b.bin.includes(10)) continue
    const power = t.l.b.cont.includes(11) ? (1 + t.action[11]) / 2 : 1
    drill(w, t, t.hp > 0 && t.action[10] >= 0.5 ? power : 0, p)
  }
  if (!w.deposits || w.rewardsEnabled || p.cruise) {
    const index = sensingIndex(w)
    for (const t of w.tanks) steering(w, t, p, index)
  }
  objects(w, p, drivers)
  if (w.escort) retryEscort(w)
  if (w.terrain) replenish(w, w.terrain)
  w.groups.forEach((g, i) => {
    if (g.respawn && g.respawn <= w.time) populate(w, i)
  })
  for (const t of w.tanks.slice()) if (t.hp <= 0 && !protectedTank(w, t)) kill(w, t)
  w.popups = w.popups.filter((x) => w.time - x.time < 1.5)
  if (w.adaptive) afterLessonTick(w)
  afterPhysics(w)
}
export function flush(w: World) {
  if (w.mode === 'frozen' || demonstrationsOnly(w)) return
  const t = w.tanks.find((t) => t.id === w.queue[0])
  if (!t) {
    w.queue.shift()
    return
  }
  let cut = t.l.rows.length - 1
  for (const s of w.shots)
    if (s.owner === t.id && s.decision && !s.bolt) {
      const i = t.l.rows.indexOf(s.decision)
      if (i >= 0) cut = Math.min(i, cut)
    }
  if (cut <= 0) return
  const start = performance.now()
  train(t.l, t.rng, cut, w.rewardsEnabled === false ? undefined : w.groups[t.species])
  w.updateMs = performance.now() - start
  w.updates++
  w.queue.shift()
}
export function tick(
  w: World,
  drain = true,
  frozenDecision?: (tank: Tank, obs: Float32Array) => Float32Array | undefined,
) {
  const p = rates(w),
    c = w.control
  const targets = activeTargets(w)
  if (w.teacher !== null && w.drill?.flash && w.drill.wait) {
    // Require a release between trials. Idle time is never recorded as a lesson.
    const moving = !!(c.fx || c.fy)
    if (!moving) w.drill.wait = 1
    else if (w.drill.wait === 1) w.drill.wait = 0
    if (w.drill.wait) return
  }
  if (w.mode === 'manual') {
    const { delta } = geometry(w.side)
    const t = w.tanks[0]
    if (t) {
      if (scanDue(w, t) || w.ticks % stats(t.l.b.s).period === 0) {
        const recording = targets?.get(t.id)
        if (recording) saveStart(w, recording)
        t.decisionInput = observe(w, t, p.sense, true)
        if (recording) beforeDecision(recording, w, t, t.decisionInput)
      }
      const turn = c.aim
        ? angle(Math.atan2(delta(c.aim.y - t.y), delta(c.aim.x - t.x)) - t.angle) / 4
        : 0
      execute(
        w,
        t,
        [c.fx, c.fy, turn, Number(!!c.fire), Number(!!c.divide), 0, ...playerAction(w, t).slice(6)],
        p,
        true,
      )
    }
  } else {
    const teacher = w.tanks.find((t) => t.id === w.teacher)
    const period = teacher ? stats(teacher.l.b.s).period : 6
    if (teacher && w.ticks % period === 0) {
      complete(w, teacher)
      processLessons(w, teacher)
    }
    if (targets)
      for (const capture of targets.values()) {
        if (w.ticks % stats(capture.unit.l.b.s).period === 0) saveStart(w, capture)
      }
    let index: ReturnType<typeof sensingIndex> | null = null
    const sense = (t: Tank) => {
      if (index === null) index = sensingIndex(w)
      return observe(w, t, p.sense, true, index)
    }
    const decisions = w.tanks
      .filter((t) => {
        if (w.ticks % stats(t.l.b.s).period === 0) return true
        if (scanDue(w, t)) sense(t)
        return false
      })
      .map((t) => {
        const obs = sense(t),
          g = w.groups[t.species]
        t.decisionInput = obs
        const recording = targets?.get(t.id)
        if (recording) beforeDecision(recording, w, t, obs)
        if (w.mode === 'random')
          return [
            t,
            Float32Array.from({ length: actionWidth(t.l.b) }, (_, i) =>
              isContinuous(i) ? 2 * random(w.rng) - 1 : +(random(w.rng) < 0.5),
            ),
          ] as const
        // The separate recording sandbox freezes the policy while a player demonstrates.
        if (w.mode === 'frozen' && (w.course || t.id !== w.teacher))
          return [t, frozenDecision?.(t, obs) ?? deterministic(t.l.b, obs)] as const
        if (t.id !== w.teacher && demonstrationsOnly(w)) return [t, deterministic(t.l.b, obs)] as const
        g.obs.push(obs)
        if (g.obs.length > 512) g.obs.shift()
        if (t.id === w.teacher) {
          if (t.l.b.s.activations[0] === 'gru') advanceMemory(t.l.b, forward(t.l.b, obs))
          const force = playerAction(w, t, period)
          w.pressed = {}
          if (w.lessonSettings.record) {
            t.lesson = { obs, force, reward: 0, time: w.time }
            if (t.l.b.bin.includes(12)) t.lesson.pickups = []
          }
          return [t, force] as const
        }
        const result = decide(g, t.l, obs, t.rng, w.time)
        if (g.demo.practice.success) {
          const trail = (t.trail ??= [])
          trail.push({
            obs,
            force: Array.from(result),
            ...(t.l.b.bin.includes(12) && { pickups: [] }),
            time: w.time,
            weight: 0.35,
            reward: 0,
            lessonId: 0,
          })
          if (trail.length > 60) trail.shift()
        }
        t.l.rows.at(-1)!.duration = stats(t.l.b.s).period / 60
        return [t, result] as const
      })
    for (const [t, a] of decisions) execute(w, t, a, p)
    const t = teacher
    if (t && w.ticks % period !== 0) {
      // Pilot at physics rate. Keep a single averaged example per policy decision.
      const current = playerAction(w, t, period - (w.ticks % period))
      // Teaching can start half-way through an existing decision. Keep its
      // observation for contacts before the next scan, without advancing GRU.
      if (!t.lesson && w.lessonSettings.record && t.l.b.bin.includes(12) && t.decisionInput)
        t.lesson = { obs: t.decisionInput, force: current.slice(), pickups: [], reward: 0, time: w.time }
      updateHeld(t, current, t.lesson, (w.ticks % period) + 1)
    }
  }
  if (w.teacher !== null) {
    const t = w.tanks.find((t) => t.id === w.teacher)
    if (t?.lesson) {
      const set = w.groups[t.species].demo.recording
      if (set) set.ticks++
    }
  }
  physics(w, p)
  if (
    w.course &&
    w.teacher === null &&
    !w.course.reached &&
    w.marker.active &&
    (w.course.followMarker || w.course.goal === 'wall')
  ) {
    const { delta } = geometry(w.side)
    w.course.reached = w.tanks.some(
      (t) =>
        (t.species === 0 || w.crewState?.members[t.species]) &&
        t.id !== w.teacher &&
        t.hp > 0 &&
        Math.hypot(delta(t.x - w.marker.x), delta(t.y - w.marker.y)) <= 40,
    )
  }
  if (w.drill) advanceDrill(w)
  if (w.mode === 'train') {
    // Spend one bounded review slot per world; idle species don't slow down the active learner.
    for (let i = 0; i < w.groups.length; i++) {
      const index = (w.ticks + i) % w.groups.length
      const g = w.groups[index]
      if (
        !w.crewState?.members[index]?.waiting &&
        w.crewState?.omit !== index &&
        g.demo.practice.remaining &&
        !g.b.s.removed &&
        !w.tanks.some((t) => t.id === w.teacher && w.groups[t.species] === g)
      ) {
        review(w, g)
        break
      }
    }
  }
  for (const [index, g] of w.groups.entries())
    if (
      w.mode === 'train' &&
      !w.crewState?.members[index]?.waiting &&
      w.crewState?.omit !== index &&
      g.demo.pending.length &&
      !w.tanks.some((t) => t.id === w.teacher && w.groups[t.species] === g)
    )
      processLessons(w, g, true)
  if (w.mode === 'train' && !demonstrationsOnly(w)) {
    for (const t of w.tanks)
      if (t.id !== w.teacher && t.l.rows.length >= 128 && !w.queue.includes(t.id)) w.queue.push(t.id)
    if (drain && w.queue.length) flush(w)
  }
}

export function advanceDrill(w: World, reset = false) {
  const d = w.drill,
    t = w.tanks[0]
  if (!d || !t || !w.home) return
  // A pickup lesson should show the target inside the installed material sensor.
  const sight = t.l.b.s.wires.includes(63) ? (t.l.b.s.kit?.ring ?? 64) : Infinity
  if (d.flash && w.teacher === t.id) {
    if (!reset && w.time - d.start < 0.5 - 1e-8) return
    newLabAttempt(w)
    if (t.lesson) complete(w, t)
    if (!reset) d.attempts++
    d.start = w.time
    d.wait = 2
    const a = random(w.rng) * 2 * Math.PI,
      b = random(w.rng) * 2 * Math.PI
    const r = 85 + random(w.rng) * 630
    Object.assign(t, {
      x: w.side / 2,
      y: w.side / 2,
      vx: random(w.rng) * 110 - 55,
      vy: random(w.rng) * 110 - 55,
      angle: initialHeading(t.l.b, random(w.rng) * tau),
      cargoLots: undefined,
      material: d.attempts % 2,
      samples: {},
      near: {},
      bearings: {},
    })
    w.home = { x: w.side / 2 + r * Math.cos(a), y: w.side / 2 + r * Math.sin(a) }
    t.last.fill(0)
    t.prev.fill(0)
    t.action.fill(0)
    w.loot = []
    if (!t.material || random(w.rng) < 0.75) {
      const fraction = random(w.rng)
      const range = Math.min(75 + fraction * 145, sight * (0.55 + 0.4 * fraction))
      mote(w, { x: t.x + Math.cos(b) * range, y: t.y + Math.sin(b) * range })
    }
    t.decisionInput = observe(w, t, 1, false)
    return
  }
  const won = w.delivered > d.last
  if (!reset && !won && w.time - d.start < ATTEMPT_SECONDS) return
  newLabAttempt(w)
  if (!reset) {
    d.attempts++
    if (d.series && d.series.length < SERIES_LENGTH) d.series.push(won)
    if (won) d.wins++
    if (d.attempts >= 5 && d.auto) {
      if (d.wins >= 4) d.level = Math.min(5, d.level + 1)
      else if (d.wins <= 1) d.level = Math.max(0, d.level - 1)
      d.wins = d.attempts = 0
    }
  }
  if (t.lesson) complete(w, t)
  if (t.l.rows.length) t.l.rows.at(-1)!.done = true
  d.start = w.time
  d.last = w.delivered
  const a = random(w.rng) * 2 * Math.PI,
    r = d.distance * (1 + d.level * 0.5)
  Object.assign(t, {
    x: w.side / 2 + r * Math.cos(a),
    y: w.side / 2 + r * Math.sin(a),
    angle: initialHeading(t.l.b, random(w.rng) * tau),
    vx: 0,
    vy: 0,
    cargoLots: undefined,
    material: d.cargo ?? (d.loaded ? (d.scatter ? 12 : 1) : 0),
    hp: 100,
    near: {},
    bearings: {},
    samples: {},
    trail: [],
  })
  t.action.fill(0)
  t.last.fill(0)
  t.prev.fill(0)
  w.loot = []
  if (d.scatter && d.loaded) {
    for (const offset of [-16, 0, 16])
      mote(w, {
        x: t.x - r * 0.42 * Math.cos(a) - offset * Math.sin(a),
        y: t.y - r * 0.42 * Math.sin(a) + offset * Math.cos(a),
      })
  }
  if (!d.loaded) {
    const bearing = random(w.rng) * 2 * Math.PI
    mote(w, {
      x: t.x + Math.cos(bearing) * Math.min(r, 150, sight * 0.9),
      y: t.y + Math.sin(bearing) * Math.min(r, 150, sight * 0.9),
    })
  }
}
