import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { geometry, sizes } from '../../src/engine/geometry'
import { Grid, sensingIndex } from '../../src/engine/spatial'
import { move, mote, objects } from '../../src/engine/physics'
import { observe, steering } from '../../src/engine/senses'
import { center } from '../../src/engine/ore'
import { tick } from '../../src/engine/loop'
import { rates } from '../../src/engine/state'
import { checkpoint, importFile, upgrade } from '../../src/storage/codec'
test('sizes are independent, survive restart and restore, and default for old saves', () => {
  const s = session()
  command(s, { op: 'env', add: 'empty', side: 4096 })
  command(s, { op: 'home', place: { x: 4000, y: 4200 } })
  command(s, { op: 'restart' })
  for (const w of s.runs) for (let i = 0; i < 30; i++) tick(w)
  const copy = importFile(checkpoint(s), session())
  expect(snapshot(copy).arena).toBe(4096)
  expect(copy.runs[1].home).toEqual({ x: 4000, y: 104 })
  command(copy, { op: 'env', key: copy.runs[0].id })
  expect(snapshot(copy).arena).toBe(1600)
  expect(() => command(copy, { op: 'env', add: 'empty', side: 0 })).toThrow()
  Reflect.deleteProperty(copy.runs[0], 'side')
  expect(upgrade(copy).runs[0].side).toBe(1600)
})
test.each(sizes)('seam wrapping, ore, pickup and delivery at %i', (side) => {
  const s = session()
  command(s, { op: 'env', add: 'arena', side })
  const w = s.runs[s.active],
    t = w.tanks[0],
    p = rates(w)
  expect(w.side).toBe(side)
  w.ores = []
  w.tanks = [t]
  w.loot = []
  Object.assign(t, { x: side - 1, y: 12, vx: 140 })
  move(w, p)
  expect(t.x).toBeLessThan(2)
  mote(w, { x: side - 2, y: 12 })
  w.home = { x: side - 10, y: 12 }
  objects(w, p)
  expect(w.delivered).toBe(1)
  expect(
    center(
      {
        id: 1,
        chunks: [
          { x: side - 1, y: 0 },
          { x: 1, y: 0 },
        ],
      },
      side,
    ).x,
  ).toBe(0)
})
test.each(sizes)('grid preserves order, ties and unique wrapped candidates at %i', (side) => {
  const items = Array.from({ length: 400 }, (_, i) => ({ x: (i * 751) % side, y: (i * 227) % side }))
  const grid = new Grid(items, side),
    { delta } = geometry(side)
  for (const p of [
    { x: 0, y: 0 },
    { x: side - 1, y: side - 1 },
    { x: 500, y: 2 },
  ])
    for (const r of [0, 64, 288, 1152, side]) {
      const inside = (q: typeof p) => Math.abs(delta(q.x - p.x)) <= r && Math.abs(delta(q.y - p.y)) <= r
      expect(grid.candidates(p, r).filter(inside)).toEqual(items.filter(inside))
    }
})
test('indexed and exhaustive observations and rewards match for mixed scenes', () => {
  const s = session()
  command(s, { op: 'env', add: 'arena', side: 4096 })
  const w = s.runs[s.active]
  for (let i = 0; i < 800; i++) mote(w, { x: (i * 131) % 4096, y: (i * 127) % 4096 })
  w.ores.push({
    id: 999,
    chunks: [
      { x: 4095, y: 2 },
      { x: 3, y: 4095 },
    ],
  })
  Object.assign(w.tanks[0], { x: 0, y: 0 })
  const copy = structuredClone(w),
    index = sensingIndex(copy, 0)
  expect(index).toBeDefined()
  for (let i = 0; i < w.tanks.length; i++) {
    const a = w.tanks[i],
      b = copy.tanks[i]
    expect(observe(w, a, 1)).toEqual(observe(copy, b, 1, true, index))
    steering(w, a, rates(w))
    steering(copy, b, rates(copy), index)
    expect(b.score).toBe(a.score)
    expect(b.near).toEqual(a.near)
  }
})

test('pickup grid preserves pull ties and rescans after movement across a seam', () => {
  const s = session()
  command(s, { op: 'env', add: 'arena', side: 4096 })
  const w = s.runs[s.active]
  w.ores = []
  w.loot = []
  w.tanks.forEach((t, i) => Object.assign(t, { x: 2000 + i * 50, y: 2000 }))
  Object.assign(w.tanks[0], { x: 4095, y: 80 })
  Object.assign(w.tanks[1], { x: 79, y: 80 })
  mote(w, { x: 39, y: 80 })
  mote(w, { x: 3876, y: 80 }, false, false, 13200, 0)
  for (let i = 0; i < 32; i++) mote(w, { x: 500, y: 500 })
  objects(w, { ...rates(w), matPull: 50 })
  expect(w.loot[0].vx).toBeGreaterThan(0)
  expect(w.tanks[0].material).toBe(1)
})
