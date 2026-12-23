import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { escortDefaults, escortRequired, escortStage } from '../../src/assistant/escort'
import { arrange } from '../../src/assistant/lessonMap'
import { startEscort } from '../../src/engine/escort'
import { startObjectives } from '../../src/engine/objectives'
import { observe } from '../../src/engine/senses'
import { world } from '../../src/engine/state'
import { demoPreview } from '../../src/assistant/demoPreview'
import { guide, type GuideFrame } from '../../src/assistant/sensorGuide'

function lesson(ring = 64) {
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  spec.inputs = ['ring', 'body', 'operator', 'marker', 'point', 'field']
  spec.wires = [55, 60, 63, 66, 67, 68, 87, 88, 89, 90, 95, 96, 113, 125, 126, 127, 128, 129, 130]
  spec.kit!.ring = ring
  spec.kit!.scans.ring = 5
  const w = world(1, 'lesson', 'lesson', [create(spec, { seed: 1 })])
  const config = { ...escortDefaults, mode: 'local' as const }
  const stage = escortStage(config)
  arrange(w, stage.layout, escortRequired(config), 100, false, 'mining', stage)
  w.objectives = startObjectives(stage.checks)
  startEscort(w, config)
  const t = w.tanks[0]
  const frame = (commit = false): GuideFrame => {
    const obs = observe(w, t, 1, commit)
    return {
      inputs: spec.wires.map((index) => ({ index, value: obs[index] })),
      angle: t.angle,
      side: w.side,
      radius: 16,
      kit: t.l.b.s.kit,
      ring: 64,
      dome: 288,
      escort: config,
      mining: true,
      returning: false,
      saw: true,
    }
  }
  function place(x: number, y: number) {
    Object.assign(t, { x: 800, y: 800, angle: -Math.PI / 2 })
    Object.assign(w.operator!, { x: 896, y: 800 })
    w.ores = [{ id: 1, chunks: [{ x: 800 + x, y: 800 + y }] }]
  }
  return { w, t, stage, frame, place }
}

test('hidden ore cannot steer a demonstration. Acquisition and loss change the tip', () => {
  const { place, frame } = lesson()
  place(0, 170)
  const initial = guide(frame(), 'localCut')
  expect(initial.action).toBe('search')
  place(0, -170)
  expect(guide(frame(), 'localCut')).toEqual(initial)
  place(0, 50)
  const seen = guide(frame(), 'localCut')
  expect(seen.action).toBe('move')
  expect(seen.points[0].y).toBeGreaterThan(0)
  place(0, 170)
  expect(guide(frame(), 'localCut')).toEqual(initial)
})

test('real kit range, occlusion and sampling frequency govern the arrow', () => {
  const short = lesson(),
    long = lesson(120)
  short.place(90, 0)
  long.place(90, 0)
  expect(guide(short.frame(), 'localCut').action).toBe('search')
  expect(guide(long.frame(true), 'localCut').action).toBe('move')
  long.w.walls = [25 * 50 + 26]
  long.w.ticks++
  expect(guide(long.frame(true), 'localCut').action).toBe('move')
  long.w.ticks += 12
  expect(guide(long.frame(true), 'localCut').action).toBe('search')
})

test('third slot, filters, disabled wires, cone angle and contact are distinct', () => {
  const { place, frame } = lesson()
  place(0, -50)
  const f = frame()
  const withInputs = (values: number[][]) => ({
    ...f,
    inputs: values.map(([index, value]) => ({ index, value })),
  })
  expect(
    guide(
      withInputs([
        [78, 1],
        [85, 1],
        [86, 0],
      ]),
      'cut',
    ).points[0].x,
  ).toBeGreaterThan(0)
  expect(
    guide(
      withInputs([
        [60, 1],
        [67, 1],
      ]),
      'cut',
    ).action,
  ).toBe('missing')
  expect(guide(withInputs([[113, 1]]), 'cut').action).toBe('saw')
  expect(
    guide(
      withInputs([
        [113, 1],
        [112, 1],
      ]),
      'cut',
    ).action,
  ).toBe('wait')
  expect(guide(withInputs([[55, 1]]), 'deliver 12').action).toBe('missing')
  expect(guide(f, 'remoteCut').action).toBe('missing')
  f.kit!.arc = 120
  const dir = guide(
    withInputs([
      [0, 1],
      [6, 1],
    ]),
    'cut',
  ).points[0]
  expect(Math.atan2(dir.y, dir.x)).toBeCloseTo(-Math.PI / 6)
  f.kit!.filters = ['spore', 'any', 'any']
  expect(
    guide(
      withInputs([
        [63, 1],
        [67, 1],
        [68, 0],
      ]),
      'collect',
    ).action,
  ).toBe('missing')
})

test('operator preview starts with a search and leaves the live unit untouched', () => {
  const { w, t, stage } = lesson()
  const before = JSON.stringify(w)
  const preview = demoPreview(w, t, stage)
  expect(preview.legs[1].kind).toBe('localCut')
  expect(preview.legs[1].frames[0].action).toBe('search')
  expect(JSON.stringify(w)).toBe(before)
})
