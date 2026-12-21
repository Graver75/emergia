// node node_modules/esbuild/bin/esbuild tests/performance/wallLearning.mjs --bundle --platform=node --format=esm --outfile=.tools/wall-learning.mjs
// node .tools/wall-learning.mjs [--long] [--reactive] [--deep|--wide] [--sparse] [--json]
//
// Two eastbound demonstrations. The stationary marker is always on top of
// the material, so this measures obstacle negotiation, not blind exploration.
// The success test requires a real end-around crossing AND a physical pickup.
// Touching the wall is allowed. No training on evaluation runs.
import assert from 'node:assert/strict'
import { create, catalogBase } from '../../src/brain/net.ts'
import { starter, validateSpecies } from '../../src/beta/policy.ts'
import { spawn, world } from '../../src/engine/state.ts'
import { observe } from '../../src/engine/senses.ts'
import { tick } from '../../src/engine/loop.ts'
import { mote } from '../../src/engine/physics.ts'
import { visible, tile, tileAt } from '../../src/engine/walls.ts'
import { complete, remember, review } from '../../src/training/demo.ts'
import { symmetry } from '../../src/training/symmetry.ts'

// Depth comparison uses fresh initialisations, equal equipment, 32 hidden
// neurons in total, nearly the same number of parameters and the same pilot.
const deep = process.argv.includes('--deep'),
  wide = process.argv.includes('--wide')
assert.ok(!(deep && wide))
const seeds = Array.from({ length: 16 }, (_, i) => i + (deep || wide ? 17 : 1))
const pilot = process.argv.includes('--reactive') ? 'reactive' : 'waypoints'
const modes = {
  none: { mirror: false, augment: false },
  mirror: { mirror: true, augment: false },
  mirrorAndRotate: { mirror: true, augment: true },
}
const cap = process.argv.includes('--long') ? 1280 : 320,
  interval = process.argv.includes('--sparse') ? 32 : 16,
  required = 7,
  timeout = 5 * 60
const axes = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
const demos = [-45, 45].map((offset) => ({ direction: 0, offset, start: 112, goal: 112 }))
// Eight distinct holdouts. No rotated/reflected version of a demonstration
// has these wall clearances or these approach distances.
const trials = axes.flatMap((_, direction) =>
  [-1, 1].map((sign) => {
    const near = (direction % 2 === 0) === (sign === 1)
    return {
      direction,
      offset: sign * (near ? 34 : 58),
      start: near ? 108 : 120,
      goal: near ? 116 : 108,
    }
  }),
)
const spec = structuredClone(starter.spec)
spec.name = 'Обход с лидаром'
spec.wires = [58, 59, 88, 89, 90, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106]
spec.inputs = [...new Set(spec.wires.map((i) => catalogBase.wires[i].group))]
spec.hidden = deep ? [16, 16] : wide ? [32] : [8]
spec.activations = spec.hidden.map(() => 'tanh')
spec.outputs = ['fx', 'fy']
spec.population = 1
spec.kit.core = deep || wide ? 7500 : 2500
spec.kit.lidar = 256
const stats = validateSpecies(spec, [
  'w1',
  'core1',
  'orient',
  'lidar',
  'receptor',
  'marker',
  'w2',
  'w3',
  'core2',
  'd1',
])
assert.equal(stats.hz, 10)
assert.equal(symmetry(spec).rotation, 'quarter')
assert.ok(!symmetry(spec).mirrorBlock)

