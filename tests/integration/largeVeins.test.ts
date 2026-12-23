import { expect, test } from 'vitest'
import { newArena } from '../../src/beta/arena'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { addLargeVeins, upgradeExpeditionVeins } from '../../src/engine/deposits'
import { geometry } from '../../src/engine/geometry'
import { drill, idleLiving, livingLesson, stepLiving } from '../../src/engine/living'
import { physics } from '../../src/engine/loop'
import { mote, objects } from '../../src/engine/physics'
import { reachable } from '../../src/engine/maps'
import { stream } from '../../src/engine/random'
import { rates, spawn, world } from '../../src/engine/state'
import { contact, tileAt } from '../../src/engine/walls'
import { command, session } from '../../src/protocol/session'
import { checkpoint, importFile } from '../../src/storage/codec'

test.each(['cradle', 'belt', 'frontier'] as const)(
  'large veins leave routes and bases accessible in %s',
  (worldId) => {
    const { w } = newArena(71831, worldId)
    const { dist } = geometry(w.side)
    const r = w.terrain!
    const veins = w.ores.filter((o) => r.largeVeins!.includes(o.id))
    expect(veins).toHaveLength(2)
    expect(w.ores.length).toBeGreaterThan(2)
    const protectedCells = new Set(r.routes)
    for (const v of veins) {
      expect(v.chunks.length).toBeGreaterThan(100)
      expect(v.chunks.filter((c) => c.core)).toHaveLength(1)
      expect(v.chunks.every((c) => !contact(w, c, 10) && !protectedCells.has(tileAt(w, c)))).toBe(true)
      expect(v.chunks.every((c) => r.bases.every((b) => dist(c, b) > 486))).toBe(true)
      expect(v.chunks.every((c) => w.loot.every((m) => dist(m, c) >= 20))).toBe(true)
    }
    expect(w.loot.some((m) => m.spores)).toBe(false)
    const access = reachable(
      w,
      r.bases[0],
      16,
      w.ores.flatMap((v) => v.chunks),
    )
    expect(r.bases.every(access)).toBe(true)
  },
)

test.each(['cradle', 'belt', 'frontier'] as const)(
  'rich and empty cores keep their contents after collection, sleep and reload in %s',
  (worldId) => {
    const { w } = newArena(71831, worldId)
    w.groups.push(world(1).groups[0])
    const t = spawn(w, 0, w.terrain!.bases[0])!
    const veins = w.ores.filter((o) => w.terrain!.largeVeins!.includes(o.id))
    for (const [i, vein] of veins.entries()) {
      const core = vein.chunks.find((c) => c.core)!
      core.hasSpore = i === 0
      core.wear = 35
      Object.assign(t, { x: core.x, y: core.y })
      drill(w, t, 1)
      expect(vein.chunks.some((c) => c.core)).toBe(false)
    }
    const spore = w.loot.filter((m) => m.spores)
    expect(spore).toHaveLength(1)
    w.tanks = []
    idleLiving(w, 15)
    expect(veins[0].chunks.some((c) => c.core)).toBe(false)
    expect(veins[1].chunks.find((c) => c.core)?.hasSpore).toBe(false)
    w.loot = w.loot.filter((m) => m !== spore[0])
    const copy = structuredClone(w)
    copy.ticks += 60
    stepLiving(copy)
    expect(copy.renewingVeins).toHaveLength(0)
    const miner = spawn(copy, 0, copy.terrain!.bases[0])!
    for (const [i, original] of veins.entries()) {
      const cores = copy.ores.find((o) => o.id === original.id)!.chunks.filter((c) => c.core)
      expect(cores).toHaveLength(1)
      const core = cores[0]
      expect(core.hasSpore).toBe(i === 0)
      expect(core.wear).toBeUndefined()
      Object.assign(miner, { x: core.x, y: core.y })
      for (let k = 0; k < 36; k++) drill(copy, miner, 1)
      expect(copy.loot.filter((m) => m.spores)).toHaveLength(1)
    }
  },
)

test('opening an old expedition queues an exhausted deposit once and recovers known spore drops', () => {
  const { w } = newArena(71999, 'cradle')
  const ore = w.ores.find((o) => o.chunks.some((c) => c.core))!
  const { x, y } = ore.chunks.find((c) => c.core)!
  w.renewingVeins = undefined
  w.ores = w.ores.filter((o) => o !== ore)
  w.livingEvents.push({
    type: 'drill',
    x,
    y,
    ore: ore.id,
    spores: 1,
    loot: [w.obj++],
    tick: w.ticks,
    eventId: 1,
  })
  upgradeExpeditionVeins(w)
  upgradeExpeditionVeins(w)
  expect(w.renewingVeins).toHaveLength(1)
  idleLiving(w, 15)
  const restored = w.ores.find((o) => o.id === ore.id)!
  expect(restored.chunks).toHaveLength(ore.chunks.length)
  expect(restored.chunks.filter((c) => c.core)).toEqual([{ x, y, core: true, hasSpore: true }])
})

