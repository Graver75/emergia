import { test, expect } from 'vitest'
import {
  account,
  newArena,
  join,
  deploy,
  recall,
  step,
  recover,
  frame,
  unlock,
} from '../../src/beta/arena'
import { starter, budget, research, labCapacity, limits, validateSpecies } from '../../src/beta/policy'
import { visibleResearch } from '../../src/beta/tree'
import { capacity, emptyUsage, expansions } from '../../src/beta/swarm'
import { create } from '../../src/brain/net'
import { exportModel } from '../../src/storage/codec'
import { stats } from '../../src/engine/design'
import { rates } from '../../src/engine/state'
import { geometry } from '../../src/engine/geometry'
import { observe, steering } from '../../src/engine/senses'
import { mote } from '../../src/engine/physics'
import { sensingIndex } from '../../src/engine/spatial'
const all = research.map((x) => x.id)
function light() {
  const b = structuredClone(starter)
  Object.assign(b.spec.kit!, { radius: 12, hull: 6 })
  return b
}
function heavy(lidar: boolean) {
  const s = structuredClone(starter.spec)
  Object.assign(s.kit!, { hull: 24, core: 9000, thrust: 450 })
  s.wires = [55, 63, 66, 67, 68, 95, 96]
  s.hidden = [16, 16]
  s.activations = ['tanh', 'tanh']
  if (lidar) {
    s.inputs.push('lidar')
    s.wires.push(...Array.from({ length: 10 }, (_, i) => i + 97))
  }
  return JSON.parse(exportModel(create(s, { seed: 7 }))) as typeof starter
}
function setup() {
  const a = newArena(),
    p = join(a, 'P', 'Рой')
  p.tech = all.slice()
  p.models.push(light(), heavy(false), heavy(true))
  return { a, p }
}
test('research increases every budget, applies each bonus once and preserves old progression', () => {
  const { p } = setup()
  p.tech = ['pop3']
  p.bank = 1e6
  expect(budget(p.tech)).toEqual({ count: 8, mass: 168, energy: 125, compute: 28560 })
  expect(() => unlock(p, 'pop7', 0)).toThrow()
  for (const stage of expansions) {
    const prev = budget(p.tech)
    unlock(p, stage.id, p.revision)
    const b = budget(p.tech)
    for (const k of ['count', 'mass', 'energy', 'compute'] as const)
      expect(b[k]).toBeGreaterThan(prev[k])
    expect(b.count).toBe(stage.count)
    expect(() => unlock(p, stage.id, p.revision)).toThrow()
  }
  expect(budget(all)).toEqual({ count: 50, mass: 540.5, energy: 362.25, compute: 92000 })
  expect(labCapacity(all)).toBe(8)
})
test('miniaturisation unlocks two material and two hidden spore tiers in order', () => {
  const { p } = setup()
  p.tech = ['turn', 'size1', 'size2']
  p.bank = 20500
  p.spores = 36
  expect(visibleResearch().filter(t => t.id.startsWith('size')).map(t => t.id))
    .toEqual(['size1', 'size2', 'size3', 'size4'])
  expect(() => unlock(p, 'size4', p.revision)).toThrow()
  for (const [i, radius] of [10, 8, 6, 4].entries()) {
    const id = 'size' + (i + 3)
    if (id === 'size5') {
      expect(p.bank).toBe(0)
      expect(p.spores).toBe(36)
      expect(() => unlock(p, id, p.revision)).toThrow()
      p.migoDiscovered = true
    }
    const spec = structuredClone(starter.spec)
    spec.kit!.radius = radius
    expect(() => validateSpecies(spec, p.tech)).toThrow()
    unlock(p, id, p.revision)
    expect(limits(p.tech).ranges.radius).toEqual([radius, 16])
    expect(() => validateSpecies(spec, p.tech)).not.toThrow()
  }
  expect(p.spores).toBe(0)
  const invalid = structuredClone(starter.spec)
  invalid.kit!.radius = 3
  expect(() => validateSpecies(invalid, all)).toThrow()
})
test('50 miniature couriers fit the last expansion without extra budgets', () => {
  const a = newArena(71831, 'cradle')
  const p = join(a, 'P', 'Рой')
  p.tech = all.filter(id => !['mass', 'energy', 'compute', 'pop7'].includes(id))
  const model = structuredClone(starter)
  Object.assign(model.spec.kit!, { radius: 4, hull: 8, ring: 240, thrust: 375 })
  p.models.push(model)
  const unit = validateSpecies(model.spec, p.tech)
  expect(unit.mass).toBeCloseTo(9)
  expect(unit.energy).toBeCloseTo(6.15)
  expect(unit.load).toBe(850)
  expect(() => deploy(a, p, 1, 50)).toThrow()
  p.tech.push('pop7')
  expect(capacity(budget(p.tech), emptyUsage, 0, unit).count).toBe(50)
  deploy(a, p, 1, 50)
  for (let i = 0; i < 240; i++) step(a)
  expect(a.w.tanks).toHaveLength(50)
  expect(a.w.tanks.every(t => Number.isFinite(t.x + t.y) && t.decisionNo! > 0)).toBe(true)
  expect(() => deploy(a, p, 1, 1)).toThrow()
})
test('actual designs use the same upper bound for forecast and server', () => {
  const { p, a } = setup()
  for (const [v, max] of [31, 50, 14, 13].entries()) {
    expect(capacity(budget(p.tech), emptyUsage, 0, stats(p.models[v].spec)).count).toBe(max)
    expect(() => deploy(a, p, v, max + 1)).toThrow()
    deploy(a, p, v, max)
    expect(p.slots.length).toBe(max)
    expect(() => deploy(a, p, v, 1)).toThrow()
    recall(a, p)
  }
  expect(a.w.tanks.length).toBe(0)
})
test('mixed fleets, queued launches and repair reserve real resources across reload', () => {
  let { p, a } = setup()
  deploy(a, p, 3, 8)
  const state = account(a, p)
  expect(capacity(state.budget, state.used, 8, stats(p.models[1].spec)).count).toBe(22)
  deploy(a, p, 1, 22)
  expect(() => deploy(a, p, 1, 1)).toThrow()
  expect(frame(a).players[0].launching).toBe(14)
  a = structuredClone(a)
  p = a.players[0]
  for (let i = 0; i < 80; i++) step(a)
  expect(a.w.tanks.length).toBe(30)
  const used = account(a, p).used
  a.w.tanks[0].hp = 0
  step(a)
  const repair = p.slots[0].repair!
  expect(repair.price).toBeGreaterThan(2)
  expect(account(a, p).used).toEqual(used)
  expect(() => deploy(a, p, 1, 1)).toThrow()
  p.bank = repair.price
  recover(a, p, repair.token, repair.price)
  expect(p.bank).toBe(0)
  expect(a.w.tanks.length).toBe(30)
  recall(a, p, false, 1)
  expect(a.w.tanks.length).toBe(8)
  expect(p.slots.every((s) => s.version === 3)).toBe(true)
})
test('four bases admit 200 tanks in waves, skip obstructed spawns and expire cleanly', () => {
  const a = newArena(),
    w = a.w
  for (let i = 0; i < 4; i++) {
    const p = join(a, String(i), 'Рой')
    p.tech = all
    p.models.push(light())
    deploy(a, p, 1, 50)
  }
  expect(w.tanks).toHaveLength(32)
  const { dist } = geometry(w.side)
  expect(w.tanks.every((t) => w.tanks.every((u) => u === t || dist(u, t) >= 24))).toBe(true)
  for (let i = 0; i < 195; i++) step(a)
  expect(w.tanks).toHaveLength(200)
  expect(new Set(w.tanks.map((t) => t.species)).size).toBe(200)
  expect(frame(a).players.every((p) => !p.launching)).toBe(true)
  const decisions = w.tanks.map((t) => t.decisionNo!)
  for (let i = 0; i < 60; i++) step(a)
  expect(w.tanks.every((t, i) => t.decisionNo === decisions[i] + 10)).toBe(true)
  w.time = 7201
  step(a)
  expect(w.tanks.length).toBe(0)
  expect(a.players.every((p) => !p.slots.length)).toBe(true)
}, 15000)
test('a blocked base waits, retries and never spawns a recalled tank', () => {
  const { a, p } = setup(),
    w = a.w,
    b = a.map.bases[0]
  const walls = w.walls
  w.walls = []
  for (let i = -7; i <= 7; i++)
    for (let j = -7; j <= 7; j++)
      w.walls.push((Math.floor(b.y / 32) + i) * 128 + Math.floor(b.x / 32) + j)
  deploy(a, p, 1, 20)
  expect(w.tanks).toHaveLength(0)
  expect(frame(a).players[0].launching).toBe(20)
  w.walls = walls
  for (let i = 0; i < 20; i++) step(a)
  expect(w.tanks).toHaveLength(8)
  recall(a, p)
  for (let i = 0; i < 60; i++) step(a)
  expect(w.tanks).toHaveLength(0)
})
test('optimized expedition sensing preserves connected inputs, health and material discoveries', () => {
  const { a, p } = setup(),
    w = a.w
  deploy(a, p, 1, 5)
  const t = w.tanks[0],
    r = rates(w)
  for (const wires of [
    [55, 63, 66, 67, 68, 95, 96],
    [63, 72, 81, 66, 67, 68, 75, 76, 77, 84, 85, 86],
    [63, 66, 67, 68, 69, 75, 76, 77, 97, 105, 106],
  ]) {
    t.l.b.s = { ...t.l.b.s, wires }
    for (let i = 0; i < 20; i++) {
      t.vx = 50 * Math.sin(i)
      t.vy = 30 * Math.cos(i)
      t.material = i % 3 ? 0 : 12
      t.x = i === 1 ? 1 : a.map.bases[0].x
      if (i) mote(w, { x: t.x + 30 * Math.sin(i), y: t.y + 20 * Math.cos(i) })
      const ix = sensingIndex(w)
      const input = observe(w, t, 1, false, ix, false)
      const fast = observe(w, t, 1, false, ix, true)
      expect(wires.map((k) => fast[k])).toEqual(wires.map((k) => input[k]))
      const hp = t.hp
      w.rewardsEnabled = true
      steering(w, t, r, ix)
      const reference = t.hp
      const seen = w.loot.filter((m) => m.seenBy.includes(t.species)).map((m) => m.id)
      for (const m of w.loot) m.seenBy = []
      t.hp = hp
      w.rewardsEnabled = false
      steering(w, t, r, ix)
      expect(t.hp).toBeCloseTo(reference, 11)
      expect(w.loot.filter((m) => m.seenBy.includes(t.species)).map((m) => m.id)).toEqual(seen)
      for (const m of w.loot) m.seenBy = []
    }
  }
})
