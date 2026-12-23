import { expect, test } from 'vitest'
import { examine, newReview, reviewScene, type Exercise } from '../../src/assistant/courseReview'
import { escortDefaults, escortStage } from '../../src/assistant/escort'
import { starter } from '../../src/beta/policy'
import { create, zeros, type Net } from '../../src/brain/net'
import { tick } from '../../src/engine/loop'
import { world } from '../../src/engine/state'
import { visible } from '../../src/engine/walls'

const ids = [
  'mentorPlan',
  'mentorMaps',
  'mentorResources',
  'mentorStarts',
  'mentorWalls',
  'walls',
  'density',
  'receptor',
  'operator',
  'drill',
]
const loaded: Exercise = { goal: 'delivery', loaded: true, distance: 120 }

function courier() {
  return create(structuredClone(starter.spec), { seed: 1 }, starter.weights)
}
function blank(miner = false) {
  const spec = structuredClone(starter.spec)
  if (miner) {
    spec.outputs.push('drill')
    spec.inputs = ['ring', 'body', 'operator', 'marker', 'point']
    spec.wires = [55, 60, 63, 66, 67, 68, 87, 88, 89, 90, 95, 96, 125, 126, 127, 128, 129, 130]
  }
  const b = create(spec, { seed: 1 })
  b.p = zeros(b.p)
  return b
}
function run(b: Net, stages: Exercise[], index = stages.length - 1, finalRetry = false) {
  const live = world(1, 'course', 'План', [b])
  live.course = {
    id: 'a',
    thread: 'a',
    index,
    count: stages.length,
    goal: stages[index].goal,
    returnHome: false,
    followMarker: false,
    delivered: 0,
    picked: 0,
    cuts: 0,
    reached: false,
    finalRetry,
  }
  const review = newReview(live)
  const before = structuredClone(b)
  const iterator = examine(b, stages, index, ids, review)
  while (!iterator.next().done) {
    if (review.done > review.total) throw Error('Too many trials')
  }
  expect(b).toEqual(before)
  expect(live.ticks).toBe(0)
  expect(review.done).toBe(review.total)
  return review
}

test('factory courier delivers full loads in a frozen copy, source tensors and population intact', () => {
  const b = courier(),
    before = structuredClone(b)
  const scene = reviewScene(b, loaded, ids, 0, 731)
  expect(scene.mode).toBe('frozen')
  expect(scene.tanks[0].material).toBe(12)
  for (let i = 0; i < 180; i++) tick(scene)
  expect(scene.updates).toBe(0)
  expect(scene.tanks[0].l.b.p).toEqual(before.p)
  expect(b).toEqual(before)
  const r = run(b, [loaded])
  expect(r).toMatchObject({ status: 'passed', total: 3, final: true })
  expect(r.skills[0].trials.map((t) => t.turn)).toEqual([0, 1, 3])
  for (const trial of r.skills[0].trials) {
    expect(trial).toMatchObject({ delivered: 12, passed: true, missed: '' })
    expect(trial.seconds).toBeLessThan(18)
  }
})

test('zero thrust fails delivery with an exact idle duration and distinguishes an intermediate check from the final retry', () => {
  const b = blank(),
    stages = [loaded, { goal: 'delivery', loaded: false, turns: [2, 3, 1] } as Exercise]
  const intermediate = run(b, stages, 0)
  expect(intermediate).toMatchObject({ total: 3, final: false, status: 'failed' })
  expect(intermediate.skills).toHaveLength(1)
  for (const t of intermediate.skills[0].trials)
    expect(t).toMatchObject({ missed: 'deliver 1', delivered: 0, passed: false, seconds: 18, idle: 18 })
  const retry = run(b, stages, 0, true)
  expect(retry).toMatchObject({ total: 6, final: true, status: 'failed' })
  expect(retry.skills.map((s) => s.issue)).toEqual(['deliver 1', 'collect 1'])
  expect(retry.skills[1].trials.map((t) => t.turn)).toEqual([2, 3, 1])
})

