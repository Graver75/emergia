// From the repository root:
// node node_modules/esbuild/bin/esbuild tests/performance/sporeLearning.mjs --bundle --platform=node --format=esm --outfile=.tools/spore-learning.mjs
// node .tools/spore-learning.mjs [--three] [--json]
//
// Paired learning curves for one specific lab exercise. Two short demonstrations
// show pursuit only towards the right. The score is a real pickup in a frozen
// rollout, not agreement with the demonstrator or a reward proxy. No return
// trip, PPO, prior skills, or online imitation updates. --three is a separate
// experiment: the same starts and controls, plus two occupied distractor slots.
// Compare modes within each experiment, since the input count and mass differ.
import assert from 'node:assert/strict'
import { create, catalogBase } from '../../src/brain/net.ts'
import { starter, validateSpecies } from '../../src/beta/policy.ts'
import { spawn, world } from '../../src/engine/state.ts'
import { spawnSpore } from '../../src/engine/cargo.ts'
import { mote } from '../../src/engine/physics.ts'
import { tick } from '../../src/engine/loop.ts'
import { complete, remember, review } from '../../src/training/demo.ts'
import { symmetry } from '../../src/training/symmetry.ts'

const three = process.argv.includes('--three')
const seeds = Array.from({ length: 16 }, (_, i) => i + 1)
const modes = {
  none: { mirror: false, augment: false },
  mirror: { mirror: true, augment: false }, // Effective old behaviour with field input 108.
  mirrorAndRotate: { mirror: true, augment: true },
}
const cap = 320
const interval = 16
const timeout = 3 * 60
const required = 7
const demos = [
  { degrees: 0, distance: 98, bag: 0 },
  { degrees: -45, distance: 110, bag: 1 },
]
// Different bearings AND initial distances. Report confirmation at the second
// consecutive 7/8 or better checkpoint. Continue every run to the same cap.
const trials = Array.from({ length: 8 }, (_, i) => ({
  degrees: 22.5 + 45 * i,
  distance: i % 2 ? 100 : 60,
  bag: Math.floor(i / 2) % 2,
}))
// Absolute bearings, separately chosen for every start. Both distractors
// are visible at t=0 and off the unobstructed direct path to the spore.
if (three) {
  const bearings = [
    [90, 215],
    [140, 20], // demonstrations
    [130, 275],
    [0, 170],
    [190, 15],
    [290, 55],
    [15, 115],
    [155, 320],
    [185, 25],
    [60, 255],
  ]
  const scenes = [...demos, ...trials]
  scenes.forEach((s, i) => {
    const [material, ore] = bearings[i]
    s.distractors = { material, ore }
  })
}
const spec = structuredClone(starter.spec)
spec.name = 'Погоня за спорой'
spec.wires = [63, 66, 67, 68, ...(three ? [72, 75, 76, 77, 78, 84, 85, 86] : []), 108]
spec.inputs = [...new Set(spec.wires.map((i) => catalogBase.wires[i].group))]
spec.hidden = [6]
spec.activations = ['tanh']
spec.outputs = ['fx', 'fy']
spec.population = 1
spec.kit.ring = 120
spec.kit.filters = three ? ['spore', 'material', 'ore'] : ['spore']
const tech = ['r1', 'filters', 'pickup']
if (three) {
  spec.kit.core = 1500
  tech.push('slot2', 'slot3', 'core1')
}
assert.equal(validateSpecies(spec, tech).hz, 10)
assert.equal(symmetry(spec).rotation, 'free')
assert.ok(!symmetry(spec).mirrorBlock)

