// node node_modules/esbuild/bin/esbuild tests/performance/lessonSymmetry.mjs --bundle --platform=node --format=esm --outfile=.tools/lessonSymmetry.mjs
// node .tools/lessonSymmetry.mjs
// Paired, one-step generalisation check. This does not measure navigation or combat.
// One synthetic seven-frame demonstration per fixture, target on the right.
// Approach spores and move away from all other targets. The confirmation time
// is the third passing checkpoint. finalBySide lists right/down/left/up counts.
import assert from 'node:assert/strict'
import { create, deterministic } from '../../src/brain/net.ts'
import { standard } from '../../src/engine/design.ts'
import { spawnSpore } from '../../src/engine/cargo.ts'
import { north, spawn, world } from '../../src/engine/state.ts'
import { observe } from '../../src/engine/senses.ts'
import { tile, tileAt } from '../../src/engine/walls.ts'
import { remember, review, transformFixed } from '../../src/training/demo.ts'

const seeds = Array.from({ length: 16 }, (_, i) => 5001 + i)
const train = [32, 48, 64, 80, 96, 112, 128]
const holdout = [40, 56, 72, 88, 104, 120]
const updates = 320
const interval = 8
const consecutive = 3
const threshold = 0.25
const minimum = 0.95
const scenarios = {
  wall: { inputs: ['lidar'], wires: Array.from({ length: 8 }, (_, j) => 97 + j) },
  // Control: this ring-only sensor combination already supported rotation.
  ore: { inputs: ['ring'], wires: [60, 66, 67, 68] },
  ally: { inputs: ['ring', 'field'], wires: [61, 66, 67, 68, 123] },
  spore: { inputs: ['ring', 'field'], wires: [63, 66, 67, 68, 108] },
  three: { inputs: ['ring', 'field'], wires: [63, 66, 67, 68, 69, 75, 76, 77, 79, 84, 85, 86, 108] },
  meteor: { inputs: ['field'], wires: [117, 118, 119, 120, 121] },
}
const modes = {
  plain: { augment: false, mirror: false },
  mirror: { augment: false, mirror: true },
  both: { augment: true, mirror: true },
}
const directions = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
]
const axes = { horizontal: [0, 2], cardinal: [0, 1, 2, 3] }

// Neither the held-out sensor readings nor labels come from augmentation.
function fixture(seed, scenario) {
  const { inputs, wires } = scenarios[scenario]
  const kit = standard()
  kit.ring = 256
  const three = scenario === 'three'
  const seek = three || scenario === 'spore'
  if (inputs.includes('ring')) kit.filters = three ? ['spore', 'ore', 'ally'] : [scenario]
  const spec = {
    name: scenario,
    kit,
    inputs,
    wires,
    hidden: [8],
    activations: ['tanh'],
    outputs: ['fx', 'fy'],
    color: [0, 0, 255],
    population: scenario === 'ally' || three ? 2 : 1,
  }
  const w = world(seed, 'symmetry', spec.name, [create(structuredClone(spec), { seed })])
  const x = w.side / 2
  const t = spawn(w, 0, { x: x - 80, y: x + tile / 2 })
  t.angle = north
  const target = { x, y: x }
  if (seek) {
    t.spores = 1
    spawnSpore(w, target)
  }
  if (scenario === 'ally') spawn(w, 0, target).hp = 70
  if (scenario === 'ore') w.ores = [{ id: w.obj++, chunks: [target] }]
  if (three) {
    w.ores = [{ id: w.obj++, chunks: [{ ...target }] }]
    spawn(w, 0, target)
  }
  if (scenario === 'meteor')
    w.living = {
      meteors: [
        { ...target, id: w.obj++, at: 90, inner: 48, outer: 160, force: 10, damage: 10, chunks: [] },
      ],
      mobs: [],
      nests: [],
      nextRain: Infinity,
      oreCap: 0,
    }
  const goal = seek ? 1 : -1
  function read(distance, side, mirror = false) {
    const [dx, dy] = directions[side]
    if (scenario === 'wall') {
      w.walls = Array.from({ length: 19 }, (_, j) =>
        tileAt(w, {
          x: x + dy * (j - 9) * tile,
          y: x + dx * (j - 9) * tile,
        }),
      )
      t.x = x + tile / 2 - dx * (distance + tile / 2)
      t.y = x + tile / 2 - dy * (distance + tile / 2)
    } else {
      t.x = x - dx * distance
      t.y = x - dy * distance
      if (three) {
        // The distractors vary across examples. Keep both in range and
        // their bearings distinct from the fixed priority target (the spore).
        const turn = mirror ? -1 : 1
        const j = (distance / 8) % 3
        const place = (body, offset, d) => {
          const [u, v] = directions[(side + 4 + turn * offset) % 4]
          body.x = t.x + u * d
          body.y = t.y + v * d
        }
        place(w.ores[0].chunks[0], 1 + j, 144 - distance / 2)
        place(w.tanks[1], 1 + ((j + 1) % 3), 64 + distance / 2)
      }
    }
    const obs = observe(w, t, 1, false)
    if (scenario === 'wall') assert.ok(obs[97 + ((side + 1) % 4) * 2] > 0)
    else {
      assert.equal(obs[wires[0]], 1)
      if (three) {
        assert.equal(obs[69], 1)
        assert.equal(obs[79], 1)
      }
      const meteor = scenario === 'meteor'
      assert.equal(obs[meteor ? 118 : 66], distance / 256)
      assert.ok(Math.abs(obs[meteor ? 119 : 67] - dx) < 1e-6)
      assert.ok(Math.abs(obs[meteor ? 120 : 68] - (meteor ? dy : -dy)) < 1e-6)
    }
    return obs
  }
  const examples = train.map((d) => ({
    obs: read(d, 0),
    force: [goal, 0, 0, 0, 0, 0],
    reward: 0,
    lessonId: 1,
  }))
  const held = directions.map((_, side) => holdout.map((d) => read(d, side)))
  for (const [i, obs] of held[0].entries()) {
    for (const mirror of [false, true]) {
      for (let q = 0; q < 4; q++) {
        const v = transformFixed({ ...examples[0], obs }, (q * Math.PI) / 2, mirror)
        const side = (q + (mirror ? 2 : 0)) % 4
        const expected = mirror && three ? read(holdout[i], side, mirror) : held[side][i]
        for (const wire of wires)
          assert.ok(
            Math.abs(v.obs[wire] - expected[wire]) < 1e-6,
            `${scenario} side=${side} mirror=${mirror} wire=${wire} mismatch`,
          )
        directions[side].forEach((a, j) => assert.ok(Math.abs(v.force[j] - goal * a) < 1e-6))
      }
    }
  }
  remember(w.groups[0], examples)
  return { w, held, goal }
}

