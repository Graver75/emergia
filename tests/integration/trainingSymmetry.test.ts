import { expect, test, vi } from 'vitest'
import { create, type Spec } from '../../src/brain/net'
import { standard, type Kit } from '../../src/engine/design'
import { world } from '../../src/engine/state'
import { remember, review, transform, transformFixed } from '../../src/training/demo'
import * as method from '../../src/training/method'
import type { Lesson } from '../../src/training/population'
import { symmetry, symmetryHint } from '../../src/training/symmetry'

const xy = ['fx', 'fy']
const steer = [...xy, 'turn']
const rays = Array.from({ length: 8 }, (_, j) => 97 + j)
function rules(wires: number[], outputs = xy, kit: Partial<Kit> = {}) {
  return symmetry({ wires, outputs, kit: { ...standard(), ...kit } })
}

test('all 256 lidar subsets admit only permutations of installed rays', () => {
  const opposite = [
    [97, 101],
    [98, 102],
    [99, 103],
    [100, 104],
  ]
  const quarter = [
    [97, 99, 101, 103],
    [98, 100, 102, 104],
  ]
  const mirror = [
    [98, 104],
    [99, 103],
    [100, 102],
  ]
  for (let mask = 0; mask < 256; mask++) {
    const active = rays.filter((_, i) => mask & (1 << i))
    const complete = (sets: number[][]) =>
      sets.every((set) => new Set(set.map((wire) => active.includes(wire))).size === 1)
    const expected = !mask
      ? 'free'
      : complete(quarter)
        ? 'quarter'
        : complete(opposite)
          ? 'half'
          : 'none'
    const fixed = rules([55, ...active])
    const turning = rules([55, ...active], steer)
    expect(fixed.rotation, active.join(',')).toBe(expected)
    expect(!!fixed.rotationBlock).toBe(expected === 'none')
    expect(!fixed.mirrorBlock).toBe(complete(mirror))
    // A rotating chassis carries the sensors around with it.
    expect(turning.rotation).toBe('free')
    expect(turning.mirrorBlock).toBe(fixed.mirrorBlock)
  }
})

test('missing Cartesian channels never synthesize an unobserved axis', () => {
  for (const pair of [56, 58, 89, 91, 95, 119]) {
    for (const outputs of [xy, steer]) {
      expect(rules([pair, pair + 1], outputs).rotation).toBe('free')
      for (const wire of [pair, pair + 1])
        expect(rules([wire], outputs)).toMatchObject({ rotation: 'half', mirrorBlock: '' })
    }
  }
  for (const slot of [67, 76, 85]) {
    expect(rules([slot, slot + 1]).rotation).toBe('free')
    for (const wire of [slot, slot + 1]) {
      expect(rules([wire, ...rays]).rotation).toBe('half')
      expect(rules([wire], steer).rotation).toBe('free')
    }
  }
  for (const thrust of ['fx', 'fy']) {
    expect(rules([55], [thrust]).rotation).toBe('half')
    expect(rules([55], [thrust, 'turn']).rotation).toBe('half')
  }
})

test('equipment and field of view constrain the correct operation', () => {
  const mounted: Partial<Kit> = { mounts: [null, 'collector', null, null] }
  expect(rules([55], xy, mounted).rotation).toBe('none')
  expect(rules([55], steer, mounted).rotation).toBe('free')
  for (const outputs of [xy, steer]) expect(rules([55], outputs, mounted).mirrorBlock).toBeTruthy()
  expect(rules([55], xy, { mounts: [null, null, null, null] }).mirrorBlock).toBe('')
  expect(rules([55], xy, { armor: 'front' })).toMatchObject({ rotation: 'none', mirrorBlock: '' })
  expect(rules([55], steer, { armor: 'front' }).rotation).toBe('free')
  for (const armor of ['none', 'round', 'heavy'] as const)
    expect(rules([55], xy, { armor }).rotation).toBe('free')
  for (const i of [0, 6, 20, 21, 41]) {
    expect(rules([i]).rotation).toBe('none')
    expect(rules([i], steer).rotation).toBe('free')
  }
  expect(rules([55], [...xy, 'fire']).rotation).toBe('none')
  expect(rules([55], [...steer, 'fire']).rotation).toBe('free')
  const tools = [...xy, 'drill', 'drillPower', 'pickup', 'heal']
  expect(rules([42, 55, 107, 108, 109, 110, 113, 123], tools).rotation).toBe('free')
  expect(rules([55], tools, { armor: 'front' }).rotation).toBe('none')
  expect(symmetryHint(rules(rays), true, false)).toContain('90°')
  expect(symmetryHint(rules([97, 101]), true, false)).toContain('180°')
})

function frame(i = 0): Lesson {
  const obs = Float32Array.from({ length: 124 }, (_, j) => (j + 1) / 128)
  obs.set([0, -1], 56)
  obs.set([0.6, 0.8], 67)
  obs.set([-0.8, 0.6], 76)
  obs.set([0, -1], 85)
  obs.set([0.8, -0.6], 119)
  obs[107] = i / 12
  return {
    obs,
    force: [0.8, -0.6, 0, 0, 0, 0, 0, 0, 0, 0, 1, -0.25, 1, 0],
    reward: 0,
    pickups: [{ spore: true, take: true, material: i, spores: 0 }],
    time: i / 10,
    lessonId: 7,
  }
}

