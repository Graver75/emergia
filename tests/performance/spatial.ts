import { session, command } from '../../src/protocol/session'
import { mote } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { sensingIndex } from '../../src/engine/spatial'
import { point, spawn } from '../../src/engine/state'
for (const side of [1600, 4096])
  for (const count of [12, 100])
    for (const objects of [128, 2048]) {
      const s = session()
      command(s, { op: 'env', add: 'arena', side })
      const w = s.runs[s.active]
      w.groups[0].cap = count
      while (w.tanks.length < count) if (!spawn(w, 0)) throw Error('spawn')
      w.loot = []
      while (w.loot.length < objects) mote(w, point(w.stream, side))
      const rounds = count === 12 ? 30 : 6
      function run(indexed: boolean) {
        const start = performance.now()
        for (let k = 0; k < rounds; k++) {
          const index = indexed ? sensingIndex(w) : undefined
          for (const t of w.tanks) observe(w, t, 1, false, index)
        }
        return (performance.now() - start) / rounds
      }
      const a: number[] = [],
        b: number[] = []
      for (let i = 0; i < 8; i++) {
        const first = run(i % 2 === 0),
          second = run(i % 2 !== 0)
        if (i) {
          a.push(i % 2 ? first : second)
          b.push(i % 2 ? second : first)
        }
      }
      const median = (values: number[]) => values.sort((a, b) => a - b)[3]
      console.log(
        side,
        count,
        objects,
        sensingIndex(w)?"grid":"scan",
        median(a).toFixed(3),
        median(b).toFixed(3),
        (median(a) / median(b)).toFixed(2),
      )
    }
