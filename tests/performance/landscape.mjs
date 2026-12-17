import { newArena } from '../../src/beta/arena'
import { reachable } from '../../src/engine/maps'
import { contact } from '../../src/engine/walls'
import { geometry } from '../../src/engine/geometry'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const results = []
for (let i = 0; i < 100; i++) {
  const a = newArena(i + 71831),
    { w, map } = a,
    r = w.terrain,
    { dist } = geometry(w.side)
  if (i < 12)
    writeFileSync(
      '.tools/land' + i + '.json',
      JSON.stringify({
        map,
        walls: w.walls,
        ores: w.ores,
        loot: w.loot.map((m) => [m.x, m.y]),
        side: w.side,
      }),
    )
  for (const radius of [12, 16, 32]) {
    const can = reachable(
      w,
      map.bases[0],
      radius,
      r.veins.flatMap((v) => v.reserve),
    )
    assert(map.bases.every(can))
    for (const b of map.bases) {
      assert(w.loot.filter((m) => dist(m, b) < 230).length <= 2)
      assert(w.loot.filter((m) => dist(m, b) >= 250 && dist(m, b) < 450 && can(m)).length >= 12)
    }
  }
  assert(r.diagnostics.rock >= 0.12 && r.diagnostics.rock <= 0.22)
  assert(w.loot.every((m) => !contact(w, m, 6)))
  assert(r.veins.every((v) => v.reserve.every((q) => !contact(w, q, 10))))
  results.push({ ...r.diagnostics, ore: r.veins.length, loot: w.loot.length })
}
for (const k of ['rock', 'large', 'minor', 'micro', 'ore', 'loot']) {
  const values = results.map((r) => r[k])
  console.log(k, Math.min(...values), Math.max(...values), values.reduce((a, b) => a + b) / 100)
}
console.log('out of range', results.filter((x) => x.rock < 0.12 || x.rock > 0.22).length)
