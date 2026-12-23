// .\node_modules\.bin\esbuild.cmd tests/performance/selfLearning.ts --bundle --platform=node --outfile=.tools/selfLearning.cjs
// node .tools/selfLearning.cjs [--baseline] [--pilot] [--extend | --ablation] > tests/performance/selfLearning.json
// Local, headless lab. No teacher, recorded actions, hand-set weights or score-based restarts.
import { catalogBase, create, random, type Net } from '../../src/brain/net'
import { standard, stats } from '../../src/engine/design'
import { tick } from '../../src/engine/loop'
import { accelerate, mote } from '../../src/engine/physics'
import { deliveryPreset, drillPreset } from '../../src/engine/rules'
import { dist, dt, spawn, tau, world, type World } from '../../src/engine/state'
import { tile, tileAt, visible } from '../../src/engine/walls'

declare const process: { argv: string[]; version: string }

// Keep the initial development cases reproducible, but use fresh initial
// weights, training scenes and holdout maps for the reported comparison.
const pilot = process.argv.includes('--pilot')
const extend = process.argv.includes('--extend')
const ablation = process.argv.includes('--ablation')
const seeds = pilot ? [11, 37, 83] : [410, 437, 504, 593, 653, 779]
const holdoutSeed = pilot ? 908000 : 932000
const budget = extend ? 38400 : 12800,
  interval = 1280,
  holdouts = 8,
  required = 6,
  boostMin = 212
const navigation = { pointProgress: 2, pointMin: 0.01, delivery: 5 }
const beacon = {
  seconds: 4,
  goal: 'approach within 32 units',
  wires: [58, 59, 88, 89, 90],
  rewards: { markerToward: 1, markerLeave: 1, markerStay: 1, markerBand: 32, markerRadius: 0 },
}
const tasks = {
  delivery: {
    seconds: 6,
    goal: 'collect the only mote and deliver it to base',
    wires: [55, 58, 59, 63, 66, 67, 68, 94, 95, 96],
    rewards: deliveryPreset,
  },
  saw: {
    seconds: 3,
    goal: 'cut through an ore fragment without overheating',
    wires: [58, 59, 60, 66, 67, 68, 111, 112, 113],
    rewards: drillPreset,
  },
  marker: beacon,
  wall: {
    seconds: 5,
    goal: 'pass either end of a wall and deliver the payload',
    wires: [58, 59, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106],
    rewards: navigation,
  },
  boost: {
    seconds: 1.5,
    goal: 'fire boost and deliver before unboosted travel from rest permits',
    wires: [58, 59, 94, 95, 96, 124],
    rewards: navigation,
  },
  pair: beacon,
}
type Task = keyof typeof tasks
const modes = ['baseline', 'self'] as const
const sawModes = ['noTransforms', 'noSuccesses', 'noMistakes', 'noRare'] as const
type Mode = (typeof modes)[number] | (typeof sawModes)[number] | 'noShare'

function initial(task: Task, seed: number) {
  const { wires } = tasks[task]
  const outputs = ['fx', 'fy']
  if (task === 'saw') outputs.push('drill')
  if (task === 'boost') outputs.push('boost')
  const net = create(
    {
      name: task,
      kit: { ...standard(), ring: 160, core: 3000 },
      wires,
      inputs: [...new Set(wires.map((i) => catalogBase.wires[i].group))],
      hidden: [10],
      activations: ['tanh'],
      outputs,
      population: task === 'pair' ? 2 : 1,
      color: [0, 200, 210],
    },
    { seed },
  )
  if (stats(net.s).period !== 6) throw Error('Expected 10 policy decisions per second')
  if (task === 'boost') {
    // At rest even full thrust takes time to reach the speed limit.
    const body = { x: 0, y: 0, vx: 0, vy: 0 }
    const { acceleration, speed } = stats(net.s)
    for (let i = 0; i < 60 * tasks.boost.seconds; i++) {
      accelerate(body, 1, 0, acceleration, speed)
      body.x += body.vx * dt
    }
    if (boostMin - 40 <= body.x) throw Error('Unboosted delivery is possible')
  }
  return net
}

function lab(net: Net, seed: number, mode?: Mode) {
  const w = world(seed, 'shared', net.s.name, [structuredClone(net)])
  for (const rows of Object.values(w.sheet)) for (const row of rows) row.on = false
  const g = w.groups[0]
  g.quota = 0
  g.demo.practice.success = false
  w.lessonSettings.record = false
  if (mode) {
    g.overrides = { ...tasks[net.s.name as Task].rewards }
    g.selfLearning = {
      enabled: mode !== 'baseline',
      rotate: mode !== 'noTransforms',
      mirror: mode !== 'noTransforms',
      successes: mode !== 'noSuccesses',
      mistakes: mode !== 'noMistakes',
      rare: mode !== 'noRare',
      share: mode !== 'noShare',
    }
  } else {
    w.mode = 'frozen'
    w.rewardsEnabled = false
  }
  // Evaluate each of the two co-trained policies on all eight solo starts.
  for (let i = 0; i < (mode ? net.s.population : 1); i++)
    if (!spawn(w, 0, { x: 800, y: 800 + 64 * i })) throw Error('Missing learner')
  return w
}

