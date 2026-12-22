import { test, expect } from 'vitest'
import { candidate, isPersonal } from '../../src/beta/arena'
import { starter, unpack } from '../../src/beta/policy'
import { catalogBase, deterministic } from '../../src/brain/net'
import { signals, signalInfo } from '../../src/brain/signals'
import { stats } from '../../src/engine/design'
import { runLesson } from '../../src/onboarding/lesson'
import original from '../../src/protocol/courier-v1.json'
import defaults from '../../src/protocol/defaults.json'

test('each input has a human explanation while the sensor indices stay compatible', () => {
  expect(signals).toHaveLength(124)
  expect(new Set(signals.map((s) => s.label)).size).toBe(124)
  for (const [i, s] of signals.entries()) {
    expect(s.hint.length).toBeGreaterThan(12)
    expect(catalogBase.wires[i]).toMatchObject({ index: i, label: s.label })
  }
  for (const { index, group } of defaults.snapshot.catalog.wires)
    expect(catalogBase.wires[index].group).toBe(group)
  expect([67, 76, 85].map((i) => signalInfo(i).slot)).toEqual([1, 2, 3])
  expect(signalInfo(95, 'home').label).toBe('К базе по X')
  expect(signalInfo(95, 'marker').label).not.toContain('базе')
})

test('both generations remain factory models, and old lessons can resume', () => {
  const previous = { ...starter, spec: original.spec as typeof starter.spec, weights: original.weights }
  for (const [model, count] of [
    [previous, 54],
    [starter, 40],
  ] as const) {
    expect(stats(unpack(model, []).s).links).toBe(count)
    expect(candidate(model)).toBe(false)
    expect(isPersonal(model)).toBe(false)
    const snapshot = structuredClone(model)
    snapshot.spec.kit!.ring = 120
    expect(runLesson(snapshot).delivered).toBe(1)
    snapshot.weights['hidden.0.weight'][0] += 0.1
    expect(candidate(snapshot)).toBe(true)
    expect(isPersonal(snapshot)).toBe(true)
  }
})

test('factory follows material when empty and heads home with a load from every bearing', () => {
  const b = unpack(starter, [])
  const obs = new Float32Array(124)
  obs[63] = 1
  for (let i = 0; i < 24; i++)
    for (let j = 0; j < 24; j++) {
      const a = (i * Math.PI) / 12,
        h = (j * Math.PI) / 12
      obs[67] = Math.cos(a)
      obs[68] = -Math.sin(a)
      obs[95] = Math.cos(h)
      obs[96] = Math.sin(h)
      for (const bag of [0, 1, 12]) {
        obs[55] = bag / 12
        const [x, y] = deterministic(b, obs)
        const goal = bag ? h : a
        const along = x * Math.cos(goal) + y * Math.sin(goal)
        expect(along).toBeGreaterThan(0.2)
        expect(along / Math.hypot(x, y)).toBeGreaterThan(0.8)
      }
    }
})
