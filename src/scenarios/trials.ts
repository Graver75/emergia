import { evaluateGoal, outcome, type Goal } from '../analysis/goals'
import { create, random } from '../brain/net'
import { tick } from '../engine/loop'
import { measurements, type Result } from './metrics'
import { observeTransfers } from '../engine/physics'
import { world, type World, type Control } from '../engine/state'
import { review, remember } from '../training/demo'
import { begin, replaySteps, type Options } from '../training/method'
import type { Lesson } from '../training/population'
import type { Model } from '../ui/speciesStore'
import { checkGoal, startWorld, toModel, type Models, type Scene } from './scene'

export type { Result } from './metrics'
export type Start = { scene: Scene; models: Models; candidate?: Model; tech?: string[] }
export type Pair = { before: Result; after: Result }
export type TrialReport = {
  original: Pair
  checks: Pair[]
  skipped: number
  requested: number
  checksId: number
  training: Result[]
  accepted: number
  correction?: Scene
  difficulty?: { rule: number; count: number }
  progress: number
  wins: number
  losses: number
  unrated: number
  risk: boolean
  oldSkill?: Pair
}
export type Job = Start & { options: Options; lessons: Lesson[]; checksId: number; controls?: Control[] }

export function running(w: World, id: number, goal: Goal, seconds: number, show = false) {
  const t = w.tanks.find((t) => t.id === id)
  if (!t) throw Error('Юнита уже нет на карте')
  const marker = () => (w.marker.active ? w.marker : undefined)
  const stats = measurements(w, t, goal, marker()),
    result = stats.result
  const stop = observeTransfers(w, stats.transfer)
  const demo = w.groups[t.species].demo
  if (show) {
    w.teacher = id
    // Keep the entire demonstration on the same weights until the player accepts it.
    w.lessonSettings = { interval: Infinity, immortal: false, record: true, penalty: 0 }
    demo.pending = []
    demo.practice.auto = false
  }
  let done = false
  const examples: Lesson[] = []
  const controls: Control[] = []
  return {
    w,
    t,
    result,
    examples,
    controls,
    step(control?: Control, decide?: Parameters<typeof tick>[2]) {
      if (done) return false
      if (control) w.control = control
      if (show && control)
        controls.push({
          ...control,
          aim: control.aim && { x: control.aim.x - t.x, y: control.aim.y - t.y },
        })
      const prior = show ? t.l.b.memory?.slice() : undefined
      const prev = t.lesson
      tick(w, false, decide)
      if (show && t.lesson && t.lesson !== prev) {
        if (prior) t.lesson.prior = prior
        examples.push(t.lesson)
      }
      stats.after(marker())
      done = !result.alive || result.seconds >= seconds
      if (done) {
        stop()
        stats.finish()
      }
      return !done
    },
  }
}
export function run(scene: Scene, models: Models, tech?: string[], candidate?: Model) {
  const w = startWorld(scene, models, tech, candidate)
  checkGoal(scene, w)
  const attempt = running(w, w.tanks[0].id, scene.goal, scene.duration)
  while (attempt.step()) {
    /* deterministic physics clock */
  }
  return attempt.result
}

