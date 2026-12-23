// node tests/performance/diagnostics.mjs
// BENCH_BASE can name a different git revision. Neither bundle is written to disk.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { relative } from 'node:path'
import { performance } from 'node:perf_hooks'
import { mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const git = (...args) =>
  execFileSync('git', ['-c', 'core.safecrlf=false', ...args], { encoding: 'utf8' }).trim()
const base = git('rev-parse', '--verify', process.env.BENCH_BASE || '2e3de3f')
const changes = new Set(git('diff', '--name-only', base, '--', 'src').split(/\r?\n/))
async function bundle(previous) {
  const { outputFiles } = await build({
    write: false,
    platform: 'node',
    format: 'esm',
    bundle: true,
    stdin: {
      resolveDir: process.cwd(),
      contents: [
        "export {newArena,join,deploy,step} from './src/beta/arena'",
        "export {research,starter} from './src/beta/policy'",
        previous ? '' : "export {watchExpedition} from './src/analysis/telemetry'",
      ].join('\n'),
    },
    plugins: previous
      ? [
          {
            name: 'baseline',
            setup(plugin) {
              plugin.onLoad({ filter: /\.(ts|js|json)$/ }, ({ path }) => {
                const file = relative(process.cwd(), path).replaceAll('\\', '/')
                if (changes.has(file))
                  return { contents: git('show', base + ':' + file), loader: file.split('.').at(-1) }
              })
            },
          },
        ]
      : [],
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}

const baseline = await bundle(true),
  current = await bundle(false)
const warmup = 900,
  block = 120,
  rounds = 30,
  every = 6,
  seed = 71831
const round = (value) => Number(value.toFixed(5))
function stats(values) {
  values.sort((a, b) => a - b)
  const q = (p) => round(values[Math.ceil(values.length * p) - 1])
  return {
    mean: round(values.reduce((sum, n) => sum + n, 0) / values.length),
    p50: q(0.5),
    p95: q(0.95),
  }
}
function simulation(lib, count, watch) {
  // Use the same legal miniature couriers as tests/integration/swarm.test.ts.
  const arena = lib.newArena(seed, 'cradle'),
    w = arena.w
  const owner = lib.join(arena, 'owner', 'Курьеры')
  owner.tech = lib.research.map((node) => node.id)
  const model = structuredClone(lib.starter)
  Object.assign(model.spec.kit, { radius: 4, hull: 8, ring: 240, thrust: 375 })
  owner.models.push(model)
  lib.deploy(arena, owner, 1, count)
  const unit = w.tanks[0]
  const times = [],
    bytes = [],
    reads = []
  let since = 0
  function run(steps, measure) {
    for (let i = 0; i < steps; i++) {
      const start = performance.now()
      lib.step(arena)
      const elapsed = performance.now() - start
      if (measure) times.push(elapsed)
      if (watch && w.ticks % every === 0) {
        const read = performance.now()
        const trace = lib.watchExpedition(w, unit, owner.key, since)
        since = trace.history.at(-1)?.tick ?? since
        // Extra bytes appended to the normal JSON observation, before compression.
        const n = Buffer.byteLength(',"trace":' + JSON.stringify(trace))
        if (measure) {
          reads.push(performance.now() - read)
          bytes.push(n)
        }
      }
    }
    assert.ok(w.tanks.includes(unit))
    if (measure) assert.equal(w.tanks.length, count)
  }
  return {
    run,
    state: () => [owner.total, w.tanks.map((t) => [t.id, t.x, t.y, t.hp, t.material, t.decisionNo])],
    result: () => ({
      stepMs: stats(times),
      extraBytesPerSecond: watch
        ? Math.round((bytes.reduce((s, n) => s + n, 0) * 60) / times.length)
        : 0,
      ...(watch ? { extraBytesPerPoll: stats(bytes), traceAndJsonMs: stats(reads) } : {}),
    }),
  }
}
const result = {
  base,
  node: process.version,
  seed,
  warmup,
  steps: block * rounds,
  pollsPerSecond: 60 / every,
  world: 'cradle',
  cases: [],
}
for (const count of [1, 50]) {
  const sims = [
    simulation(baseline, count, false),
    simulation(current, count, false),
    simulation(current, count, true),
  ]
  for (const sim of sims) sim.run(warmup, false)
  // Rotate first slot. JIT warm-up, launches and interval serialization stay outside step().
  for (let i = 0; i < rounds; i++)
    for (let j = 0; j < sims.length; j++) sims[(i + j) % sims.length].run(block, true)
  assert.deepEqual(sims[1].state(), sims[2].state())
  assert.deepEqual(sims[0].state(), sims[1].state())
  const [before, off, on] = sims.map((s) => s.result())
  result.cases.push({ count, before, off, on, observationPreservesState: true })
}
const output = JSON.stringify(result, null, 2)
await mkdir('.tools', { recursive: true })
await writeFile('.tools/diagnostics-benchmark.json', output + '\n')
console.log(output)