function chase(net, { degrees, distance, bag, distractors }, teacher = false) {
  const w = world(42, 'shared', 'Погоня', [net])
  w.worldId = 'frontier'
  w.mode = 'frozen'
  w.rewardsEnabled = false
  for (const rows of Object.values(w.sheet)) for (const r of rows) r.on = false
  const unit = spawn(w, 0, { x: 800, y: 800 })
  assert.ok(unit)
  unit.spores = bag
  const angle = (degrees / 180) * Math.PI
  spawnSpore(w, {
    x: unit.x + distance * Math.cos(angle),
    y: unit.y + distance * Math.sin(angle),
  })
  const spore = w.loot[0]
  if (distractors) {
    const offset = (bearing, radius) => ({
      x: unit.x + radius * Math.cos((bearing / 180) * Math.PI),
      y: unit.y + radius * Math.sin((bearing / 180) * Math.PI),
    })
    mote(w, offset(distractors.material, 70))
    w.ores.push({ id: w.obj++, chunks: [offset(distractors.ore, 90)] })
  }
  if (teacher) {
    // Two straight, keyboard-reproducible demonstrations. Collect the actual
    // decision observations and controls only. Never use these controls in tests.
    w.teacher = unit.id
    w.control = { fx: 1, fy: degrees === 0 ? 0 : -1 }
  }
  tick(w, false)
  assert.ok(Math.hypot(spore.vx, spore.vy) > 0, 'target must actually flee')
  if (three) {
    for (const i of [63, 72, 78]) assert.equal(unit.decisionInput[i], 1)
  }
  while (w.ticks < timeout && unit.spores === bag) tick(w, false)
  const caught = unit.spores === bag + 1
  assert.equal(!w.loot.includes(spore), caught)
  if (!teacher) return { caught, materialOnly: !caught && unit.material > 0 }
  assert.ok(caught)
  complete(w, unit)
  const g = w.groups[0]
  assert.equal(g.teacher.t, 0)
  assert.ok(g.demo.pending.length > 0)
  assert.equal(g.demo.pending[0].obs[63], 1)
  assert.ok(Math.abs(g.demo.pending[0].obs[108] - bag / 12) < 1e-6)
  return g.demo.pending
}

const examples = demos.flatMap((scene, i) =>
  chase(create(structuredClone(spec), { seed: 777 }), scene, true).map((x) => ({
    ...x,
    lessonId: i + 1,
  })),
)

function learn(initial, options) {
  const w = world(42, 'shared', 'Повтор', [structuredClone(initial)])
  const g = w.groups[0]
  remember(g, structuredClone(examples))
  const practice = g.demo.practice
  Object.assign(practice, options, { remaining: cap })
  const scores = []
  const materialOnly = []
  let confirmed = null
  for (let step = 0; step <= cap; step += interval) {
    // Use the ordinary two-update review call and weight synchronization.
    while (practice.steps < step) {
      const before = practice.steps
      review(w, g)
      assert.equal(practice.steps, before + 2)
    }
    // Every evaluation starts in a fresh world and cannot feed back into review.
    const outcomes = trials.map((scene) => chase(g.b, scene))
    const wins = outcomes.filter((x) => x.caught).length
    if (three) materialOnly.push(outcomes.filter((x) => x.materialOnly).length)
    if (confirmed === null && wins >= required && scores.at(-1) >= required) confirmed = step
    scores.push(wins)
  }
  assert.equal(practice.remaining, 0)
  assert.equal(g.teacher.t, cap)
  return { confirmed, scores, ...(three && { materialOnly }) }
}

const runs = seeds.map((seed) => {
  const initial = create(structuredClone(spec), { seed })
  const row = { seed }
  for (const [mode, options] of Object.entries(modes)) row[mode] = learn(initial, options)
  for (const mode of Object.keys(modes)) assert.equal(row[mode].scores[0], row.none.scores[0])
  return row
})

const summary = {}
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
    pickupsAt320: wins(cap),
    ...(three && { materialOnlyAt320: runs.reduce((n, r) => n + r[mode].materialOnly.at(-1), 0) }),
  }
}
if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify({
      targets: spec.kit.filters,
      cap,
      interval,
      timeout,
      required,
      demos,
      trials,
      examples: examples.length,
      summary,
      runs,
    }),
  )
} else {
  console.log('Ring filters:', spec.kit.filters.join(', '))
  console.log('Demonstrations:', demos.length, 'decisions:', examples.length, 'seeds:', seeds.length)
  console.log('Confirmation: two consecutive 7/8 or better checks every', interval, 'updates.')
  console.log('Pickup counts out of', trials.length * seeds.length, 'runs at each checkpoint.')
  console.table(summary)
  console.table(
    runs.map((r) => ({
      seed: r.seed,
      ...Object.fromEntries(Object.keys(modes).map((m) => [m, r[m].confirmed ?? '>' + cap])),
    })),
  )
}