function geometryKey(scene: Scene) {
  const spawn = scene.layout.find((p) => p.kind === 'spawn')!
  return scene.layout
    .filter((p) => p !== spawn)
    .map((p) => Math.round(Math.hypot(p.x - spawn.x, p.y - spawn.y) * 1000))
    .join('/')
}
// An independent layout gets its own origin relative to the resource and base.
// Merely changing the PRNG seed or rotating an existing start does not qualify.
export function variants(
  scene: Scene,
  models: Models,
  group: 'practice' | 'check',
  count: number,
  checksId = 0,
  tech?: string[],
  exclude: Scene[] = [],
) {
  const training = group === 'practice',
    seed = scene.seed ^ (training ? 0x74726169 : 0x74657374 ^ Math.imul(checksId, 12761))
  const rng = { seed }
  const out: Scene[] = []
  const focus = scene.actors[0]
  const hasBoost = models[focus.version].spec.outputs.includes('boost')
  const available = 12 - (focus.initial.spores ?? 0)
  const target = scene.goal.rules.find((r) => r.kind === 'return')?.target
  const goal = target == null ? undefined : Math.max(0, target - (focus.initial.spores ?? 0))
  const load = goal == null ? (focus.initial.material ?? 0) : Math.min(goal, available)
  const starts = [
    Math.max(0, load - 1),
    load,
    Math.min(available, load + 1),
    load,
    Math.max(0, load - 1),
  ]
  const used = new Set([scene, ...exclude].map(geometryKey))
  const maxAttempts = Math.max(1, count) * 8
  for (let i = 0; i < maxAttempts && out.length < count; i++) {
    const copy = structuredClone(scene)
    const n = out.length
    copy.seed = ((random(rng) * 0x40000000) | 0) + 1
    const unit = copy.actors[0]
    unit.initial.material = starts[i % starts.length]
    if (hasBoost && n > 2) unit.initial.boostTicks = n % 2 ? 0 : 120
    // A changed scene cannot reuse hidden state from a different observation sequence.
    for (const a of copy.actors) delete a.prior
    const pos = copy.layout.find((p) => p.kind === 'spawn')!
    const distance = training ? 5 + Math.floor(random(rng) * 12) : 20 + Math.floor(random(rng) * 30)
    const angle = random(rng) * 2 * Math.PI
    pos.x += Math.round(Math.cos(angle) * distance)
    pos.y += Math.round(Math.sin(angle) * distance)
    if (!training || n >= 3) {
      const item = copy.layout.find((p) => p.kind === 'material' || p.kind === 'ore')
      if (item) {
        item.x += Math.round((random(rng) - 0.5) * 22)
        item.y += Math.round((random(rng) - 0.5) * 22)
      }
    }
    // Reject congruent scenes (including flips). A lone unit in empty space offers no new geometry.
    const signature = geometryKey(copy)
    if (!signature || used.has(signature)) continue
    copy.origin = (training ? 'Тренировка' : 'Независимая проверка') + ' · старт ' + (n + 1)
    try {
      checkGoal(copy, startWorld(copy, models, tech))
      used.add(signature)
      out.push(copy)
    } catch {
      /* blocked or unreachable starts never count as a failed trial */
    }
  }
  return out
}
export function train(job: Job, progress: (value: number) => void) {
  const { scene, models, candidate, options, lessons, tech } = job
  if (!lessons.length) return candidate
  const model = candidate ?? models[scene.actors[0].version]
  const net = create(structuredClone(model.spec), { seed: 1 }, model.weights)
  const w = world(scene.seed, 'scenario', 'Копия', [net]),
    g = w.groups[0]
  w.mode = 'frozen'
  const unlocked = tech ?? ['repeat', 'correct', 'extend', 'retrain', 'rotate', 'mirror']
  begin(g, options, unlocked, true)
  const k = g.demo.practice
  remember(g, lessons)
  const withPrior = net.s.activations[0] === 'gru'
  // Hidden state belongs to one orientation. No geometric transform can rotate it.
  if (withPrior || !unlocked.includes('mirror')) k.mirror = false
  if (withPrior || !unlocked.includes('rotate')) k.augment = false
  k.remaining = replaySteps(g.demo.method!, lessons.length)
  const total = k.remaining
  while (k.remaining) {
    review(w, g, 10)
    progress(1 - k.remaining / total)
  }
  return toModel(g.b)
}
// A slightly shifted start can make a perfectly good demonstration unsafe.
// Replay the controls through physics, keeping only verified successes with
// their own sensor data and GRU histories. Never label the held-out starts.
export function practiceExamples(job: Job, practice: Scene[]) {
  const { models, tech, controls, candidate } = job
  const extra: Lesson[] = []
  let accepted = 0
  if (controls?.length && job.lessons.length && job.scene.goal.rules.some((g) => g.required)) {
    for (const scene of practice) {
      const w = startWorld(scene, models, tech, candidate)
      const sim = running(w, w.tanks[0].id, scene.goal, scene.duration, true)
      let n = 0
      while (n < controls.length) {
        const c = controls[n++]
        if (!sim.step({ ...c, aim: c.aim && { x: c.aim.x + sim.t.x, y: c.aim.y + sim.t.y } })) break
      }
      if (!sim.result.alive) continue
      // A partial demonstration cannot prove a timed survival target.
      if (
        sim.result.seconds < scene.duration &&
        scene.goal.rules.some((g) => g.required && g.kind === 'survive')
      )
        continue
      if (evaluateGoal(scene.goal, sim.result).success !== true) continue
      accepted++
      for (const x of sim.examples) extra.push({ ...x, lessonId: -1000 - accepted })
    }
  }
  return { accepted, lessons: [...extra, ...job.lessons] }
}
export function compare(job: Job, progress: (value: number) => void) {
  const { scene, models, checksId, tech } = job
  const base = models[scene.actors[0].version]
  const practice = variants(scene, models, 'practice', 5, 0, tech)
  const { accepted, lessons } = practiceExamples(job, practice)
  progress(0.05)
  const candidate = train({ ...job, lessons }, (v) => progress(0.05 + v * 0.4)) ?? base
  let finished = 0
  const requested = 8
  const initial = lessons.length ? 0.45 : 0.05
  const update = () => progress(initial + ((0.99 - initial) * ++finished) / (requested * 2 + 9))
  const pair = (s: Scene): Pair => {
    const before = run(s, models, tech)
    update()
    const after = candidate === base ? before : run(s, models, tech, candidate)
    update()
    return { before, after }
  }
  const original = pair(scene)
  const training = practice.map((s) => {
    const v = run(s, models, tech, candidate)
    update()
    return v
  })
  const difficulty = scene.goal.rules
    .map((rule, i) => ({
      rule: i,
      count: rule.required
        ? training.filter((t) => t.success === false && t.results[i] === false).length
        : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .find((v) => v.count >= 3)
  const problem = difficulty
    ? training.findIndex((v) => v.success === false && v.results[difficulty.rule] === false)
    : -1
  const checks = variants(scene, models, 'check', requested, checksId, tech, practice).map(pair)
  const old = structuredClone(scene)
  old.actors[0].initial.material = 0
  old.actors[0].initial.spores = 0
  delete old.actors[0].prior
  old.goal = { mode: 'all', rules: [{ kind: 'delivery', target: 1, seconds: 0, required: true }] }
  const oldSkill =
    scene.layout.some((p) => p.kind === 'home') &&
    scene.layout.some(
      (p) =>
        p.kind === 'material' ||
        p.kind === 'spore' ||
        (p.kind === 'ore' && base.spec.outputs.includes('drill')),
    )
      ? pair(old)
      : undefined
  const results = checks.map((pair) => outcome(scene.goal, pair))
  const wins = results.filter((n) => n === 1).length,
    losses = results.filter((n) => n === -1).length,
    unrated = results.filter((n) => n === null).length
  const risk = !!(
    wins <= losses ||
    losses ||
    checks.length - unrated < 3 ||
    outcome(scene.goal, original) === -1 ||
    (oldSkill && (oldSkill.after.delivered ?? 0) + 1e-6 < (oldSkill.before.delivered ?? 0))
  )
  const report: TrialReport = {
    original,
    checks,
    requested,
    checksId,
    training,
    accepted,
    skipped: requested - checks.length,
    progress: wins - losses,
    wins,
    losses,
    unrated,
    risk,
    difficulty,
    oldSkill,
    correction: practice[problem],
  }
  return { report, candidate }
}
