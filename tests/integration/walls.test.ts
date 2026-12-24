import { test, expect } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { contact, ray, visible, tileAt } from '../../src/engine/walls'
import { standard } from '../../src/engine/design'
import { observe } from '../../src/engine/senses'
import { hull, rates, spawn } from '../../src/engine/state'
import { move, mote, objects } from '../../src/engine/physics'
import { tick } from '../../src/engine/loop'
import { checkpoint, importFile, upgrade } from '../../src/storage/codec'
function setup(extra: number[] = []) {
  const s = session()
  command(s, { op: 'env', add: 'empty', side: 2048 })
  const w = s.runs[s.active]
  const kit = { ...standard(), ring: 256 }
  command(s, {
    op: 'release',
    spec: {
      ...w.groups[0].b.s,
      kit,
      seeded: 1,
      population: 1,
      inputs: ['ring', 'dome', 'lidar', 'point'],
      wires: [3, 5, 63, 66, 93, 95, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, ...extra],
      outputs: ['fx', 'fy'],
    },
  })
  const t = w.tanks.at(-1)!
  Object.assign(t, { x: 64, y: 80, angle: 0 })
  const wall = (x: number, y: number) => command(s, { op: 'place', kind: 'wall', x, y })
  return { s, w, t, wall, kit }
}
test('ore and solid beams use live chunk edges, separate walls and cache one scan', () => {
  const {w,t,wall,s} = setup([131,139])
  w.ores.push({id:900, chunks:[{x:210,y:80},{x:120,y:86}]})
  const scan = observe(w,t,1)
  expect(scan[97]).toBe(0)
  expect(scan[131]).toBeCloseTo(1 - 48/256)
  expect(scan[139]).toBe(scan[131])
  w.ores[0].chunks.pop()
  w.ticks++
  expect(observe(w,t,1,false)[131]).toBe(scan[131])
  w.ticks+=6
  wall(129,80)
  const blocked = observe(w,t,1)
  expect(blocked[97]).toBeCloseTo(.75)
  expect(blocked[139]).toBe(blocked[97])
  expect(blocked[131]).toBe(0)
  expect(importFile(checkpoint(s),session()).runs[s.active].tanks.at(-1)!.last.length).toBe(147)
})
test('solid-only scan reaches across world seam and ignores depleted ore', () => {
  const {w,t} = setup([143])
  w.ores.push({id:900,chunks:[{x:w.side-10,y:80}]})
  expect(observe(w,t,1,false)[143]).toBeCloseTo(.75)
  w.ores.length=0
  expect(observe(w,t,1,false)[143]).toBe(0)
})
test('walls hide targets from eye and ring, preserve base signal and clear on erase', () => {
  const { s, w, t, wall } = setup()
  mote(w, { x: 200, y: 80 })
  w.home = { x: 280, y: 80 }
  const before = observe(w, t, 1, false)
  expect(before[3]).toBe(1)
  expect(before[63]).toBe(1)
  wall(129, 80)
  const after = observe(w, t, 1, false)
  expect(after[3]).toBe(0)
  expect(after[63]).toBe(0)
  expect(after[95]).toBe(1)
  expect(after[97]).toBeCloseTo(0.75)
  expect(after[99]).toBe(0)
  t.angle = Math.PI / 2
  expect(observe(w, t, 1, false)[103]).toBeCloseTo(0.75)
  t.angle = 0
  command(s, { op: 'erase', x: 142, y: 90 })
  expect(observe(w, t, 1, false)).toEqual(before)
})
test('rays and collision across a wrapped seam, including a parallel ray', () => {
  const { w, t, wall } = setup()
  wall(2040, 80)
  expect(ray(w, t, -1, 0, 100)).toBe(64)
  expect(ray(w, t, 0, -1, 200)).toBe(Infinity)
  expect(visible(w, t, { x: 2000, y: 80 })).toBe(false)
  t.x = 16
  t.vx = -100
  move(w, rates(w))
  expect(t.x).toBeCloseTo(16)
  expect(observe(w, t, 1, false)[105]).toBe(1)
})
test('wall cancels inward speed but preserves sliding along its face for bodies and material', () => {
  const { w, t, wall } = setup()
  for (let y = 16; y < 320; y += 32) wall(130, y)
  Object.assign(t, { x: 112, vx: 80, vy: 40 })
  w.operator = { x: 112, y: 160, vx: 80, vy: 40, angle: 0 }
  move(w, rates(w))
  expect(t.x).toBeCloseTo(112)
  expect(t.vx).toBeCloseTo(0)
  expect(t.vy).toBeGreaterThan(0)
  expect(w.operator.x).toBeLessThanOrEqual(112)
  mote(w, { x: 121, y: 220 }, false, false, 160)
  objects(w, rates(w))
  expect(w.loot[0].x).toBeCloseTo(122)
  w.groups[t.species].cap = 2
  expect(spawn(w, t.species, { x: 140, y: 80 })).toBeUndefined()
})
test('attachments touch a wall before the central circle', () => {
  const { w, t, wall, s, kit } = setup()
  wall(130, 80)
  command(s, { op: 'equipment', index: t.species, kit: { ...kit, mounts: ['drive', null, null, null] } })
  Object.assign(t, { x: 100, angle: -Math.PI / 4, vx: 100 })
  move(w, rates(w))
  expect(t.x).toBeCloseTo(100)
  expect(contact(w, hull(t, w.side)[1], 8)).toBeDefined()
  expect(observe(w, t, 1, false)[105]).toBe(1)
})
test('lidar respects scan periods and persists through training, save, restart and migration', () => {
  const { w, t, wall, s } = setup()
  t.l.b.s.kit!.scans.lidar = 2
  observe(w, t, 1)
  wall(128, 80)
  w.ticks = 12
  expect(observe(w, t, 1)[97]).toBe(0)
  w.ticks = 30
  expect(observe(w, t, 1)[97]).toBeCloseTo(0.75)
  for (let i = 0; i < 80; i++) tick(w)
  const copy = importFile(checkpoint(s), session())
  command(copy, { op: 'restart' })
  expect(copy.runs[1].walls).toEqual(w.walls)
  expect(copy.runs[1].tanks[0].last.length).toBe(107)
  Reflect.deleteProperty(copy.runs[0], 'walls')
  expect(upgrade(copy).runs[0].walls).toEqual([])
})
test('brush rejects occupied cells and duplicate walls', () => {
  const { w, t, wall } = setup()
  wall(t.x, t.y)
  expect(w.walls).toEqual([])
  wall(256, 80)
  wall(257, 80)
  expect(w.walls).toEqual([tileAt(w, { x: 256, y: 80 })])
})

