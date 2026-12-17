import { newArena, join, deploy, step, frame } from '../../src/beta/arena'
import { research } from '../../src/beta/tree'
for (const n of [1, 3, 8]) {
  const arena = newArena(),
    times = []
  for (let i = 0; i < 4; i++) {
    const p = join(arena, String(i), 'base' + i)
    p.tech = research.map((r) => r.id)
    deploy(arena, p, 0, n)
  }
  let bytes = 0
  for (let i = 0; i < 2100; i++) {
    const now = performance.now()
    step(arena)
    if (i % 3 === 0) bytes += Buffer.byteLength(JSON.stringify(frame(arena)))
    if (i >= 300) times.push(performance.now() - now)
  }
  times.sort((a, b) => a - b)
  console.log({
    agents: n * 4,
    ms: times.reduce((x, y) => x + y) / times.length,
    p95: times[1710],
    heap: process.memoryUsage().heapUsed,
    bytesPerSec: bytes / 35,
  })
}
