import { expect, test } from 'vitest'
import { actionWidth, create, deterministic, forward, slots } from '../../src/brain/net'
import { canInherit, inherit } from '../../src/brain/inherit'
import { command, session } from '../../src/protocol/session'
import { networkDetails } from '../../src/protocol/snapshot'
import { checkpoint, importFile } from '../../src/storage/codec'
import { tick } from '../../src/engine/loop'
import { describe, widthOf, validateKit } from '../../src/engine/design'
import { starter, limits, unpack, validateSpecies } from '../../src/beta/policy'
import { join, newArena, unlock } from '../../src/beta/arena'
import { ancestors, research, researchBalance, researchPrice } from '../../src/beta/tree'
import { capacity, emptyUsage, swarmBudget } from '../../src/beta/swarm'
import { repairQuote } from '../../src/beta/economy'
import { playerAction } from '../../src/training/demo'
import { move } from '../../src/engine/physics'
import { rates } from '../../src/engine/state'
import { observe } from '../../src/engine/senses'

test('boost is research-gated, teachable and respects cooldown across a save', () => {
  const spec = structuredClone(starter.spec)
  spec.inputs.push('field')
  spec.wires.push(124)
  spec.outputs.push('boost')
  spec.population = 1
  expect(() =>
    validateSpecies(
      spec,
      ids.filter((id) => id !== 'boost'),
    ),
  ).toThrow()
  validateSpecies(spec, ids)
  const s = session(),
    w = s.runs[0]
  w.tanks = []
  w.groups = []
  command(s, { op: 'release', weights: 'courier', spec })
  const t = w.tanks[0]
  expect(observe(w, t, 1, false)[124]).toBe(1)
  command(s, { op: 'teach', id: t.id })
  command(s, { op: 'start' })
  command(s, { op: 'control', control: { fx: 0, fy: 1, boost: true } })
  tick(w)
  expect(t.lesson?.force[14]).toBe(1)
  expect(t.boostTicks).toBe(335)
  const copy = importFile(checkpoint(s), session()).runs[0]
  copy.walls = []
  copy.ores = []
  const unit = copy.tanks[0],
    speed = describe(spec).speed,
    p = rates(copy)
  expect(unit.boostTicks).toBe(335)
  unit.action[1] = 1
  unit.action[14] = 1
  for (let i = 0; i < 35; i++) move(copy, p)
  expect(unit.vy).toBeCloseTo(speed * 3)
  expect(unit.boostTicks).toBe(300)
  copy.ticks += 35
  expect(observe(copy, unit, 1, false)[124]).toBe(0)
  for (let i = 0; i < 300; i++) move(copy, p)
  copy.ticks += 300
  expect(observe(copy, unit, 1, false)[124]).toBe(1)
  expect(unit.vy).toBeCloseTo(speed)
  expect(unit.boostTicks).toBe(0)
  unit.action[1] = 0
  move(copy, p)
  expect(unit.boostTicks).toBe(0)
  unit.action[0] = 1
  move(copy, p)
  expect(unit.boostTicks).toBe(335)
})

const ids = research.map((t) => t.id)
const extended = () => {
  const spec = structuredClone(starter.spec)
  spec.inputs.push('field')
  spec.wires.unshift(107, 108, 110, 122)
  spec.outputs = ['drill', 'drillPower', 'heal', 'fy', 'pickup', 'turn', 'fx', 'fire']
  spec.kit!.core = 9000
  spec.population = 1
  return spec
}

test('Assistant, relay and advanced equipment require spores, material cannot fund them', () => {
  const spores = research.filter((t) => t.currency === 'spores')
  expect(spores.filter((t) => t.branch !== 7).map((t) => t.id)).toEqual([
    'relay',
    'r4',
    'far',
    'swift',
    'hz2',
    'bio',
    'size5',
    'size6',
  ])
  expect(research.every((t) => t.branch !== 7 || t.currency === 'spores')).toBe(true)
  const p = join(newArena(), 'a', 'a')
  p.bank = 1e6
  p.migoDiscovered = true
  p.tech = [...ancestors('diagnose')].filter((k) => k !== 'diagnose')
  const node = spores.find((t) => t.id === 'diagnose')!
  expect(researchBalance(node, p)).toBe(0)
  expect(researchPrice(node)).toBe('1 ✺')
  expect(() => unlock(p, node.id, p.revision)).toThrow('спор')
  p.spores = 1
  unlock(p, node.id, p.revision)
  expect(p.spores).toBe(0)
  expect(p.bank).toBe(1e6)
})

