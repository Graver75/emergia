import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { createLesson, lessonModel, trainLesson, type LessonCommand } from '../../src/onboarding/lesson'
import {
  advanceSector,
  createSector,
  sectorView,
  switchSector,
  type Sector,
} from '../../src/onboarding/sector'

const checkpoint = (s: Sector): Sector => JSON.parse(JSON.stringify(s))

function checkCargo(s: Sector) {
  const { delivered, remaining, held, units } = sectorView(s)
  expect(delivered + remaining + held).toBe(100)
  expect(new Set([...s.items, ...s.units.flatMap((u) => u.bag)]).size).toBe(100 - delivered)
  expect(units).toHaveLength(3)
  expect(units.every((u) => u.cargo >= 0 && u.cargo <= 12)).toBe(true)
}

test('factory Couriers collect a finite 100 without healing, replenishment or idle credit', () => {
  expect(starter.spec.kit!.ring).toBe(64)
  const s = createSector()
  for (const [tick, delivered, held] of [
    [0, 0, 0],
    [24, 0, 1],
    [36, 0, 3],
    [70, 1, 2],
    [78, 3, 0],
    [1264, 59, 0],
    [1364, 60, 1],
    [1855, 72, 3],
    [3191, 100, 0],
  ]) {
    advanceSector(s, tick - s.tick)
    expect(sectorView(s)).toMatchObject({ tick, delivered, held })
    checkCargo(s)
  }
  const done = checkpoint(s)
  switchSector(s)
  advanceSector(s, 36000)
  expect(s).toEqual(done)
})

test('a JSON round-trip at arbitrary physics and decision phases resumes exactly', () => {
  let resumed = createSector()
  for (const tick of [1, 5, 6, 25, 69, 71, 1263, 1363, 1365, 1855, 3071, 3191]) {
    resumed = checkpoint(advanceSector(resumed, tick - resumed.tick))
    const continuous = advanceSector(createSector(), tick)
    expect(resumed).toEqual(continuous)
    expect(advanceSector(resumed, 0)).toEqual(continuous)
    expect(JSON.stringify(resumed).length).toBeLessThan(1024)
  }
  // An exact overlap triggers the engine's seeded collision direction.
  const collision = createSector()
  collision.units[1] = structuredClone(collision.units[0])
  const split = checkpoint(advanceSector(checkpoint(collision), 1))
  expect(split.random).not.toBeNull()
  expect(advanceSector(split, 150)).toEqual(advanceSector(collision, 151))
})

test('changing publications restores the exact undelivered pieces and uses real weights', () => {
  const s = advanceSector(createSector(), 1855)
  const remaining = [...s.items, ...s.units.flatMap((u) => u.bag)].sort((a, b) => a - b)
  const stopped = structuredClone(starter)
  stopped.spec.kit!.ring = 120
  for (const row of Object.values(stopped.weights)) row.fill(0)
  switchSector(s, stopped)
  expect(s.items).toEqual(remaining)
  expect(sectorView(s)).toMatchObject({ delivered: 72, held: 0, remaining: 28 })
  const positions = sectorView(s).units
  advanceSector(s, 120, stopped)
  for (const [i, unit] of sectorView(s).units.entries()) {
    expect(unit.x).toBeCloseTo(positions[i].x, 9)
    expect(unit.y).toBeCloseTo(positions[i].y, 9)
  }
  expect(s.items).toEqual(remaining)
  switchSector(s)
  expect(s.items).toEqual(remaining)
  advanceSector(s, 60 * 40)
  checkCargo(s)
  expect(s.delivered).toBe(100)
})

test('a trained Courier resumes from a swap between decisions and keeps the bank intact', () => {
  const scene = createLesson()
  const commands: LessonCommand[] = []
  while (!scene.frame.delivered) {
    const { cargo } = scene.frame
    const command: LessonCommand = [-1, cargo === 1 ? 0.5 : cargo === 2 ? -0.5 : 0]
    commands.push(command)
    scene.step(command)
  }
  const { model, run } = trainLesson(lessonModel(), { short: false, commands })
  expect(run.passed).toBe(true)
  expect(model.spec.kit!.ring).toBe(120)
  const s = switchSector(advanceSector(createSector(), 1364), model)
  expect(sectorView(s)).toMatchObject({ delivered: 60, held: 0, remaining: 40 })
  const split = checkpoint(advanceSector(checkpoint(s), 253, model))
  checkCargo(split)
  expect(advanceSector(split, 2000, model)).toEqual(advanceSector(s, 2253, model))
  expect(split.delivered).toBe(100)
})

test('a factory relaunch can reach every possible last piece', () => {
  for (const id of createSector().items) {
    const s = createSector()
    s.items = [id]
    s.delivered = 99
    switchSector(s)
    advanceSector(s, 5 * 60)
    expect(s.delivered, 'item ' + id).toBe(100)
    checkCargo(s)
  }
})
