// From repository root:
// node node_modules/esbuild/bin/esbuild tests/performance/livingSkills.mjs --bundle --platform=node --format=esm --outfile=.tools/living-skills.mjs
// node .tools/living-skills.mjs [--fixtures] [--json]
//
// Paired scripted encounters, NOT training, AI benchmarks or proof of the
// necessity of a particular topology. The declared weights and sensor sets
// differ. There are no scripted actions: both policies run as engine Nets.
// '--fixtures' excludes held-out starts; '--json' includes the raw observations.
// Calibration: seeds 1-4. Holdout varies positions and initial turret headings
// within these particular layouts; no claim about arbitrary maps or episodes.
import assert from 'node:assert/strict'
import { create, catalogBase } from '../../src/brain/net.ts'
import { starter, budget, validateSpecies } from '../../src/beta/policy.ts'
import { newArena } from '../../src/beta/arena.ts'
import { worldRules } from '../../src/beta/worlds.ts'
import { capacity, emptyUsage } from '../../src/beta/swarm.ts'
import { repairQuote } from '../../src/beta/economy.ts'
import { world, spawn } from '../../src/engine/state.ts'
import { initLiving } from '../../src/engine/living.ts'
import { geometry } from '../../src/engine/geometry.ts'
import { tick } from '../../src/engine/loop.ts'
import { observe } from '../../src/engine/senses.ts'
import { stream, uniform } from '../../src/engine/random.ts'

const fixtures = process.argv.includes('--fixtures')
const json = process.argv.includes('--json')
const tech = ['core1', 'r1', 'r2', 'r3', 'filters', 'drill', 'risk', 'd1', 'w1']
const cap = budget(tech)
const scenarios = ['mine', 'pass', 'escape', 'convoy']
const calibration = [1, 2, 3, 4]
const holdout = Array.from({ length: 12 }, (_, i) => 71831 + i)
const timeout = 15 * 60

// The same hull/drive/decision Hz and swarm cap. Baseline tracks the goal,
// with an always-on bit for the mining exercise. Extra channels measure ore
// contact, the nearest ally, the incoming impact, or a charging alien weapon.
function policy(task, rich) {
  const detection = { mine: 113, pass: 61, escape: 117, convoy: 122 }[task]
  // Wire 62 ties the charge input to a filtered nearby object rather than
  // the other carrier or a piece of scenery closer than the gun.
  const wires = rich ? [95, 96, detection, ...(task === 'convoy' ? [62] : [])] : [95, 96]
  const s = structuredClone(starter.spec)
  s.name = rich ? 'Контекст' : 'Направление'
  s.inputs = [...new Set(wires.map((i) => catalogBase.wires[i].group))]
  s.wires = wires
  s.outputs = task === 'mine' ? ['fx', 'fy', 'drill'] : ['fx', 'fy']
  s.population = 1
  s.hidden = rich ? [4, 3] : [2]
  s.activations = s.hidden.map(() => 'tanh')
  s.kit.core = 1500
  s.kit.ring = task === 'convoy' ? 320 : 240
  if (rich && ['pass', 'convoy'].includes(task)) s.kit.filters = [task === 'pass' ? 'ally' : 'migo']
  const model = create(s, { seed: 12 }),
    p = model.p
  const cost = validateSpecies(s, tech)
  assert.equal(cost.hz, 10)
  const fit = capacity(cap, emptyUsage, 0, cost)
  assert.ok(fit.count >= 2)
  for (const a of Object.values(p)) a.fill(0)
  if (!rich) {
    p['hidden.0.weight'].set([1, 0, 0, 1])
    p['policy_mean.weight'].set([2.4, 0, 0, 2.4])
    if (task === 'mine') p['policy_binary.bias'][0] = 1
  } else {
    // Hidden layer 1. The last two cells detect an encounter while
    // disambiguating eastbound and westbound traffic for the passing exercise.
    const side = task === 'pass' ? 3 : 0
    p['hidden.0.weight'].set(
      task === 'convoy'
        ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 18, 0, 0, 0, 0, 1]
        : [1, 0, 0, 0, 1, 0, side, 0, 7, -side, 0, 7],
    )
    const offset = task === 'pass' ? -7 : task === 'convoy' ? -2 : -3.5
    p['hidden.0.bias'].set([0, 0, offset, offset])
    // Layer 2 combines a directional command with a conditional lateral offset.
    const shift = task === 'mine' ? 0 : task === 'pass' ? 0.65 : 2
    p['hidden.1.weight'].set([1.3, 0, 0, 0, 0, 1.3, shift, task === 'pass' ? -shift : 0, 0, 0, 1, 0])
    p['hidden.1.bias'][1] = task === 'pass' ? 0 : shift
    p['policy_mean.weight'].set([2.4, 0, 0, 0, 2.4, 0])
    if (task === 'mine') p['policy_binary.weight'][2] = 3
  }
  return {
    model,
    cost: {
      mass: cost.mass,
      power: cost.energy,
      compute: cost.load,
      repair: repairQuote(cost).price,
      fit: fit.count,
    },
  }
}

