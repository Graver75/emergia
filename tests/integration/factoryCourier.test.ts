import { test, expect } from 'vitest'
import { candidate, isPersonal } from '../../src/beta/arena'
import { starter, unpack } from '../../src/beta/policy'
import { catalogBase, deterministic, forward } from '../../src/brain/net'
import { signals, signalInfo } from '../../src/brain/signals'
import { stats } from '../../src/engine/design'
import { runLesson } from '../../src/onboarding/lesson'
import { firstSpecies, paintRGB, paints } from '../../src/onboarding/identity'
import { networkDetails } from '../../src/protocol/snapshot'
import { signalLink } from '../../src/ui/signalLinks'
import original from '../../src/protocol/courier-v1.json'
import defaults from '../../src/protocol/defaults.json'

test('colony designs are stable, varied and keep the factory gold optional', () => {
  const designs = Array.from({ length: 100 }, (_, i) => firstSpecies('colony-' + i))
  expect(new Set(designs.map((d) => d.name)).size).toBeGreaterThan(95)
  expect(new Set(designs.map((d) => d.paint)).size).toBeGreaterThan(7)
  for (const [i, d] of designs.entries()) {
    expect(d).toEqual(firstSpecies('colony-' + i))
    expect(d.name).not.toBe(firstSpecies('colony-' + i, 1).name)
    expect(paintRGB(d.paint)).not.toEqual(starter.spec.color)
  }
  for (const [hex] of paints) {
    expect(unpack({ ...starter, spec: { ...starter.spec, color: paintRGB(hex) } }, []).s.color).toEqual(
      paintRGB(hex),
    )
  }
})

test('connection intensity follows the signed contribution after sensor gain', () => {
  const net = unpack(starter, [])
  const home = net.s.wires.indexOf(95)
  net.s.gains = net.s.wires.map((id) => (id === 95 ? 2 : 1))
  const obs = new Float32Array(124)
  obs[95] = -1
  const details = networkDetails(net, obs, forward(net, obs))
  const input = details.inputs[home]
  expect(input.value).toBe(-1)
  expect(details.effectiveInputs?.[home]).toBe(-2)
  const layer = details.layers[0]
  for (const [i, unit] of layer.units.entries()) {
    expect(unit.top[0].product).toBe(details.effectiveInputs![home] * layer.weights[i][home])
  }
  const zero = signalLink(0)
  expect(signalLink(Math.cos(Math.PI / 2))).toEqual(zero)
  expect(zero.active).toBe(false)
  const weak = signalLink(-0.02),
    strong = signalLink(3)
  expect(weak.active).toBe(true)
  expect(weak.color).not.toBe(strong.color)
  for (const prop of ['opacity', 'width'] as const) {
    expect(weak[prop]).toBeGreaterThan(zero[prop])
    expect(strong[prop]).toBeGreaterThan(weak[prop])
    expect(strong[prop]).toBe(signalLink(-3)[prop])
  }
})

test('each input has a human explanation while the sensor indices stay compatible', () => {
  expect(signals).toHaveLength(147)
  expect(new Set(signals.map((s) => s.label)).size).toBe(147)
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
