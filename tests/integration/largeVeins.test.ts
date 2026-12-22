import { expect, test } from 'vitest'
import { newArena } from '../../src/beta/arena'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { addLargeVeins } from '../../src/engine/deposits'
import { geometry } from '../../src/engine/geometry'
import { drill, idleLiving, livingLesson } from '../../src/engine/living'
import { physics } from '../../src/engine/loop'
import { reachable } from '../../src/engine/maps'
import { stream } from '../../src/engine/random'
import { spawn, world } from '../../src/engine/state'
import { contact, tileAt } from '../../src/engine/walls'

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

test('one-time upgrade skips occupied ground and does not restore spent ore after a save', () => {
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
