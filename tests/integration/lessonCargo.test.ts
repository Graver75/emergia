import { expect, test, vi } from 'vitest'
import { arrange, initialCargo } from '../../src/assistant/lessonMap'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { advanceDrill } from '../../src/engine/loop'
import { mote, objects } from '../../src/engine/physics'
import { rates, world } from '../../src/engine/state'
import { session } from '../../src/protocol/session'
import { snapshot } from '../../src/protocol/snapshot'
import { importFile } from '../../src/storage/codec'

test('lesson cargo preserves legacy presets and validates the exact requested amount', () => {
  expect(initialCargo('delivery', true)).toBe(12)
  expect(initialCargo('delivery', false)).toBe(0)
  expect(initialCargo('delivery', true, 12)).toBe(12)
  expect(initialCargo('mining', false, 0)).toBe(0)
  expect(initialCargo('mining', false, 11)).toBe(11)
  for (const n of [-1, 0.1, 13, NaN, Infinity, null, '8']) {
    expect(() => initialCargo('delivery', false, n as number)).toThrow()
  }
  expect(() => initialCargo('delivery', true, 8)).toThrow()
  expect(() => initialCargo('mining', true)).toThrow()
  expect(() => initialCargo('mining', false, 12)).toThrow()
  for (const goal of ['pickup', 'wall', 'ore']) {
    expect(initialCargo(goal, false, 0)).toBe(0)
    expect(() => initialCargo(goal, false, 8)).toThrow()
  }
})

test('all custom starts receive the requested cargo and mining still requires a full return', () => {
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  const w = world(1, 'lesson', 'miner', [create(spec, { seed: 1 })])
  const ids = ['mentorMaps', 'mentorStarts', 'drill']
  arrange(
    w,
    [
      { kind: 'spawn', x: -120, y: 0 },
      { kind: 'spawn', x: 120, y: 0 },
    ],
    ids,
    60,
    false,
    'delivery',
    { cargo: 8 },
  )
  expect(w.tanks.map((t) => t.material)).toEqual([8, 8])
  expect(() => arrange(w, undefined, ids, 60, false, 'mining', { cargo: 12 })).toThrow()
  arrange(w, undefined, ids, 60, false, 'mining', { cargo: 11, returnHome: true })
  const t = w.tanks[0]
  expect(t.material).toBe(11)
  expect(w.groups[0].overrides.pointMin).toBe(12)
  mote(w, t)
  objects(w, rates(w))
  expect(t.material).toBe(12)
  Object.assign(t, w.home)
  objects(w, rates(w))
  expect(w.delivered).toBe(12)
})

test('worker previews and starts a delivery with 8 units and restores the same load on retries', async () => {
  const worker = { onmessage: (_event: { data: unknown }) => {} }
  const post = vi.fn()
  vi.useFakeTimers()
  vi.stubGlobal('navigator', {})
  vi.stubGlobal('self', worker)
  vi.stubGlobal('postMessage', post)
  try {
    await import('../../src/worker/runtime')
    function send(data: unknown) {
      post.mockClear()
      worker.onmessage({ data })
      return post.mock.calls.at(-1)?.[0]
    }
    const science = (args: object) =>
      send({
        op: 'library',
        key: 'lesson',
        data: { action: 'science', index: 0, task: 'cargo', ...args },
      })
    const { ticket } = science({}).value
    const plan = {
      goal: 'delivery',
      loaded: false,
      cargo: 8,
      course: { thread: 'lesson', index: 0, count: 1 },
    }
    for (const cargo of [-1, 1.5, 13]) {
      expect(science({ ticket, plan: { ...plan, cargo }, preview: true }).error).toMatch(/груз/)
    }
    const empty = science({ ticket, plan: { ...plan, cargo: 0 }, preview: true }).value
    expect(empty.cargo).toBe(0)
    expect(empty.loot).toHaveLength(1)
    const full = science({ ticket, plan: { goal: 'delivery', loaded: true }, preview: true }).value
    expect(full.cargo).toBe(12)
    expect(full.loot).toHaveLength(3)
    const preview = science({ ticket, plan, preview: true })
    expect(preview.value).toMatchObject({ cargo: 8, loot: [] })
    const result = science({ ticket, plan, saved: true, approval: preview.value.approval })
    expect(result.value).toBe(true)
    const file = send({ op: 'checkpoint' }).text
    const invalid = JSON.parse(file)
    invalid.state.runs[invalid.state.active].drill.cargo = 13
    expect(() => importFile(JSON.stringify(invalid), session())).toThrow()
    const s = importFile(file, session())
    const w = s.runs[s.active]
    const t = w.tanks[0]
    expect(t.material).toBe(8)
    expect(w.groups[0].overrides.pointMin).toBe(8)
    Object.assign(t, w.home)
    objects(w, rates(w))
    expect(t.material).toBe(0)
    expect(snapshot(s, null).courseResults[0]).toMatchObject({ passed: true, delivered: 8 })
    advanceDrill(w)
    expect(t.material).toBe(8)
    expect(w.drill?.wins).toBe(1)
  } finally {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