test('one-time generation skips occupied ground and does not duplicate deposits after a save', () => {
  const { w } = newArena(71999, 'cradle')
  const terrain = w.terrain!
  const ids = terrain.largeVeins!
  const large = w.ores.filter((v) => ids.includes(v.id))
  const oldSite = large[0].chunks.find((p) => p.core)!
  w.ores = w.ores.filter((v) => !ids.includes(v.id))
  terrain.veins = terrain.veins.filter((v) => !ids.includes(v.id))
  w.living!.oreCap -= large.flatMap((v) => v.chunks).length
  delete terrain.largeVeins
  w.loot.push({ ...w.loot[0], id: w.obj++, x: oldSite.x, y: oldSite.y })
  const rng = structuredClone(w.stream)
  addLargeVeins(w)
  expect(w.stream).toEqual(rng)
  expect(terrain.largeVeins).toHaveLength(2)
  expect(w.ores.every((v) => v.chunks.every((p) => geometry(w.side).dist(p, oldSite) >= 20))).toBe(true)
  w.ores = w.ores.filter((v) => !terrain.largeVeins!.includes(v.id))
  const saved = structuredClone(w)
  addLargeVeins(saved)
  expect(saved.ores).toEqual(w.ores)
  expect(saved.living!.oreCap).toBe(w.living!.oreCap)
})

test('only breaking the core can reveal one spore, including with two miners and a reload', () => {
  const w = world(1, 'shared')
  w.worldId = 'cradle'
  w.groups[0].cap = 2
  const p = { x: 720, y: 800 }
  const a = spawn(w, 0, p)!,
    b = spawn(w, 0, p)!
  let found = 0
  for (let seed = 1; seed <= 120; seed++) {
    w.stream = stream(seed)
    w.loot = []
    w.ores = [
      {
        id: w.obj++,
        chunks: [
          { ...p, core: true, wear: 34 },
          { x: p.x + 15, y: p.y },
        ],
      },
    ]
    a.drillHeat = b.drillHeat = 0
    drill(w, a, 1)
    expect(w.loot).toHaveLength(0)
    const saved = structuredClone(w)
    drill(w, b, 1)
    drill(saved, saved.tanks[1], 1)
    expect(saved.loot).toEqual(w.loot)
    const spores = w.loot.filter((m) => m.spores)
    expect(spores.length).toBeLessThanOrEqual(1)
    if (spores.length) {
      expect(spores[0]).toMatchObject({ ...p, spores: 1 })
      found++
    }
    for (let i = 0; i < 36; i++) drill(w, a, 1)
    expect(w.ores.length).toBe(0)
    expect(w.loot.filter((m) => m.spores)).toEqual(spores)
  }
  expect(found).toBeGreaterThan(0)
  expect(found).toBeLessThan(120)
})

test('Courier drills through the practice deposit, then drives back with the drill off', () => {
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  spec.kit!.core = 9000
  const w = world(731, 'living-1', 'lab', [create(spec, { seed: 1 })])
  w.worldId = 'cradle'
  w.rewardsEnabled = false
  for (const f of w.sheet.factors) f.on = false
  const t = spawn(w, 0, livingLesson(w))!
  const v = w.ores.find((o) => o.chunks.some((c) => c.core))!
  const before = v.chunks.length
  t.action[10] = 1
  t.action[0] = 1
  for (let i = 0; i < 6000 && t.x < 1280; i++) physics(w)
  expect(t.x).toBeGreaterThanOrEqual(1280)
  expect(t.oreHits).toBeGreaterThan(10)
  expect(v.chunks.length).toBe(before - t.oreHits)
  expect(v.chunks.some((c) => c.y < 800)).toBe(true)
  expect(v.chunks.some((c) => c.y > 800)).toBe(true)
  expect(w.livingEvents.filter((e) => e.type === 'drill' && e.spores)).toHaveLength(1)
  expect(w.loot.filter((m) => m.spores)).toHaveLength(1)
  const mined = t.oreHits
  t.action[10] = 0
  t.action[0] = -1
  for (let i = 0; i < 800 && t.x > 896; i++) physics(w)
  expect(t.x).toBeLessThanOrEqual(896)
  expect(t.oreHits).toBe(mined)
  expect(w.deposits).toBeUndefined()
  idleLiving(w, 600)
  expect(v.chunks.length).toBe(before - mined)
})