// Each training scene lasts a fixed number of decisions, even after success.
// The two policies therefore get identical scenes in identical order. The map
// RNG has its own stream, independent of actions, ore drops and optimiser draws.
function scene(w: World, task: Task, seed: number, episode: number) {
  const test = w.mode === 'frozen'
  const r = { seed: test ? holdoutSeed + episode : 100000 * seed + episode }
  const bearing = tau * (test ? (episode + (pilot ? 0.5 : 0.25)) / holdouts : random(r))
  const range = (min: number, span: number) => min + random(r) * span
  const point = (forward: number, lateral = 0, a = bearing) => ({
    x: 816 + forward * Math.cos(a) - lateral * Math.sin(a),
    y: 816 + forward * Math.sin(a) + lateral * Math.cos(a),
  })
  w.loot = []
  w.ores = []
  w.delivered = 0
  for (const unit of w.tanks) {
    const last = unit.l.rows.at(-1)
    if (last) last.done = true
    Object.assign(unit, point(0), {
      vx: 0,
      vy: 0,
      material: 0,
      drillHeat: 0,
      drillLocked: false,
      boostTicks: 0,
      wallTicks: 0,
      near: {},
      bearings: {},
      samples: {},
    })
    unit.last.fill(0)
    unit.prev.fill(0)
    unit.action.fill(0)
  }
  const t = w.tanks[0]
  if (task === 'delivery') {
    const distance = range(40, 35)
    mote(w, point(distance))
    w.home = point(distance + range(75, 35), range(-60, 120))
  } else if (task === 'saw') {
    // Warm motor and a short approach to a seam. Continuous operation locks
    // the motor after 2.2 s, so getting to the seam late can cost the attempt.
    t.drillHeat = 45
    const distance = range(32, 24)
    w.ores.push({ id: w.obj++, chunks: [-2, -1, 0, 1, 2].map((i) => point(distance, 18 * i)) })
  } else if (task === 'wall') {
    const angle = ((episode % 4) * Math.PI) / 2
    const offset = (episode % 8 < 4 ? -1 : 1) * range(28, 17)
    w.walls = [-1, 0, 1].map((i) => tileAt(w, point(0, tile * i, angle)))
    Object.assign(t, point(-range(90, 30), offset, angle))
    w.home = point(range(95, 30), offset, angle)
    t.material = 1
    if (visible(w, t, w.home)) throw Error('No obstruction on the direct path')
  } else if (task === 'boost') {
    t.material = 1
    w.home = point(range(boostMin, 24))
  } else {
    Object.assign(w.marker, point(0), { active: true })
    Object.assign(t, point(-range(95, 70)))
    if (w.tanks[1]) Object.assign(w.tanks[1], point(-range(95, 70), 0, bearing + Math.PI / 2))
  }
}

