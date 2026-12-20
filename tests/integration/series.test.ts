import { expect, test } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { advanceDrill } from '../../src/engine/loop'
import { ATTEMPT_SECONDS, seriesFinished } from '../../src/engine/drills'
import { checkpoint, importFile } from '../../src/storage/codec'

function lesson(flash = false) {
  const s = session(37)
  command(s, { op: 'drill', index: 0, loaded: true, distance: 120, auto: true, flash })
  const w = s.runs[s.active]
  const finish = (won: boolean) => {
    if (won) w.delivered++
    else w.time += ATTEMPT_SECONDS
    advanceDrill(w)
  }
  return { s, w, finish }
}

test('a series counts deliveries and timeouts separately from the difficulty counters', () => {
  const { s, w, finish } = lesson()
  const series = [true, false, true, true, true]
  w.time += ATTEMPT_SECONDS - 0.1
  advanceDrill(w)
  expect(w.drill?.series).toEqual([])
  for (const won of series) finish(won)
  expect(w.drill?.series).toEqual(series)
  expect(w.drill?.level).toBe(1)
  expect(w.drill?.attempts).toBe(0)
  const restored = importFile(checkpoint(s), s)
  const drill = restored.runs[restored.active].drill
  expect(seriesFinished(drill)).toBe(true)
  expect(drill?.series).toEqual(series)
  command(restored, { op: 'start' })
  expect(restored.paused).toBe(false)
  expect(drill?.series).toEqual([])
  expect(drill?.level).toBe(1)
})

test('unlimited lessons keep running, then start a fresh counter when a limit is selected', () => {
  const { s, w, finish } = lesson()
  command(s, { op: 'series', limited: false })
  for (let i = 0; i < 12; i++) finish(false)
  expect(w.drill?.series).toBeUndefined()
  expect(seriesFinished(w.drill)).toBe(false)
  const restored = importFile(checkpoint(s), s)
  expect(restored.runs[restored.active].drill?.series).toBeUndefined()
  command(s, { op: 'series', limited: true })
  finish(true)
  expect(w.drill?.series).toEqual([true])
  command(s, { op: 'restart' })
  expect(s.runs[s.active].drill?.series).toEqual([])
})

test('half-second demonstrations have no automatic five-attempt stop', () => {
  const { s, w } = lesson(true)
  command(s, { op: 'series', limited: true })
  expect(w.drill?.series).toBeUndefined()
})

test('invalid saved series cannot be resumed', () => {
  const { s, w } = lesson()
  w.drill!.series = Array(6).fill(false)
  expect(() => importFile(checkpoint(s), s)).toThrow()
})
