import { expect, test } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { reward } from '../../src/engine/state'
import { tick } from '../../src/engine/loop'

test('frozen checks keep evaluation scores without reward labels or weight updates', () => {
  const s = session(123)
  const w = s.runs[0]
  const t = w.tanks[0]
  reward(w, t, 1, 'pickup')
  expect(snapshot(s).popups.length).toBeGreaterThan(0)
  command(s, { op: 'mode', mode: 'frozen' })
  expect(snapshot(s).popups).toEqual([])
  const score = t.score
  const weights = structuredClone(w.groups.map(g => g.b.p))
  const record = { reward: 0 }
  reward(w, t, -2, 'away', record)
  expect(t.score).toBe(score - 2)
  expect(record.reward).toBe(0)
  for (let i = 0; i < 900; i++) tick(w)
  expect(w.groups.map(g => g.b.p)).toEqual(weights)
  expect(w.popups).toEqual([])
  command(s, { op: 'mode', mode: 'train' })
  reward(w, w.tanks[0], 1, 'pickup')
  expect(snapshot(s).popups).toHaveLength(1)
})
