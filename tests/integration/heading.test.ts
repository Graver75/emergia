import { expect, test } from 'vitest'
import { session, command } from '../../src/protocol/session'
import { north } from '../../src/engine/state'
import { tick, advanceDrill } from '../../src/engine/loop'
import { checkpoint, importFile } from '../../src/storage/codec'
import { alignNorth, transformFixed } from '../../src/training/demo'
import defaults from '../../src/protocol/defaults.json'

test('fixed tank headings survive manual aiming, random mode, restore and drills', () => {
  const s = session()
  command(s, { op: 'env', add: 'empty' })
  command(s, { op: 'release', spec: structuredClone(defaults.hunter) })
  const w = s.runs[s.active]
  expect(w.tanks.map((t) => t.angle)).toEqual([north, north, north, north])
  w.mode = 'manual'
  w.control.aim = { x: w.tanks[0].x + 50, y: w.tanks[0].y }
  tick(w)
  expect(w.tanks[0].angle).toBe(north)
  w.mode = 'random'
  for (let i = 0; i < 60; i++) tick(w)
  expect(w.tanks.every((t) => t.angle === north && !t.action[2])).toBe(true)
  w.mode = 'train'
  w.tanks[0].angle = 0
  const copy = importFile(checkpoint(s), session())
  expect(copy.runs[s.active].tanks[0].angle).toBe(north)
  expect(copy.runs[0].tanks[0].angle).toBe(s.runs[0].tanks[0].angle)
  command(s, {
    op: 'drill',
    index: w.tanks[0].species,
    distance: 100,
    loaded: false,
    auto: true,
    flash: true,
  })
  const lab = s.runs[s.active]
  for (let i = 0; i < 5; i++) {
    advanceDrill(lab, true)
    expect(lab.tanks[0].angle).toBe(north)
  }
})

test('old east-facing forward actions align with north and rotate together with the material', () => {
  const obs = new Float32Array(87)
  obs[56] = obs[63] = obs[68] = 1
  const example = { obs, force: [1, 0, 0, 0, 0, 0], reward: 1 }
  const aligned = alignNorth(example)
  expect(aligned.force[1]).toBeCloseTo(-1)
  expect(aligned.obs[68]).toBe(1)
  for (const mirror of [true, false]) {
    const rotated = transformFixed(example, Math.PI / 3, mirror)
    expect(rotated.obs[56]).toBe(0)
    expect(rotated.obs[57]).toBe(-1)
    expect(rotated.obs[67]).toBeCloseTo(rotated.force[0])
    expect(rotated.obs[68]).toBeCloseTo(-rotated.force[1])
  }
  expect(obs[56]).toBe(1)
})
