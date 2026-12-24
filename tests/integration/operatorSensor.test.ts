import { expect, test } from 'vitest'
import { deploy, join, newArena, step } from '../../src/beta/arena'
import { control, release } from '../../src/beta/operator'
import { limits, starter, validateSpecies } from '../../src/beta/policy'
import { create, deterministic } from '../../src/brain/net'
import { widthOf } from '../../src/engine/design'
import { observe } from '../../src/engine/senses'
import { spawn, world } from '../../src/engine/state'
import { session, command } from '../../src/protocol/session'
import { sensorFrame } from '../../src/protocol/snapshot'
import { checkpoint, exportModel, importFile } from '../../src/storage/codec'
import { symmetry } from '../../src/training/symmetry'

const wires = [125, 126, 127, 128, 129, 130]
const access = ['operator', 'receptor', 'marker']
function escort() {
  const s = structuredClone(starter.spec)
  s.population = 1
  s.inputs = ['operator', 'marker', 'point']
  s.wires = [...wires, 87, 89, 90, 95, 96]
  return s
}

test('operator unlock, independent signal, scan period, network recording and legacy widths', () => {
  const spec = escort()
  expect(limits(['receptor']).wires).not.toContain(125)
  expect(limits(['operator']).wires.filter((i) => i >= 125 && i < 131)).toEqual(wires)
  expect(() => validateSpecies(spec, ['receptor'])).toThrow()
  validateSpecies(spec, access)
  expect(widthOf([124])).toBe(125)
  expect(widthOf([125])).toBe(131)
  expect(symmetry({ ...spec, wires: [129] }).rotation).toBe('half')
  const s = session()
  const w = s.runs[0]
  w.tanks = []
  w.groups = []
  command(s, { op: 'release', spec })
  const t = w.tanks[0]
  t.x = 100
  t.y = 100
  w.operator = { x: 200, y: 100, angle: 0, vx: 120, vy: -60 }
  Object.assign(w.marker, { active: true, x: 100, y: 200 })
  const v = observe(w, t, 1)
  expect(Array.from(v.slice(125))).toEqual([1, 100 / 1024, 1, 0, 0.5, -0.25])
  expect([v[87], v[89], v[90]]).toEqual([1, 0, 1])
  const panel = sensorFrame(t, v)
  expect(panel.inputs.filter((i) => i.group === 'operator').map((i) => i.index)).toEqual(wires)
  expect(Array.from(deterministic(t.l.b, v)).every(Number.isFinite)).toBe(true)
  const copy = importFile(checkpoint(s), session()).runs[0]
  const unit = copy.tanks[0]
  expect(unit.last).toEqual(v)
  copy.operator = null
  copy.ticks += 1
  expect(observe(copy, unit, 1)[125]).toBe(1)
  copy.ticks += 5
  const next = observe(copy, unit, 1)
  expect(Array.from(next.slice(125))).toEqual([0, 0, 0, 0, 0, 0])
  expect(next[87]).toBe(1)
})

test.each([1600, 4096])('operator distance transfers across world sizes and wraps (%i)', (side) => {
  const w = world(42, 'shared', 'Test', [create(escort(), { seed: 1 })], side)
  const t = spawn(w, 0, { x: 30, y: 400 })!
  w.operator = { x: side - 70, y: 400, vx: 0, vy: 0, angle: 0 }
  expect(Array.from(observe(w, t, 1, false).slice(125))).toEqual([1, 100 / 1024, -1, 0, 0, 0])
  if (side === 4096) {
    w.operator.x = 1600
    expect(Array.from(observe(w, t, 1, false).slice(125))).toEqual([1, 1, 1, 0, 0, 0])
  }
})

test('expedition pilots and marks are private to each colony, including launch and exit', () => {
  const a = newArena(71831, 'cradle')
  const players = [join(a, 'A', 'A'), join(a, 'B', 'B')]
  const model = JSON.parse(exportModel(create(escort(), { seed: 3 })))
  for (const p of players) {
    p.tech = access
    p.models.push(model)
    deploy(a, p, 1, 1)
  }
  const run = (n: number) => {
    for (let i = 0; i < n; i++) step(a, () => [0, 0])
    return players.map((p) => a.w.tanks.find((t) => t.species === p.slots[0].id)!.decisionInput!)
  }
  const [one, two] = players
  control(a, one, '1', { op: 'operator', action: 'launch', x: 0, y: 0 })
  expect(run(175).map((v) => v[125])).toEqual([0, 0])
  expect(run(12).map((v) => v[125])).toEqual([1, 0])
  control(a, two, '2', { op: 'operator', action: 'launch', x: 0, y: 0 })
  const { x, y } = a.map.bases[0]
  control(a, one, '1', { op: 'marker', x, y })
  control(a, one, '1', { op: 'operator', action: 'move', x: 1, y: 0 })
  // Scans can fall between decisions on a busy core. Wait through both periods.
  const [first, second] = run(18)
  expect([first[87], first[125], second[87], second[125]]).toEqual([1, 1, 0, 0])
  expect(first[129]).toBeGreaterThan(0)
  release(one, '1')
  expect(run(18).map((v) => v[125])).toEqual([0, 0])
  expect(run(180).map((v) => v[125])).toEqual([0, 1])
  expect(a.w.operator).toBeNull()
})
