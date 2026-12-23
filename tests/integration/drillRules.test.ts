import { expect, test } from 'vitest'
import { starter } from '../../src/beta/policy'
import { appearance } from '../../src/beta/appearance'
import { frame, newArena } from '../../src/beta/arena'
import { create } from '../../src/brain/net'
import { drill } from '../../src/engine/living'
import { physics } from '../../src/engine/loop'
import { execute, objects } from '../../src/engine/physics'
import { drillPreset, requires, totals } from '../../src/engine/rules'
import { steering } from '../../src/engine/senses'
import { rates, spawn, world } from '../../src/engine/state'
import { command, session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { restore } from '../../src/storage/codec'

function miner() {
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill', 'drillPower')
  spec.inputs.push('field')
  spec.wires = [55, 60, 67, 68, 111, 112, 113]
  spec.kit!.core = 2500
  return spec
}
function setup() {
  const w = world(17, 'lab', 'Пила', [create(miner(), { seed: 1 })])
  for (const f of w.sheet.factors) f.on = false
  const t = spawn(w, 0, { x: 200, y: 200 })!
  const g = w.groups[0]
  g.overrides = { ...drillPreset }
  const chunk = { x: 226, y: 200, wear: 0 }
  w.ores.push({ id: w.obj++, chunks: [chunk] })
  return { w, t, g, chunk, p: rates(w) }
}

test('saw rotation follows actual power in lab and expedition frames and stops on lockout', () => {
  const { w, t } = setup()
  const run = session()
  run.runs[run.active] = w
  const arena = newArena(71831, 'cradle')
  arena.w = w
  for (let i = 0; i < 12; i++) drill(w, t, 0.5)
  const half = t.sawAngle!
  expect(half).toBeCloseTo(Math.PI / 4)
  expect(snapshot(run).tanks[0]).toMatchObject({ sawPower: 0.5, sawAngle: half })
  const row = frame(arena).tanks[0]
  expect(row[14]).toBe(0.5)
  expect(row[17]).toBeCloseTo(half)
  expect(row[16]).toBeUndefined()
  for (let i = 0; i < 12; i++) drill(w, t, 1)
  expect(t.sawAngle).toBeCloseTo(3 * half)
  const stopped = t.sawAngle
  drill(w, t, 0)
  expect(t.sawPower).toBe(0)
  t.drillLocked = true
  t.drillHeat = 100
  drill(w, t, 1)
  expect(t.sawAngle).toBe(stopped)
  expect(frame(arena).tanks[0][14]).toBe(0)
})

test('only a completed cut produces one short-lived burst at the crystal, independent of frame rate', () => {
  const { w, t, chunk } = setup()
  const run = session()
  run.runs[run.active] = w
  for (let i = 0; i < 35; i++) drill(w, t, 1)
  expect(snapshot(run).oreBreaks).toBeUndefined()
  drill(w, t, 1)
  const cuts = [{ x: chunk.x, y: chunk.y, tick: w.ticks }]
  expect(snapshot(run).oreBreaks).toEqual(cuts)
  w.ticks += 31
  expect(snapshot(run).oreBreaks).toEqual(cuts)
  w.ticks++
  expect(snapshot(run).oreBreaks).toBeUndefined()
})

test('expedition artwork carries the saw but keeps the power channel private', () => {
  const design = miner()
  expect(appearance(design).outputs).toContain('drill')
  expect(appearance(design).outputs).not.toContain('drillPower')
  design.outputs = ['fx', 'fy']
  expect(appearance(design).outputs).not.toContain('drill')
})

test('progress follows actual wear and is shared, with exactly one completion bonus', () => {
  const { w, t, g, p, chunk } = setup()
  const peer = spawn(w, 0, { x: 252, y: 200 })!
  for (let i = 0; i < 35; i++) drill(w, t, 0.5, p)
  expect(chunk.wear).toBe(17.5)
  expect(t.score).toBeCloseTo((0.3 * 17.5) / 36)
  expect(g.stats.ore).toBeUndefined()
  for (let i = 0; i < 19; i++) drill(w, peer, 1, p)
  expect(peer.score).toBeCloseTo(0.5 + (0.3 * 18.5) / 36)
  expect(w.ores).toHaveLength(0)
  expect(totals(g, w.ticks).drillProgress.sum).toBeCloseTo(0.3)
  expect(totals(g, w.ticks).ore).toEqual({ count: 1, sum: 0.5 })
  expect(g.oreHits).toBe(1)
})

test('idle penalty scales with time and power, overheat is charged once per lockout', () => {
  const { w, t, g, p } = setup()
  w.ores = []
  for (let i = 0; i < 60; i++) drill(w, t, 0.5, p)
  expect(t.score).toBeCloseTo(-0.075)
  t.drillHeat = 99.9
  drill(w, t, 1, p)
  expect(t.drillLocked).toBe(true)
  const before = t.score
  expect(before).toBeCloseTo(-0.075 - 0.15 / 60 - 0.5)
  for (let i = 0; i < 60; i++) drill(w, t, 1, p)
  expect(t.score).toBe(before)
  expect(totals(g, 0).drillOverheat.count).toBe(1)
  for (let i = 0; i < 240; i++) drill(w, t, 0, p)
  expect(t.drillLocked).toBe(false)
  expect(t.score).toBe(before)
})

test('mixed full cargo blocks approach, progress and completion without preventing a tunnel', () => {
  const { w, t, g, p } = setup()
  t.material = 11
  t.spores = 1
  t.x = 170
  steering(w, t, p)
  t.x = 200
  steering(w, t, p)
  expect(t.score).toBe(0)
  for (let i = 0; i < 36; i++) drill(w, t, 1, p)
  expect(w.ores).toHaveLength(0)
  expect(t.score).toBeCloseTo(-0.3)
  expect(Object.keys(g.stats)).toEqual(['drillFull'])
  w.ores.push({ id: w.obj++, chunks: [{ x: 226, y: 200 }] })
  t.spores = 0
  t.x = 170
  steering(w, t, p)
  t.x = 200
  steering(w, t, p)
  expect(g.stats.approachOre[0].sum).toBeGreaterThan(0)
  drill(w, t, 1, p)
  expect(g.stats.drillProgress[0].sum).toBeGreaterThan(0)
})

test('a species can opt out of the global full-bag penalty and mine for other units', () => {
  const { w, t, g, p } = setup()
  p.drillFull = 2
  g.overrides.drillFull = 0
  t.material = 12
  for (let i = 0; i < 36; i++) drill(w, t, 1, p)
  expect(t.score).toBeCloseTo(0.8)
  expect(g.stats.drillFull).toBeUndefined()
})

test('physics credits the recorded action, with no penalties when off or rewards disabled', () => {
  const { w, t, g, p, chunk } = setup()
  t.lesson = { obs: t.last, force: Array.from(t.action), time: 0, reward: 0 }
  physics(w, p)
  expect(t.score).toBe(0)
  t.action[10] = 1
  t.action[11] = 0
  physics(w, p)
  expect(chunk.wear).toBe(0.5)
  expect(t.lesson.reward).toBeCloseTo(0.3 / 72)
  const before = t.score
  w.rewardsEnabled = false
  t.action[11] = 1
  t.material = 12
  for (let i = 0; i < 250; i++) physics(w, p)
  expect(t.drillLocked).toBe(true)
  expect(t.score).toBe(before)
  expect(t.lesson.reward).toBe(before)
  expect(g.oreHits).toBe(1)
  expect(g.stats.drillOverheat).toBeUndefined()
})

test('a gun cannot earn drilling rewards or break ore on a free lab map', () => {
  const { w, t, g, p, chunk } = setup()
  t.angle = 0
  p.hurt = 0
  execute(w, t, [0, 0, 0, 1, 0, 0], p)
  expect(w.shots).toHaveLength(1)
  objects(w, p)
  expect(w.shots).toHaveLength(0)
  expect(w.ores[0].chunks).toEqual([chunk])
  expect(w.loot).toHaveLength(0)
  expect(g.oreHits).toBe(0)
  expect(t.score).toBe(0)
})

test('drill-only rules survive release, save and the cradle exercise without requiring a gun', () => {
  const s = session()
  const spec = miner()
  spec.wires = [55, 113]
  for (const key of Object.keys(drillPreset).filter((key) => !['approachOre', 'awayOre'].includes(key))) {
    expect(requires(spec, key)).toBe('')
    expect(requires({ outputs: ['fire'], wires: [60] }, key)).toBeTruthy()
  }
  command(s, { op: 'release', spec, overrides: drillPreset })
  command(s, { op: 'livingLab', index: 3, worldId: 'cradle' })
  const saved = restore(structuredClone(s))
  const row = snapshot(saved).species[0]
  expect(row.demo.blindRewards).not.toContain('руду')
  expect(row.overrides).toEqual(drillPreset)
  command(saved, { op: 'rules', index: 0, key: 'drillFull', value: null })
  expect(snapshot(saved).species[0].overrides.drillFull).toBeUndefined()
})

test('old saves keep the original mining reward and all new rules start off', () => {
  const s = session()
  const sheet = s.runs[0].sheet
  sheet.rewards.find((r) => r.key === 'ore')!.value = 1.25
  sheet.rewards = sheet.rewards.filter((r) => !r.key.startsWith('drill'))
  sheet.penalties = sheet.penalties.filter((r) => !r.key.startsWith('drill'))
  const p = rates(restore(s).runs[0])
  expect(p.ore).toBe(1.25)
  for (const key of Object.keys(drillPreset).filter((k) => k.startsWith('drill'))) expect(p[key]).toBe(0)
})
