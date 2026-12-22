// Run from the repository root: node tests/performance/fog.mjs [seconds per sample] [rounds] [scene age].
// Both clients replay the same 15 Hz simulation. JSON bytes exclude HTTP, WS headers and compression.
// drawMs measures JS canvas submission, not GPU completion. RAF includes scheduling and compositor stalls.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve, join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const seconds = Number(process.argv[2] ?? 8)
const rounds = Number(process.argv[3] ?? 2)
const age = Number(process.argv[4] ?? 10)
const camera = process.env.FOG_CAMERA || 'all'
assert(Number.isInteger(age) && age >= 0 && ['all', 'home'].includes(camera))
assert(Number.isInteger(seconds) && seconds >= 1 && Number.isInteger(rounds) && rounds >= 1)
const baseline = process.env.FOG_BASELINE || '54aca1768d7250db3ef4bc4ae388a42c0bb9afda'
const viewport = { width: 1366, height: 768 }
const seed = 71831,
  hz = 15,
  warmup = 2 * hz
const count = seconds * hz + warmup
const tools = resolve('.tools')
await mkdir(tools, { recursive: true })
const tmp = await mkdtemp(join(tools, 'hoverFog-'))

async function record() {
  const outfile = join(tmp, 'scene.mjs')
  await build({
    stdin: {
      contents: `export { newArena, join, deploy, step, frame, account, costumes } from './src/beta/arena.ts'
        export { Survey, project, visibleLoot } from './server/fog.mjs'`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    outfile,
    platform: 'node',
    format: 'esm',
  })
  const {
    newArena,
    join: addPlayer,
    deploy,
    step,
    frame,
    account,
    costumes,
    Survey,
    project,
    visibleLoot,
  } = await import(pathToFileURL(outfile))
  const a = newArena(seed, 'frontier')
  for (let i = 0; i < 4; i++) {
    const p = addPlayer(a, 'c' + i, 'Рой ' + i)
    p.tech = ['pop1', 'pop2', 'pop3']
    deploy(a, p, 0, 8)
  }
  const { w } = a,
    p = a.players[0],
    chart = new Survey(a)
  // Establish a persistent chart while units disperse. Do not include initial simulation in timings.
  function advance() {
    for (let i = 0; i < 4; i++) step(a)
    chart.observe(a, p)
  }
  for (let i = 0; i < hz * age; i++) advance()
  const profile = account(a, p)
  const looks = costumes(a),
    sent = new Set()
  const full = { protocol: 2, side: w.side, map: a.map, walls: w.walls, ores: w.ores }
  const streams = {
    legacy: { scene: JSON.stringify(full), packets: [] },
    fog: { scene: JSON.stringify(chart.scene(a)), packets: [] },
  }
  assert(JSON.parse(streams.fog.scene).fog.mask)
  chart.delta()
  let newCells = 0,
    packetsBeyondBase = 0
  let previous = new Map(),
    visible,
    revision = w.terrain?.revision
  for (let seq = 1; seq <= count; seq++) {
    advance()
    const { loot, ...state } = frame(a)
    const all = new Map(),
      diff = []
    let i = 0
    // Same material delta and costume caching as server/simulation and server/rooms.
    for (const { id, spores } of w.loot) {
      if (spores) continue
      const [x, y] = loot[i++],
        old = previous.get(id)
      if (old && old[1] === x && old[2] === y) all.set(id, old)
      else {
        const row = [id, x, y]
        all.set(id, row)
        diff.push(row)
      }
    }
    const gone = [...previous.keys()].filter((id) => !all.has(id))
    previous = all
    const base = { protocol: 2, seq, reset: seq === 1 }
    const players = state.players.map(({ migoDiscovered, ...player }) => player)
    const raw = [{ ...state, players, ...base, diff, gone, costumes: seq === 1 ? looks : undefined }]
    if (revision !== w.terrain?.revision) {
      revision = w.terrain?.revision
      raw.push({ oreUpdate: w.ores })
    }
    streams.legacy.packets.push(raw.map((row) => JSON.stringify(row)))
    const fog = chart.delta()
    if (seq > warmup) {
      newCells += fog.cells?.length ?? 0
      const base = fog.sources[0]
      const delta = (d) => Math.min(Math.abs(d), w.side - Math.abs(d))
      if (fog.sources.some((s) => Math.hypot(delta(s.x - base.x), delta(s.y - base.y)) + s.r > base.r))
        packetsBeyondBase++
    }
    const filtered = project(state, fog, 0, w.side)
    assert(filtered.tanks.length > 0 && filtered.tanks.length < state.tanks.length)
    assert.deepEqual(
      filtered.tanks.filter((t) => t[3] === 0),
      state.tanks.filter((t) => t[3] === 0),
    )
    const patch = visibleLoot(all, visible, w.side, fog.sources)
    visible = patch.visible
    const fresh = {}
    for (const t of filtered.tanks) {
      const k = t[7]
      if (!sent.has(k)) fresh[k] = looks[k]
      sent.add(k)
    }
    streams.fog.packets.push([
      JSON.stringify({
        ...filtered,
        ...base,
        diff: patch.diff,
        gone: patch.gone,
        costumes: Object.keys(fresh).length ? fresh : undefined,
      }),
    ])
  }
  return { streams, profile, model: p.models[0], endTick: w.ticks, newCells, packetsBeyondBase }
}

async function client(dir) {
  const file = join(dir, 'src/beta/client.ts')
  const source = await readFile(file, 'utf8')
  assert.equal(source.split('draw(alpha)').length, 2, 'Expected one paint call in animate()')
  // Only the in-memory bundle is instrumented. No per-command canvas wrappers.
  const contents = source.replace(
    'draw(alpha)',
    `
    const t0 = performance.now()
    draw(alpha)
    const t1 = performance.now()
    window.paintSamples?.push([t0, t1 - t0, live?.tick])
  `,
  )
  const { outputFiles } = await build({
    stdin: { contents, loader: 'ts', resolveDir: dirname(file) },
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    define: { 'import.meta.env.VITE_NEURO_ANALYSIS': '"on"' },
    write: false,
    outfile: join(tmp, 'client.js'),
  })
  const html = (await readFile(join(dir, 'beta.html'), 'utf8'))
    .replace('/src/beta/client.ts', '/client.js')
    .replace('</head>', '<link href="/client.css" rel="stylesheet"></head>')
  return {
    '/': { body: html, contentType: 'text/html; charset=utf-8' },
    '/client.js': {
      body: outputFiles.find((f) => f.path.endsWith('.js')).text,
      contentType: 'text/javascript',
    },
    '/client.css': {
      body: outputFiles.find((f) => f.path.endsWith('.css')).text,
      contentType: 'text/css',
    },
  }
}

async function run(browser, pages, replay, key) {
  const { profile, model, streams, endTick } = replay
  const { scene, packets } = streams[key]
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const assets = {
    ...pages[key],
    '/api/status': { json: { mode: 'open', protocol: 2 } },
    '/api/me': { json: profile },
    '/api/model/0': { json: model },
    '/emergia.svg': { body: await readFile('public/emergia.svg'), contentType: 'image/svg+xml' },
  }
  const headers = {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
  }
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ headers, ...(assets[path] ?? { json: {} }) })
  })
  let socket,
    connections = 0
  await page.routeWebSocket('**/stream', (ws) => {
    socket = ws
    connections++
  })
  await page.goto('http://127.0.0.1:49155/')
  await page.waitForSelector('#game:not([hidden])', { state: 'attached' })
  for (let i = 0; i < 100 && !socket; i++) await sleep(20)
  assert(socket, errors.join('\n'))
  socket.send(scene)
  for (const data of packets[0]) socket.send(data)
  await page.waitForSelector('#network:has-text("На связи")')
  await page.evaluate((id) => document.getElementById(id).click(), camera)
  const start = performance.now()
  for (let i = 1; i < packets.length; i++) {
    await sleep(Math.max(0, start + (1000 * i) / hz - performance.now()))
    if (i === warmup)
      await page.evaluate(() => {
        window.paintSamples = []
        window.rafSamples = []
        requestAnimationFrame(function stamp(t) {
          window.rafSamples.push(t)
          requestAnimationFrame(stamp)
        })
      })
    for (const data of packets[i]) socket.send(data)
  }
  assert.deepEqual(errors, [])
  await page.waitForFunction((tick) => window.paintSamples.at(-1)?.[2] === tick, endTick, {
    timeout: 2000,
  })
  const sample = await page.evaluate(() => ({ draw: window.paintSamples, raf: window.rafSamples }))
  assert.equal(connections, 1)
  assert(sample.draw.length >= seconds * 5)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.collectGarbage')
  const { usedSize } = await cdp.send('Runtime.getHeapUsage')
  if (process.env.FOG_SCREENSHOTS) {
    const file = join(tools, 'hoverFog-' + key + '-' + age + 's')
    await page.screenshot({ path: file + '.png' })
    await page.evaluate(() => document.getElementById('home').click())
    await page.waitForTimeout(140)
    await page.screenshot({ path: file + '-home.png' })
  }
  await page.close()
  return {
    draw: sample.draw.map((x) => x[1]),
    intervals: sample.draw.slice(1).map((x, i) => x[0] - sample.draw[i][0]),
    raf: sample.raf.slice(1).map((t, i) => t - sample.raf[i]),
    heap: usedSize,
  }
}
function quantiles(samples) {
  samples.sort((a, b) => a - b)
  const q = (n) => +samples[Math.ceil(n * samples.length) - 1].toFixed(3)
  return { n: samples.length, p50: q(0.5), p95: q(0.95) }
}
const frequency = (intervals) =>
  +((1000 * intervals.length) / intervals.reduce((a, b) => a + b, 0)).toFixed(1)
