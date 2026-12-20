// node tests/performance/functional.mjs
// No server or writes. Include the small exhaustive search with --deep.
// Measure the production series.js
// scheduler with a separate frozen simulation running on the calling thread.
import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../..', import.meta.url))
async function bundle(source, extra = {}) {
  const { outputFiles } = await build({
    stdin: { contents: source, resolveDir: root },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
    ...extra,
  })
  return new URL(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'),
  )
}

// Only the transport and heap counter are specific to Node. Keep the actual
// generator, pause, progress throttling and time slices identical to the app.
const [apiUrl, workerUrl] = await Promise.all([
  bundle(`
    export { starter } from './src/beta/policy'
    export { create } from './src/brain/net'
    export { exportModel } from './src/storage/codec'
    export { stats } from './src/engine/design'
    export { world, spawn } from './src/engine/state'
    export { tick } from './src/engine/loop'
    export { estimate } from './src/analysis/series'
  `),
  bundle("import './src/analysis/worker.js'", {
    banner: {
      js: `
      import { parentPort } from 'node:worker_threads'
      globalThis.onmessage = null
      let peak = 0
      function sampleHeap() {
        const { heapUsed, arrayBuffers } = process.memoryUsage()
        peak = Math.max(peak, heapUsed + arrayBuffers)
      }
      globalThis.postMessage = msg => { sampleHeap(); parentPort.postMessage({ ...msg, peak }) }
    `,
    },
    footer: {
      js: `
      parentPort.on('message', data => globalThis.onmessage({ data }))
      setInterval(sampleHeap, 20)
      globalThis.postMessage({ ready: true })
    `,
    },
  }),
])
const { starter, create, exportModel, stats, world, spawn, tick, estimate } = await import(apiUrl)
const rounded = (n) => Math.round(n * 10) / 10
const sizes = [[10], [32], [32, 32, 32, 32], [32, 32, 32, 32, 32, 32]]
function jobFor(hidden, mode) {
  const spec = structuredClone(starter.spec)
  spec.hidden = hidden
  spec.activations = hidden.map(() => 'tanh')
  // Keep the *actual* cadence constant even for the 192-unit sandbox case.
  spec.kit.core = 100000
  const model = JSON.parse(exportModel(create(spec, { seed: 2026 })))
  const { hz, links } = stats(spec)
  assert.equal(hz, 10)
  const neurons = hidden.reduce((a, b) => a + b)
  const scenarios = []
  function add(goal, seed, verify = false) {
    scenarios.push({ id: (verify ? 'verify-' : 'test-') + goal + '-' + seed, goal, seed, only: true })
  }
  for (let seed = 0; seed < (mode === 'express' ? 2 : 5); seed++) add('home', seed)
  add('collect', 0)
  add('escape', 0)
  if (mode !== 'express') for (let seed = 20; seed < 30; seed++) add('home', seed, true)
  return {
    id: 'benchmark',
    mode,
    goal: 'home',
    only: true,
    full: false,
    scenarios,
    model,
    neurons,
    links,
    ...estimate(neurons, links, mode, scenarios, false),
  }
}

async function foreground(active) {
  const b = create(structuredClone(starter.spec), { seed: 1 }, starter.weights)
  b.s.population = b.s.seeded = 4
  const w = world(7123, 'check', 'Контроль', [b])
  w.mode = 'frozen'
  w.home = { x: 800, y: 800 }
  for (const f of w.sheet.factors) f.on = false
  for (let i = 0; i < 4; i++) spawn(w, 0, { x: 600, y: 600 + i * 100 })
  const start = performance.now()
  while (active(performance.now() - start)) {
    for (let i = 0; i < 12; i++) tick(w, false)
    await setImmediate()
  }
  return Math.round((1000 * w.ticks) / (performance.now() - start))
}

async function measure(job, pause = false) {
  const worker = new Worker(workerUrl)
  let started,
    firstEffect,
    pauseAt,
    pauseTimer,
    running = false,
    game
  let effects = 0,
    rows = 0,
    valid = 0,
    skipped = 0
  const complete = new Promise((resolve, reject) => {
    worker.on('error', reject)
    worker.on('exit', (code) => reject(new Error('Worker exited before completing, status ' + code)))
    worker.on('message', (m) => {
      if (m.ready) {
        started = performance.now()
        worker.postMessage({ op: 'start', job })
        if (pause) {
          pauseTimer = setTimeout(() => {
            pauseAt = performance.now()
            worker.postMessage({ op: 'pause' })
          }, 40)
        } else {
          running = true
          game = foreground(() => running)
        }
        return
      }
      if (m.error) return reject(new Error(m.error))
      const now = performance.now()
      if (m.effects?.length && !firstEffect) firstEffect = now
      effects += m.effects?.length || 0
      rows += m.rows?.length || 0
      valid = m.valid ?? valid
      skipped = m.skipped ?? skipped
      if (m.paused || m.finished) {
        running = false
        if (pause) return resolve({ pauseMs: m.paused ? rounded(now - pauseAt) : null })
        resolve({
          firstEffectMs: rounded(firstEffect - started),
          totalMs: rounded(now - started),
          sampledPeakMiB: rounded(m.peak / 1048576),
          effects,
          rows,
          valid,
          skipped,
        })
      }
    })
  })
  const timeout = setTimeout(() => worker.terminate(), job.mode === 'deep' ? 120000 : 60000)
  try {
    const data = await complete
    if (pause) assert.ok(Number.isFinite(data.pauseMs))
    else {
      assert.equal(data.effects, job.neurons + (job.mode === 'deep' ? job.links : 0))
      assert.equal(data.skipped, 0)
      assert.equal(data.valid, job.mode === 'express' ? 280 : 490)
      assert.equal(data.rows, job.mode === 'express' ? 0 : job.total - data.effects)
      data.foregroundTicksPerSec = await game
    }
    return data
  } finally {
    running = false
    clearTimeout(timeout)
    clearTimeout(pauseTimer)
    await worker.terminate()
  }
}

// Let V8 optimise the physics loop before comparing its throughput to a
// concurrent run. Report all three baseline windows to expose CPU contention.
await foreground((ms) => ms < 1500)
const windows = []
for (let i = 0; i < 3; i++) windows.push(await foreground((ms) => ms < 500))
const baseline = windows.slice().sort((a, b) => a - b)[1]
console.log(
  JSON.stringify({ node: process.version, foregroundTicksPerSec: baseline, windows, hz: 10, inputs: 7 }),
)
for (const hidden of sizes) {
  const standard = jobFor(hidden, 'standard')
  const result = {
    hidden,
    neurons: standard.neurons,
    links: standard.links,
    express: await measure(jobFor(hidden, 'express')),
    standard: await measure(standard),
    ...(standard.neurons === 10 && process.argv.includes('--deep')
      ? { deep: await measure(jobFor(hidden, 'deep')) }
      : {}),
    ...(await measure(standard, true)),
  }
  console.log(JSON.stringify(result))
}