// Use fixed physical layouts in the lab and inside the clear starter region
// of a real 4096 generator seed. The test owns this region, including walls,
// scripted weather and enemy positions. Do not mix in random starter loot.
const layouts = new Map()
function setup(task, seed, arena, model) {
  const rng = stream(seed),
    jitter = (range) => (2 * uniform(rng) - 1) * range
  const id = { mine: 'cradle', pass: 'belt', escape: 'belt', convoy: 'frontier' }[task]
  const bodies = task === 'mine' ? 1 : 2
  const nets = Array.from({ length: bodies }, () => structuredClone(model))
  // Escape uses a second, coasting unit as the obstacle, not a second pilot.
  if (task === 'escape') for (const v of Object.values(nets[1].p)) v.fill(0)
  const w = world(seed, 'shared', 'exercise', nets, arena ? 4096 : 1600)
  w.worldId = id
  w.mode = 'frozen'
  w.rewardsEnabled = false
  for (const rows of Object.values(w.sheet)) for (const r of rows) r.on = false
  for (const g of w.groups) g.quota = 0
  let cx = 800,
    cy = 816
  if (arena) {
    const key = id + '/' + seed
    if (!layouts.has(key)) {
      const { terrain, walls, ores, loot, obj, mapRecipe } = newArena(seed, id).w
      layouts.set(key, { terrain, walls, ores, loot, obj, mapRecipe })
    }
    Object.assign(w, structuredClone(layouts.get(key)))
    assert.equal(w.mapRecipe.resources, worldRules(id).resources)
    const base = w.terrain.bases[0],
      { dist } = geometry(w.side)
    cx = base.x
    cy = base.y + 16
    w.loot = w.loot.filter((p) => dist(base, p) > 470)
    w.terrain.sources = w.terrain.sources.filter((p) => dist(base, p) > 470)
  }
  const pos = (x, y) => ({ x: cx + x, y: cy + y })
  w.bases = []
  w.deposits = []
  const carriers = []
  const add = (start, finish, cargo = 6, parked = false) => {
    const i = w.tanks.length
    w.bases[i] = finish
    const t = spawn(w, i, start)
    assert.ok(t)
    t.material = cargo
    t.colony = 1
    if (!parked) carriers.push(t)
  }
  if (task === 'mine') {
    // Drill through a transverse seam and deliver material from that seam.
    // The longer approach can overheat an always-on drill before contact.
    const y = seed % 2 ? 175 : 402
    add(pos(jitter(32), y + jitter(21)), pos(0, -252), 0)
    w.ores.push({ id: w.obj++, chunks: Array.from({ length: 17 }, (_, j) => pos((j - 8) * 18, -42)) })
  } else if (task === 'pass') {
    // Two co-operating vehicles with opposite destinations in a 96-wide lane.
    for (let i = -6; i < 6; i++)
      for (const j of [-2, 2])
        w.walls.push((Math.floor(cy / 32) + j) * (w.side / 32) + Math.floor(cx / 32) + i)
    add(pos(-246 + jitter(30), jitter(4)), pos(310, 0))
    add(pos(246 + jitter(30), jitter(4)), pos(-310, 0))
  } else if (task === 'escape') {
    add(pos(-302 + jitter(18), jitter(7)), pos(344, 0))
    add(pos(96 + jitter(6), jitter(5)), pos(-390, 200), 0, true)
  } else {
    // Two carriers share a return route; the nest is behind the gun.
    add(pos(-287 + jitter(16), jitter(7)), pos(320, 0))
    add(pos(-374 + jitter(16), jitter(7)), pos(320, 0))
  }
  initLiving(w, { nest: pos(110, -350), turret: pos(6, -6) })
  if (task === 'convoy') {
    w.living.mobs[0].angle = 1.6 + jitter(0.4)
  }
  if (task === 'escape') {
    const c = pos(0, jitter(13))
    w.living.meteors.push({
      id: w.obj++,
      ...c,
      at: 180,
      inner: 48,
      outer: 96,
      force: 200,
      damage: 40,
      chunks: Array.from({ length: 5 }, (_, i) => ({ x: c.x, y: c.y + 18 * (i - 2) })),
    })
    // Validate the sensor clock separately without changing the paired
    // policies: the evasive fixture reacts to 117, not the timer.
    if (model.s.wires.includes(117)) {
      const probe = { ...carriers[0], x: c.x + 10, y: c.y }
      for (const [ticks, alarm, remaining] of [
        [0, 1, 1],
        [90, 1, 0.5],
        [180, 1, 0],
        [181, 0, 0],
      ]) {
        const obs = observe({ ...w, ticks }, probe, 1, false)
        assert.equal(obs[117], alarm)
        assert.equal(obs[121], remaining)
      }
    }
  }
  return { w, carriers }
}

