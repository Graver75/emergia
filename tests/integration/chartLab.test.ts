import { expect, test } from 'vitest'
import type { Chart } from '../../src/engine/chart'
import { type Point, world, rates, spawn } from '../../src/engine/state'
import { move } from '../../src/engine/physics'
import { contact, ray, visible } from '../../src/engine/walls'
import { observe } from '../../src/engine/senses'
import { standard } from '../../src/engine/design'
import { fogCell } from '../../src/beta/visibility'
import { kill, physics, tick } from '../../src/engine/loop'
import { drill } from '../../src/engine/living'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { recordedStart } from '../../src/analysis/telemetry'
import { checkpoint, importFile, restore, verify } from '../../src/storage/codec'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'

// Two disconnected islands of reconnaissance. The production circle overlaps the dark area.
function known({ x, y }: Point) {
  return (x >= 64 && y >= 64 && x < 384 && y < 384) || (x >= 656 && y >= 656 && x < 832 && y < 832)
}
function chart(live = true): Chart {
  const side = 1024,
    n = side / fogCell
  const bits = new Uint8Array((n * n) / 8)
  for (let i = 0; i < n * n; i++)
    if (known({ x: (i % n) * fogCell, y: Math.floor(i / n) * fogCell })) bits[i >> 3] |= 1 << (i & 7)
  return {
    id: 'test-belt',
    name: 'Берилл',
    worldId: 'belt',
    side,
    live,
    home: { x: 192, y: 192 },
    mask: btoa(String.fromCharCode(...bits)),
    walls: [3 * 32 + 4, 22 * 32 + 23],
    ores: [{ id: 148, chunks: [{ x: 800, y: 800 }] }],
    regions: [
      { kind: 4, x: 672, y: 672, r: 172 },
      { kind: 0, x: 160, y: 200, r: 96 },
    ],
    sources: [
      { origin: 'oasis', x: 672, y: 672, r: 136, period: 19, next: 5, local: false, capacity: 4 },
    ],
    loot: live ? [{ x: 144, y: 320, ambient: true, amount: 0.35 }] : [],
  }
}
function copy(map = chart()) {
  const s = session()
  s.runs[0] = world(411, 'original', 'Исходный', [create(structuredClone(starter.spec), { seed: 139 })])
  s.paused = false
  const initial = structuredClone(s.runs[0])
  command(s, { op: 'chartLab', chart: map, index: 0 })
  const w = s.runs[s.active]
  expect(s.active).toBe(1)
  expect(s.paused).toBe(true)
  expect(s.runs[0]).toEqual(initial)
  expect(w.groups[0].b).not.toBe(initial.groups[0].b)
  expect(w.groups[0].b.p).toEqual(initial.groups[0].b.p)
  expect(w.groups[0].b.p).not.toBe(s.runs[0].groups[0].b.p)
  expect(w.tanks).toHaveLength(1)
  expect(w.worldId).toBe(map.worldId)
  expect(w.home).toEqual(map.home)
  expect(w.tanks[0]).toMatchObject({ x: 240, y: 192, vx: 50, vy: 0 })
  expect(w.terrain?.sources).toEqual(map.sources)
  expect(w.terrain?.regions).toEqual(map.regions)
  expect(w.ores).toEqual(map.ores)
  expect(w.walls).toEqual(map.walls)
  return { s, w }
}

test('live survey preserves the actual material and the initial offset, period and capacity of an oasis', () => {
  const { w } = copy()
  expect(w.loot).toHaveLength(1)
  expect(w.loot[0]).toMatchObject(chart().loot[0])
  w.mode = 'frozen'
  for (let i = 1; i <= 88; i++) {
    tick(w)
    const produced = Math.max(0, Math.floor((i - 5) / 19) + 1)
    expect(w.terrain!.sources[0].next).toBe(5 + 19 * produced)
    expect(w.loot.length).toBe(1 + Math.min(produced, 4))
    expect(w.loot.every(known)).toBe(true)
  }
  expect(w.loot.slice(1).every((p) => p.x >= 656 && p.y >= 656)).toBe(true)
})

