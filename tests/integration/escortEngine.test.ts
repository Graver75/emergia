import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { escortDefaults, escortRequired, escortStage, type EscortMode } from '../../src/assistant/escort'
import { arrange } from '../../src/assistant/lessonMap'
import { startEscort } from '../../src/engine/escort'
import { kill, physics, tick } from '../../src/engine/loop'
import { lessonProgress, startObjectives } from '../../src/engine/objectives'
import { mote } from '../../src/engine/physics'
import { steering } from '../../src/engine/senses'
import { rates, world, type World } from '../../src/engine/state'
import { command, session } from '../../src/protocol/session'
import { checkpoint, importFile } from '../../src/storage/codec'

function lab(mode: EscortMode = 'switch', delay = 0, axis = 0) {
  const s = session()
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  spec.inputs = ['ring', 'body', 'operator', 'marker', 'point']
  spec.wires = [55, 60, 63, 66, 67, 68, 87, 88, 89, 90, 95, 96, 125, 126, 127, 128, 129, 130]
  const w = world(1, 'lesson', 'lesson', [create(spec, { seed: 1 })])
  s.runs = [w]
  for (const f of w.sheet.factors) f.on = false
  const config = { ...escortDefaults, hold: 1, mode, delay, axis }
  const stage = escortStage(config)
  arrange(w, stage.layout, escortRequired(config), 100, false, 'mining', stage)
  w.objectives = startObjectives(stage.checks)
  startEscort(w, config)
  return { s, w, t: w.tanks[0] }
}

function follow(w: World, ticks = 60) {
  const t = w.tanks[0]
  for (let i = 0; i < ticks; i++) {
    Object.assign(t, { x: w.operator!.x - 100, y: w.operator!.y, vx: 0, vy: w.operator!.vy })
    physics(w)
  }
}
function go(w: World, x: number, y: number) {
  Object.assign(w.tanks[0], { x, y, vx: 0, vy: 0 })
}
function cut(w: World, remote = false) {
  const x = remote ? 1040 : 710
  const chunk = w.ores.flatMap((o) => o.chunks).find((p) => p.x === x && Math.abs(p.y - 800) <= 16)!
  chunk.wear = 35
  const t = w.tanks[0]
  go(w, x - (t.l.b.s.kit!.radius + 10), chunk.y)
  t.action[10] = 1
  physics(w)
  t.action[10] = 0
}
function completePickup(w: World) {
  const t = w.tanks[0]
  if (t.material === 0 || lessonProgress(w)?.steps[lessonProgress(w)!.index]?.endsWith('Collect')) {
    mote(w, t)
    physics(w)
  }
}

test('operator moves in all four rotated lanes, switching direction without moving the unit', () => {
  for (let axis = 0; axis < 4; axis++) {
    const { w, t } = lab('follow', 0, axis)
    const { x, y } = w.operator!
    const unit = { x: t.x, y: t.y }
    for (let i = 0; i < 160; i++) physics(w)
    expect(Math.hypot(w.operator!.x - x, w.operator!.y - y)).toBeCloseTo(160)
    for (let i = 0; i < 160; i++) physics(w)
    expect(w.operator!).toMatchObject({ x, y })
    expect(t).toMatchObject({ ...unit, score: 0 })
    expect(lessonProgress(w)).toMatchObject({ passed: false, value: 0 })
  }
})

test('holding the band advances only with motion and leaving it resets the timer', () => {
  const { w, t } = lab('follow')
  follow(w, 30)
  expect(lessonProgress(w)?.value).toBe(0.5)
  t.vy = 0
  physics(w)
  expect(lessonProgress(w)?.value).toBe(0.5)
  t.x = 100
  physics(w)
  expect(lessonProgress(w)?.value).toBe(0)
  follow(w)
  expect(lessonProgress(w)).toMatchObject({ passed: true })
})

