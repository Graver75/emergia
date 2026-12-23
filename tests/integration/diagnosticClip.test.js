import { expect, test } from 'vitest'
import { Recorder } from '../../server/recorder.mjs'
import { clipPair } from '../../src/analysis/pairClip'
import { newArena, join, deploy, step } from '../../src/beta/arena'
import { create, forward } from '../../src/brain/net'
import { networkDetails } from '../../src/protocol/snapshot'

const fixture = () => {
  const arena = newArena()
  const mine = join(arena, 'test', 'Колония')
  deploy(arena, mine, 0, 1)
  const unit = arena.w.tanks[0]
  unit.x = arena.map.bases[0].x
  unit.y = arena.map.bases[0].y
  unit.material = 8
  const recorder = new Recorder()
  for (let n = 0; n < 150; n++) recorder.record(arena, step)
  const clip = JSON.parse(
    JSON.stringify(recorder.extract('test', { tank: unit.id }), (_, v) =>
      ArrayBuffer.isView(v) ? Array.from(v) : v,
    ),
  )
  function select(tick) {
    const f = clip.frames.find((f) => f.k === tick)
    const row = f.commands.find((v) => v[0] === unit.id)
    const version = clip.actors[unit.id].version
    const model = clip.models[version]
    const b = create(structuredClone(model.spec), { seed: 1 }, model.weights)
    const obs = Float32Array.from(row[2])
    return {
      ...networkDetails(b, obs, forward(b, obs)),
      decisionCopy: { net: b, tick, unit: unit.id, version },
    }
  }
  return { select, source: { clip, start: 0, end: 149 } }
}
const goal = { mode: 'all', rules: [{ kind: 'return', target: 8, seconds: 1, required: true }] }
test('diagnostic comparison forks at the selected expedition decision and keeps the original tape immutable', () => {
  const { select, source } = fixture()
  const initial = structuredClone(source.clip)
  const first = select(0),
    later = select(42)
  const a = clipPair(first, goal, { kind: 'base' }, source)
  expect(a.before.firstLoad).toBe(8)
  expect(a.before.seconds).toBe(150 / 60)
  const b = clipPair(later, goal, { kind: 'neuron', layer: 0, index: 0 }, source)
  expect(b.before.seconds).toBe(108 / 60)
  expect(b.before.firstLoad).toBeUndefined()
  expect(b.after.seconds).toBe(108 / 60)
  expect(clipPair(later, goal, { kind: 'material' }, source).before).toEqual(b.before)
  expect(source.clip).toEqual(initial)
})
test('unverified expedition pairs fail closed instead of silently reporting a successful probe', () => {
  const { select, source } = fixture()
  const frame = select(42)
  const fn = () => clipPair(frame, goal, { kind: 'material' }, source)
  frame.inputs[0].value += 0.1
  expect(fn).toThrow('Сигналы')
  frame.inputs[0].value -= 0.1
  source.clip.frames[48].poses[0][1] += 3
  expect(fn).toThrow('Поза')
})
