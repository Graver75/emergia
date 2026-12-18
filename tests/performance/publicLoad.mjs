import { Recorder } from '../../server/recorder.mjs'
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'
import { newArena, join, deploy, step, frame } from '../../src/beta/arena'
import { research } from '../../src/beta/tree'
import { create } from '../../src/brain/net'
import { exportModel } from '../../src/storage/codec'
const modes = ['factory', 'dense', 'gru', 'lidar', 'mixed']
function prepare(players, count, mode, seed) {
  const a = newArena(seed)
  for (let i = 0; i < players; i++) {
    const p = join(a, String(i), 'base' + i)
    p.tech = research.map((r) => r.id)
    const type = mode === 'mixed' ? modes[i % 4] : mode
    if (type !== 'factory') {
      const spec = structuredClone(p.models[0].spec)
      Object.assign(spec.kit, { core: 2500, hull: 6, radius: 12 })
      if (type === 'dense') {
        spec.hidden = [9, 12]
        spec.activations = ['tanh', 'tanh']
      }
      if (type === 'gru') {
        spec.hidden = [4]
        spec.activations = ['gru']
      }
      if (type === 'lidar') {
        spec.inputs.push('lidar')
        spec.wires.push(...Array.from({ length: 10 }, (_, i) => 97 + i))
      }
      p.models[0] = JSON.parse(exportModel(create(spec, { seed: i + 7 })))
    }
    deploy(a, p, 0, count)
  }
  return a
}
if (isMainThread && process.argv[2] === 'episodes') {
  const a = prepare(4, 8, 'mixed', 71831),
    r = new Recorder(),
    samples = []
  for (let i = 0; i < 1921; i++) {
    const start = performance.now()
    r.record(a, step)
    if (i % 4 === 0) JSON.stringify(frame(a))
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  const c = r.extract('0', { tank: a.w.tanks[0].id })
  console.log({
    actors: a.w.tanks.length,
    ticks: c.end - c.start + 1,
    p95: samples[1824],
    p99: samples[1901],
    max: samples.at(-1),
    rss: process.memoryUsage().rss,
  })
  if (samples[1824] >= 12 || c.end - c.start !== 1799) throw Error('Episode budget exceeded')
} else if (isMainThread && process.argv[2] === 'soak') {
  const { freemem, cpus } = await import('node:os')
  const { setTimeout: wait } = await import('node:timers/promises')
  const cpu = () =>
    cpus().reduce(
      ([idle, total], c) => [
        idle + c.times.idle,
        total + Object.values(c.times).reduce((a, b) => a + b, 0),
      ],
      [0, 0],
    )
  const a = prepare(4, 8, 'mixed', 71831)
  let prev = cpu()
  const t0 = performance.now()
  for (let minute = 1; minute <= 120; minute++) {
    const samples = []
    for (let i = 0; i < 3600; i++) {
      const left = t0 + (((minute - 1) * 3600 + i) * 1000) / 60 - performance.now()
      if (left > 0) await wait(left)
      const before = performance.now()
      step(a)
      if (i % 4 === 0) JSON.stringify(frame(a))
      samples.push(performance.now() - before)
    }
    const now = cpu()
    samples.sort((a, b) => a - b)
    const ok = await fetch('http://127.0.0.1:4182/api/status', { signal: AbortSignal.timeout(2000) })
      .then((r) => r.ok)
      .catch(() => false)
    console.log(
      JSON.stringify({
        minute,
        ok,
        tanks: a.w.tanks.length,
        p95: samples[3420],
        p99: samples[3564],
        speed: (minute * 60000) / (performance.now() - t0),
        cpu: 1 - (now[0] - prev[0]) / Math.max(1, now[1] - prev[1]),
        free: freemem(),
      }),
    )
    prev = now
  }
} else if (isMainThread) {
  const duration = +(process.argv[2] || 120)
  for (const [players, count, rooms] of [
    [1, 3, 1],
    [4, 3, 1],
    [4, 8, 1],
    [4, 8, 2],
    [4, 8, 4],
    [4, 8, 8],
  ]) {
    for (const mode of modes) {
      const workers = Math.min(3, rooms)
      const rows = await Promise.all(
        Array.from(
          { length: workers },
          (_, i) =>
            new Promise((resolve, reject) => {
              const w = new Worker(new URL(import.meta.url), {
                workerData: {
                  players,
                  count,
                  rooms: Math.ceil((rooms - i) / workers),
                  mode,
                  duration,
                  i,
                },
              })
              w.once('message', resolve)
              w.once('error', reject)
            }),
        ),
      )
      console.log(
        JSON.stringify({
          agents: players * count * rooms,
          mode,
          ms: Math.max(...rows.map((r) => r.mean)),
          p95: Math.max(...rows.map((r) => r.p95)),
          p99: Math.max(...rows.map((r) => r.p99)),
          rss: process.memoryUsage().rss,
        }),
      )
    }
  }
} else {
  const { players, count, rooms, mode, duration, i } = workerData
  const a = Array.from({ length: rooms }, (_, k) => prepare(players, count, mode, 71831 + i + k * 3))
  const samples = []
  for (let j = 0; j < duration + 60; j++) {
    const start = performance.now()
    for (const map of a) {
      step(map)
      if (j % 4 === 0) JSON.stringify(frame(map))
    }
    if (j >= 60) samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  parentPort.postMessage({
    mean: samples.reduce((x, y) => x + y) / duration,
    p95: samples[Math.floor(duration * 0.95)],
    p99: samples[Math.floor(duration * 0.99)],
  })
}