let browser
try {
  const archive = execFileSync(
    'git',
    ['archive', '--format=tar', baseline, 'src', 'web', 'catalog', 'beta.html'],
    { maxBuffer: 64 * 1024 * 1024 },
  )
  execFileSync('tar', ['-xf', '-', '-C', tmp], { input: archive })
  const pages = { legacy: await client(tmp), fog: await client(process.cwd()) }
  const replay = await record()
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  console.log(
    JSON.stringify({
      baseline,
      chromium: browser.version(),
      viewport,
      seed,
      world: 'frontier',
      camera,
      sceneAgeSeconds: age,
      measuredPackets: seconds * hz,
      newCells: replay.newCells,
      packetsBeyondBase: replay.packetsBeyondBase,
      colonies: 4,
      couriersEach: 8,
      hz,
      warmupSeconds: warmup / hz,
      seconds,
      rounds,
    }),
  )
  const results = { legacy: [], fog: [] }
  for (let r = 0; r < rounds; r++) {
    for (const key of r % 2 ? ['fog', 'legacy'] : ['legacy', 'fog']) {
      const sample = await run(browser, pages, replay, key)
      results[key].push(sample)
      console.log(
        JSON.stringify({
          key,
          round: r + 1,
          drawMs: quantiles(sample.draw),
          drawsPerSec: frequency(sample.intervals),
          rafMs: quantiles(sample.raf),
        }),
      )
    }
  }
  for (const [key, samples] of Object.entries(results)) {
    const { scene, packets } = replay.streams[key]
    const bytes = (p) => p.reduce((n, s) => n + Buffer.byteLength(s), 0)
    const draw = samples.flatMap((s) => s.draw),
      intervals = samples.flatMap((s) => s.intervals),
      raf = samples.flatMap((s) => s.raf)
    console.log(
      JSON.stringify({
        key,
        drawMs: quantiles(draw),
        drawIntervalMs: quantiles(intervals),
        drawsPerSec: frequency(intervals),
        rafMs: quantiles(raf),
        rafHz: frequency(raf),
        mainHeapMiB: +(samples.reduce((n, s) => n + s.heap, 0) / samples.length / 1048576).toFixed(2),
        firstSceneAndFrameBytes: Buffer.byteLength(scene) + bytes(packets[0]),
        bytesPerSec: Math.round(bytes(packets.slice(warmup).flat()) / seconds),
      }),
    )
  }
} finally {
  await browser?.close()
  assert.equal(dirname(tmp), tools)
  await rm(tmp, { recursive: true, force: true })
}