test('only mining by the active target advances the lesson. Delay survives a checkpoint', () => {
  const { w, s, t } = lab('switch', 2)
  follow(w)
  expect(lessonProgress(w)?.index).toBe(1)
  const score = t.score
  cut(w, true)
  expect(t.score).toBeCloseTo(score)
  expect(lessonProgress(w)?.index).toBe(1)
  cut(w)
  completePickup(w)
  expect(lessonProgress(w)).toMatchObject({ index: 3, escort: { marked: false, remaining: 2 } })
  for (let i = 0; i < 119; i++) physics(w)
  expect(w.marker.active).toBe(false)
  const next = importFile(checkpoint(s), session()).runs[0]
  physics(next)
  expect(next.marker).toMatchObject({ x: 1040, y: 800, active: true })
  cut(next, true)
  completePickup(next)
  expect(lessonProgress(next)).toMatchObject({ index: 6, passed: false, escort: { marked: false } })
  physics(next)
  expect(lessonProgress(next)?.passed).toBe(false)
  follow(next, 1)
  expect(lessonProgress(next)?.passed).toBe(true)
})

test('delivery requires a full load in one trip, then drops the signal and checks regroup', () => {
  const { w, t } = lab('delivery')
  go(w, w.home!.x, w.home!.y)
  t.material = 12
  physics(w)
  expect(w.groups[0].stats.delivery).toBeUndefined()
  follow(w)
  cut(w)
  completePickup(w)
  expect(w.marker.active).toBe(true)
  cut(w, true)
  completePickup(w)
  expect(lessonProgress(w)?.index).toBe(6)
  go(w, w.home!.x, w.home!.y)
  physics(w)
  expect(t.material).toBe(0)
  expect(w.marker.active).toBe(true)
  t.material = 12
  physics(w)
  expect(w.marker.active).toBe(false)
  expect(w.groups[0].stats.delivery.at(-1)?.sum).toBe(60)
  expect(lessonProgress(w)).toMatchObject({ index: 7, passed: false })
  follow(w, 1)
  expect(lessonProgress(w)?.passed).toBe(true)
})

test('checkpoint preserves a paused hold, rejects an invalid timer and discards a partial manual delivery', () => {
  const { s, w, t } = lab('delivery', 2)
  follow(w, 24)
  const saved = checkpoint(s)
  expect(lessonProgress(importFile(saved, session()).runs[0])?.value).toBeCloseTo(0.4)
  const broken = JSON.parse(saved)
  broken.state.runs[0].escort.signalAt = 9000
  expect(() => importFile(JSON.stringify(broken), session())).toThrow()
  command(s, { op: 'teach', id: t.id, on: true })
  follow(w)
  cut(w)
  completePickup(w)
  for (let i = 0; i < 120; i++) physics(w)
  cut(w, true)
  completePickup(w)
  go(w, w.home!.x, w.home!.y)
  physics(w)
  expect(w.escort!.demo.index).toBe(6)
  expect(w.escort!.demo.value).toBeGreaterThan(0)
  const next = importFile(checkpoint(s), session()).runs[0]
  expect(lessonProgress(next)).toMatchObject({ index: 0, escort: { marked: false, demoIndex: 0 } })
})

test('one-zone exercises finish without any unrelated marker or delivery', () => {
  const local = lab('local').w
  follow(local)
  cut(local)
  completePickup(local)
  expect(lessonProgress(local)).toMatchObject({ index: 3, passed: true, escort: { marked: false } })
  const remote = lab('signal').w
  expect(remote.marker.active).toBe(true)
  cut(remote, true)
  completePickup(remote)
  expect(lessonProgress(remote)).toMatchObject({ index: 3, passed: true })
})

test('manual demo drives both signal transitions but never passes or leaves a depleted field', () => {
  const { s, w, t } = lab()
  command(s, { op: 'teach', id: t.id, on: true })
  follow(w)
  cut(w)
  completePickup(w)
  expect(lessonProgress(w)).toMatchObject({
    index: 0,
    passed: false,
    escort: { showing: true, demoIndex: 3, marked: true },
  })
  cut(w, true)
  completePickup(w)
  expect(w.marker.active).toBe(false)
  follow(w, 1)
  expect(lessonProgress(w)).toMatchObject({ index: 0, passed: false, escort: { demoIndex: 7 } })
  command(s, { op: 'teach', id: t.id, on: false })
  expect(lessonProgress(w)).toMatchObject({
    index: 0,
    passed: false,
    escort: { showing: false, demoIndex: 0 },
  })
  expect(w.ores.map((o) => o.chunks.length)).toEqual([5, 3])
  expect(t).toMatchObject({ x: 520, y: 800, material: 0 })
  expect(w.loot).toHaveLength(0)
})

