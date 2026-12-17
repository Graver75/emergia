import { command, session } from '../../src/protocol/session'
import { tick } from '../../src/engine/loop'
import courier from '../../src/protocol/courier.json'
import type { Spec } from '../../src/brain/net'

function trial(seed: number, trained: boolean) {
  const s = session(seed),
    w = s.runs[0]
  command(s, {
    op: 'release',
    spec: structuredClone(courier.spec) as Spec,
    weights: trained ? 'courier' : undefined,
  })
  command(s, { op: 'home', place: { x: 800, y: 800 } })
  for (let j = 0; j < 3600; j++) tick(w)
  const entries = w.groups[3].stats.delivery ?? []
  return +entries.reduce((v, r) => v + r.sum, 0).toFixed(2)
}
const seeds = Array.from({ length: 6 }, (_, i) => 22 + i)
const scores = seeds.map((seed) => trial(seed, true)),
  baseline = seeds.map((seed) => trial(seed, false))
console.log(JSON.stringify({ seeds, seconds: 60, agents: 3, others: 12, scores, baseline }))
if (!scores.every((v, i) => v > baseline[i])) throw Error('Courier delivery regression')