test('mirror then a clockwise quarter-turn moves all three slots, preserving tool and contact labels', () => {
  const x = frame(3)
  const original = structuredClone(x)
  const y = transformFixed(x, Math.PI / 2, true)
  // (right, forward) -> (-right, forward) -> (forward, right)
  for (const j of [67, 76, 85]) {
    expect(y.obs[j]).toBeCloseTo(x.obs[j + 1])
    expect(y.obs[j + 1]).toBeCloseTo(x.obs[j])
    expect(y.obs.slice(j - 7, j)).toEqual(x.obs.slice(j - 7, j))
  }
  expect(y.obs[119]).toBeCloseTo(0.6)
  expect(y.obs[120]).toBeCloseTo(-0.8)
  expect(y.force[0]).toBeCloseTo(0.6)
  expect(y.force[1]).toBeCloseTo(-0.8)
  expect(y.obs.slice(105, 119)).toEqual(x.obs.slice(105, 119))
  expect(y.obs.slice(121)).toEqual(x.obs.slice(121))
  expect(y.force.slice(10)).toEqual(x.force.slice(10))
  expect(y.pickups).toEqual(x.pickups)
  expect(x).toEqual(original)
})

test('turning with the world preserves local signals and a mirror reverses steering', () => {
  const x = frame()
  x.force[2] = 0.5
  const turned = transform(x, Math.PI / 3, false)
  expect(turned.obs.slice(60, 87)).toEqual(x.obs.slice(60, 87))
  expect(turned.obs.slice(97, 107)).toEqual(x.obs.slice(97, 107))
  expect(turned.force[2]).toBe(0.5)
  const reflected = transform(x, 0, true)
  expect(reflected.force[2]).toBe(-0.5)
  for (const i of [6, 13, 20, 27, 34, 41, 67, 76, 85]) expect(reflected.obs[i]).toBe(-x.obs[i])
  for (let i = 0; i < 8; i++) expect(reflected.obs[97 + i]).toBe(x.obs[97 + ((8 - i) % 8)])
})

test('review ignores unsafe switches even in an older saved lesson', () => {
  const spec: Spec = {
    name: 'Один луч',
    kit: standard(),
    color: [0, 1, 2],
    population: 1,
    wires: [98],
    inputs: ['lidar'],
    hidden: [3],
    activations: ['tanh'],
    outputs: xy,
  }
  const w = world(2, 'symmetry', spec.name, [create(spec, { seed: 3 })])
  const g = w.groups[0]
  const example = { obs: frame().obs.slice(0, 107), force: [0.7, -0.5, 0, 0, 0, 0], reward: 0 }
  remember(g, [example])
  Object.assign(g.demo.practice, { remaining: 1, augment: true, mirror: true })
  const spy = vi.spyOn(method, 'mix')
  try {
    review(w, g)
    const batch = spy.mock.calls[0][1]
    expect(batch).toHaveLength(32)
    for (const x of batch) {
      expect(x.force).toEqual(example.force)
      expect(x.obs).toEqual(example.obs)
    }
  } finally {
    spy.mockRestore()
  }
})

test('GRU replay transforms each eight-frame sequence as a unit and never mutates the recording', () => {
  const spec: Spec = {
    name: 'Проверка',
    kit: standard(),
    color: [0, 1, 2],
    population: 1,
    wires: [67, 68, 76, 77, 85, 86, ...rays, 107, 119, 120],
    inputs: ['ring', 'lidar', 'field'],
    hidden: [4],
    activations: ['gru'],
    outputs: [...xy, 'drill', 'drillPower', 'pickup', 'heal'],
  }
  const w = world(2, 'symmetry', spec.name, [create(spec, { seed: 12 })])
  const g = w.groups[0]
  const examples = Array.from({ length: 8 }, (_, i) => frame(i))
  const original = structuredClone(examples)
  remember(g, examples)
  Object.assign(g.demo.practice, { remaining: 1, augment: true, mirror: true, seed: 9173 })
  // Observe the actual batch just before old skills are mixed in, keeping
  // review, backpropagation and the optimizer unmodified.
  const spy = vi.spyOn(method, 'mix')
  try {
    review(w, g)
    const batch = spy.mock.calls[0][1]
    expect(batch).toHaveLength(32)
    const orientations = new Set<string>()
    for (let start = 0; start < batch.length; start += 8) {
      const first = batch[start]
      orientations.add(first.obs.slice(97, 105).join(','))
      for (let i = 0; i < 8; i++) {
        const x = batch[start + i]
        expect(x.obs.slice(60, 105)).toEqual(first.obs.slice(60, 105))
        expect(x.obs.slice(119, 121)).toEqual(first.obs.slice(119, 121))
        expect(x.force).toEqual(first.force)
        expect(x.time).toBe(original[i].time)
        expect(x.obs[107]).toBe(original[i].obs[107])
        expect(x.pickups).toEqual(original[i].pickups)
      }
    }
    expect(orientations.size).toBeGreaterThan(1)
    expect(g.demo.replay).toEqual(original)
  } finally {
    spy.mockRestore()
  }
})