function run(net, { direction, offset, start, goal }, teaching = false) {
  const w = world(42, 'shared', 'Объезд', [net])
  w.mode = 'frozen'
  w.rewardsEnabled = false
  for (const rows of Object.values(w.sheet)) for (const r of rows) r.on = false
  const [dx, dy] = axes[direction]
  const point = (forward, lateral) => ({
    x: 816 + dx * forward - dy * lateral,
    y: 816 + dy * forward + dx * lateral,
  })
  w.walls = [-2, -1, 0, 1, 2].map((i) => tileAt(w, point(0, tile * i)))
  const unit = spawn(w, 0, point(-start, offset))
  assert.ok(unit)
  const target = point(goal, offset)
  assert.equal(visible(w, unit, target), false)
  Object.assign(w.marker, { active: true, ...target })
  mote(w, target)
  assert.equal(w.loot.length, 1)
  const sign = Math.sign(offset)
  let crossed = false
  if (teaching) {
    // Keep the entire recording, with no imitation updates during the show.
    w.lessonSettings.interval = Infinity
    w.teacher = unit.id
  }
  while (w.ticks < timeout && !unit.material) {
    if (teaching) {
      // A scripted pilot supplies only the two demonstrations. Imperfect
      // steering is recorded via the ordinary player controls at 10 Hz.
      assert.equal(direction, 0)
      if (pilot === 'reactive') {
        // Separate pilot, same starts. Hold a diagonal while the east ray
        // sees a wall. Then follow the marker and compensate for some drift.
        // Inputs are updated once per policy period, as in the actual net.
        if (w.ticks % stats.period === 0) {
          const o = observe(w, unit, 1, false)
          w.control =
            o[99] > 0 ? { fx: 1, fy: sign } : { fx: o[89] - 0.35 * o[58], fy: o[90] - 0.35 * o[59] }
        }
      } else {
        const aim =
          (unit.y - 816) * sign < 102 && unit.x < 816
            ? point(-24, sign * 127)
            : unit.x < 848
              ? point(68, sign * 110)
              : target
        const x = aim.x - unit.x - unit.vx * 0.28
        const y = aim.y - unit.y - unit.vy * 0.28
        const norm = Math.max(1, Math.hypot(x, y))
        w.control = { fx: x / norm, fy: y / norm }
      }
    }
    tick(w, false)
    if (w.ticks === 1) {
      const obs = unit.decisionInput
      assert.ok(obs[97 + ((2 * direction + 2) % 8)] > 0)
      assert.ok(Math.abs(obs[89] - dx) < 1e-6 && Math.abs(obs[90] - dy) < 1e-6)
    }
    const forward = dx * (unit.x - 816) + dy * (unit.y - 816)
    const lateral = dx * (unit.y - 816) - dy * (unit.x - 816)
    if (Math.abs(forward) <= tile / 2 && Math.abs(lateral) >= tile * 2.5 + spec.kit.radius - 1e-6)
      crossed = true
  }
  const success = crossed && unit.material === 1 && w.loot.length === 0
  if (!teaching) return { crossed, success }
  assert.ok(success, 'demonstration must complete the course')
  complete(w, unit)
  assert.equal(w.groups[0].teacher.t, 0)
  return w.groups[0].demo.pending
}

const examples = demos.flatMap((scene, i) =>
  run(create(structuredClone(spec), { seed: 777 }), scene, true).map((x) => ({
    ...x,
    lessonId: i + 1,
  })),
)

function evaluate(net) {
  const outcomes = trials.map((scene) => run(net, scene))
  return {
    wins: outcomes.filter((x) => x.success).length,
    crossed: outcomes.filter((x) => x.crossed).length,
    byStart: outcomes.map((x) => Number(x.success)),
  }
}

