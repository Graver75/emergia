import { test, expect } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { tick } from '../../src/engine/loop'
import { checkpoint, importFile } from '../../src/storage/codec'
import { agreement, addExample, recording, sampleLimit } from '../../src/training/results'
import { review } from '../../src/training/demo'
import { create } from '../../src/brain/net'
function net() {
  const b = create(
    {
      ...session().runs[0].groups[0].b.s,
      outputs: ['fx', 'fy', 'turn', 'mount1'],
      kit: { ...standard(), mounts: ['drive', null, null, null] },
    },
    { seed: 11 },
  )
  for (const a of Object.values(b.p)) a.fill(0)
  return b
}
import { standard } from '../../src/engine/design'
const sample = (x = 0, y = 0, t = 0, k = 0) => ({
  obs: new Float32Array(107),
  force: [x, y, t, 0, 0, 0, k, 0, 0, 0],
})
test('rest alone gives no score, motion uses vector distance and turn is separate', () => {
  const b = net()
  expect(agreement(b, [sample()]).score).toBeNull()
  b.p['policy_mean.bias'].set([Math.atanh(0.5), 0, 10])
  const a = agreement(b, [sample(1, 0, 1), sample()])
  expect(a.parts[0].value).toBeCloseTo(0.5)
  expect(a.score).toBeCloseTo(0.75)
  expect(agreement(b, [sample(-1)]).score).toBe(0)
  b.p['policy_mean.bias'].set([10, 10, 0])
  expect(agreement(b, [sample(Math.SQRT1_2, Math.SQRT1_2)]).score).toBeCloseTo(1)
})
test('button F1 counts misses and false activations without rewarding true negatives', () => {
  const b = net(),
    items = [sample(0, 0, 0, 1), sample(), sample()]
  b.p['policy_binary.bias'][0] = 1
  expect(agreement(b, items).score).toBe(0.5)
  b.p['policy_binary.bias'][0] = -1
  expect(agreement(b, items).score).toBe(0)
})
test('the sample is bounded and deterministic', () => {
  const set = recording()
  for (let i = 0; i < 2000; i++) addExample(set, sample(i))
  expect(set.items).toHaveLength(sampleLimit)
  expect(set.items.some((x) => x.force[0] > 1800)).toBe(true)
})
test('same data before, after showing and after replay, including a mid-replay reload', () => {
  const s = session(),
    w = s.runs[0],
    t = w.tanks[0],
    g = w.groups[t.species]
  command(s, { op: 'teach', id: t.id })
  command(s, { op: 'control', control: { fx: 1, fy: 0 } })
  for (let i = 0; i < 60; i++) tick(w)
  command(s, { op: 'teach', id: t.id, on: false })
  expect(g.demo.report).toMatchObject({
    examples: 10,
    checked: 10,
    ticks: 60,
    state: 'running',
    steps: 0,
  })
  expect(g.demo.report!.before.score).not.toBeNull()
  review(w, g, 4)
  const copy = importFile(checkpoint(s), session()),
    after = copy.runs[0].groups[t.species]
  review(copy.runs[0], after, 2396)
  expect(after.demo.report).toMatchObject({
    state: 'done',
    steps: 2400,
    before: g.demo.report!.before,
    shown: g.demo.report!.shown,
  })
  expect(after.demo.report!.after).toEqual(agreement(after.b, g.demo.probe!))
  expect(importFile(checkpoint(copy), session()).runs[0].groups[t.species].demo.report).toEqual(
    after.demo.report,
  )
  command(s, { op: 'practice', index: t.species, remaining: 0 })
  expect(g.demo.report).toMatchObject({ steps: 4, state: 'stopped' })
  command(s, { op: 'practice', index: t.species, remaining: 2 })
  review(w, g)
  expect(g.demo.report!.shown).toBeUndefined()
  expect(g.demo.report!.state).toBe('done')
})
