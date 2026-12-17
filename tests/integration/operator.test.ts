import { test, expect, vi } from 'vitest'
import { newArena, join, deploy, recall, step, frame } from '../../src/beta/arena'
import { move, mote } from '../../src/engine/physics'
import { rates } from '../../src/engine/state'
import { advance, control, position, release, equipment } from '../../src/beta/operator'
import { tileAt } from '../../src/engine/walls'

function ticks(a: ReturnType<typeof newArena>, count: number) {
  for (let i = 0; i < count; i++) step(a)
}
function setup() {
  const a = newArena(),
    p = join(a, 'p', 'pilot'),
    base = a.map.bases[0]
  const send = (action: string, x = 0, y = 0, driver = 'one') =>
    control(a, p, driver, { op: action === 'marker' ? 'marker' : 'operator', action, x, y })
  deploy(a, p, 0, 1)
  return { a, p, base, send }
}
test('base only, independent unlocks, single controller and no free marker', () => {
  const { a, p, base, send } = setup()
  p.tech = ['marker']
  expect(() => send('launch')).toThrow()
  expect(() => send('marker', base.x, base.y)).toThrow()
  p.tech = ['operator']
  send('launch', 2000, 2000)
  expect(position(p)?.phase).toBe('launch')
  send('move', 1, 0)
  ticks(a, 180)
  expect(position(p)).toMatchObject({ x: base.x, y: base.y })
  expect(() => send('marker', base.x, base.y)).toThrow()
  p.tech.push('marker')
  expect(() => send('move', 1, 0, 'two')).toThrow()
  expect(() => send('move', NaN)).toThrow()
  expect(() => send('marker', base.x + 561, base.y)).toThrow()
  send('marker', base.x + 550, base.y)
  send('marker', base.x + 10, base.y)
  release(p, 'two')
  expect(p.marker?.x).toBe(base.x + 10)
  send('move', 1, 1)
  step(a)
  const pilot = frame(a).players[0].pilot!
  expect(Math.hypot(pilot.x - base.x, pilot.y - base.y)).toBeCloseTo(405 / 3600)
  send('exit')
  expect(position(p)?.phase).toBe('exit')
  expect(() => recall(a, p)).toThrow()
  ticks(a, 299)
  expect(position(p)?.ticks).toBe(1)
  step(a)
  expect(position(p)).toBeUndefined()
  expect(p.marker).toBeNull()
  expect(() => send('marker', base.x, base.y)).toThrow()
  expect(() => send('launch')).toThrow(/выпуск/)
  p.freeAt = 0
  send('launch')
  expect(position(p)?.x).toBe(base.x)
  release(p)
  recall(a, p)
  expect(position(p)).toBeUndefined()
  expect(() => send('launch')).toThrow()
})
test('real ring coverage, collision, expiry and link loss', () => {
  const { a, p, base, send } = setup()
  p.tech = ['operator', 'marker', 'relay']
  send('launch')
  ticks(a, 180)
  const q = a.w.tanks[0]
  q.y = base.y
  q.x = base.x + 650
  send('marker', q.x, q.y)
  expect(() => send('marker', q.x + 100, q.y)).toThrow()
  a.w.walls = [tileAt(a.w, { x: base.x + 64, y: base.y })]
  for (let i = 0; i < 60; i++) {
    if (i % 10 === 0) send('move', 1, 0)
    step(a)
  }
  expect(position(p)!.x).toBeLessThan(base.x + 64)
  release(p, 'one')
  expect(position(p)?.phase).toBe('exit')
  ticks(a, 300)
  expect(p.marker).toBeNull()
  p.freeAt = 0
  send('launch')
  send('move', 0, 1)
  ticks(a, 610)
  expect(position(p)).toBeUndefined()
  p.freeAt = 0
  send('launch')
  p.slots[0].until = a.w.time
  step(a)
  expect(position(p)).toBeUndefined()
})
test('operator upgrades have independent effects', () => {
  expect(equipment([])).toEqual({ speed: 150, range: 560, relay: false })
  expect(equipment(['drive1', 'optics1'])).toEqual({ speed: 190, range: 800, relay: false })
  expect(equipment(['drive2', 'optics2', 'relay'])).toEqual({ speed: 240, range: 1152, relay: true })
})
test('hostile contact during extraction, repair and relaunch', () => {
  const { a, p, base, send } = setup()
  p.tech = ['operator', 'marker']
  const enemy = join(a, 'b', 'b')
  deploy(a, enemy, 0, 1)
  const opponent = a.w.tanks[1]
  const collide = () => {
    const q = position(p)!
    opponent.vx = -140
    opponent.vy = 0
    opponent.x = q.x + 38
    opponent.y = q.y
    step(a)
  }
  send('launch')
  ticks(a, 180)
  collide()
  expect(position(p)?.hp).toBe(100)
  opponent.x = base.x - 400
  for (let i = 0; i < 60; i++) {
    if (i % 10 === 0) send('move', 1, 0)
    step(a)
  }
  send('move', 0, 0)
  send('exit')
  ticks(a, 5)
  send('cancel')
  expect(position(p)?.phase).toBe('active')
  send('marker', base.x, base.y)
  send('exit')
  const x = position(p)!.x
  send('move', 1, 0)
  collide()
  expect(position(p)).toMatchObject({ hp: 80, x, phase: 'exit' })
  expect(p.marker).toBeNull()
  collide()
  expect(position(p)?.hp).toBe(80)
  for (let i = 0; i < 240 && position(p); i++) collide()
  expect(position(p)).toBeUndefined()
  expect(frame(a).players[0].repair).toBe(30)
  expect(() => send('launch')).toThrow(/восстан/)
  recall(a, p)
  deploy(a, p, 0, 1)
  expect(() => send('launch')).toThrow(/восстан/)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(p.freeAt!)
  try {
    send('launch')
    expect(position(p)).toMatchObject({ hp: 100, phase: 'launch', x: base.x, y: base.y })
  } finally {
    clock.mockRestore()
  }
})

