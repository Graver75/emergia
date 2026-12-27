import { expect, test } from 'vitest'
import { radioReports } from '../src/ui/teamRadio'
import { camera } from '../src/ui/cockpit'
import type { frame } from '../src/beta/arena'
import type { Scene } from '../src/beta/exploration'

test('radio only reports units and warehouse belonging to the selected colony', () => {
  const packet = {
    tanks: [
      [7, 60, 10, 1, 2, 16, 0, 0, 95, 1],
      [8, 10, 50, 0, 5, 16, 0, 0, 82],
    ],
    players: [
      { bank: 4, total: 12 },
      { bank: 8, total: 38 },
    ],
    loot: [],
  } as unknown as ReturnType<typeof frame>
  const scene = { side: 1024, map: { bases: [] }, walls: [], ores: [] } as unknown as Scene
  const radio = camera(7, undefined, packet, scene)!.radio
  expect(radio.units).toEqual([{ id: 7, hp: 95, load: 3 }])
  expect(radio.bank).toBe(8)
  expect(radio.delivered).toBe(38)
})

test('radio reports transitions once and does not mistake consumed cargo for delivery', () => {
  const first = { hasBase: true, delivered: 1, units: [{ id: 7, hp: 60, load: 0 }] }
  const picked = { ...first, units: [{ id: 7, hp: 60, load: 2 }] }
  const hurt = { ...first, units: [{ id: 7, hp: 35, load: 1 }] }
  expect(radioReports(first, picked)[0].text).toContain('Забрал')
  expect(radioReports(picked, picked)).toEqual([])
  expect(radioReports(picked, hurt).map((r) => r.author)).toEqual(['Юнит №7'])
  expect(radioReports(hurt, { ...first, delivered: 2 })[0].author).toBe('База')
})
