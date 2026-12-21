// From the repository root:
// node node_modules/esbuild/bin/esbuild tests/performance/living.mjs --bundle --platform=node --format=esm --outfile=.tools/living-bench.mjs
// node .tools/living-bench.mjs
import assert from 'node:assert/strict'
import { newArena, join, deploy, step } from '../../src/beta/arena.ts'
import { worldRules } from '../../src/beta/worlds.ts'
import { geometry } from '../../src/engine/geometry.ts'
import { replenish } from '../../src/engine/terrain.ts'
import { idleLiving } from '../../src/engine/living.ts'

function inside(p, region) {
  let hit = false,
    prev = region.outline.at(-1)
  for (const q of region.outline) {
    if (q.y > p.y !== prev.y > p.y && p.x < ((prev.x - q.x) * (p.y - q.y)) / (prev.y - q.y) + q.x)
      hit = !hit
    prev = q
  }
  return hit
}
const oreCount = (w) => w.ores.reduce((total, v) => total + v.chunks.length, 0)
// Walk the actual active chunks, not their reserve or the rendered outline.
// Adjacent solid circles meet at center separation 20, including at a seam.
function disconnected(w) {
  const { dist } = geometry(w.side)
  let broken = 0
  for (const { chunks } of w.ores) {
    assert.ok(chunks.length)
    const connected = new Set([chunks[0]])
    for (const p of connected) for (const q of chunks) if (dist(p, q) <= 20) connected.add(q)
    if (connected.size !== chunks.length) broken++
  }
  if (w.worldId) assert.equal(broken, 0, w.worldId + ' seed ' + w.seed)
  return broken
}
const average = (object, count) =>
  Object.fromEntries(Object.entries(object).map(([k, v]) => [k, v / count]))
function distribution(variant, first = 1) {
  const n = 100
  let veins = 0,
    broken = 0
  const summary = {
    chunks: 0,
    material: 0,
    oasis: 0,
    starter: 0,
    other: 0,
    nests: 0,
    attemptsPerSecond: 0,
  }
  for (let seed = first; seed < first + n; seed++) {
    const { w, map } = newArena(seed, variant)
    if (variant) assert.equal(w.mapRecipe.resources, worldRules(variant).resources)
    veins += w.ores.length
    broken += disconnected(w)
    const { dist } = geometry(w.side)
    const oases = map.regions.filter((z) => z.kind === 4)
    if (variant === 'frontier') assert.equal(w.living.nests.length, 3)
    summary.nests += w.living?.nests.length ?? 0
    summary.chunks += oreCount(w)
    summary.material += w.loot.length
    summary.attemptsPerSecond += w.terrain.sources.reduce((a, s) => a + 60 / s.period, 0)
    for (const p of w.loot) {
      if (map.bases.some((b) => dist(p, b) <= 470)) summary.starter++
      else if (oases.some((z) => dist(z, p) <= 1.4 * z.r && inside(p, z))) summary.oasis++
      else summary.other++
    }
  }
  return { firstSeed: first, veins, broken, ...average(summary, n) }
}
function deliveries(variant) {
  let drops = 0,
    delay = 0,
    stuck = 0,
    fail = 0,
    generated = 0
  const n = 30
  for (let seed = 1; seed <= n; seed++) {
    const a = newArena(seed, variant),
      w = a.w
    const p = join(a, 'sample', 'sample')
    deploy(a, p, 0, 1)
    let first = 0
    for (let j = 0; j < 3600; j++) {
      step(a)
      if (!first && p.bank > 0) first = w.time
      if (w.tanks[0] && Math.hypot(w.tanks[0].vx, w.tanks[0].vy) < 5) stuck++
    }
    drops += p.bank
    if (!first) fail++
    delay += first
    // Remove every mote once a second during the following minute to measure
    // effective replenishment under constant depletion, including failed attempts.
    w.loot = []
    for (let second = 1; second <= 60; second++) {
      w.ticks += 60
      replenish(w, w.terrain)
      generated += w.loot.length
      w.loot = []
    }
  }
  return {
    bankPerMinute: drops / n,
    firstDeliverySeconds: delay / (n - fail),
    slowSeconds: stuck / (60 * n),
    noDelivery: fail,
    generatedPerSecond: generated / (60 * n),
  }
}
for (const variant of [undefined, 'cradle', 'belt', 'frontier'])
  console.log('100 worlds', variant ?? 'legacy', distribution(variant))
for (const variant of [undefined, 'cradle'])
  console.log('100 reference worlds', variant ?? 'legacy', distribution(variant, 71831))
for (const variant of [undefined, 'cradle'])
  console.log('30 Couriers', variant ?? 'legacy', deliveries(variant))
const { w } = newArena(71831, 'frontier')
console.time('8h idle')
idleLiving(w, 3600 * 8)
console.timeEnd('8h idle')
assert.equal(w.ticks, 60 * 3600 * 8)
assert.ok(oreCount(w) <= w.living.oreCap)
assert.equal(disconnected(w), 0)
for (const n of w.living.nests) {
  const group = w.living.mobs.filter((m) => m.nest === n.id && m.hp > 0)
  assert.ok(group.filter((m) => m.kind !== 'scout').length <= 2)
  assert.ok(group.filter((m) => m.kind === 'scout').length <= 3)
}
console.log({ oreCap: w.living.oreCap, chunks: oreCount(w), mobs: w.living.mobs.length })