function learn(initial, options) {
  const w = world(42, 'shared', 'Повтор', [structuredClone(initial)])
  const g = w.groups[0]
  remember(g, structuredClone(examples))
  const practice = g.demo.practice
  Object.assign(practice, options, { remaining: cap })
  const scores = []
  const checkpoints = {}
  let confirmed = null
  for (let step = 0; step <= cap; step += interval) {
    while (practice.steps < step) {
      const before = practice.steps
      review(w, g)
      assert.equal(practice.steps, before + 2)
    }
    const outcome = evaluate(g.b)
    if (step > 0 && step % 320 === 0) checkpoints[step] = outcome
    const { wins } = outcome
    if (confirmed === null && wins >= required && scores.at(-1) >= required) confirmed = step
    scores.push(wins)
  }
  assert.equal(practice.remaining, 0)
  assert.equal(g.teacher.t, cap)
  // Keep the real wall, marker, physics and equipment mass. Disconnect all
  // ten lidar channels only for a separate final ablation, without retraining.
  const blind = structuredClone(g.b)
  const weights = blind.p['hidden.0.weight']
  for (let i = 0; i < weights.length; i++) if (spec.wires[i % spec.wires.length] >= 97) weights[i] = 0
  return { confirmed, scores, checkpoints, blind: evaluate(blind).wins }
}

const runs = seeds.map((seed) => {
  const initial = create(structuredClone(spec), { seed })
  const row = { seed }
  for (const [mode, options] of Object.entries(modes)) row[mode] = learn(initial, options)
  for (const mode of Object.keys(modes)) assert.equal(row[mode].scores[0], row.none.scores[0])
  return row
})
const summary = {}
const details = []
for (const mode of Object.keys(modes)) {
  const confirmed = runs.map((r) => r[mode].confirmed ?? Infinity).sort((a, b) => a - b)
  const mid = confirmed.length / 2
  const median = (confirmed[mid - 1] + confirmed[mid]) / 2
  const wins = (step) => runs.reduce((n, r) => n + r[mode].scores[step / interval], 0)
  summary[mode] = {
    confirmed: confirmed.filter(Number.isFinite).length,
    medianUpdates: Number.isFinite(median) ? median : '>' + cap,
    pickupsAt0: wins(0),
    pickupsAt64: wins(64),
    pickupsAt160: wins(160),
    pickupsAt320: wins(320),
    ...(cap > 320 && { pickupsAt640: wins(640), pickupsAt960: wins(960), pickupsAt1280: wins(1280) }),
    ['blindAt' + cap]: runs.reduce((n, r) => n + r[mode].blind, 0),
  }
  for (let step = 320; step <= cap; step += 320) {
    const outcomes = runs.map((r) => r[mode].checkpoints[step])
    const byStart = trials.map((_, i) => outcomes.reduce((n, o) => n + o.byStart[i], 0))
    details.push({
      mode,
      step,
      passedEnd: outcomes.reduce((n, o) => n + o.crossed, 0),
      pickups: wins(step),
      ...Object.fromEntries(
        ['east', 'south', 'west', 'north'].map((key, i) => [key, byStart[2 * i] + byStart[2 * i + 1]]),
      ),
      offset34: byStart.reduce((n, v, i) => n + (Math.abs(trials[i].offset) === 34 ? v : 0), 0),
      offset58: byStart.reduce((n, v, i) => n + (Math.abs(trials[i].offset) === 58 ? v : 0), 0),
    })
  }
}
if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify({
      layers: spec.hidden,
      core: spec.kit.core,
      load: stats.load,
      cap,
      pilot,
      interval,
      timeout,
      required,
      demos,
      trials,
      examples: examples.length,
      summary,
      details,
      runs,
    }),
  )
} else {
  console.log('Demonstration pilot:', pilot, 'hidden:', spec.hidden, 'load:', stats.load)
  console.log('Demonstrations:', demos.length, 'decisions:', examples.length, 'seeds:', seeds.length)
  console.log('Confirmation: two consecutive 7/8 or better checks every', interval, 'updates.')
  console.log('Pickup counts out of', trials.length * seeds.length, 'runs at each checkpoint.')
  console.table(summary)
  console.log(
    'Passed end = crossed the central wall strip past either end. Pickups by travel direction /32, by offset /64.',
  )
  console.table(details)
  console.table(
    runs.map((r) => ({
      seed: r.seed,
      ...Object.fromEntries(Object.keys(modes).map((m) => [m, r[m].confirmed ?? '>' + cap])),
    })),
  )
}
