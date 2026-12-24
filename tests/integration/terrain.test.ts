import { test, expect } from 'vitest'
import { newArena } from '../../src/beta/arena'
import { limits, starter, unpack } from '../../src/beta/policy'
import { geometry } from '../../src/engine/geometry'
import { replenish } from '../../src/engine/terrain'
import { recipe, generate } from '../../src/engine/maps'
import { world } from '../../src/engine/state'

test('starter needs no research, and distance remains available to the player', () => {
  const b = unpack(structuredClone(starter), [])
  expect(b.s.kit?.ring).toBe(64)
  expect(b.s.wires).toEqual([55, 63, 67, 68, 95, 96])
  expect(limits([]).wires).toEqual([55, 63, 66, 67, 68, 95, 96, 147])
  expect(b.s.outputs).toEqual(['fx', 'fy'])
  expect(b.s.hidden).toEqual([5])
})
test('resources grow on schedule, with no free ring at any base', () => {
  const { w, map } = newArena()
  const t = w.terrain!,
    { dist } = geometry(w.side)
  const near = () => map.bases.map((b) => w.loot.filter((q) => dist(q, b) <= 230).length)
  expect(near()).toEqual([1, 1, 1, 1])
  const original = w.ores.flatMap((v) => v.chunks).length
  for (const tick of [900, 1799, 1800, 3600]) {
    w.ticks = tick
    replenish(w, t)
    expect(near()).toEqual(Array(4).fill(tick < 1800 ? 1 : 2))
  }
  expect(w.ores.flatMap((v) => v.chunks).length).toBeGreaterThan(original)
  expect(t.revision).toBeGreaterThan(0)
})
test('legacy recipes remain usable and a dry lab stays dry', () => {
  const w = world(1, 'material', 'lab', [], 1600)
  generate(w, { ...recipe(5), resources: 0, density: 0 })
  expect(w.terrain?.sources).toEqual([])
  expect(w.walls.length + w.loot.length).toBe(0)
  const old = world(1, 'material', 'lab', [], 1600)
  generate(old, { ...recipe(5), version: 1, types: [0, 1, 2, 3, 4] })
  expect(old.terrain).toBeUndefined()
  expect(old.loot.length).toBeGreaterThan(0)
})

import { command, session } from '../../src/protocol/session'

import { advanceDrill } from '../../src/engine/loop'
test('quick and regular delivery lessons expose material to the starter ring', () => {
  for (const flash of [true, false]) {
    const s = session()
    s.runs = [world(821, 'material', 'lab', [unpack(structuredClone(starter), [])])]
    command(s, { op: 'drill', index: 0, loaded: false, distance: 120, auto: true, flash })
    const w = s.runs[1]
    for (let i = 0; i < 20; i++) {
      advanceDrill(w, true)
      const distance = geometry(w.side).dist(w.loot[0], w.tanks[0])
      expect(distance).toBeLessThan(64)
      expect(distance).toBeGreaterThan(22)
    }
  }
})
