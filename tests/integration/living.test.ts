import { test, expect } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { spawn, world, rates, type World } from '../../src/engine/state'
import { geometry } from '../../src/engine/geometry'
import { tileAt } from '../../src/engine/walls'
import { generate, recipe, reachable } from '../../src/engine/maps'
import { replenish } from '../../src/engine/terrain'
import { objects } from '../../src/engine/physics'
import { physics } from '../../src/engine/loop'
import { sensingIndex } from '../../src/engine/spatial'
import { observe } from '../../src/engine/senses'
import { standard } from '../../src/engine/design'
import {
  damageMigo,
  drill,
  drillContact,
  idleLiving,
  initLiving,
  livingLesson,
  migoHit,
  stepLiving,
} from '../../src/engine/living'

function make(id: World['worldId'] = 'frontier', seed = 71831) {
  const w = world(seed, 'shared', 'test', undefined, 4096)
  w.worldId = id
  generate(w, recipe(seed))
  initLiving(w)
  return w
}
function practice(worldId: World['worldId'] = 'frontier', seed = 1) {
  const w = world(seed)
  w.worldId = worldId
  const p = livingLesson(w)
  spawn(w, 0, p)
  return w
}
function repeat(n: number, f: () => void) {
  for (let i = 0; i < n; i++) f()
}
function advance(w: World, ticks: number) {
  repeat(ticks, () => {
    w.ticks++
    w.time += 1 / 60
    stepLiving(w)
  })
}
const count = (w: World) => w.ores.flatMap((o) => o.chunks).length
const spores = (w: World) => w.loot.filter((x) => x.spores)

