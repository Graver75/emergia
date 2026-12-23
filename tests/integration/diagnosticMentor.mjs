// Bundle with esbuild as for tests/integration/mentor.mjs. No external model.
import assert from 'node:assert/strict'
import { mentor } from '../../server/mentor.mjs'
import { diagnostics } from '../../server/diagnostics.mjs'
import { diagnosticTool } from '../../server/mentorDiagnostics.mjs'
import { connect } from '../../server/store.mjs'
import { compactReport, diagnosticRef, resolveProbes } from '../../src/assistant/diagnostics.ts'
if (process.env.DATABASE_URL) throw Error('isolated only')
process.env.EMERGIA_TEST_DB = 'memory://'
const db = await connect()
const uid = 'diagnostic-owner',
  other = 'other-owner',
  user = { id: uid, login: 'bound' }
const tech = ['diagnose', 'mentorMaps', 'mentorStarts', 'density', 'mentorResources']
for (const id of [uid, other]) {
  await db.q('insert into accounts(id,created) values($1,1)', id)
  await db.q('insert into research values($1,$2)', id, JSON.stringify(tech))
}
const sample = {
  decision: 123,
  tick: 738,
  inputs: [1, 0],
  material: 5,
  spores: 0,
  boostTicks: 15,
  fx: 0.012,
  fy: 0,
  prior: [42],
}
let attempts = 0
const ctx = {
  title: 'speedy v15',
  uid,
  frame: {
    decisionCopy: {
      net: { s: { wires: [63, 124, 95], outputs: ['boost'], hidden: [5] }, p: { private: 'weights' } },
      prior: [42],
      telemetry: {
        current: sample,
        history: [{ ...sample, decision: 122, tick: 732, fx: 0.6 }, sample, sample],
      },
    },
  },
  report: {
    title: 'speedy',
    summary: 'Слабая тяга',
    decision: 123,
    tick: 738,
    source: 'expedition',
    version: 15,
    goal: { mode: 'all', rules: [{ kind: 'return', target: 8, seconds: 0, required: true }] },
    findings: [
      {
        id: 'one',
        title: 'Тяга',
        text: 'Тяга мала',
        next: 'Проверить',
        level: 'snapshot',
        severity: 5,
        evidence: ['0,012'],
      },
    ],
    world: 'private',
  },
  probe(a) {
    attempts++
    assert.deepEqual(a, { kind: 'material' })
    return {
      before: { x: 0.012, y: 0, thrust: 0.012 },
      after: { x: 0.6, y: 0, thrust: 0.6 },
      label: 'Без материала',
    }
  },
}
const report = JSON.parse(JSON.stringify(compactReport(ctx)))
const api = await diagnostics(db)
const saved = await api(uid, { action: 'save', owner: uid, report })
assert.deepEqual(saved, await api(uid, { action: 'save', report }))
assert.equal((await api(uid, { action: 'list' })).length, 1)
assert.deepEqual(await api(uid, { action: 'read', id: saved.id }), report)
assert.deepEqual(await api(other, { action: 'list' }), [])
await assert.rejects(api(other, { action: 'read', id: saved.id }))
await assert.rejects(api(other, { action: 'delete', id: saved.id }))
await assert.rejects(api(other, { action: 'save', owner: uid, report }))
await assert.rejects(api(uid, { action: 'save', report: { ...report, weights: [1] } }))
await assert.rejects(
  api(uid, { action: 'save', report: { ...report, findings: [{ ...report.findings[0], prior: [1] }] } }),
)
const ref = JSON.parse(JSON.stringify(diagnosticRef(ctx, 'snapshot-123')))
assert.doesNotMatch(JSON.stringify(ref), /world|private|weights|prior|inputs/)
assert.equal(ref.diagnostic.history.matches, 1)
assert.equal(ref.diagnostic.history.different.decision, 122)
const task = { refs: [ref], reports: [] }
assert.throws(() =>
  diagnosticTool(
    task,
    'planLesson',
    {
      ref: 0,
      goal: { mode: 'all', rules: [{ kind: 'return', target: 13, required: true, seconds: 0 }] },
    },
    tech,
  ),
)
assert.throws(() => diagnosticTool(task, 'probeDecision', { ref: 0, kind: 'memory' }, tech))
assert.throws(() => diagnosticTool(task, 'probeDecision', { ref: 0, kind: 'removeMaterial' }, tech))
assert.match(
  diagnosticTool(task, 'planPairedRuns', { ref: 0, kind: 'removeMaterial' }, tech).status,
  /подтверждение/,
)
assert.throws(() =>
  diagnosticTool(task, 'planLesson', { ref: 0, initial: { material: 8, spores: 5 } }, tech),
)
assert.throws(() => diagnosticTool(task, 'planLesson', { ref: 0, initial: { boostTicks: 345 } }, tech))
assert.throws(() =>
  diagnosticTool(task, 'probeDecision', { ref: 0, kind: 'neuron', index: 0, layer: 0 }, tech),
)
assert.throws(() =>
  diagnosticTool(task, 'planLesson', { ref: 0, initial: { material: 8 } }, ['diagnose']),
)
const layout = [
  { kind: 'spawn', x: 0, y: 0 },
  { kind: 'home', x: 200, y: 0 },
  { kind: 'material', x: -100, y: 0 },
]
const goal = { mode: 'any', rules: [{ kind: 'return', target: 9, required: true, seconds: 10 }] }
const scene = diagnosticTool(
  task,
  'planLesson',
  { ref: 0, initial: { material: 8, boostTicks: 120 }, layout, goal },
  tech,
)
task.reports.push({ name: 'planLesson', args: { ref: 0 }, report: scene })
const moved = diagnosticTool(task, 'buildMap', { ref: 0, move: { index: 1, x: 250, y: 0 } }, tech)
assert.deepEqual(moved.layout, [layout[0], { ...layout[1], x: 250 }, layout[2]])
assert.equal(moved.initial.material, 8)
assert.equal(moved.initial.boostTicks, 120)
assert.deepEqual(moved.goal, goal)
let calls = -1 // admin's two-step capability check uses indexes 0 and 1
const call = (name, opts, id) => ({
  id,
  type: 'function',
  function: { name, arguments: JSON.stringify({ ref: 0, ...opts }) },
})
const ai = await mentor(
  db,
  (fn) => fn(),
  async (p) => {
    calls++
    const reply = { role: 'assistant', content: calls === 1 ? 'Зелёный' : 'Ответ' }
    if (calls === 0) reply.tool_calls = [call('inspectSpecies', {}, 'probe')]
    if (calls === 2) {
      assert.ok(p.tools.some((t) => t.function.name === 'probeDecision'))
      assert.doesNotMatch(JSON.stringify(p.messages), /private|snapshot-123/)
      reply.tool_calls = [
        call('probeDecision', { kind: 'material' }, 'a'),
        call('probeDecision', { kind: 'material' }, 'b'),
        call('findDecisionCases', {}, 'c'),
        call('planPairedRuns', { kind: 'base' }, 'd'),
      ]
    }
    if (calls === 3) {
      const measurements = p.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content))
      assert.equal(measurements[0].after.thrust, 0.6)
      assert.deepEqual(measurements[0], measurements[1])
      assert.equal(measurements[2].matches, 1)
      reply.tool_calls = [call('planLesson', { initial: { material: 8, boostTicks: 120 }, layout }, 'e')]
    }
    return {
      choices: [{ message: reply }],
      usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 },
    }
  },
)
const m = {
  id: 'test',
  name: 'test',
  description: '',
  currency: 'unit',
  input: 0.05,
  output: 1.2,
  markup: 1,
  enabled: false,
}
const c = {
  action: 'configure',
  enabled: true,
  allow: [uid],
  cap: 20,
  bonus: 55,
  daily: 100,
  models: [m],
}
await ai.admin(c)
await ai.admin({ action: 'probe', model: m.id })
m.enabled = true
await ai.admin(c)
const start = {
  action: 'step',
  step: 0,
  text: 'Проверь и сделай урок с 8 материалами',
  refs: [ref],
  id: 'request-123',
  thread: 'thread-123',
  model: m.id,
  budget: 20,
  device: 'first-device',
}
const ask = (b) => ai.handle(user, { ...start, ...b })
await assert.rejects(ask({ refs: [{ ...ref, diagnostic: { ...ref.diagnostic, prior: [1] } }] }))
const first = await ask({})
assert.equal(first.state, 'paused')
assert.equal(first.reports.length, 3)
const cache = new Map([[ref.id, ctx]])
const probes = await resolveProbes(first, cache)
await resolveProbes(first, cache)
assert.equal(attempts, 1)
assert.equal((await ask({})).duplicate, true)
assert.equal(calls, 2)
const second = await ask({ step: 1, probes })
assert.equal(second.reports.at(-1).report.initial.material, 8)
const final = await ask({ step: 2 })
assert.equal(final.state, 'done')
assert.equal(final.reports[0].report.after.thrust, 0.6)
assert.equal((await ask({ step: 2 })).duplicate, true)
assert.equal(calls, 4)
await api(uid, { action: 'delete', id: saved.id })
assert.deepEqual(await api(uid, { action: 'list' }), [])
console.log('diagnostic tools, isolation, local probes and lesson edits OK')
process.exit(0)
