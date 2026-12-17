import { command, session } from '../../src/protocol/session'
import { checkpoint, importFile, verify } from '../../src/storage/codec'
import { tick } from '../../src/engine/loop'
const s = session(),
  w = s.runs[0]
command(s, { op: 'lesson', immortal: true })
command(s, { op: 'teach', id: w.tanks[0].id })
const runtime = globalThis as unknown as {
  process: { argv: string[]; memoryUsage: () => { heapUsed: number } }
  gc?: () => void
}
const fast = runtime.process.argv.includes('--fast')
const start = fast ? 0 : performance.now()
let prev = 0
const timer = setInterval(() => {
  const now = fast ? start + prev + 60000 : performance.now()
  while (w.ticks < Math.floor((now - start) * 0.06)) {
    const a = w.time * 0.3
    w.control = { fx: Math.cos(a), fy: Math.sin(a), aim: { x: 800, y: 800 } }
    tick(w)
  }
  if (now - start >= prev + 60000) {
    prev += 60000
    if (fast) runtime.gc?.()
    const heap = runtime.process.memoryUsage().heapUsed
    if (w.groups[0].demo.replay.length > 4096 || w.teacher == null) throw Error('Lesson state')
    if (fast && prev % 600000 === 0) {
      const restored = importFile(checkpoint(s), session())
      verify(restored)
      const group = restored.runs[0].groups[0]
      if (
        group.demo.version !== w.groups[0].demo.version ||
        group.demo.replay.length !== w.groups[0].demo.replay.length
      )
        throw Error('Restore mismatch')
    }
    console.log(
      JSON.stringify({
        lessons: w.groups[0].demo.version,
        examples: w.groups[0].demo.replay.length,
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
