import { test, expect, vi } from 'vitest'
import { newArena, join, deploy, step, recover, frame, recall } from '../../src/beta/arena'
import { control, advance, resolveImpacts, release, position } from '../../src/beta/operator'
import { repairQuote, operatorPrice } from '../../src/beta/economy'
import { objects, mote } from '../../src/engine/physics'
import { rates } from '../../src/engine/state'
import { stats } from '../../src/engine/design'
import { starter } from '../../src/beta/policy'
function setup() {
  const a = newArena(),
    p = join(a, 'p', 'P'),
    w = a.w
  deploy(a, p, 0, 1)
  p.tech = ['operator']
  const t = w.tanks[0]
  const b = a.map.bases[0]
  Object.assign(t, { x: b.x + 180, y: b.y, vx: 0, vy: 0 })
  w.walls = []
  w.ores = []
  w.loot = []
  const launch = (price = 0) =>
    control(a, p, 'one', { op: 'operator', action: 'launch', x: 0, y: 0, pay: price > 0, price })
  function drive() {
    launch()
    for (let i = 0; i < 180; i++) advance(a, p)
    const d = advance(a, p)!
    Object.assign(d, { x: b.x + 140, y: b.y })
    return d
  }
  return { a, p, w, t, b, launch, drive }
}
test('real starter, light, heavy and caps', () => {
  const s = structuredClone(starter.spec)
  expect(repairQuote(stats(s))).toMatchObject({ price: 3, seconds: 45 })
  const light = structuredClone(s)
  Object.assign(light.kit!, { radius: 12, hull: 6 })
  expect(repairQuote(stats(light))).toMatchObject({ price: 2, seconds: 40 })
  expect(repairQuote({ mass: 37.6, energy: 21.7, load: 5060 })).toMatchObject({
    price: 10,
    seconds: 80,
  })
  expect(repairQuote({ mass: 200, energy: 200, load: 50000 })).toMatchObject({
    price: 25,
    seconds: 120,
  })
  expect(operatorPrice(['drive1', 'optics1', 'optics2', 'drive2', 'marker', 'relay'])).toBe(15)
})
test('pressure, normal speed, safe base and collective limit', () => {
  const { drive, w, t, a, p, b } = setup(),
    op = drive()
  const hit = (speed: number) => {
    w.ticks++
    op.contacts.set(t, speed)
    resolveImpacts(a)
  }
  for (let i = 0; i < 41; i++) hit(79)
  expect(t.hp).toBe(100)
  hit(0)
  expect([t.hp, position(p)?.hp]).toEqual([80, 80])
  for (let i = 0; i < 59; i++) hit(130)
  expect(t.hp).toBe(80)
  hit(0)
  expect(t.hp).toBe(60)
  w.ticks += 70
  t.x = b.x
  hit(150)
  expect([t.hp, position(p)?.hp]).toEqual([60, 60])
  t.x = b.x + 180
  hit(80)
  expect(t.hp).toBe(40)
})
test('ram kills before pickup, preserves cargo and charges once for fast repair', () => {
  const { drive, t, w, a, p } = setup(),
    op = drive()
  t.hp = 20
  t.material = 2.375
  op.vx = 140
  mote(w, t)
  step(a)
  expect(w.tanks).toHaveLength(0)
  expect(w.loot.reduce((sum, m) => sum + (m.amount ?? 1), 0)).toBe(3.375)
  expect(p.bank).toBe(0)
  const r = frame(a).players[0].recoveries[0]
  expect(r.left).toBe(45)
  expect(() => recover(a, p, r.token, r.price)).toThrow()
  p.bank = 6
  expect(() => recover(a, p, r.token, 1)).toThrow()
  recover(a, p, r.token, 3)
  expect(() => recover(a, p, r.token, 3)).toThrow()
  expect(p.bank).toBe(3)
  expect(w.tanks).toHaveLength(1)
  const born = w.tanks[0]
  Object.assign(born, { x: t.x, y: t.y })
  objects(w, rates(w))
  expect(born.material).toBe(3.375)
  expect(w.loot).toHaveLength(0)
})
test('timer persists through snapshot, free at zero, no renewal after expiry', () => {
  const { a, t } = setup()
  t.hp = 0
  step(a)
  const copy = structuredClone(a),
    p = copy.players[0]
  copy.w.time = p.slots[0].repair!.due - 0.01
  step(copy)
  expect(copy.w.tanks).toHaveLength(0)
  step(copy)
  expect(copy.w.tanks).toHaveLength(1)
  expect(p.bank).toBe(0)
  copy.w.tanks[0].hp = 0
  step(copy)
  p.slots[0].until = copy.w.time
  step(copy)
  expect(p.slots).toHaveLength(0)
  expect(p.locks ?? []).toHaveLength(0)
})
test('recall cannot clear repair locks or free operator timer', () => {
  const { a, p, t, launch } = setup()
  launch()
  release(p)
  t.hp = 0
  step(a)
  recall(a, p)
  const map = newArena()
  map.players.push(p)
  expect(() => deploy(map, p, 0, 3)).toThrow()
  deploy(map, p, 0, 2)
  expect(() => control(map, p, 'two', { op: 'operator', action: 'launch', x: 0, y: 0 })).toThrow()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(p.freeAt! + 1)
  try {
    deploy(map, p, 0, 1)
    control(map, p, 'two', { op: 'operator', action: 'launch', x: 0, y: 0 })
  } finally {
    clock.mockRestore()
  }
  expect(p.bank).toBe(0)
})
test('operator death respects reserve, mandatory downtime and explicit consent', () => {
  const { a, p, w, drive, t, launch } = setup(),
    op = drive()
  p.bank = 34
  t.x += 200
  for (let i = 0; i < 5; i++) {
    w.ticks += 60
    op.contacts.set(t, 100)
    resolveImpacts(a)
  }
  expect(p.bank).toBe(30)
  expect(() => launch(5)).toThrow()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(p.pilotReadyAt! + 1)
  try {
    expect(() => launch()).toThrow()
    expect(() => launch(4)).toThrow()
    launch(5)
    launch(5)
    expect(p.bank).toBe(25)
  } finally {
    clock.mockRestore()
  }
})

test('short gaps carry pressure, longer gaps break contact and group damage is capped', () => {
  const { drive, w, t, a, p } = setup(),
    op = drive()
  const hit = () => {
    op.contacts.set(t, 1)
    resolveImpacts(a)
  }
  hit()
  w.ticks += 14
  hit()
  for (let i = 0; i < 3; i++) {
    w.ticks += 13
    hit()
  }
  expect(t.hp).toBe(100)
  w.ticks += 2
  hit()
  expect(t.hp).toBe(80)
  const other = { ...t, hp: 100 }
  op.contacts.set(other, 120)
  resolveImpacts(a)
  expect(other.hp).toBe(80)
  expect(position(p)?.hp).toBe(80)
})
test('dropped fractions cannot heal more than their value', () => {
  const { w, t } = setup()
  t.hp = 85
  mote(w, t, false, false, 0, 0, undefined, 0.25)
  objects(w, rates(w))
  expect(t.hp).toBe(88.75)
  expect(t.material).toBe(0)
})
