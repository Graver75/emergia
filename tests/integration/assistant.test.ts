import { expect, test } from 'vitest'
import { compareDelivery } from '../../src/training/compare'
import { lessonPlanner } from '../../src/assistant/lessons'
import type { Proposal } from '../../src/assistant/protocol'
import { session } from '../../src/protocol/session'
import { starter, unpack } from '../../src/beta/policy'
import { world } from '../../src/engine/state'
import { checkpoint, importFile } from '../../src/storage/codec'
const delivery: Proposal = { tool: 'lesson', version: 1, goal: 'delivery' }
function setup() {
  const s = session(12)
  s.runs = [world(12, 'shared', 'home', [unpack(starter, 0)])]
  return s
}
test.each(['delivery', 'wall', 'ore'] as const)(
  'preview and confirm %s on independent copy',
  (goal) => {
    const s = setup(),
      planner = lessonPlanner(),
      old = checkpoint(s)
    const report = planner.preview(s, 0, { ...delivery, goal }, 'abc', 0)
    expect(checkpoint(s)).toBe(old)
    expect(report.warnings.length === 0).toBe(goal === 'delivery')
    expect(JSON.stringify(report)).not.toContain('weights')
    planner.confirm(s, 'abc', 0)
    const w = s.runs[1]
    expect(s.active).toBe(1)
    expect(s.paused).toBe(true)
    expect(w.teacher).toBe(w.tanks[0].id)
    expect(w.groups[0].b.p).not.toBe(s.runs[0].groups[0].b.p)
    if (goal === 'ore') {
      expect(w.ores.length).toBeGreaterThan(0)
      expect(w.loot.length).toBe(0)
    }
    if (goal === 'delivery') expect(w.drill?.auto).toBe(true)
    if (goal === 'wall') expect(w.walls.length).toBeGreaterThan(0)
    expect(() => planner.confirm(s, 'abc', 0)).toThrow()
    expect(importFile(checkpoint(s), session()).runs).toHaveLength(2)
  },
)
test('reject foreign commands, stale context, locked parts and wrong tickets', () => {
  const s = setup(),
    planner = lessonPlanner()
  for (const p of [
    { ...delivery, op: 'publish' },
    { ...delivery, goal: '__proto__' },
    { ...delivery, version: 2 },
  ]) {
    expect(() => planner.preview(s, 0, p as Proposal, 'bad', 0)).toThrow()
  }
  planner.preview(s, 0, delivery, 'one', 0)
  expect(() => planner.confirm(s, 'wrong', 0)).toThrow()
  planner.preview(s, 0, delivery, 'two', 0)
  s.runs[0].groups[0].b.s.kit!.radius = 12
  expect(() => planner.confirm(s, 'two', 0)).toThrow()
  expect(() => planner.preview(s, 0, delivery, 'three', 0)).toThrow()
  expect(s.runs).toHaveLength(1)
})

test('paired delivery repeats the same four worlds without changing the source', () => {
  const s = setup()
  const b = s.runs[0].groups[0].b
  const original = checkpoint(s)
  const trial = compareDelivery(b, b, 6)
  let result = trial.next()
  while (!result.done) result = trial.next()
  expect(result.value.trials.map((t) => t.seed)).toEqual([9301, 9302, 9303, 9304])
  for (const t of result.value.trials) expect(t.before).toBe(t.after)
  expect(result.value.trials.reduce((sum, t) => sum + t.before, 0)).toEqual(result.value.scores[0])
  expect(checkpoint(s)).toBe(original)
}, 20000)
