import { newArena, join, deploy, step, frame } from '../../src/beta/arena.ts'
import { serialize, deserialize } from 'node:v8'
import assert from 'node:assert/strict'
let arena = newArena()
for (let i = 0; i < 4; i++) {
  const p = join(arena, String(i), 'beta' + i)
  p.tech = ['pop1','pop2','pop3']
  deploy(arena, p, 0, 8)
}
let d = [],
  start = performance.now(),
  tick = 0
const minutes = Number(process.env.MINUTES || 120)
const fast = process.argv.includes('--fast')
function run() {
  do {
    const t = performance.now()
    step(arena)
    if (tick % 4 === 0) JSON.stringify(frame(arena))
    if (tick % 300 === 0) serialize(arena)
    d.push(performance.now() - t)
    tick++
    if (tick % 3600 === 0) {
      d.sort((a, b) => a - b)
      const p95 = d[3420]
      console.log(
        JSON.stringify({
          minutes: tick / 3600,
          elapsed: (performance.now() - start) / 1000,
          speed: (tick * 1000) / (60 * (performance.now() - start)),
          p95,
          heap: process.memoryUsage().heapUsed,
          agents: arena.w.tanks.length,
          total: arena.players.map((p) => p.total),
        }),
      )
      assert.ok(p95 < 1000 / 60)
      assert.ok(arena.players.every((p) => Number.isFinite(p.total) && p.total > 0))
      arena = deserialize(serialize(arena))
      d = []
      if (tick >= minutes * 3600) return
    }
  } while (fast)
  setTimeout(run, Math.max(0, start + (tick * 1000) / 60 - performance.now()))
}
run()
