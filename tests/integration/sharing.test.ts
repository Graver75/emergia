import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create, type Spec } from '../../src/brain/net'
import { kill } from '../../src/engine/loop'
import { spawn, world } from '../../src/engine/state'
import { command, session } from '../../src/protocol/session'
import { checkpoint, importFile } from '../../src/storage/codec'
import {
  deliveryValue,
  improves,
  progressSharing,
  scheduleSharing,
  sharingProgress,
  watchLaboratory,
} from '../../src/training/sharing'

test('early unloads matter even at the same score, splitting cargo does not', () => {
  const slow = { score: 10, deaths: 0, delivered: 2, deliveryIndex: deliveryValue(2, 900, 900) }
  const fast = { ...slow, deliveryIndex: deliveryValue(2, 450, 900) }
  expect(fast.deliveryIndex).toBeCloseTo(2.2)
  expect(deliveryValue(1, 450, 900) * 2).toBeCloseTo(fast.deliveryIndex)
  expect(improves(slow, fast, true, true)).toBe(true)
  expect(improves(slow, fast, true, false)).toBe(false)
  expect(improves(fast, { ...slow, score: 20 }, true, true)).toBe(false)
  expect(improves(fast, { ...slow, score: 20 }, true, false)).toBe(true)
  expect(improves(slow, { ...fast, delivered: 1.9, score: 20 }, true, true)).toBe(false)
  expect(improves(slow, { ...fast, score: 9 }, true, true)).toBe(false)
})

test('timing preference is saved per species and cancels a stale trial', () => {
  const { s, w, g } = setup()
  scheduleSharing(w, 3600)
  command(s, { op: 'protectDelivery', index: 0, on: true, timed: false })
  expect(progressSharing([w], Infinity)).toBe(false)
  expect(g.merges).toBe(0)
  expect(importFile(checkpoint(s), session()).runs[0].groups[0].timedDelivery).toBe(false)
})

function setup() {
  const s = session()
  const b = create(structuredClone(starter.spec) as Spec, { seed: 7 })
  b.s.seeded = b.s.population = 2
  for (const a of Object.values(b.p)) a.fill(0)
  const w = world(731, 'material', 'lab', [b])
  s.runs = [w]
  watchLaboratory(w)
  w.home = { x: 800, y: 800 }
  for (const row of Object.values(w.sheet).flat()) row.on = row.key === 'delivery'
  const g = w.groups[0]
  g.overrides.delivery = 2
  const t = spawn(w, 0, { x: 680, y: 800 })!
  t.material = 2
  t.l.b.p['policy_mean.bias'][0] = 1
  t.l.updates = 3
  return { s, w, g, t }
}
test('promote a live learner only after the full comparison; do not apply it again at death', () => {
  const { s, w, g, t } = setup()
  const old = structuredClone(g.b.p)
  scheduleSharing(w, 3599)
  expect(sharingProgress(g)).toBeUndefined()
  scheduleSharing(w, 1)
  expect(sharingProgress(g)?.total).toBe(1)
  expect(g.merges).toBe(0)
  const rng = structuredClone(w.stream)
  expect(progressSharing([w], Infinity)).toBe(true)
  expect(w.stream).toEqual(rng)
  expect(w.ticks).toBe(0)
  expect(t.material).toBe(2)
  expect(g.deaths).toBe(0)
  expect(g.merges).toBe(1)
  expect(g.sharing?.previous).toEqual(old)
  expect(g.b.p).toEqual(t.l.b.p)
  expect(g.b.p).not.toBe(t.l.b.p)
  expect(g.sharing?.winner).toBe(t.id)
  command(s, { op: 'protectDelivery', index: 0, on: false })
  const restored = importFile(checkpoint(s), session()).runs[0]
  expect(restored.groups[0].protectDelivery).toBe(false)
  expect(restored.groups[0].sharing?.previous).toEqual(old)
  watchLaboratory(restored)
  kill(restored, restored.tanks[0])
  scheduleSharing(restored, 3600)
  expect(progressSharing([restored], Infinity)).toBe(false)
  expect(restored.groups[0].merges).toBe(1)
  expect(restored.groups[0].rejected).toBe(0)
})

test('retirement goes through the same gate and cannot overwrite the winning policy with a tie', () => {
  const { w, g, t } = setup()
  const other = spawn(w, 0, { x: 620, y: 800 })!
  other.material = 1
  other.l.updates = 1
  kill(w, t)
  expect(g.merges).toBe(0)
  scheduleSharing(w, 0)
  progressSharing([w], Infinity)
  expect(g.merges).toBe(1)
  kill(w, other)
  scheduleSharing(w, 0)
  progressSharing([w], Infinity)
  expect(g.merges).toBe(1)
  expect(g.rejected).toBe(1)
  expect(g.b.p).toEqual(t.l.b.p)
})

test('a swarm validates the winner without touching either live learner', () => {
  const { w, g, t } = setup()
  const other = spawn(w, 0, { x: 620, y: 800 })!
  other.material = 1
  const live = structuredClone(other.l.b.p)
  scheduleSharing(w, 3600)
  progressSharing([w], Infinity)
  expect(g.sharing?.winner).toBe(t.id)
  expect(g.merges).toBe(1)
  expect(other.l.b.p).toEqual(live)
  expect(w.delivered).toBe(0)
  expect(w.tanks.map((x) => x.material)).toEqual([2, 1])
  scheduleSharing(w, 3600)
  expect(sharingProgress(g)).toBeUndefined()
})

test('delivery protection is optional, regressions in score and deaths still fail', () => {
  const old = { score: 10, delivered: 3, deaths: 0 }
  const next = { score: 12, delivered: 2, deaths: 0 }
  expect(improves(old, next, true)).toBe(false)
  expect(improves(old, next, false)).toBe(true)
  expect(improves(old, { ...next, deaths: 1 }, false)).toBe(false)
  expect(improves(old, { ...next, score: 10.01 }, false)).toBe(false)
})

test('manual training, frozen trials and a change of protection invalidate stale proposals', () => {
  const { s, w, g, t } = setup()
  w.mode = 'frozen'
  scheduleSharing(w, 3600)
  expect(sharingProgress(g)).toBeUndefined()
  w.mode = 'train'
  scheduleSharing(w, 3600)
  command(s, { op: 'protectDelivery', index: 0, on: false })
  expect(progressSharing([w], Infinity)).toBe(false)
  scheduleSharing(w, 3600)
  w.teacher = t.id
  expect(progressSharing([w], Infinity)).toBe(false)
  expect(g.merges).toBe(0)
  expect(t.l.tested).toBe(0)
})