test('new veins form one connected body and ambient replenishment does not duplicate ore', () => {
  const w = make('cradle')
  const { dist } = geometry(w.side)
  for (const v of w.ores) {
    const connected = new Set([v.chunks[0]])
    for (const p of connected) for (const q of v.chunks) if (dist(p, q) <= 20) connected.add(q)
    expect(connected.size).toBe(v.chunks.length)
  }
  const terrain = w.terrain!
  const canReach = reachable(
    w,
    terrain.bases[0],
    16,
    w.ores.flatMap((o) => o.chunks),
  )
  expect(terrain.bases.every(canReach)).toBe(true)
  w.ores = []
  w.ticks = 900
  replenish(w, terrain)
  expect(w.ores).toHaveLength(0)
})
test('oasis transfer conserves material supply and starter caches, even without deep oases', () => {
  for (const seed of [71831, 71856, 71857, 71884, 71890]) {
    const old = world(seed, 'shared', 'test', [], 4096)
    generate(old, recipe(seed))
    const current = make('cradle', seed)
    const supply = (w: World) => w.terrain!.sources.reduce((s, p) => s + 60 / p.period, 0)
    expect(Math.abs(current.loot.length - old.loot.length)).toBeLessThan(12)
    expect(Math.abs(supply(current) - supply(old))).toBeLessThan(0.02)
    expect(current.terrain!.sources.slice(0, 32).every((s) => s.origin === 'base')).toBe(true)
    const xy = (w: World) => w.loot.slice(0, 172).map((q) => [q.x, q.y])
    expect(xy(current)).toEqual(xy(old))
    const gain = current.terrain!.sources.reduce(
      (s, p, i) => s + (p.origin === 'oasis' ? p.capacity - old.terrain!.sources[i].capacity : 0),
      0,
    )
    expect(gain).toBeGreaterThan(0)
  }
})
test('cutting from both sides pays once and the tunnel closes after the delay even on a sleeping map', () => {
  const w = make('cradle')
  w.deposits = []
  const v = w.ores.find((o) => o.chunks.length > 1)!
  const p = v.chunks[0]
  w.groups[0].cap = 2
  const a = spawn(w, 0, p)!,
    b = spawn(w, 0, p)!
  const observed = () =>
    sensingIndex(w, 0)!
      .veins(p, 72)
      .flatMap((o) => o.chunks)
      .includes(p)
  expect(observed()).toBe(true)
  expect(drillContact(w, a)).toBe(true)
  const size = count(w)
  repeat(18, () => {
    drill(w, a, 1)
    drill(w, b, 1)
  })
  expect(w.livingEvents.filter((e) => e.type === 'drill')).toHaveLength(1)
  expect(count(w)).toBe(size - 1)
  expect(w.terrain!.revision).toBe(1)
  expect(observed()).toBe(false)
  w.tanks = []
  idleLiving(w, 14)
  expect(v.chunks.some((c) => geometry(w.side).dist(p, c) < 1)).toBe(false)
  idleLiving(w, 1)
  expect(v.chunks.filter((c) => geometry(w.side).dist(p, c) < 1)).toEqual([{ x: p.x, y: p.y }])
  idleLiving(w, 3600)
  expect(count(w)).toBeLessThanOrEqual(w.living!.oreCap)
  expect(count(w)).toBeGreaterThan(size)
  expect(w.ores.flatMap((o) => o.chunks).filter((c) => geometry(w.side).dist(p, c) < 1)).toHaveLength(1)
})
test('drill heats while idle, quadratically with power, and unlocks after cooling', () => {
  const w = practice('cradle'),
    t = w.tanks[0]
  expect(drillContact(w, t)).toBe(false)
  repeat(240, () => drill(w, t, 0.5))
  expect(t.drillHeat).toBeCloseTo(25)
  repeat(180, () => drill(w, t, 1))
  expect(t.drillLocked).toBe(true)
  repeat(220, () => drill(w, t, 0))
  expect(t.drillLocked).toBe(false)
  expect(t.drillHeat).toBeLessThan(35)
})
test('meteor center, wave, seam and occupied location after reload', () => {
  const w = practice('belt')
  const m = w.living!.meteors[0],
    t = w.tanks[0]
  m.x = t.x = 1598
  m.chunks = [{ x: 1598, y: t.y }]
  const pilot = { x: 83, y: t.y, collisionRadius: 17, hp: 100, vx: 0, vy: 0 }
  w.ticks = m.at - 1
  stepLiving(w, [pilot])
  expect(t.hp).toBe(100)
  const saved = structuredClone(w)
  saved.ticks++
  stepLiving(saved, [pilot])
  expect(saved.tanks[0].hp).toBe(60)
  expect(saved.tanks[0].vx).toBeGreaterThan(0)
  expect(pilot.hp).toBe(100)
  expect(pilot.vx).toBeGreaterThan(0)
  expect(count(saved)).toBe(count(w))
  stepLiving(saved, [pilot])
  expect(saved.tanks[0].hp).toBe(60)
  expect(saved.living!.meteors).toHaveLength(0)
})
test('a short-range meteor sensor includes the hull at the edge of the shock wave', () => {
  const w = practice('belt')
  const t = w.tanks[0]
  t.l.b.s.kit = { ...standard(), ring: 64, radius: 16 }
  t.l.b.s.wires = [117, 118, 119, 120, 121]
  const m = w.living!.meteors[0]
  Object.assign(m, { x: t.x + m.outer + 15, y: t.y })
  expect(observe(w, t, 1, false)[117]).toBe(1)
  m.x += 2
  expect(observe(w, t, 1, false)[117]).toBe(0)
})
test('cradle impact is harmless and defers ore when occupied by a pilot', () => {
  const w = practice('cradle'),
    t = w.tanks[0],
    m = w.living!.meteors[0]
  t.y = m.y + 38
  const pilot = { x: m.x, y: m.y, hp: 100, vx: 0, vy: 0 }
  const before = count(w)
  w.ticks = m.at
  stepLiving(w, [pilot])
  expect([t.hp, t.vx, t.vy, pilot.hp, pilot.vx, pilot.vy, count(w)]).toEqual([
    100,
    0,
    0,
    100,
    0,
    0,
    before,
  ])
})
test('Mi-Go controllers hold decisions for six ticks and resume in sync from a mid-action save', () => {
  const w = practice()
  advance(w, 2)
  const [turret, hunter] = w.living!.mobs
  expect(turret.motor?.tick).toBe(1)
  expect(hunter.motor?.tick).toBe(1)
  const saved = structuredClone(w)
  advance(w, 4)
  expect(turret.motor?.tick).toBe(1)
  advance(w, 1)
  expect(turret.motor?.tick).toBe(7)
  advance(w, 180)
  advance(saved, 185)
  expect(w.shots.some((s) => s.migo)).toBe(true)
  expect(saved.living).toEqual(w.living)
  expect(saved.shots).toEqual(w.shots)
  expect(saved.livingEvents).toEqual(w.livingEvents)
  saved.tanks = []
  idleLiving(saved, 300)
  expect(saved.living!.mobs.every((m) => !m.motor)).toBe(true)
})
test('turret tracks moving targets, respects occlusion, and loses range with its sense limb', () => {
  function aim(vy: number, blocked = false, sever = false) {
    const w = practice()
    const turret = w.living!.mobs[0]
    Object.assign(w.tanks[0], { x: turret.x + 185, y: turret.y, vy })
    if (blocked) w.walls = [tileAt(w, { x: turret.x + 90, y: turret.y })]
    if (sever) damageMigo(w, { k: 0, mob: turret, limb: turret.limbs[1] }, 21)
    advance(w, 1)
    return turret.motor!
  }
  expect(aim(-120).turn).toBeLessThan(-0.1)
  expect(aim(120).turn).toBeGreaterThan(0.1)
  expect(aim(0).act).toBe(true)
  expect(aim(0, true).act).toBe(false)
  expect(aim(0, false, true).act).toBe(false)
})
test('hunter leaves patrol for a visible target and respects the territory of its nest', () => {
  const w = practice()
  const hunter = w.living!.mobs[1],
    nest = w.living!.nests[0]
  Object.assign(w.tanks[0], { x: hunter.x + 195, y: hunter.y })
  advance(w, 20)
  expect(hunter.motor!.x).toBeGreaterThan(0.6)
  expect(hunter.motor!.act).toBe(true)
  expect(hunter.x).toBeGreaterThan(nest.x + 76)
  advance(w, 120)
  expect(Math.hypot(hunter.x - nest.x, hunter.y - nest.y)).toBeLessThanOrEqual(100)
  expect(w.livingEvents.some((e) => e.type === 'migo-fire' && e.mob === hunter.id)).toBe(true)
})
test('a destroyed gun tentacle stops charging, grows back, and fires from its living tip', () => {
  const w = practice()
  const mob = w.living!.mobs[0],
    limb = mob.limbs[0]
  const ray = migoHit(w, { x: limb.x + 19, y: limb.y }, -80, 0)
  expect(ray?.limb).toBe(limb)
  // The pretrained turret first turns towards the target, then decides to charge.
  for (let i = 0; i < 110 && !limb.charge; i++) advance(w, 1)
  expect(limb.charge).toBeGreaterThan(0)
  damageMigo(w, ray!, 50)
  advance(w, 120)
  expect(limb.charge).toBe(0)
  expect(limb.growth).toBeCloseTo(1 / 6)
  expect(w.livingEvents.some((e) => e.type === 'migo-fire' && e.mob === mob.id)).toBe(false)
  expect(spores(w)).toHaveLength(0)
  advance(w, 600)
  expect(limb.hp).toBe(limb.maxHp)
  for (
    let i = 0;
    i < 500 && !w.livingEvents.some((e) => e.type === 'migo-fire' && e.mob === mob.id);
    i++
  )
    advance(w, 1)
  const event = w.livingEvents.find((e) => e.type === 'migo-fire' && e.mob === mob.id)!
  const shot = w.shots.find((x) => x.id === event.shot)!
  expect([shot.x0, shot.y0]).toEqual([event.x, event.y])
  damageMigo(w, { k: 0, mob, limb }, 20)
  expect(w.shots).toContain(shot)
})
test('debris, repairer interception and a new life preserve one drop per death across save and idle', () => {
  const w = practice()
  const mob = w.living!.mobs[0]
  const die = () => damageMigo(w, { k: 0, mob }, 1000)
  expect(die()).toBe(mob.maxHp)
  expect(die()).toBe(0)
  const initial = spores(w)
  expect(initial.length).toBeGreaterThan(0)
  expect(initial.length).toBeLessThanOrEqual(3)
  advance(w, 600)
  const repairer = w.living!.mobs.find((m) => m.kind === 'repairer')!
  expect(repairer.x).toBeLessThan(w.living!.nests[0].x)
  expect(repairer.target).toBe(mob.id)
  damageMigo(w, { k: 0, mob: repairer }, 100)
  advance(w, 300)
  expect(mob.hp).toBe(0)
  expect(mob.limbs.every((l) => l.hp === 0)).toBe(true)
  advance(w, 425)
  expect(w.living!.mobs.find((m) => m.kind === 'repairer')!.work).toBeGreaterThan(0)
  const saved = structuredClone(w)
  advance(w, 245)
  expect(w.living!.mobs.find((m) => m.id === mob.id)!.life).toBe(2)
  expect(w.living!.mobs.some((m) => m.kind === 'repairer')).toBe(false)
  saved.tanks = []
  idleLiving(saved, 8 * 3600)
  const live = saved.living!.mobs.find((m) => m.id === mob.id)!
  expect(live.life).toBe(2)
  expect(live.hp).toBe(live.maxHp)
  expect(saved.living!.mobs).toHaveLength(2)
  expect(spores(saved)).toEqual(spores(w))
  damageMigo(saved, { k: 0, mob: live }, 100)
  expect(spores(saved).length).toBeGreaterThan(spores(w).length)
})
test('shots from either side cannot mine the covering vein, even when aimed through a core', () => {
  const w = practice(),
    mob = w.living!.mobs[0]
  const p = { x: mob.x, y: mob.y + 55 }
  w.ores.push({ id: w.obj++, chunks: [p] })
  for (const migo of [false, true]) {
    const source = { x: mob.x, y: mob.y + 95 }
    w.shots.push({
      migo,
      ...source,
      x0: source.x,
      y0: source.y,
      vx: 0,
      vy: -6000,
      id: w.obj++,
      species: -1,
      owner: -1,
      bolt: false,
      ambient: false,
      left: 1,
      ended: false,
    })
    objects(w, rates(w))
    expect(w.shots.length).toBe(0)
    expect(mob.hp).toBe(mob.maxHp)
    expect(w.ores.at(-1)!.chunks).toEqual([p])
  }
})
test('generating a map keeps the chosen lesson symmetry settings on a separate copy', () => {
  const s = session()
  const d = s.runs[0].groups[0].demo
  d.options = { mirror: false, rotate: true }
  command(s, { op: 'generate', index: 0, side: 1600, recipe: recipe(83) })
  const next = s.runs[s.active].groups[0].demo
  expect(next.options).toEqual(d.options)
  expect(next.options).not.toBe(d.options)
})
test('spore chase is isolated, safe and resets after delivery', () => {
  const s = session()
  command(s, { op: 'livingLab', worldId: 'frontier', chase: true, index: 0 })
  const lab = s.runs[s.active]
  const starts = structuredClone(spores(lab))
  expect(starts).toHaveLength(3)
  expect(lab.living!.nests).toHaveLength(0)
  const t = lab.tanks[0]
  t.x = starts[0].x
  t.y = starts[0].y
  physics(lab)
  expect(t.spores).toBe(1)
  Object.assign(t, lab.home)
  physics(lab)
  expect(lab.deliveredSpores).toBe(1)
  expect(lab.sporeDeposits).toBeUndefined()
  lab.ticks = lab.living!.nextRain
  stepLiving(lab)
  expect(lab.living!.meteors).toHaveLength(0)
  command(s, { op: 'restart' })
  expect(spores(s.runs[s.active])).toEqual(starts)
  expect(s.runs[0].deliveredSpores ?? 0).toBe(0)
})
test.each(['cradle', 'belt', 'frontier'] as const)(
  'isolated %s practice starts paused and restarts the same encounter',
  (worldId) => {
    const s = session()
    const source = s.runs[0],
      initial = source.groups[0].b
    command(s, { op: 'livingLab', worldId, index: 0 })
    const lab = s.runs[1]
    expect(s.paused).toBe(true)
    expect(lab.groups[0].b).not.toBe(initial)
    expect(lab.groups[0].b.p).toEqual(initial.p)
    expect(lab.tanks).toHaveLength(1)
    expect(lab.deposits).toBeUndefined()
    expect(lab.living!.mobs.length).toBe(worldId === 'frontier' ? 2 : 0)
    const layout = structuredClone(lab.living!)
    repeat(180, () => physics(lab))
    if (worldId === 'belt')
      expect(lab.livingEvents.find((e) => e.type === 'meteor-hit')?.damage).toBe(40)
    command(s, { op: 'restart' })
    expect(s.runs[s.active].living).toEqual(layout)
    expect(s.runs[0]).toBe(source)
    expect(source.ticks).toBe(0)
  },
)