function practice() {
  const s = session()
  command(s, { op: 'livingLab', worldId: 'cradle', index: 0 })
  const w = s.runs[s.active]
  const v = w.ores.find((o) => o.chunks.some((c) => c.core))!
  const t = w.tanks[0]
  function mine(c: (typeof v.chunks)[number]) {
    Object.assign(t, { x: c.x, y: c.y, drillHeat: 0, drillLocked: false })
    for (let i = 0; i < 36; i++) drill(w, t, 1)
  }
  return { s, w, v, t, mine }
}

test('a practice vein waits for pickup and a clear tunnel, then yields one fresh spore per cycle', () => {
  const { w, v, t, mine } = practice()
  const size = v.chunks.length
  for (let cycle = 1; cycle <= 2; cycle++) {
    mine(v.chunks.find((c) => c.core)!)
    expect(w.loot.filter((m) => m.spores)).toHaveLength(1)
    const spore = w.loot.find((m) => m.spores)!
    Object.assign(t, w.home)
    w.ticks += 900
    stepLiving(w)
    expect(v.chunks).toHaveLength(size - 1)
    Object.assign(t, { x: spore.x, y: spore.y, material: 0 })
    objects(w, rates(w))
    expect(t.spores).toBe(1)
    w.ticks += 60
    stepLiving(w)
    expect(v.chunks).toHaveLength(size - 1)
    Object.assign(t, w.home)
    objects(w, rates(w))
    expect(w.deliveredSpores).toBe(cycle)
    w.ticks += 60
    stepLiving(w)
    expect(v.chunks).toHaveLength(size)
    expect(v.chunks.filter((c) => c.core)).toEqual([{ x: 1100, y: 800, core: true }])
    expect(w.loot.some((m) => m.spores)).toBe(false)
  }
})

test('even a fully exhausted practice vein returns intact after the last cut and a save', () => {
  const { s, w, v, t, mine } = practice()
  const original = structuredClone(v)
  for (const c of original.chunks) mine(c)
  expect(w.ores.some((o) => o.id === v.id)).toBe(false)
  w.loot = []
  Object.assign(t, w.home)
  w.ticks = 899
  const saved = importFile(checkpoint(s), session())
  const copy = saved.runs[saved.active]
  stepLiving(copy)
  expect(copy.ores.some((o) => o.id === v.id)).toBe(false)
  physics(copy)
  expect(copy.ores.filter((o) => o.id === v.id)).toEqual([original])
  expect(copy.living?.spent ?? []).toHaveLength(0)
  expect(copy.deliveredSpores).toBe(0)
})

test('an older practice save recovers its mined core without resetting ordinary ore', () => {
  const { s, w, v, t, mine } = practice()
  const small = w.ores.find((o) => o.id !== v.id)!
  const before = small.chunks.length
  w.renewingVeins = undefined
  mine(small.chunks[0])
  mine(v.chunks.find((p) => p.core)!)
  w.loot = []
  Object.assign(t, w.home)
  const saved = importFile(checkpoint(s), session())
  const copy = saved.runs[saved.active]
  copy.ticks += 900
  stepLiving(copy)
  expect(copy.ores.find((o) => o.id === v.id)?.chunks.filter((c) => c.core)).toHaveLength(1)
  expect(copy.ores.find((o) => o.id === small.id)?.chunks).toHaveLength(before - 1)
  expect(copy.living?.spent).toHaveLength(1)
})

test('a partial tunnel renews after the last cut without burying loose material or an operator', () => {
  const { w, v, t, mine } = practice()
  const size = v.chunks.length
  const first = v.chunks[1]
  mine(first)
  w.ticks = 800
  mine(v.chunks[1])
  Object.assign(t, w.home)
  mote(w, first, false, false, 0, 0, 0, 0.75)
  const loose = w.loot.at(-1)!
  w.ticks = 900
  stepLiving(w)
  expect(v.chunks).toHaveLength(size - 2)
  w.operator = { x: first.x, y: first.y, vx: 0, vy: 0, angle: 0 }
  w.ticks = 1700
  stepLiving(w)
  expect(v.chunks).toHaveLength(size - 2)
  w.operator = null
  w.ticks += 60
  const rng = structuredClone(w.stream)
  stepLiving(w)
  expect(w.stream).toEqual(rng)
  expect(v.chunks).toHaveLength(size)
  expect(v.chunks.filter((c) => c.core)).toHaveLength(1)
  expect(w.loot.filter((m) => m.id === loose.id)).toEqual([expect.objectContaining({ amount: 0.75 })])
  expect(v.chunks.every((c) => geometry(w.side).dist(c, loose) >= 16)).toBe(true)
})
