import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { kill, physics } from '../../src/engine/loop'
import { lessonProgress, startObjectives } from '../../src/engine/objectives'
import { mote } from '../../src/engine/physics'
import { spawn, world } from '../../src/engine/state'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'

function lab(steps?: string[]) {
  const s = session()
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  const w = world(1, 'lesson', 'lesson', [create(spec, { seed: 1 })])
  s.runs = [w]
  w.rewardsEnabled = false
  for (const f of w.sheet.factors) f.on = false
  w.groups[0].cap = 2
  w.home = { x: 360, y: 800 }
  const t = spawn(w, 0, { x: 800, y: 800 })!
  w.course = {
    id: 'course',
    thread: 'lesson',
    index: 0,
    count: 2,
    goal: 'delivery',
    picked: 0,
    delivered: 0,
    cuts: 0,
    reached: false,
    returnHome: false,
    followMarker: false,
  }
  if (steps) w.objectives = startObjectives(steps)
  return { s, w, t }
}

test('one frame can reach the marker, cut ore and pick up the missing four materials', () => {
  const steps = ['marker', 'cut 1', 'collect 4', 'deliver 12']
  const { s, w, t } = lab(steps)
  w.miningRoute = { returnHome: true, followMarker: true }
  Object.assign(w.course!, { goal: 'mining', ...w.miningRoute })
  t.material = 8
  t.action[10] = 1
  const x = t.x + (t.l.b.s.kit?.radius ?? 16) + 10
  w.ores = [{ id: 1, chunks: [{ x, y: t.y, wear: 35 }] }]
  Object.assign(w.marker, { active: true, x, y: t.y })
  mote(w, t, false, false, 0, 0, 0, 3)
  physics(w)
  expect(w.ores).toHaveLength(0)
  expect(t.material).toBe(12)
  expect(snapshot(s).lessonProgress).toEqual({ steps, index: 3, value: 0, passed: false })
  expect(snapshot(s).courseResults[0].passed).toBe(false)
  Object.assign(t, w.home)
  physics(w)
  expect(t.material).toBe(0)
  expect(snapshot(s).lessonProgress).toEqual({ steps, index: 4, value: 0, passed: true })
  expect(snapshot(s).courseResults[0].passed).toBe(true)
})

test('two units cannot pool pickups, deliveries or consecutive steps, and a death clears its attempt', () => {
  const { s, w, t } = lab(['collect 2', 'deliver 2'])
  const other = spawn(w, 0, { x: 600, y: 800 })!
  mote(w, t)
  mote(w, other)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 0, value: 1 })
  mote(w, t)
  other.material = 2
  Object.assign(other, w.home)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 1, value: 0, passed: false })
  expect(snapshot(s).courseResults[0]).toMatchObject({ delivered: 2, passed: false })
  kill(w, t)
  expect(lessonProgress(w)).toMatchObject({ index: 0, value: 1 })
  other.x = 500
  mote(w, other)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 1, value: 0 })
  Object.assign(other, w.home)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 1, value: 1 })
  other.material = 1
  other.spores = 1
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 1, value: 1, passed: false })
  other.material = 2
  physics(w)
  expect(lessonProgress(w)?.passed).toBe(true)
  kill(w, other)
  expect(lessonProgress(w)?.passed).toBe(true)
})

test('only material stored after the waypoint counts, with wrapped distances and fractional pickups', () => {
  const { w, t } = lab(['via 720 0 100', 'collect 1'])
  mote(w, t)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 0, value: 0 })
  t.x = 10
  t.hp = 92.5
  mote(w, t)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 1, value: 0.5 })
  mote(w, t)
  physics(w)
  expect(lessonProgress(w)?.passed).toBe(true)
})

test('demonstrating the beacon trip switches off its signal, restarts the test and cannot pass it', () => {
  const { s, w, t } = lab(['beacon 180 0', 'home'])
  Object.assign(w.marker, { active: true, x: 980, y: 800 })
  t.x = 940
  physics(w)
  expect(w.marker.active).toBe(false)
  expect(lessonProgress(w)?.index).toBe(1)
  command(s, { op: 'teach', id: t.id, on: true })
  expect(w.marker.active).toBe(true)
  expect(lessonProgress(w)?.index).toBe(0)
  physics(w)
  expect(w.marker.active).toBe(false)
  Object.assign(t, w.home)
  physics(w)
  expect(lessonProgress(w)).toMatchObject({ index: 0, passed: false })
  command(s, { op: 'teach', id: t.id, on: false })
  expect(w.marker).toMatchObject({ active: true, x: 980, y: 800 })
  physics(w)
  expect(lessonProgress(w)?.index).toBe(0)
  t.x = 980
  physics(w)
  expect(w.marker.active).toBe(false)
  Object.assign(t, w.home)
  physics(w)
  expect(snapshot(s).courseResults[0]).toMatchObject({ delivered: 0, passed: true })
})

test('manual control, random actions and all units during a demonstration are ineligible', () => {
  const { w, t } = lab(['deliver 1'])
  const other = spawn(w, 0, { x: 600, y: 800 })!
  Object.assign(t, w.home)
  for (const mode of ['manual', 'random', 'train'] as const) {
    w.mode = mode
    w.teacher = mode === 'train' ? other.id : null
    t.material = 2
    physics(w)
    expect(t.material).toBe(0)
    expect(lessonProgress(w)?.passed).toBe(false)
  }
  w.teacher = null
  w.mode = 'frozen'
  t.material = 1
  physics(w)
  expect(lessonProgress(w)?.passed).toBe(true)
})

test('ordinary lessons keep the previous completion rule and no objective progress', () => {
  const { s, w, t } = lab()
  expect(snapshot(s).lessonProgress).toBeNull()
  t.material = 1
  Object.assign(t, w.home)
  physics(w)
  expect(snapshot(s).courseResults[0].passed).toBe(true)
})
