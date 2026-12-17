import { test, expect } from 'vitest'
import shared from '../fixtures/shared.json'
import fixtures from '../fixtures/hunters.json'
import { create } from '../../src/brain/net'
import { north, world } from '../../src/engine/state'
import { init, tick } from '../../src/engine/loop'
test('eight independent two-minute populations from PyTorch weights', () => {
  const rows = fixtures.map((ref, index) => {
    const b = create(ref.model.spec, { seed: 1 }, ref.model.weights)
    const w = init(world(ref.seed, 'material', 'материал', [b]))
    w.tanks.forEach((t, i) => {
      expect(t.angle).toBe(north)
      ;[t.x, t.y].forEach((v, j) => expect(v).toBeCloseTo(ref.tanks[i][j], 8))
      // Reproduce the historical Python scene for the remaining trajectory assertions.
      t.angle = ref.tanks[i][2]
    })
    w.loot.forEach((t, i) =>
      [t.x, t.y, t.vx, t.vy].forEach((v, j) => expect(v).toBeCloseTo(ref.loot[i][j], 8)),
    )
    for (let j = 0; j < 7200; j++) tick(w)
    expect(w.updates).toBeGreaterThan(0)
    expect(w.tanks.every((t) => Number.isFinite(t.l.loss))).toBe(true)
    const paired = shared[index]
    expect(paired.seed).toBe(ref.seed)
    expect(w.groups[0].collected).toBeCloseTo(paired.collected, 5)
    expect(w.groups[0].deaths).toBe(paired.deaths)
    expect(w.updates).toBe(paired.updates)
    return {
      seed: ref.seed,
      shared: paired.collected,
      python: ref.collected,
      ts: w.groups[0].collected,
      pythonDeaths: ref.deaths,
      tsDeaths: w.groups[0].deaths,
      updates: w.updates,
    }
  })
  console.table(rows)
}, 60000)