function trial(task, seed, arena, model) {
  const { w, carriers } = setup(task, seed, arena, model)
  const initial = carriers.map((t) => [t.x, t.y])
  let idle = 0,
    active = 0,
    locked = 0
  const pending = new Set(carriers)
  while (w.ticks < timeout && pending.size) {
    tick(w, false)
    for (const t of pending) {
      active++
      if (Math.hypot(t.vx, t.vy) < 5) idle++
      if (t.drillLocked) locked++
      if (t.hp <= 0 || w.deposits[t.species] > 0) {
        // Finish at delivery; an already finished unit must not block its peer.
        pending.delete(t)
        w.tanks = w.tanks.filter((b) => b !== t)
      }
    }
  }
  const material = w.delivered
  const hp = carriers.reduce((sum, t) => sum + Math.max(0, 100 - t.hp), 0)
  const deaths = carriers.filter((t) => t.hp <= 0).length
  const event = (type) => w.livingEvents.filter((e) => e.type === type)
  const crossed = carriers.every((t) => w.deposits[t.species] > 0)
  const wave = event('meteor-hit').some((e) => e.unit === carriers[0].id)
  const rams = event('collision').some((e) => carriers.some((t) => t.id === e.unit))
  const afterWave =
    wave && event('collision').some((e) => e.tick > 180 && carriers.some((t) => t.id === e.unit))
  const solved = crossed && !hp && !wave && !rams && (task !== 'mine' || event('drill').length > 0)
  return {
    seed,
    initial,
    seconds: w.ticks / 60,
    material,
    active,
    idle,
    locked,
    hp,
    deaths,
    wave,
    rams,
    afterWave,
    crossed,
    solved,
  }
}

function summary(rows) {
  const sum = (k) => rows.reduce((s, r) => s + Number(r[k]), 0)
  const n = rows.length
  const round = (x) => Number(x.toFixed(3))
  return {
    n,
    clean: sum('solved'),
    delivered: sum('crossed'),
    materialPerMinute: round((60 * sum('material')) / sum('seconds')),
    hpLostPerTrial: round(sum('hp') / n),
    deaths: sum('deaths'),
    slowPercent: round((100 * sum('idle')) / sum('active')),
    drillLockedSeconds: round(sum('locked') / n / 60),
    meteorContacts: sum('wave'),
    collisionRuns: sum('rams'),
    afterWave: sum('afterWave'),
  }
}

const results = []
for (const task of scenarios) {
  for (const arena of [false, true]) {
    const starts = new Map()
    for (const rich of [false, true]) {
      const { model, cost } = policy(task, rich)
      for (const [sample, seeds] of [
        ['fixture', calibration],
        ['heldOut', holdout],
      ]) {
        if (sample === 'heldOut' && fixtures) continue
        const rows = seeds.map((seed) => trial(task, seed, arena, model))
        for (const row of rows) {
          if (!rich) starts.set(row.seed, row.initial)
          else assert.deepEqual(row.initial, starts.get(row.seed))
          assert.ok(Number.isFinite(row.hp + row.material))
        }
        results.push({
          task,
          world: arena ? '4096' : 'lab',
          sample,
          policy: rich ? 'context' : 'direction',
          cost,
          summary: summary(rows),
          rows,
        })
      }
    }
  }
}
if (json) console.log(JSON.stringify({ cap, tech, timeoutSeconds: timeout / 60, results }))
else {
  console.log('Per-colony cap', cap)
  console.log('Per unit. Energy/s, compute/s, fast recovery in material and max. units fitting the cap.')
  console.table(
    results
      .filter((r) => r.world === 'lab' && r.sample === 'fixture')
      .map((r) => ({ task: r.task, policy: r.policy, ...r.cost })),
  )
  console.log(
    'Clean = all cargo vehicles deliver without HP loss or wave contact. Timeout 15 s. Slow = below 5 units/s while active. Throughput excludes relaunch time.',
  )
  console.table(
    results.map(({ task, world, sample, policy, summary }) => ({
      task,
      world,
      sample,
      policy,
      ...summary,
    })),
  )
}
