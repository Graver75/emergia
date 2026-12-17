import { test, expect, vi } from 'vitest'
import { newArena, join, deploy, recall, step, frame } from '../../src/beta/arena'
import { control, position, release, equipment } from '../../src/beta/operator'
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
  expect(() => send('marker', base.x + 290, base.y)).toThrow()
  send('marker', base.x + 10, base.y)
  release(p, 'two')
  expect(p.marker?.x).toBe(base.x + 10)
  send('move', 1, 1)
  step(a)
  const pilot = frame(a).players[0].pilot!
  expect(Math.hypot(pilot.x - base.x, pilot.y - base.y)).toBeCloseTo(2.5)
  send('exit')
  expect(position(p)?.phase).toBe('exit')
  expect(() => recall(a, p)).toThrow()
  ticks(a, 299)
  expect(position(p)?.ticks).toBe(1)
  step(a)
  expect(position(p)).toBeUndefined()
  expect(p.marker).toBeNull()
  expect(() => send('marker', base.x, base.y)).toThrow()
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
  q.x = base.x + 500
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
  send('launch')
  send('move', 0, 1)
  ticks(a, 610)
  expect(position(p)).toBeUndefined()
  send('launch')
  p.slots[0].until = a.w.time
  step(a)
  expect(position(p)).toBeUndefined()
})
test('operator upgrades have independent effects', () => {
  expect(equipment([])).toEqual({ speed: 150, range: 280, relay: false })
  expect(equipment(['drive1', 'optics1'])).toEqual({ speed: 190, range: 400, relay: false })
  expect(equipment(['drive2', 'optics2', 'relay'])).toEqual({ speed: 240, range: 576, relay: true })
})
test('hostile contact during extraction, repair and relaunch', () => {
  const { a, p, base, send } = setup()
  p.tech = ['operator', 'marker']
  const enemy = join(a, 'b', 'b')
  deploy(a, enemy, 0, 1)
  const opponent = a.w.tanks[1]
  const collide = () => {
    const q = position(p)!
    opponent.x = q.x
    opponent.y = q.y
    step(a)
  }
  send('launch')
  ticks(a, 180)
  collide()
  expect(position(p)?.hp).toBe(100)
  for (let i = 0; i < 36; i++) {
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
  const clock = vi.spyOn(Date, 'now').mockReturnValue(p.pilotReadyAt!)
  try {
    send('launch')
    expect(position(p)).toMatchObject({ hp: 100, phase: 'launch', x: base.x, y: base.y })
  } finally {
    clock.mockRestore()
  }
})
