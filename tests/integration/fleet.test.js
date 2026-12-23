import { expect, test } from 'vitest'
import {
  applyFleetDelta,
  fleetDelta,
  localPlayer,
  colonyRecord,
  checkFleet,
} from '../../server/fleet.mjs'
import { deploy, join, newArena, recall } from '../../src/beta/arena'
import { versionLabel } from '../../src/beta/versionLabel'

test('a species revision does not have to equal its publication id', () => {
  const colony = { versionNumbers: { 0: 1, 5: 6, 8: 1 } }
  expect(versionLabel(colony, 5)).toBe('v6')
  expect(versionLabel(colony, 8)).toBe('v1')
  expect(versionLabel(colony, 0)).toBe('Заводская')
})

test('two maps can have the same unit id and independent clocks, markers and repairs', () => {
  const room = (id, run) => ({
    id,
    records: new Map([
      [
        'p',
        {
          lastArena: id,
          expeditionNo: run,
          expeditionSerial: 2,
          repairSeq: 5,
          marker: { x: run, y: 8 },
          slots: [{ id: 1, until: 100 + run, repair: { due: 10 + run } }],
        },
      ],
    ]),
  })
  const a = room('a', 1),
    b = room('b', 2)
  const saved = colonyRecord([a, b], a, 'p')
  expect(saved.slots).toHaveLength(2)
  for (const r of [a, b]) expect(localPlayer(saved, r.id)).toEqual(r.records.get('p'))
  expect(() => localPlayer(saved, 'other')).toThrow()
})

test('simultaneous deliveries during a purchase merge once and preserve each live history', () => {
  const make = (expeditionNo) => ({
    bank: 100,
    total: 130,
    spores: 2,
    deliveries: [130],
    tech: ['split'],
    expeditionNo,
    expeditionSerial: 2,
    lives: [{ expedition: expeditionNo, tank: 1, trips: 0 }],
    stats: { 0: { trips: 10, income: 130, max: 17 } },
  })
  const [a, b] = [make(1), make(2)]
  const [savedA, savedB] = [structuredClone(a), structuredClone(b)]
  const deliver = (p, value) => {
    p.bank += value
    p.total += value
    p.deliveries[0] += value
    p.stats[0].income += value
    p.stats[0].trips++
    p.lives[0].trips++
  }
  deliver(a, 2)
  deliver(b, 5)
  a.bank -= 70
  a.tech.push('mass1')
  b.spores++
  const first = fleetDelta(a, savedA, true)
  applyFleetDelta(b, structuredClone(first))
  applyFleetDelta(savedB, first)
  applyFleetDelta(a, fleetDelta(b, savedB, false))
  for (const p of [a, b]) {
    expect(p.bank).toBe(37)
    expect(p.total).toBe(137)
    expect(p.spores).toBe(3)
    expect(p.tech).toContain('mass1')
    expect(p.deliveries).toEqual([137])
    expect(p.stats[0]).toMatchObject({ trips: 12, income: 137 })
    expect(p.lives.map((l) => [l.expedition, l.trips])).toEqual([
      [1, 1],
      [2, 1],
    ])
  }
})

test('partial recall prefers empty units and reserves the shared seats under repair', () => {
  const arena = newArena()
  const p = join(arena, 'p', 'p')
  deploy(arena, p, 0, 3)
  expect(() => recall(arena, p, false, undefined, 1)).toThrow()
  p.tech.push('split')
  const [a, b, c] = p.slots
  arena.w.tanks.find((t) => t.species === a.id).spores = 1
  arena.w.tanks.find((t) => t.species === b.id).material = 3
  recall(arena, p, false, undefined, 1)
  expect(p.slots).toEqual([a, b])
  expect(p.slots).not.toContain(c)
  p.locks = [Date.now() + 60000]
  expect(() => checkFleet(p, { version: 0, count: 1 })).toThrow(/лимит/)
})