test('dormant survey rebuilds known sources, restart restores the original terrain and respawn uses the home ring', () => {
  const { s, w } = copy(chart(false))
  const stock = structuredClone(w.loot)
  expect(stock).toHaveLength(4)
  expect(stock.every(known)).toBe(true)
  Object.assign(w.tanks[0], { x: 800, y: 780 })
  for (let i = 0; i < 36; i++) drill(w, w.tanks[0], 1)
  expect(w.ores).toHaveLength(0)
  expect(w.loot.length).toBeGreaterThan(4)
  w.loot.length = w.walls.length = 0
  const originalId = w.tanks[0].id
  kill(w, w.tanks[0])
  for (let i = 0; i < 190 && !w.tanks.length; i++) physics(w)
  expect(w.tanks[0]).toMatchObject({ x: 240, y: 192, vx: 50, vy: 0 })
  expect(w.tanks[0].id).not.toBe(originalId)
  expect(w.loot).toHaveLength(4)
  expect(w.loot.every(known)).toBe(true)
  command(s, { op: 'restart' })
  const fresh = s.runs[s.active]
  expect(s.paused).toBe(true)
  expect(fresh.ticks).toBe(0)
  expect(fresh.tanks[0]).toMatchObject({ x: 240, y: 192, vx: 50, vy: 0 })
  expect(fresh.loot).toEqual(stock)
  expect(fresh.walls).toEqual(chart().walls)
  expect(fresh.ores).toEqual(chart().ores)
  expect(fresh.terrain!.sources).toEqual(chart().sources)
  expect(fresh.terrain!.revealed).toEqual(w.terrain!.revealed)
})

test('a recorded release direction survives restart even in the first laboratory group', () => {
  const { s, w } = copy()
  w.chart!.launchAngles = [Math.PI / 2]
  command(s, { op: 'restart' })
  expect(s.runs[s.active].tanks[0]).toMatchObject({ x: 192, y: 240, vy: 50 })
})

test('the edge of a survey blocks motion, placement and lidar even on a map without rocks', () => {
  const { w, s } = copy({ ...chart(), walls: [] })
  const t = w.tanks[0]
  const r = t.l.b.s.kit?.radius ?? 16
  expect(ray(w, t, 1, 0, 256)).toBe(384 - t.x)
  expect(visible(w, t, { x: 700, y: 700 })).toBe(false)
  expect(contact(w, { x: 384 - r + 1, y: 200 }, r)?.depth).toBe(1)
  w.groups[0].cap = 3
  expect(spawn(w, 0, { x: 648, y: 736 })).toBeUndefined()
  expect(spawn(w, 0, { x: 710, y: 720 })).toBeDefined()
  command(s, { op: 'operator', action: 'place', x: 512, y: 512 })
  expect(w.operator).toBeNull()
  t.action[0] = 1
  const p = rates(w)
  for (let i = 0; i < 240; i++) move(w, p)
  expect(t.x).toBeCloseTo(384 - r)
  expect(t.vx).toBeCloseTo(0)
  t.action[1] = 0.6
  for (let i = 0; i < 32; i++) move(w, p)
  expect(t.y).toBeGreaterThan(192)
  expect(t.x).toBeCloseTo(384 - r)
  t.angle = 0
  t.l.b.s.wires.push(97, 105, 106)
  const signals = observe(w, t, 1, false)
  expect(signals[97]).toBeCloseTo(1 - r / (t.l.b.s.kit?.lidar ?? 256))
  expect(signals[105]).toBe(1)
  expect(w.walls).toEqual([])
})

test('a seam stays traversable only where both sides are known, even under boost', () => {
  const map = chart()
  const n = map.side / fogCell
  const bits = new Uint8Array((n * n) / 8).fill(255)
  // A single unknown column at the seam in the bottom half.
  for (let y = n / 2; y < n; y++) bits[(y * n) >> 3] &= ~1
  const { w } = copy({ ...map, mask: btoa(String.fromCharCode(...bits)) })
  const t = w.tanks[0]
  t.l.b.s.kit = { ...standard(), radius: 4, thrust: 450 }
  const p = rates(w)
  Object.assign(t, { x: 1019, y: 320, vx: 900, boostTicks: 330 })
  move(w, p)
  expect(t.x).toBeLessThan(16)
  Object.assign(t, { x: 1019, y: 700, vx: 900, boostTicks: 330 })
  move(w, p)
  expect(t.x).toBeCloseTo(1020)
  expect(t.vx).toBeCloseTo(0)
  expect(ray(w, t, 1, 0, 100)).toBeCloseTo(4)
  expect(ray(w, { x: 110, y: 108 }, 1, 0, 128)).toBe(18)
})

