import { test, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { operatorSocket } from '../../server/operator.mjs'
import { newArena, join, deploy, step } from '../../src/beta/arena'
import { control, position, release } from '../../src/beta/operator'

function ticks(a, count) {
  for (let i = 0; i < count; i++) step(a)
}

test.each([true, false])('hidden operator stays only with a responsive socket (pong=%s)', async (responsive) => {
  vi.useFakeTimers()
  try {
    const a = newArena(), p = join(a, 'p', 'pilot')
    deploy(a, p, 0, 1)
    p.tech = ['operator', 'marker']
    const socket = Object.assign(new EventEmitter(), {
      readyState: 1,
      send: vi.fn(),
      ping: vi.fn((data) => responsive && socket.emit('pong', Buffer.from(data))),
    })
    const handle = operatorSocket(socket, ({ driver, msg }) =>
      msg ? control(a, p, driver, msg) : release(p, driver),
    )
    handle({ op: 'operator', action: 'launch' })
    await Promise.resolve()
    ticks(a, 180)
    const { x, y } = position(p)
    handle({ op: 'marker', x, y })
    handle({ op: 'operator', action: 'move', x: 1, y: 0 })
    handle({ op: 'visibility', hidden: true })
    for (let i = 0; i < 6; i++) {
      ticks(a, 120)
      await vi.advanceTimersByTimeAsync(2000)
    }
    if (!responsive) {
      expect(position(p)).toBeUndefined()
      return
    }
    expect(position(p)).toMatchObject({ phase: 'active', x, y })
    expect(p.marker).toEqual({ x, y })
    handle({ op: 'visibility', hidden: false })
    handle({ op: 'operator', action: 'move', x: 1, y: 0 })
    step(a)
    expect(position(p).x).toBeGreaterThan(x)
    await vi.advanceTimersByTimeAsync(2000)
    expect(socket.ping).toHaveBeenCalledTimes(6)
    socket.emit('close')
    expect(position(p)?.phase).toBe('exit')
  } finally {
    vi.useRealTimers()
  }
})

