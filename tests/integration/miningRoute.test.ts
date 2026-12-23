import { expect, test } from 'vitest'
import { arrange, describeLayout } from '../../src/assistant/lessonMap'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { drill } from '../../src/engine/living'
import { mote, move, objects } from '../../src/engine/physics'
import { observe, steering } from '../../src/engine/senses'
import { rates, world } from '../../src/engine/state'

const ids = ['mentorMaps', 'drill', 'receptor']
const route = { returnHome: true, followMarker: true }
function lab() {
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  spec.inputs.push('marker')
  spec.wires = [55, 60, 63, 67, 68, 87, 89, 90, 95, 96]
  return world(1, 'lesson', 'miner', [create(spec, { seed: 1 })])
}

test('a miner follows the mark while gathering and earns return progress only when full', () => {
  const w = lab()
  arrange(w, undefined, ids, 60, false, 'mining', route)
  const t = w.tanks[0]
  const p = rates(w)
  expect(w.home!.x).toBeLessThan(t.x)
  expect(w.marker.active).toBe(true)
  const v = observe(w, t, 1, false)
  expect([v[87], v[89], v[95]]).toEqual([1, 1, -1])
  t.vx = 100
  t.material = 11
  steering(w, t, p)
  expect(t.score).toBeGreaterThan(0)
  t.score = 0
  t.vx = -100
  move(w, p)
  expect(t.score).toBe(0)
  t.material = 12
  steering(w, t, p)
  expect(t.score).toBe(0)
  expect(observe(w, t, 1, false)[87]).toBe(1)
  move(w, p)
  expect(t.score).toBeGreaterThan(0)
})

test('a point sensor aimed at the marker cannot reward going back to ore with a full bag', () => {
  const w = lab()
  w.groups[0].b.s.kit!.source = 'marker'
  arrange(w, undefined, ids, 60, false, 'mining', route)
  const t = w.tanks[0]
  t.vx = 100
  t.material = 12
  expect(observe(w, t, 1, false)[95]).toBe(1)
  move(w, rates(w))
  expect(t.score).toBeLessThan(0)
})

test('a partial delivery still unloads but earns nothing in the full-bag lesson', () => {
  const w = lab()
  arrange(w, undefined, ids, 60, false, 'mining', { returnHome: true })
  const t = w.tanks[0]
  const p = rates(w)
  expect(w.marker.active).toBe(false)
  Object.assign(t, w.home)
  t.material = 11
  objects(w, p)
  expect(t.material).toBe(0)
  expect(t.score).toBe(0)
  t.material = 12
  objects(w, p)
  expect(t.material).toBe(0)
  expect(t.score).toBeGreaterThan(0)
  expect(w.delivered).toBe(23)
})

test('a marker can stand alone, needs research and grants no right to move the base', () => {
  const w = lab()
  expect(() => arrange(w, undefined, ['mentorMaps', 'drill'], 60, false, 'mining', route)).toThrow(
    /Рецептор/,
  )
  expect(() => arrange(w, [{ kind: 'home', x: 10, y: 20 }], ids, 60, false, 'mining', route)).toThrow()
  arrange(w, undefined, ids, 60, false, 'mining', { followMarker: true })
  expect(w.marker.active).toBe(true)
  expect(w.home).toBeNull()
  const custom = [...ids, 'mentorStarts', 'density', 'mentorResources']
  const layout = [
    { kind: 'home', x: 80, y: 0 },
    { kind: 'ore', x: 160, y: 30 },
  ] as const
  arrange(w, [...layout], custom, 60, false, 'mining', route)
  expect(w.home).toEqual({ x: 880, y: 800 })
  expect(w.marker).toMatchObject({ active: true, x: 960, y: 830 })
  expect(describeLayout([...layout], 'mining', route)).toContain('относительно базы')
  expect(() =>
    arrange(w, [layout[0], { kind: 'ore', x: 80, y: 0 }], custom, 60, false, 'mining', route),
  ).toThrow(/базу и руду/)
})

test('course milestones count autonomous work only, leaving normal lab delivery unchanged', () => {
  for (const teaching of [false, true]) {
    const w = lab()
    arrange(w, undefined, ids, 60, false, 'mining', route)
    const t = w.tanks[0]
    if (teaching) w.teacher = t.id
    const progress = { picked: 0, delivered: 0, cuts: 0 }
    Object.assign(w, { course: progress })
    t.x = 775
    for (let i = 0; i < 36; i++) drill(w, t, 1)
    w.loot = []
    mote(w, t)
    objects(w, rates(w))
    Object.assign(t, w.home)
    objects(w, rates(w))
    expect(progress.delivered).toBe(0)
    t.material = 12
    objects(w, rates(w))
    expect(progress).toEqual(
      teaching ? { picked: 0, delivered: 0, cuts: 0 } : { picked: 1, delivered: 12, cuts: 1 },
    )
  }
  const w = lab()
  arrange(w, [{ kind: 'home', x: 0, y: 0 }], ['mentorMaps', 'mentorStarts'], 60, false, 'delivery')
  const t = w.tanks[0]
  Object.assign(t, w.home)
  t.material = 1
  w.groups[0].overrides.delivery = 2
  objects(w, rates(w))
  expect(t.score).toBe(2)
})
