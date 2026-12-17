import { newArena, join, deploy, step } from '../../src/beta/arena.ts'
import { readFileSync } from 'node:fs'
import { research } from '../../src/beta/tree.ts'

// Measure actual deliveries, with no purchases or manual commands.
const cost = Math.min(...research.filter((t) => !t.needs.length && !t.trials.length).map((t) => t.cost))
const lightCargo = process.argv.includes('--light-cargo')
const candidate = lightCargo ? JSON.parse(readFileSync('.tools/light-cargo.json', 'utf8')) : null
const requested = process.argv
  .slice(2)
  .filter((s) => s !== '--light-cargo')
  .map(Number)
const seeds = requested.length ? requested : Array.from({ length: 30 }, (_, i) => i)
for (const seed of seeds) {
  const arena = newArena(71831 + seed)
  const bases = Array.from({ length: 4 }, (_, base) => {
    const p = join(arena, String(base), 'base' + base)
    if (candidate) p.models[0] = structuredClone(candidate)
    deploy(arena, p, 0, 3)
    return { base, at120: null, first: null, unlock: null }
  })
  for (let tick = 1; tick <= 60 * 600; tick++) {
    step(arena)
    for (const [i, p] of arena.players.entries()) {
      const row = bases[i]
      if (tick === 7200) row.at120 = +p.bank.toFixed(2)
      if (p.bank > 0) row.first ??= Math.ceil(tick / 60)
      if (p.bank >= cost) row.unlock ??= Math.ceil(tick / 60)
    }
    if (tick >= 7200 && bases.every((r) => r.unlock)) break
  }
  console.log(JSON.stringify({ seed, cost, bases }))
}
