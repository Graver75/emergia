// Bundle with esbuild --platform=node --format=esm. No DB, API, files or live clients.
import { Worker, isMainThread } from 'node:worker_threads'
import { simulation } from '../../server/simulation.mjs'
import { join } from '../../src/beta/arena'
import { research } from '../../src/beta/tree'
import { create } from '../../src/brain/net'
import { exportModel } from '../../src/storage/codec'
import { deserialize } from 'node:v8'
import assert from 'node:assert/strict'
if (!isMainThread) simulation()
else {
  const count = Number(process.argv[2] || 50),
    seconds = Number(process.argv[3] || 35),
    mode = process.argv[4] || 'light'
  const worker = new Worker(new URL(import.meta.url), { workerData: {} })
  let seq = 0,
    bytes = 0,
    frames = 0,
    active = 0,
    samples = []
  const calls = new Map()
  function call(op, key, data) {
    return new Promise((ok, fail) => {
      const id = ++seq
      calls.set(id, { ok, fail })
      worker.postMessage({ id, op, map: 'benchmark', key, data })
    })
  }
  worker.on('message', (m) => {
    if (m.id) {
      const c = calls.get(m.id)
      calls.delete(m.id)
      if (m.error) c.fail(Error(m.error))
      else c.ok(m.result)
    }
    if (m.metrics) samples.push(m.metrics)
    if (m.state) {
      frames++
      active = m.state.tanks.length
      bytes += Buffer.byteLength(JSON.stringify(m.state))
    }
  })
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  try {
    await call('open', null, { seed: 71831, players: [] })
    for (let i = 0; i < 4; i++) {
      const p = join({ players: [] }, 'player-' + i, 'P' + i)
      p.tech = research.map((r) => r.id)
      const model = structuredClone(p.models[0]),
        spec = model.spec
      Object.assign(spec.kit, { hull: 6, radius: 12 })
      if (mode === 'heavy' || mode === 'mixed') {
        const heavy = structuredClone(spec)
        Object.assign(heavy.kit, { hull: 24, radius: 16, core: 9000, thrust: 450 })
        heavy.inputs.push('lidar')
        heavy.wires.push(...Array.from({ length: 10 }, (_, i) => 97 + i))
        heavy.hidden = [16, 16]
        heavy.activations = ['tanh', 'tanh']
        p.models.push(JSON.parse(exportModel(create(heavy, { seed: 10 + i }))))
      }
      p.models[0] = model
      if (mode === 'mixed') await call('deploy', p.key, { player: p, version: 1, count: 8 })
      await call('deploy', p.key, { player: p, version: mode === 'heavy' ? 1 : 0, count })
      await call('operator', p.key, { driver: 'operator', msg: { op: 'operator', action: 'launch' } })
    }
    const start = performance.now(),
      cpu = process.cpuUsage()
    await call('watch', null, true)
    let checkpointMs = 0
    const fallen = new Set()
    for (let n = 0; n < seconds * 2; n++) {
      await sleep(500)
      await Promise.all(
        [0, 1, 2, 3]
          .filter((i) => !fallen.has(i))
          .map((i) =>
            call('operator', 'player-' + i, {
              driver: 'operator',
              msg: { op: 'operator', action: 'move', x: 0, y: 0 },
            }).catch(async (e) => {
              const a = await call('account', 'player-' + i)
              if (!a.repair) throw e
              fallen.add(i)
            }),
          ),
      )
      if (n % 60 === 59) {
        const t = performance.now()
        await call('save')
        checkpointMs = Math.max(checkpointMs, performance.now() - t)
      }
    }
    const elapsed = (performance.now() - start) / 1000
    const used = process.cpuUsage(cpu)
    const snap = await call('save')
    const { w } = deserialize(snap.state)
    const measured = samples.slice(1)
    const p95 = Math.max(...measured.map((x) => x.p95)),
      p99 = Math.max(...measured.map((x) => x.p99))
    const speed = measured.reduce((n, x) => n + x.speed, 0) / measured.length
    const time = performance.now()
    const c = await call('clip', 'player-0', { tank: w.tanks.find((t) => t.species < 8).id })
    const clipMs = performance.now() - time
    assert(c.frames.length >= Math.min(seconds - 1, 30) * 60)
    const slots = snap.people.flatMap((p) => p.slots)
    assert.equal(slots.length, 4 * (count + (mode === 'mixed' ? 8 : 0)))
    const repairs = slots.filter((s) => s.repair).length
    assert.equal(w.tanks.length + repairs, slots.length)
    assert(w.tanks.every((t) => Number.isFinite(t.x + t.y)))
    console.log(
      JSON.stringify(
        {
          mode,
          count,
          active,
          repairs,
          lostOperators: fallen.size,
          elapsed,
          frames,
          MiB: process.memoryUsage().rss / 1048576,
          coresUsed: (used.user + used.system) / 1e6 / elapsed,
          kBPerSec: bytes / 1000 / elapsed,
          checkpointMs,
          clipMs,
          p95,
          p99,
          speed,
          windows: measured.length,
        },
        (k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v),
      ),
    )
  } finally {
    await worker.terminate()
  }
}
