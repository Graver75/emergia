import { world } from '../../src/engine/state'
import { tick, init } from '../../src/engine/loop'
const w = init(world()),
  start = performance.now()
let prev = 0
const timer = setInterval(() => {
  const now = performance.now()
  while (w.ticks < Math.floor((now - start) * 0.06)) tick(w)
  if (now - start >= prev + 60000) {
    prev += 60000
    const heap = (
      globalThis as unknown as { process: { memoryUsage: () => { heapUsed: number } } }
    ).process.memoryUsage().heapUsed
    console.log(
      JSON.stringify({
        minutes: prev / 60000,
        ticks: w.ticks,
        updates: w.updates,
        heap,
        alive: w.tanks.length,
        deaths: w.groups.map((g) => g.deaths),
        maxRows: Math.max(...w.tanks.map((t) => t.l.rows.length)),
        collected: w.groups.map((g) => g.collected),
      }),
    )
    if (!w.tanks.every((t) => Number.isFinite(t.score + t.l.loss + t.x))) throw Error('NaN')
    if (prev >= 1800000) clearInterval(timer)
  }
}, 25)
