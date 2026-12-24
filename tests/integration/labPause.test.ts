import { expect, test } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'

test('selecting a parked lab map while others run shows Start and waits for explicit play', () => {
  const s = session(123)
  const parked = s.runs[0]
  command(s, { op: 'env', key: parked.id, enabled: false })
  command(s, { op: 'env', add: 'empty' })
  command(s, { op: 'start' })
  command(s, { op: 'env', key: parked.id })
  expect(s.paused).toBe(false)
  expect(snapshot(s).paused).toBe(true)
  expect(parked.enabled).toBe(false)
  command(s, { op: 'pause' })
  expect(snapshot(s).paused).toBe(false)
  expect(parked.enabled).toBe(true)
  expect(s.runs[1].enabled).toBe(true)
})

test('speed zero, hidden and pause never wake maps, start restores a positive speed on just the selected map', () => {
  const s = session(123)
  command(s, { op: 'env', add: 'empty' })
  for (const w of s.runs) command(s, { op: 'env', key: w.id, enabled: false })
  command(s, { op: 'speed', speed: 0 })
  command(s, { op: 'pause', paused: true })
  command(s, { op: 'hidden' })
  expect(s.runs.map((w) => w.enabled)).toEqual([false, false])
  command(s, { op: 'start' })
  expect(s.runs.map((w) => w.enabled)).toEqual([false, true])
  expect(s.speed).toBe(1)
  expect(snapshot(s).paused).toBe(false)
})