test('death, early depletion, full bag off course and restart cannot leave a blocked exercise', () => {
  const { s, w, t } = lab()
  w.ores = w.ores.slice(0, 1)
  physics(w)
  expect(w.ores.map((o) => o.chunks.length)).toEqual([5, 3])
  t.material = 12
  physics(w)
  expect(t.material).toBe(0)
  follow(w)
  cut(w)
  completePickup(w)
  kill(w, t)
  for (let i = 0; i < 190; i++) physics(w)
  expect(w.tanks[0]).toMatchObject({ x: 520, y: 800, material: 0 })
  expect(lessonProgress(w)).toMatchObject({ index: 0, escort: { marked: false } })
  command(s, { op: 'restart' })
  const next = s.runs[0]
  expect(next.tanks[0]).toMatchObject({ x: 520, y: 800, material: 0 })
  expect(next.ores.map((o) => o.chunks.length)).toEqual([5, 3])
  expect(next.operator).toMatchObject({ x: 620, y: 720 })
  expect(lessonProgress(next)).toMatchObject({ index: 0, escort: { marked: false } })
})

test('local mining rewards closing the distance, charges retreat only during cutting and cannot farm a loop', () => {
  const { w, t } = lab('local')
  const p = rates(w)
  const g = w.groups[0]
  function sense(x: number) {
    go(w, x, 800)
    steering(w, t, p)
  }
  sense(665)
  sense(680)
  expect(g.stats.approachOre).toBeUndefined()
  follow(w)
  sense(665)
  sense(680)
  const gain = g.stats.approachOre[0].sum
  expect(gain).toBeGreaterThan(0)
  sense(665)
  expect(g.stats.awayOre[0].sum).toBeCloseTo(-gain)
  w.objectives!.units[t.id].index = 2
  sense(680)
  sense(665)
  expect(g.stats.awayOre[0].count).toBe(1)
  expect(g.stats.approachOre[0].count).toBe(1)
})

test('old mining lesson receives the retreat rule once and remembers a manual opt-out', () => {
  const { s, w } = lab('local')
  follow(w)
  w.sheet.penalties = w.sheet.penalties.filter(r => r.key !== 'awayOre')
  delete w.groups[0].overrides.awayOre
  const loaded = importFile(checkpoint(s), session())
  const g = loaded.runs[0].groups[0]
  expect(g.overrides.awayOre).toBeGreaterThan(0)
  expect(lessonProgress(loaded.runs[0])?.index).toBe(1)
  g.overrides.awayOre = 0
  expect(importFile(checkpoint(loaded), session()).runs[0].groups[0].overrides.awayOre).toBe(0)
})

test('course counts completed non-empty recorded demonstrations, independently of replay steps', () => {
  const { s, w, t } = lab('local')
  w.course = { id: 'course', thread: 'thread', index: 1, count: 2, goal: 'mining',
    returnHome: false, followMarker: false, picked: 0, delivered: 0, cuts: 0, reached: false }
  function show(frames: number) {
    command(s, { op: 'teach', id: t.id, on: true })
    for (let i=0; i<frames; i++) tick(w)
    command(s, { op: 'teach', id: t.id, on: false })
  }
  show(0)
  expect(w.course.demonstrations ?? 0).toBe(0)
  show(18)
  show(13)
  expect(w.course.demonstrations).toBe(2)
  for (let i=0; i<5; i++) tick(w)
  expect(w.course.demonstrations).toBe(2)
  expect(importFile(checkpoint(s), session()).runs[0].course?.demonstrations).toBe(2)
})

test('restart preserves custom penalties and the two operator coefficients', () => {
  const {s,w}=lab('local')
  expect(w.groups[0].overrides).toMatchObject({fullPickup:0,drillFull:0})
  w.groups[0].overrides.fullPickup=0.25
  w.escort!.rates={escortPace:0.2,escortRange:0}
  command(s,{op:'restart'})
  const saved=importFile(checkpoint(s),session()).runs[0]
  expect(saved.escort?.rates).toEqual({escortPace:0.2,escortRange:0})
  expect(saved.groups[0].overrides.fullPickup).toBe(0.25)
  expect(lab('delivery').w.groups[0].overrides).toMatchObject({fullPickup:0.5,drillFull:0.5})
})