function course() {
  const { a, p, send, base } = setup()
  const w = a.w
  w.walls = []
  w.ores = []
  w.loot = []
  p.tech = ['operator']
  send('launch')
  ticks(a, 180)
  const tank = w.tanks[0]
  Object.assign(tank, { x: base.x - 400, y: base.y, vx: 0, vy: 0, action: [0, 0] })
  w.loot = []
  const body = advance(a, p)!
  function drive(x: number, n = 1) {
    for (let i = 0; i < n; i++) {
      send('move', x, 0)
      move(w, rates(w), [advance(a, p)!])
    }
  }
  return { w, base, body, drive, tank }
}
test('thrust ramps up, coasts and brakes before reversing', () => {
  const { drive, body } = course()
  drive(1, 20)
  const { vx, x } = body
  expect(vx).toBeGreaterThan(50)
  expect(vx).toBeLessThan(150)
  drive(0)
  expect(body.x).toBeGreaterThan(x)
  expect(body.vx).toBeLessThan(vx)
  drive(-1)
  expect(body.vx).toBeGreaterThan(0)
  drive(-1, 30)
  expect(body.vx).toBeLessThan(0)
})
test('full hull stops at ore and pushes loose material without collecting it', () => {
  const { drive, body, base, w } = course()
  mote(w, { x: base.x + 31, y: base.y })
  drive(1, 8)
  expect(w.loot).toHaveLength(1)
  expect(w.loot[0].vx).toBeGreaterThan(0)
  expect(w.loot[0].x).toBeGreaterThan(base.x + 31)
  w.loot = []
  w.ores = [{ id: 0, chunks: [{ x: base.x + 100, y: base.y }] }]
  drive(1, 100)
  expect(body.x).toBeCloseTo(base.x + 100 - 10 - 24)
})
test('operator and tank exchange momentum in both directions', () => {
  const { drive, body, tank } = course()
  tank.x = body.x + 40
  body.vx = 120
  drive(0)
  expect(tank.vx).toBeGreaterThan(0)
  expect(body.vx + tank.vx).toBeCloseTo(116)
  tank.x = body.x + 40
  tank.vx = -120
  body.vx = 0
  drive(0)
  expect(body.vx).toBeLessThan(0)
  expect(body.contacts.has(tank)).toBe(true)
})
test('two operators collide and transfer impulse', () => {
  const { w, body } = course()
  const other = { ...body, x: body.x + 48, contacts: new Map() }
  body.vx = 120
  move(w, rates(w), [body, other])
  expect(other.vx).toBeGreaterThan(0)
  expect(other.x - body.x).toBeCloseTo(48)
  expect(other.contacts.has(body)).toBe(true)
})