test('rotated scenes keep hidden waypoints, marker and wall geometry aligned, without mutating the exercise', () => {
  const stage: Exercise = {
    goal: 'delivery',
    layout: [
      { kind: 'spawn', x: -120, y: 0 },
      { kind: 'home', x: 200, y: 40 },
    ],
    checks: ['beacon 80 20', 'via 100 50 32', 'home'],
  }
  const initial = structuredClone(stage)
  const w = reviewScene(courier(), stage, ids, 1, 4)
  expect(w.tanks[0]).toMatchObject({ x: 800, y: 680 })
  expect(w.home).toEqual({ x: 760, y: 1000 })
  expect(w.marker).toMatchObject({ active: true, x: 780, y: 880 })
  expect(w.objectives!.steps).toEqual(['beacon -20 80', 'via -50 100 32', 'home'])
  expect(stage).toEqual(initial)
  for (let i = 0; i < 4; i++) {
    const wall = reviewScene(courier(), { goal: 'wall' }, ids, i, 7)
    expect(wall.walls).toHaveLength(5)
    expect(visible(wall, wall.tanks[0], wall.marker)).toBe(false)
  }
})

test('wall collision fails the race, with a different cause from an idle unit', () => {
  const b = blank()
  b.p['policy_mean.bias'][0] = 4
  const trials = run(b, [{ goal: 'wall' }]).skills[0].trials
  expect(trials[0].missed).toBe('wall')
  expect(trials[0].seconds).toBeLessThan(5)
  expect(trials[1].missed).toBe('marker')
})

test('escort and mining use actual pilot movement, saw, pickups and independently rotated targets', () => {
  const b = blank(true)
  const escort = escortStage({ ...escortDefaults, mode: 'switch', axis: 3 })
  const w = reviewScene(b, escort, ids, 1, 17)
  expect(w.operator).toMatchObject({ x: 620, y: 720 })
  expect(w.marker.active).toBe(false)
  tick(w)
  expect(w.operator!.y).toBeGreaterThan(720)
  const r = run(b, [escort])
  expect(r.skills[0]).toMatchObject({ issue: 'escort', passed: false })
  expect(r.skills[0].trials.every((t) => t.idle === 65 && !t.cuts)).toBe(true)
  b.p['policy_mean.bias'][0] = 4
  b.p['policy_binary.bias'][0] = 4
  const mine: Exercise = { goal: 'mining', checks: ['cut 1'], distance: 60 }
  const m = run(b, [mine])
  expect(m.skills[0].trials[0]).toMatchObject({ passed: true, cuts: 1 })
  expect(m.skills[0].trials[0].picked).toBeGreaterThan(0)
})

test('a single continuous full contact counts once even with pickup penalties switched off', () => {
  const stage: Exercise = {
    goal: 'delivery',
    loaded: true,
    scoring: { fullPickup: 0 },
    layout: [
      { kind: 'spawn', x: -90, y: 0 },
      { kind: 'home', x: 180, y: 0 },
      { kind: 'material', x: -45, y: 0 },
    ],
  }
  const b = blank()
  b.p['policy_mean.bias'][0] = 4
  const r = run(b, [stage])
  expect(r.skills[0].trials[0]).toMatchObject({
    passed: true,
    fullContacts: 1,
    picked: 0,
    delivered: 12,
  })
})

test('custom cargo works even when the automatic full bag flag was omitted', () => {
  const w = reviewScene(courier(), { goal: 'delivery', cargo: 12 }, ids, 0, 731)
  expect(w.tanks[0].material).toBe(12)
  expect(w.loot).toHaveLength(3)
})

test('two wins qualify, one does not. Repeating a favourable direction is forbidden', () => {
  const b = blank()
  b.p['policy_mean.bias'][0] = 4
  // Straight east reaches the eastern depot directly and the western one
  // through the wraparound, but misses both vertical approaches.
  const stage: Exercise = {
    goal: 'delivery',
    loaded: true,
    layout: [
      { kind: 'spawn', x: 0, y: 0 },
      { kind: 'home', x: 90, y: 0 },
    ],
  }
  const review = run(b, [{ ...stage, turns: [0, 2, 1] }, stage])
  expect(review.skills[0].trials.map((t) => t.passed)).toEqual([true, true, false])
  expect(review.skills[0].passed).toBe(true)
  expect(review.skills[1].trials.map((t) => t.passed)).toEqual([true, false, false])
  expect(review.status).toBe('failed')
  expect(() => run(b, [{ ...stage, turns: [0, 0, 0] }])).toThrow('три разных направления')
})