test('sustained inward force triggers stuck, passive contact and sliding do not', () => {
  const { w, t, wall } = setup()
  wall(128, 80)
  t.x = 112
  for (let i = 0; i < 32; i++) move(w, rates(w))
  expect(observe(w, t, 1, false)[106]).toBe(0)
  t.action[0] = 1
  for (let i = 0; i < 30; i++) move(w, rates(w))
  expect(observe(w, t, 1, false)[106]).toBe(1)
  t.action[0] = 0
  t.action[1] = 1
  move(w, rates(w))
  expect(observe(w, t, 1, false)[106]).toBe(0)
})

test('wall blocks ore and tank placement, prevents sight through a diagonal crack', () => {
  const { w, t, s, wall } = setup()
  t.x = 72
  t.y = 72
  wall(96, 64)
  wall(64, 96)
  expect(w.walls).toHaveLength(2)
  expect(visible(w, t, { x: 120, y: 120 })).toBe(false)
  command(s, { op: 'place', kind: 'ore', x: 110, y: 80 })
  expect(w.ores).toHaveLength(0)
  command(s, { op: 'home', place: { x: 110, y: 80 } })
  expect(w.home).toBeNull()
})
test('old equipment without lidar fields is still loadable', () => {
  const s = session()
  const kit = standard()
  Reflect.deleteProperty(kit, 'lidar')
  Reflect.deleteProperty(kit.scans, 'lidar')
  command(s, { op: 'equipment', index: 0, kit })
  const copy = importFile(checkpoint(s), session())
  tick(copy.runs[0])
  expect(copy.runs[0].tanks[0].last.length).toBe(87)
})

import { directionPairs } from '../../src/training/results'
test('direction conflicts use only connected inputs and exclude adjacent frames', () => {
  const { w, t } = setup()
  const b = w.groups[t.species].b
  const obs = observe(w, t, 1, false)
  const a = { obs, force: [1, 0], time: 0 }
  const z = { obs: obs.slice(), force: [-1, 0], time: 3 }
  z.obs[54] = 0
  expect(directionPairs(b, [a, z])).toEqual({ pairs: 1, opposite: 1 })
  expect(directionPairs(b, [a, { ...z, time: 1 }])?.pairs).toBe(0)
  z.obs[97] = 1
  expect(directionPairs(b, [a, z])?.pairs).toBe(0)
})
test('wall template isolates weights and migrates legacy mirror setting', () => {
  const { w, t, s } = setup()
  const old = w.groups[t.species]
  old.demo.practice.augment = false
  Reflect.deleteProperty(old.demo.practice, 'mirror')
  upgrade(s)
  command(s, { op: 'wallLab', index: t.species })
  const lab = s.runs[s.active]
  expect(lab.groups[0].b.p).not.toBe(old.b.p)
  expect(lab.teacher).toBe(lab.tanks[0].id)
  expect(lab.marker.active).toBe(true)
  expect(lab.groups[0].demo.practice.mirror).toBe(false)
  command(s, { op: 'restart' })
  expect(s.runs[s.active].tanks[0].x).toBe(680)
  expect(s.runs[s.active].marker.active).toBe(true)
  expect(w.walls).toHaveLength(0)
})
