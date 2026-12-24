import { wantsMap } from '../../src/assistant/mapCommands'
import { test, expect } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create, deterministic } from '../../src/brain/net'
import {
  courseDesign,
  uniqueDesignReports,
  returnPatch,
  analyze,
  episodeMoment,
  design,
  route,
  inspectDesign,
} from '../../src/assistant/science'
import { world, spawn } from '../../src/engine/state'
import { advanceDrill } from '../../src/engine/loop'
test('assistant configures a course without dropping unrelated paths or bypassing research', () => {
  const original = structuredClone(starter.spec)
  original.routes = [{ wire: 95, to: [0, -1] }]
  const routes = [{ wire: 96, to: [0, -1], gate: 147 }]
  const proposal = courseDesign(original, [{ goal: 'delivery' }], [], { routes })
  expect(proposal.spec.routes).toEqual([...original.routes, ...routes])
  expect(proposal.spec.wires).toContain(147)
  expect(proposal.reset).toBe(false)
  expect(design(original, proposal.patch, []).spec).toEqual(proposal.spec)
  expect(design(proposal.spec, {routes: [{wire:96,to:[0]}]}, []).spec.routes).toEqual(original.routes)
  expect(() => design(original, {routes:[{wire:95,to:[0],gate:148}]}, [])).toThrow()
  expect(original.wires).not.toContain(147)
  expect(wantsMap('Направь вход к базе по X во второй слой при полном мешке', true)).toBe(false)
})
test('mentor design reports follow research without changing the blueprint', () => {
  const spec = structuredClone(starter.spec)
  expect(inspectDesign(spec, [])).toEqual({})
  const report = inspectDesign(spec, ['mentorKit', 'mentorFleet'])
  expect(report.audit.map((a) => a.missing.length)).toEqual([0, 0, 3])
  expect(report.fleet.count).toBe(3)
  expect(spec).toEqual(starter.spec)
})
test('home proposal extends the draft without changing its original or bypassing research', () => {
  const spec = structuredClone(starter.spec)
  spec.wires = [63, 66, 67, 68]
  spec.outputs = ['fx']
  spec.kit.source = 'marker'
  const patch = returnPatch(spec)
  const next = design(spec, patch, [])
  expect(next.reset).toBe(false)
  expect(next.spec.kit.source).toBe('home')
  expect(next.spec.wires).toEqual([55, 63, 66, 67, 68, 95, 96])
  expect(next.spec.outputs).toEqual(['fx', 'fy'])
  expect(spec.wires).toHaveLength(4)
  expect(returnPatch(next.spec)).toEqual({})
  expect(() => design(spec, { ...patch, ring: 320 }, [])).toThrow()
})
test('merge duplicate designs per attachment but preserve alternatives and measurements', () => {
  const refs = [{ spec: starter.spec }, { spec: starter.spec }]
  const proposal = (ref, patch) => ({ name: 'proposeDesign', args: { ref }, report: { patch } })
  const a = proposal(0, { wires: [55, 63] })
  const same = proposal(0, { source: 'home', wires: [55, 63], outputs: ['fx', 'fy'] })
  const other = proposal(1, { wires: [55, 63] })
  const reordered = proposal(0, { wires: [63, 55] })
  const measure = { name: 'measureSignal' }
  expect(uniqueDesignReports([a, measure, same, other, reordered], refs)).toEqual([
    a,
    measure,
    other,
    reordered,
  ])
})
test('duplicate measurements collapse, preserving different times, inputs and recordings', () => {
  const measure = (extra = {}) => ({
    name: 'measureSignal',
    args: { kind: 'material', ref: 0, index: 0, ...extra },
  })
  const history = [
    measure(),
    measure({ index: 1, start: 0, end: 30 }),
    measure({ start: 24, end: 28 }),
    measure({ start: 27, end: 27 }),
    measure({ ref: 1 }),
    measure({ kind: 'input' }),
  ]
  expect(uniqueDesignReports(history, [])).toEqual([history[0], ...history.slice(2)])
})
const rights = ['diagnose', 'intervention']
for (const activation of ['gru', 'tanh']) {
  test(activation + ' recorded interventions preserve source and previous memory', () => {
    const spec = structuredClone(starter.spec)
    spec.activations = [activation]
    const b = create(spec, { seed: 123 })
    const clip = {
      tank: 56,
      actors: { 56: { version: 0 } },
      models: [{ spec, weights: b.p }],
      start: 0,
      end: 60,
      frames: [],
    }
    for (let k = 0; k <= 60; k += 6) {
      const obs = new Float32Array(107)
      obs[55] = obs[63] = obs[67] = 1
      obs[66] = k / 120
      const action = deterministic(b, obs)
      clip.frames.push({
        k,
        poses: [[56, 0, 0, 0, 12, 100, 2]],
        commands: [[56, action, obs, b.lastMemory]],
      })
    }
    const moment = episodeMoment(clip, 11)
    expect(moment.decision.seconds).toBe(0.1)
    expect(moment.pose.cargo).toBe(12)
    expect(moment.decision.signals).toHaveLength(spec.wires.length)
    expect(JSON.stringify(moment)).not.toContain('weights')
    expect(() => episodeMoment(clip, 61)).toThrow()
    expect(() => episodeMoment(clip, -1)).toThrow()
    const shifted = {
      ...clip,
      start: 661000,
      end: 661060,
      frames: clip.frames.map((f) => ({ ...f, k: f.k + 661000 })),
    }
    const summary = analyze(shifted, rights, null)
    expect(summary.rangeSeconds).toEqual([0, 1])
    expect(summary.inputs.map((x) => x.wire)).toEqual(spec.wires)
    expect(analyze(shifted, rights, { kind: 'input', index: 0, start: 0.3, end: 0.3 }).matched).toBe(1)
    expect(() =>
      analyze(shifted, rights, { kind: 'input', index: 0, start: 661000, end: 661060 }),
    ).toThrow()
    const before = JSON.stringify(clip)
    for (const kind of ['input', 'neuron', 'link', 'material']) {
      const probe = { kind, index: 0 }
      const report = analyze(clip, rights, probe)
      expect(report.fullFrame.hp).toBe(100)
      expect(report.matched).toBe(11)
      expect(report.example).toBeTruthy()
      expect(JSON.stringify(clip)).toBe(before)
      expect(() => analyze(clip, [], probe)).toThrow()
    }
    clip.frames[0].commands[0][1][0] += 1
    expect(analyze(clip, rights, { kind: 'link', index: 0 }).matched).toBe(10)
  })
}
test('construction and research limits', () => {
  expect(() => design(starter.spec, { weights: [] }, [])).toThrow()
  expect(() => design(starter.spec, { ring: 120 }, [])).toThrow()
  expect(design(starter.spec, { ring: 120 }, ['r1']).reset).toBe(false)
  expect(design(starter.spec, { hidden: [4] }, []).reset).toBe(true)
  expect(route('intervention', ['diagnose'])).toMatchObject({ total: 0, spores: 1 })
})
test('full bag with distractions on each reset', () => {
  const b = create(starter.spec, { seed: 1 }, starter.weights),
    w = world(1, 'lesson', 'lesson', [b])
  w.home = { x: 800, y: 800 }
  spawn(w, 0, w.home)
  w.drill = { distance: 120, loaded: true, scatter: true, level: 0 }
  for (let i = 0; i < 5; i++) {
    advanceDrill(w, true)
    expect(w.tanks[0].material).toBe(12)
    expect(w.loot.length).toBe(3)
  }
})
