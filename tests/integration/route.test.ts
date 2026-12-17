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
test('old saves keep route shaping off', () => {
  const s = session(),
    sheet = s.runs[0].sheet
  sheet.rewards = sheet.rewards.filter(
    (r) => !['pointMin', 'pointProgress', 'searchMax'].includes(r.key),
  )
  expect(rates(restore(s).runs[0]).pointProgress).toBe(0)
})
