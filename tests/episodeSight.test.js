import { expect, test } from 'vitest'
import { Recorder } from '../server/recorder.mjs'
import { newArena, join, deploy, step } from '../src/beta/arena'
import { control } from '../src/beta/operator'
import { observedScene, visibleEvent } from '../src/episodes/sight'

function clip() {
  const point = (x) => ({ x, y: 8 })
  const points = [point(2020), point(220)]
  const frame = {
    k: 10,
    poses: [
      [1, 8, 8],
      [2, 2020, 8],
      [3, 220, 8],
      [4, 540, 8],
    ],
    pilots: [null, point(190)],
    loot: [
      [2020, 8],
      [220, 8],
    ],
    shots: [
      [2020, 8],
      [220, 8],
    ],
    living: {
      mobs: points.map((p) => ({ ...p, limbs: points })),
      nests: points,
      meteors: points,
    },
  }
  return {
    tank: 1,
    world: { side: 2048, ores: [{ chunks: points }] },
    bases: [
      { x: 1000, y: 8 },
      { x: 220, y: 8 },
    ],
    actors: {
      1: { owner: 0, version: 0 },
      2: { owner: 1, version: null },
      3: { owner: 1, version: null },
      4: { owner: 0, version: 1 },
    },
    models: {
      0: { spec: { inputs: ['ring'], kit: { ring: 120 } } },
      1: { spec: { inputs: ['body'], kit: { ring: 360 } } },
    },
    frames: [
      frame,
      {
        ...frame,
        k: 16,
        poses: [
          [1, 220, 8],
          [3, 220, 8],
        ],
      },
    ],
  }
}

test('recorded vision wraps and filters every moving layer without changing the tape', () => {
  const c = clip()
  const tape = structuredClone(c)
  const seen = observedScene(c, c.frames[0])
  expect(seen.poses.map((t) => t[0])).toEqual([1, 2, 4])
  expect(seen.pilots).toEqual([null, null])
  expect(seen.loot).toEqual([[2020, 8]])
  expect(seen.shots).toEqual([[2020, 8]])
  expect(seen.ores[0].chunks).toEqual([{ x: 2020, y: 8 }])
  expect(seen.living.mobs).toHaveLength(1)
  expect(seen.living.mobs[0].limbs).toEqual(seen.ores[0].chunks)
  expect(seen.living.meteors).toEqual(seen.ores[0].chunks)
  expect(seen.living.nests).toEqual(seen.ores[0].chunks)
  expect(seen.sight.sources.map((s) => s.r)).toEqual([360, 120, 64])
  expect(c).toEqual(tape)
})

test('seeking backwards and driving a copy cannot scout hidden territory', () => {
  const c = clip()
  const later = observedScene(c, c.frames[1])
  expect(later.loot).toEqual([[220, 8]])
  const earlier = observedScene(c, c.frames[0])
  expect(earlier.sight.first[220 >> 4]).toBe(16)
  expect(earlier.sight.first[2020 >> 4]).toBe(10)
  expect(earlier.loot).toEqual([[2020, 8]])
  const alternative = observedScene(c, { ...c.frames[1], k: 10 })
  expect(alternative.poses.map((t) => t[0])).toEqual([1])
  expect(alternative.loot).toEqual([])
  expect(visibleEvent(c, 10, { type: 'meteor-warning', meteor: { x: 220, y: 8 } })).toBe(false)
  expect(visibleEvent(c, 10, { type: 'drill', unit: 3, x: 220, y: 8 })).toBe(false)
  expect(visibleEvent(c, 16, { type: 'drill', unit: 3, x: 220, y: 8 })).toBe(true)
  expect(visibleEvent(c, 10, { type: 'shotHit', unit: 1 })).toBe(true)
})

test('old tapes assume basic optics, new ones record the owner’s range only', () => {
  const c = clip()
  c.frames[0].pilots[0] = { x: 940, y: 8 }
  expect(observedScene(c, c.frames[0]).sight.sources.at(-1).r).toBe(560)
  expect(observedScene(c, c.frames[0]).loot).toEqual([[2020, 8]])
  const arena = newArena()
  const recorder = new Recorder()
  for (const [name, lens] of [
    ['one', 'optics2'],
    ['two', 'optics1'],
  ]) {
    const player = join(arena, name, name)
    player.tech = ['operator', lens]
    deploy(arena, player, 0, 1)
    control(arena, player, 'local', { op: 'operator', action: 'launch' })
  }
  recorder.record(arena, step)
  const [ours, theirs] = arena.w.tanks
  expect(recorder.extract('one', { tank: ours.id }).frames[0].optics).toBe(1152)
  expect(recorder.extract('two', { tank: theirs.id }).frames[0].optics).toBe(800)
})
