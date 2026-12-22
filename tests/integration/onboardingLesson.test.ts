import { describe, expect, test } from 'vitest'
import { starter, unpack } from '../../src/beta/policy'
import { exportModel } from '../../src/storage/codec'
import {
  createLesson,
  lessonModel,
  lessonScene,
  runLesson,
  trainLesson,
  twoInOne,
  type LessonCommand,
  type LessonDemo,
  type LessonEvent,
} from '../../src/onboarding/lesson'

// Fixed 60 Hz key recordings. Only the manual scene receives these commands.
const hold = (ticks: number, x: number, y: number): LessonCommand[] =>
  Array.from({ length: ticks }, () => [x, y])
const successful: LessonDemo = {
  short: false,
  commands: [...hold(40, -1, 0), ...hold(40, -1, 1), ...hold(47, -1, -1)],
}

describe('Два за один рейс', () => {
  test('unmodified factory weights see the second item after pickup and return just one', () => {
    const model = lessonModel()
    expect(starter.spec.kit?.ring).toBe(64)
    expect(model.spec.kit?.ring).toBe(120)
    expect(model.weights).toEqual(starter.weights)
    expect(() => unpack(model, ['r1'])).not.toThrow()
    expect(() => unpack(model, [])).toThrow()
    const before = runLesson(model)
    expect(before.frames[0]).toMatchObject({
      ...lessonScene.start,
      cargo: 0,
      delivered: 0,
      remaining: [1, 2],
    })
    expect(before.events).toEqual([
      { tick: 57, kind: 'picked', item: 1, unit: 1, amount: 1 },
      { tick: 179, kind: 'delivered', unit: 1, amount: 1 },
    ])
    expect(before.passed).toBe(false)
    expect(before.choiceTick).toBeGreaterThan(before.events[0].tick)
    expect(before.frames[before.choiceTick!]).toMatchObject({ cargo: 1, remaining: [2] })
    expect(runLesson(model, true).choiceTick).toBeNull()
  })

  test('exports the trained species and reproduces both independent checks from JSON', () => {
    const before = lessonModel()
    const result = trainLesson(before, successful)
    expect(result).toMatchObject({ manualDelivered: 2, manualCargo: 0, single: 1, updates: 64 })
    expect(before).toEqual(lessonModel())
    expect(starter.spec.kit?.ring).toBe(64)
    expect(before.weights).toEqual(starter.weights)
    expect(result.model.spec).toEqual(before.spec)
    expect(result.model.weights).not.toEqual(before.weights)
    expect(result.run.passed).toBe(true)
    expect(result.run.events).toEqual([
      { tick: 49, kind: 'picked', item: 1, unit: 1, amount: 1 },
      { tick: 106, kind: 'picked', item: 2, unit: 1, amount: 1 },
      { tick: 161, kind: 'delivered', unit: 1, amount: 2 },
    ])
    const exported = JSON.parse(exportModel(unpack(result.model, ['r1'])))
    expect(exported).toEqual(result.model)
    expect(runLesson(exported)).toEqual(result.run)
    expect(runLesson(exported, true).delivered).toBe(1)
    expect(trainLesson(before, JSON.parse(JSON.stringify(successful)))).toEqual(result)
  })

  test('a successful manual flight alone cannot pass; the short correction uses the previous snapshot', () => {
    const first = trainLesson(lessonModel(), {
      short: false,
      commands: [...hold(35, -1, 0), ...hold(30, -1, 1), ...hold(63, -1, -1)],
    })
    expect(first.manualDelivered).toBe(2)
    expect(first.run).toMatchObject({ passed: false, delivered: 1 })
    const previous = structuredClone(first.model)
    const start = createLesson(first.model, true).frame
    expect(start).toEqual({ ...first.run.frames[first.run.events[0].tick], tick: 0 })
    const next = trainLesson(first.model, {
      short: true,
      commands: [...hold(20, -1, 1), ...hold(25, -1, 0)],
    })
    expect(first.model).toEqual(previous)
    expect(next).toMatchObject({ manualCargo: 2, manualDelivered: 0, updates: 24, single: 1 })
    expect(next.model.weights).not.toEqual(first.model.weights)
    expect(next.run.frames[0]).toMatchObject({ ...lessonScene.start, cargo: 0 })
    expect(next.run).toMatchObject({ passed: true, delivered: 2 })
  })

  test('normalizes keyboard diagonals and touch commands identically', () => {
    const key = createLesson(),
      touch = createLesson()
    for (let i = 0; i < 24; i++) {
      const a = key.step([-1, 1])
      const b = touch.step([-Math.SQRT1_2, Math.SQRT1_2])
      expect(Math.hypot(a.fx, a.fy)).toBeCloseTo(1)
      expect(a.x).toBeCloseTo(b.x, 5)
      expect(a.y).toBeCloseTo(b.y, 5)
    }
  })

  test('returning early or timing out never trains or synthesizes examples', () => {
    const scene = createLesson()
    const commands: LessonCommand[] = []
    while (!scene.frame.delivered && commands.length < lessonScene.maxTicks) {
      commands.push([-1, 0])
      scene.step([-1, 0])
    }
    const early = trainLesson(lessonModel(), { short: false, commands })
    expect(early).toMatchObject({ manualDelivered: 1, model: lessonModel(), updates: 0 })
    const timeout = trainLesson(lessonModel(), {
      short: false,
      commands: hold(lessonScene.maxTicks, 0.01, 0),
    })
    expect(timeout).toMatchObject({ manualDelivered: 0, model: lessonModel(), updates: 0 })
    expect(early.run).toEqual(timeout.run)
    expect(early.run.passed).toBe(false)
  })

  test('bounds work and rejects malformed, paused, interrupted or trailing input', () => {
    for (const commands of [
      [],
      [[NaN, 0]],
      [[1, Infinity]],
      [[0, 0]],
      [[1.01, 0]],
      [[1]],
      [[0, 1, 1]],
      [[1, 0]],
      hold(901, -1, 0),
      [...successful.commands, [1, 0]],
    ]) {
      expect(() => trainLesson(lessonModel(), { short: false, commands } as LessonDemo)).toThrow()
    }
    expect(() =>
      trainLesson(lessonModel(), { ...successful, short: 1 } as unknown as LessonDemo),
    ).toThrow()
  })

  test('requires two distinct one-unit pickups and a single autonomous first delivery by the same unit', () => {
    const a: LessonEvent = { tick: 5, kind: 'picked', unit: 1, item: 1, amount: 1 }
    const b: LessonEvent = { ...a, tick: 10, item: 2 }
    const drop: LessonEvent = { tick: 15, kind: 'delivered', unit: 1, amount: 2 }
    const valid = [a, b, drop]
    expect(twoInOne(valid, 'frozen')).toBe(true)
    expect(twoInOne(valid, 'manual')).toBe(false)
    expect(twoInOne(valid, 'train')).toBe(false)
    expect(twoInOne(valid, 'random')).toBe(false)
    const invalid: LessonEvent[][] = [
      [a, { ...drop, amount: 1, tick: 7 }, b, { ...drop, amount: 1 }],
      [a, { ...b, unit: 2 }, drop],
      [a, b, { ...drop, unit: 2 }],
      [{ ...a, amount: 2 }, drop],
      [a, b],
      [a, a, drop],
      [a, b, b, drop],
      [...valid, drop],
      [a, { ...b, item: undefined }, drop],
      [a, b, { ...drop, amount: 1 }],
    ]
    for (const events of invalid) expect(twoInOne(events, 'frozen')).toBe(false)
  })
})