const rows = []
for (const scenario of Object.keys(scenarios)) {
  for (const seed of seeds) {
    const { w, held, goal } = fixture(seed, scenario)
    for (const [mode, options] of Object.entries(modes)) {
      const copy = structuredClone(w)
      const g = copy.groups[0]
      const k = g.demo.practice
      Object.assign(k, { remaining: updates, ...options, seed })
      const result = { scenario, mode, seed, firstStable: {}, checks: [] }
      const streak = { horizontal: 0, cardinal: 0 }
      while (k.remaining) {
        review(copy, g)
        if (k.steps % interval) continue
        const scores = held.map(
          (set, side) =>
            set.filter((obs) => {
              const [fx, fy] = deterministic(g.b, obs)
              const [dx, dy] = directions[side]
              const projection = (goal * (fx * dx + fy * dy)) / Math.max(1, Math.hypot(fx, fy))
              return projection >= threshold
            }).length,
        )
        result.checks.push({ step: k.steps, scores })
        for (const [key, sides] of Object.entries(axes)) {
          const success = sides.reduce((n, side) => n + scores[side], 0)
          const pass = success >= minimum * holdout.length * sides.length
          streak[key] = pass ? streak[key] + 1 : 0
          if (streak[key] === consecutive) result.firstStable[key] ??= k.steps
        }
      }
      assert.equal(k.steps, updates)
      rows.push(result)
    }
  }
}

console.log({
  seeds: [seeds[0], seeds.at(-1)],
  train,
  holdout,
  updates,
  threshold,
  minimum,
  interval,
  consecutive,
})
const summary = []
for (const scenario of Object.keys(scenarios)) {
  for (const mode of Object.keys(modes)) {
    const group = rows.filter((x) => x.scenario === scenario && x.mode === mode)
    // In these fixed, unmounted XY fixtures the previous rotation gate only
    // admitted channels 54..96. All fixtures already supported reflection.
    const previous = scenarios[scenario].wires.every((i) => i >= 54 && i < 97) ? 'both' : 'mirror'
    const result = { scenario, mode, previous: mode === previous }
    for (const key of Object.keys(axes)) {
      // Non-finishers are right-censored at 320. A median exists here only
      // if both middle order statistics have been observed.
      const finish = group.map((x) => x.firstStable[key] ?? Infinity).sort((a, b) => a - b)
      const median = (finish[7] + finish[8]) / 2
      result[key] = Number.isFinite(median) ? median : 'not reached'
      result[key + 'Pass'] = finish.filter(Number.isFinite).length + '/' + group.length
    }
    result.finalBySide = directions
      .map((_, side) => group.reduce((n, x) => n + x.checks.at(-1).scores[side], 0))
      .join('/')
    summary.push(result)
  }
}
console.table(summary)
if (process.argv.includes('--raw')) console.log(JSON.stringify(rows))