function trial(task: Task, net: Net, index: number) {
  const w = lab(net, holdoutSeed + index)
  scene(w, task, 0, index)
  const t = w.tanks[0]
  let crossed = false
  while (w.ticks < 60 * tasks[task].seconds) {
    tick(w)
    if (task === 'saw') {
      if (t.drillLocked) return false
      if (t.oreHits > 0) return true
    } else if (task === 'marker' || task === 'pair') {
      if (dist(t, w.marker) <= 32) return true
    } else if (task === 'wall') {
      const [x, y] = index % 2 ? [t.y, t.x] : [t.x, t.y]
      if (Math.abs(x - 816) <= tile / 2 && Math.abs(y - 816) >= 1.5 * tile + 16 - 1e-6) crossed = true
      if (crossed && w.delivered === 1) return true
    } else if (w.delivered === 1) {
      return task === 'boost' ? !!t.boostTicks : w.groups[0].collected === 1
    }
  }
  return false
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
const round = (x: number) => Number(x.toFixed(3))

function trainBlock(w: World, task: Task, decisions: number) {
  const units = w.groups[0].cap
  const perEpisode = tasks[task].seconds * 10
  const start = performance.now()
  for (let i = 0; i < interval; i += units) {
    const step = (decisions + i) / units
    if (step % perEpisode === 0) scene(w, task, w.seed, step / perEpisode)
    // The hull and 10 Hz clock are fixed. Every tank decides once in this block.
    if (w.tanks.length !== units || w.ticks !== step * 6) throw Error('Decision count changed')
    for (let j = 0; j < 6; j++) tick(w)
  }
  return performance.now() - start
}

function run(task: Task, seed: number, base: Net, mode: Mode) {
  const w = lab(base, seed, mode)
  const g = w.groups[0]
  const units = base.s.population
  const checks = []
  let confirmed = null,
    previous = false,
    millis = 0
  for (let decisions = 0; decisions <= budget; decisions += interval) {
    if (decisions) millis += trainBlock(w, task, decisions - interval)
    const outcomes = w.tanks.map((t) =>
      Array.from({ length: holdouts }, (_, i) => Number(trial(task, t.l.b, i))),
    )
    const wins = outcomes.flat().reduce((x, y) => x + y, 0)
    const passed = wins >= required * units
    const trainingMs = round(millis)
    if (passed && previous && !confirmed) confirmed = { decisions, trainingMs }
    previous = passed
    checks.push({ decisions, trainingMs, wins, passed, outcomes })
  }
  if (!w.updates || g.demo.count || g.demo.practice.steps || w.teacher !== null)
    throw Error('Expected autonomous training only')
  if (g.selfStats.updates > 0 !== (mode !== 'baseline'))
    throw Error('Self-learning counters do not match the selected mode')
  if (g.selfStats.shared > 0 !== (mode === 'self' && units > 1))
    throw Error('Expected peer experience only in the two-learner self-learning run')
  return {
    task,
    seed,
    mode,
    units,
    decisions: (w.ticks * units) / 6,
    trainingMs: round(millis),
    updates: w.updates,
    selfStats: g.selfStats,
    confirmed,
    checks,
  }
}

const runs: ReturnType<typeof run>[] = []
const summary = []
const baselineOnly = process.argv.includes('--baseline')
for (const task of Object.keys(tasks) as Task[]) {
  if (extend && task !== 'wall' && task !== 'boost') continue
  if (ablation && task !== 'saw' && task !== 'pair') continue
  // The saw task exercises both signs and sparse ore events. Sharing
  // requires two learners. Keep all other mechanisms and scenes fixed.
  const variants: Mode[] = [...modes]
  if (ablation) variants.push(...(task === 'pair' ? ['noShare' as const] : sawModes))
  // Give both paths a disposable warm-up block before timing the paired seeds.
  for (const mode of variants)
    if (!baselineOnly || mode === 'baseline') trainBlock(lab(initial(task, 7), 7, mode), task, 0)
  for (const [i, seed] of seeds.entries()) {
    const base = initial(task, seed)
    const start = i % variants.length
    const order: Mode[] = baselineOnly
      ? ['baseline']
      : variants.slice(start).concat(variants.slice(0, start))
    const pair = order.map((mode) => run(task, seed, base, mode))
    if (JSON.stringify(pair[0].checks[0]) !== JSON.stringify(pair.at(-1)!.checks[0]))
      throw Error('Initial controls differ')
    runs.push(...pair)
  }
  for (const mode of variants) {
    const rows = runs.filter((r) => r.task === task && r.mode === mode)
    if (!rows.length) continue
    const confirmed = rows.flatMap((r) => (r.confirmed ? [r.confirmed] : []))
    const percent = (index: number) =>
      round(mean(rows.map((r) => (100 * r.checks[index].wins) / (holdouts * r.units))))
    const counters = Object.keys(rows[0].selfStats) as (keyof (typeof rows)[number]['selfStats'])[]
    const row = {
      task,
      mode,
      confirmed: confirmed.length,
      seeds: rows.length,
      meanDecisionsConfirmed: confirmed.length ? round(mean(confirmed.map((c) => c.decisions))) : null,
      meanMsConfirmed: confirmed.length ? round(mean(confirmed.map((c) => c.trainingMs))) : null,
      meanTrainingMs: round(mean(rows.map((r) => r.trainingMs))),
      meanWinPercent: rows[0].checks.map((_, i) => percent(i)),
      finalWinPercent: percent(rows[0].checks.length - 1),
      totalSelfStats: Object.fromEntries(
        counters.map((key) => [key, rows.reduce((n, r) => n + r.selfStats[key], 0)]),
      ),
    }
    summary.push(row)
    console.error(
      task,
      mode,
      row.confirmed,
      '/',
      rows.length,
      row.finalWinPercent,
      '%',
      row.meanTrainingMs,
      'ms',
    )
  }
}
console.log(
  JSON.stringify(
    {
      node: process.version,
      holdoutSeed,
      pilot,
      seeds,
      tasks,
      budget,
      interval,
      holdoutsPerUnit: holdouts,
      requiredPerUnit: required,
      criterion:
        'At least 75% of pooled frozen trials on two consecutive checks. Means at confirmation include only successful runs.',
      timing:
        'Training blocks include scene resets, physics and updates. Frozen trials and a discarded warm-up block per task and mode are excluded.',
      summary,
      runs,
    },
    null,
    2,
  ),
)