test('armor affects capacity and repair cost, sensor and decision speeds unlock separately', () => {
  const base = structuredClone(starter.spec)
  for (const [armor, mass, count, price] of [
    ['none', 17.2, 12, 3],
    ['front', 23.2, 9, 3],
    ['round', 23.2, 9, 3],
    ['heavy', 31.2, 6, 4],
  ] as const) {
    const spec = structuredClone(base)
    spec.kit!.armor = armor
    const d = validateSpecies(spec, ids)
    expect(d.mass).toBeCloseTo(mass)
    expect(capacity(swarmBudget(['pop4']), emptyUsage, 0, d).count).toBe(count)
    expect(repairQuote(d).price).toBe(price)
    if (armor !== 'none') expect(() => validateSpecies(spec, [])).toThrow()
  }
  const spec = extended()
  spec.kit!.hz = 30
  spec.kit!.scans.field = 30
  for (const missing of ['hz2', 'swift', 'drillPower', 'pickup', 'drill', 'gun', 'heal', 'filters'])
    expect(() =>
      validateSpecies(
        structuredClone(spec),
        ids.filter((id) => id !== missing),
      ),
    ).toThrow()
  expect(validateSpecies(spec, ids).period).toBe(2)
  expect(describe({ ...spec, kit: { ...spec.kit!, core: 1000 } }).hz).toBeLessThan(30)
  expect(limits(ids).ranges).toMatchObject({ hull: [5, 24], ring: [16, 400], lidar: [64, 512] })
  const invalid = { ...spec.kit!, filters: ['migo', 'not-a-signal'] }
  expect(() => validateKit(invalid as never)).toThrow()
  spec.kit!.filters = ['migo', 'shot']
  expect(() =>
    validateSpecies(
      structuredClone(spec),
      ids.filter((id) => id !== 'slot2'),
    ),
  ).toThrow()
})

test.each(['tanh', 'gru'])(
  'extending %s preserves all previous commands including recurrent gates',
  (activation) => {
    const source = structuredClone(starter.spec)
    source.activations[0] = activation
    source.outputs.push('fire')
    source.gains = source.wires.map((_, i) => 1 + i * 0.1)
    const parent = create(source, { seed: 57 })
    const spec = extended()
    spec.activations[0] = activation
    spec.wires.reverse()
    const copy = inherit(parent, spec)
    expect(canInherit(copy.s, source)).toBe(false)
    expect(actionWidth(copy)).toBe(14)
    expect(copy.cont).toEqual([11, 1, 2, 0])
    expect(copy.bin).toEqual([10, 13, 12, 3])
    for (let step = 0; step < 12; step++) {
      const observation = Float32Array.from({ length: 124 }, (_, i) => Math.sin(step * 0.1 + i))
      const before = deterministic(parent, observation)
      const result = deterministic(copy, observation)
      expect(result.slice(0, 6)).toEqual(before)
      expect(result.slice(10)).toEqual(new Float32Array(4))
      expect(copy.memory).toEqual(parent.memory)
    }
    copy.p['hidden.0.bias'][0]++
    expect(copy.p['hidden.0.bias'][0]).not.toBe(parent.p['hidden.0.bias'][0])
  },
)

test('legacy widths, extended Courier release, teaching controls, monitor and saved lessons', () => {
  const original = unpack(starter, [])
  expect(actionWidth(original)).toBe(6)
  expect(widthOf(original.s.wires)).toBe(97)
  const mounted = structuredClone(starter.spec)
  mounted.kit!.mounts = ['drive', null, null, null]
  mounted.outputs.push('mount1')
  expect(actionWidth(create(mounted, { seed: 1 }))).toBe(10)
  const s = session(),
    w = s.runs[0],
    spec = extended()
  spec.kit!.hz = 30
  w.tanks = []
  w.groups = []
  command(s, { op: 'release', weights: 'courier', spec })
  const t = w.tanks[0]
  expect(widthOf(t.l.b.s.wires)).toBe(124)
  const obs = new Float32Array(124).fill(0.25)
  expect(deterministic(t.l.b, obs).slice(0, 6)).toEqual(deterministic(original, obs))
  const details = networkDetails(t.l.b, obs, forward(t.l.b, obs))
  expect(details.commands.find((k) => k.key === slots[11])?.kind).toBe('continuous')
  command(s, { op: 'teach', id: t.id })
  command(s, { op: 'start' })
  command(s, { op: 'control', control: { fx: 0, fy: 0, drill: true, pickup: true, heal: true } })
  expect(playerAction(w, t).slice(10)).toEqual([1, 1, 1, 1])
  tick(w)
  command(s, { op: 'control', control: { fx: 0, fy: 0, drillPower: -0.5 } })
  tick(w)
  expect(t.lesson?.force.slice(10)).toEqual([1, 0.25, 1, 1])
  const saved = importFile(checkpoint(s), session()).runs[0]
  expect(saved.tanks[0].action.length).toBe(14)
  expect(saved.tanks[0].last.length).toBe(124)
})
