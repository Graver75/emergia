import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { rates } from '../../src/engine/state'
import { move, mote, objects } from '../../src/engine/physics'
import { steering } from '../../src/engine/senses'
import { deliveryPreset } from '../../src/engine/rules'
import { restore } from '../../src/storage/codec'
import type { Spec } from '../../src/brain/net'
import courier from '../../src/protocol/courier.json'

function setup() {
  const s = session()
  command(s, { op: 'release', spec: structuredClone(courier.spec) as Spec, overrides: deliveryPreset })
  command(s, { op: 'home', place: { x: 120, y: 200 } })
  command(s, { op: 'networks' })
  command(s, { op: 'restart' })
  const w = s.runs[0],
    t = w.tanks.find((t) => t.species === 3)!
  w.tanks = [t]
  w.loot = []
  Object.assign(t, { x: 1599, y: 200, vx: 100 })
  return { s, w, t, p: rates(w) }
}
test('route settings and home persist, cargo gates signed progress across seam', () => {
  const { w, t, p } = setup()
  expect(w.home).toEqual({ x: 120, y: 200 })
  move(w, p)
  expect(t.score).toBe(0)
  t.material = 1
  move(w, p)
  expect(t.score).toBeGreaterThan(0)
  const score = t.score
  t.vx = -100
  move(w, p)
  expect(t.score).toBeLessThan(score)
  t.l.b.s.kit!.source = 'marker'
  const before = t.score
  move(w, p)
  expect(t.score).toBe(before)
  t.vx = 0
  Object.assign(w.marker, { active: true, x: 200, y: 200 })
  move(w, p)
  w.marker.x = 100
  move(w, p)
  expect(t.score).toBe(before)
})
test('search stops at the configured load, deposit still requires actual arrival', () => {
  const { w, t, p } = setup()
  mote(w, { x: 50, y: 200 })
  steering(w, t, p)
  expect(t.score).toBeGreaterThan(0)
  const score = t.score
  t.material = 2
  steering(w, t, p)
  expect(t.score).toBe(score)
  objects(w, p)
  expect(w.delivered).toBe(0)
  t.x = 120
  objects(w, p)
  expect(w.delivered).toBe(2)
  expect(t.score).toBeCloseTo(score + 10)
  expect(t.material).toBe(0)
})
test('full bag costs once per accepted material contact, including mixed cargo', () => {
  const { w, t, p, s } = setup()
  t.material = 11
  t.spores = 1
  t.hp = 100
  mote(w, t)
  objects(w, p)
  expect(t.score).toBe(0)
  command(s, { op: 'rules', index: t.species, key: 'fullPickup', value: 0.75 })
  for (w.ticks = 1; w.ticks <= 60; w.ticks++) objects(w, p)
  expect(t.score).toBe(-0.75)
  t.x = 800
  objects(w, p)
  w.ticks++
  t.x = 1599
  objects(w, p)
  expect(t.score).toBe(-1.5)
  expect(w.groups[t.species].stats.fullPickup.at(-1)?.count).toBe(1)
})

test('declining pickup is free and healing at capacity does not earn pickup points', () => {
  const { w, t, p } = setup()
  t.material = 12
  t.hp = 85
  w.groups[t.species].overrides = { fullPickup: 1, healGain: 0, material: 2 }
  t.l.b.bin.push(12)
  t.recordedPickup = false
  mote(w, t)
  objects(w, p)
  expect(t.score).toBe(0)
  w.ticks += 2
  t.recordedPickup = true
  objects(w, p)
  expect(t.hp).toBe(100)
  expect(t.score).toBe(-1)
})

test('taking the last free space does not penalize contact with the leftover', () => {
  const { w, t, p } = setup()
  w.groups[t.species].overrides = { fullPickup: 1, material: 2 }
  t.hp = 100
  t.material = 11.5
  mote(w, t, false, false, 0, 0, undefined, 2)
  objects(w, p)
  w.ticks++
  objects(w, p)
  expect(t.material).toBe(12)
  expect(t.score).toBe(1)
})

test('full pickup penalty pauses only material shaping until cargo is unloaded', () => {
  const { w, t, p } = setup()
  const g = w.groups[t.species]
  g.overrides = { searchMax: 0, fullPickup: 1, aim: 2, aimAway: 2, approachMaterial: 1, cruise: 1 }
  t.material = 11
  t.spores = 1
  const hp = t.hp
  mote(w, { x: 40, y: 200 })
  steering(w, t, p)
  t.x = 2
  steering(w, t, p)
  t.vx = -100
  steering(w, t, p)
  expect(t.score).toBe(0)
  expect(t.hp).toBe(hp)
  expect(w.loot[0].seenBy).toContain(t.species)
  t.spores = 0
  steering(w, t, p)
  expect(t.score).toBeLessThan(0)
  expect(t.hp).toBeLessThan(hp)
  t.vx = 100
  const before = t.score
  g.overrides.searchMax = 4
  steering(w, t, p)
  expect(t.score).toBe(before)
  t.material = 3
  steering(w, t, p)
  expect(t.score).toBeGreaterThan(before)
})

test('world penalty respects per-species opt-out and prevents empty-field HP drain', () => {
  const { w, t, p } = setup()
  const g = w.groups[t.species]
  g.overrides = { searchMax: 0, cruise: 1 }
  p.fullPickup = 0.5
  t.material = 12
  const hp = t.hp
  steering(w, t, p)
  expect(t.hp).toBe(hp)
  g.overrides.fullPickup = 0
  steering(w, t, p)
  expect(t.hp).toBeLessThan(hp)
})

test('old saves keep route shaping off', () => {
  const s = session(),
    sheet = s.runs[0].sheet
  sheet.rewards = sheet.rewards.filter(
    (r) => !['pointMin', 'pointProgress', 'searchMax'].includes(r.key),
  )
  sheet.penalties = sheet.penalties.filter((r) => r.key !== 'fullPickup')
  expect(rates(restore(s).runs[0]).pointProgress).toBe(0)
  expect(rates(s.runs[0]).fullPickup).toBe(0)
})