test('a swarm pushing into the dark stays on the survey, while a regular map remains open', () => {
  const map = chart()
  map.loot.push({ x: 382, y: 145, ambient: true })
  const { w } = copy(map)
  expect(w.loot.at(-1)).toMatchObject(map.loot[1])
  w.groups[0].cap = 6
  for (let i = 1; i < 6; i++) expect(spawn(w, 0)).toBeDefined()
  const p = rates(w)
  for (let i = 0; i < 600; i++) {
    for (const t of w.tanks) {
      t.action[0] = 0.6
      t.action[1] = 0.8
    }
    move(w, p)
    if (w.tanks.some(t => !known(t))) throw Error('Unit entered the dark at tick ' + i)
  }
  expect(w.tanks).toHaveLength(6)
  expect(w.tanks.every(t => t.x < 384 && t.y < 384)).toBe(true)
  const plain = { side: w.side, walls: w.walls }
  expect(visible(plain, { x: 350, y: 350 }, { x: 550, y: 350 })).toBe(true)
  expect(contact(plain, { x: 420, y: 350 }, 16)).toBeUndefined()
})

test('legacy units in the dark return near home with the same identity, brain and cargo', () => {
  const { s, w } = copy()
  const t = w.tanks[0]
  Object.assign(t, { x: 550, y: 880, vx: 17, material: 3 })
  const id = t.id
  const weights = structuredClone(t.l.b.p)
  for (const saved of [restore(structuredClone(s)), importFile(checkpoint(s), session())]) {
    const run = saved.runs[saved.active]
    const unit = run.tanks[0]
    expect(unit).toMatchObject({ id, material: 3, vx: 0, vy: 0 })
    expect(known(unit)).toBe(true)
    expect(contact(run, unit, unit.l.b.s.kit?.radius ?? 16)).toBeUndefined()
    expect(unit.l.b.p).toEqual(weights)
    expect(known(t)).toBe(false)
  }
})

test('both browser storage and JSON checkpoints restore the exact mask, source clock and restart data', () => {
  const { s, w } = copy()
  for (let k = 0; k < 8; k++) tick(w)
  verify(s)
  for (const saved of [restore(structuredClone(s)), importFile(checkpoint(s), session())]) {
    const restored = saved.runs[saved.active]
    expect(restored.terrain!.revealed).toBeInstanceOf(Uint8Array)
    expect(restored.terrain!.revealed).toEqual(w.terrain!.revealed)
    expect(restored.terrain!.sources[0].next).toBe(24)
    expect(restored.chart).toEqual(chart())
    tick(restored)
    command(saved, { op: 'restart' })
    expect(saved.runs[saved.active].terrain!.sources).toEqual(chart().sources)
  }
})

test('diagnostic replay holds the original source timers, terrain and reports even after the map changes', () => {
  const { s, w } = copy()
  w.mode = 'frozen'
  const id = w.tanks[0].id
  w.reports = [{ from: 99, x: 187, y: 175, at: 0 }]
  command(s, { op: 'inspect', kind: 'tank', id })
  tick(w)
  const view = snapshot(s).inspect
  if (!view?.inputs || !view.decisionCopy) throw Error('missing decision')
  const run = view.decisionCopy.telemetry.run!
  const start = recordedStart(w, run, id, 0)!
  w.reports.length = 0
  w.loot[0].seenBy.push(99)
  w.ores[0].chunks[0].wear = 3
  w.terrain!.sources[0].next += 30
  w.walls.length = 0
  expect(start.reports).toEqual([{ from: 99, x: 187, y: 175, at: 0 }])
  expect(start.walls).toEqual(chart().walls)
  expect(start.loot[0].seenBy).not.toContain(99)
  expect(start.ores).toEqual(chart().ores)
  expect(start.terrain!.sources).toEqual(chart().sources)
  command(s, { op: 'inspect', id, kind: 'close' })
  expect(recordedStart(w, run, id, 0)).toBeUndefined()
})
