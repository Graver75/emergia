// node tests/integration/onboardingLoad.mjs
// Restore the same four expeditions for each measurement. All server traffic
// stays on loopback. PGlite and generated modules live in a fresh test folder.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { WebSocket } from 'ws'

const root = resolve('.tools')
await mkdir(root, { recursive: true })
const temp = await mkdtemp(join(root, 'onboarding-load-'))
const server = join(temp, 'server.mjs')
const seed = join(temp, 'seed')
const options = { bundle: true, platform: 'node', format: 'esm', packages: 'external' }
const cookies = []
const adminToken = randomUUID()
let child, url

async function setup() {
  await build({
    ...options,
    entryPoints: ['server/public.mjs'],
    outfile: server,
    // Windows does not deliver SIGTERM to Node when a child is killed.
    banner: { js: "if (process.send) process.once('message', () => process.emit('SIGTERM'))" },
  })
  const fixture = join(temp, 'fixture.mjs')
  await build({
    ...options,
    stdin: {
      resolveDir: process.cwd(),
      contents:
        "export {guest} from './server/rooms.mjs'; export {createLesson} from './src/onboarding/lesson.ts'",
    },
    outfile: fixture,
  })
  const { guest, createLesson } = await import(pathToFileURL(fixture))
  const { connect } = await import('../../server/store.mjs')
  Object.assign(process.env, { DATABASE_URL: '', PUBLIC_ORIGIN: '', EMERGIA_TEST_DB: seed })
  const db = await connect()
  try {
    // Provision guests with the same helper and sessions as the join endpoint.
    await db.tx(async () => {
      for (let i = 0; i < 55; i++) {
        const key = randomUUID()
        const profile = guest(key, 'Load ' + i)
        if (i === 0) profile.tech = ['operator', 'marker']
        if (i === 4) profile.tech = ['r1']
        await db.q('insert into accounts(id,created) values($1,$2)', key, Date.now())
        await db.save(profile)
        cookies.push('emergia=' + (await db.session(key)))
      }
    })
  } finally {
    await db.close()
  }
  await start(seed, '')
  for (let i = 0; i < 4; i++) {
    const p = await api(i, 'deploy', { count: 3, version: 0 })
    assert.equal(p.slots.length, 3)
    assert.equal(p.onboarding, false)
  }
  await stop()
  const lesson = createLesson(),
    commands = []
  while (!lesson.frame.delivered) {
    const { cargo } = lesson.frame
    const command = [-1, cargo === 1 ? 0.5 : cargo === 2 ? -0.5 : 0]
    commands.push(command)
    lesson.step(command)
  }
  assert.equal(lesson.frame.delivered, 2)
  return { commands, short: false }
}

async function start(db, setting) {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  url = 'http://127.0.0.1:' + port
  child = fork(server, [], {
    silent: true,
    windowsHide: true,
    env: {
      ...process.env,
      PORT: String(port),
      EMERGIA_TEST_DB: db,
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
      EMERGIA_ONBOARDING: setting,
      MAX_ARENAS: '1',
      ADMIN_TOKEN: adminToken,
    },
  })
  child.stderr.pipe(process.stderr)
  await Promise.race([
    once(child.stdout, 'data', { signal: AbortSignal.timeout(30000) }),
    once(child, 'exit').then(() => {
      throw Error('Server quit before startup')
    }),
  ])
}

async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  try {
    const exited = once(child, 'exit', { signal: AbortSignal.timeout(15000) })
    child.send('stop')
    assert.equal((await exited)[0], 0)
  } finally {
    if (child.exitCode === null) child.kill()
  }
}

async function api(index, path, body) {
  const r = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      cookie: cookies[index],
      origin: url,
      'content-type': 'application/json',
      ...(path === 'admin' && { authorization: 'Bearer ' + adminToken }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  const data = await r.json()
  assert.equal(r.status, 200, path + ' ' + data.error)
  assert.ok(!data.conflict, 'Unexpected revision conflict')
  return data
}

function player(index) {
  const tab = randomUUID()
  let rev = 0
  return async (op, args) => {
    const body = op ? { op, tab, rev, request: randomUUID(), ...args } : undefined
    const result = await api(index, 'onboarding', body)
    rev = result.rev
    const { delivered, held, remaining } = result.sector
    assert.equal(delivered + held + remaining, 100)
    if (index >= 5) assert.equal(result.bank, delivered)
    return result
  }
}

function p95(values) {
  if (!values.length) return null
  return +values.sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1].toFixed(2)
}

async function trial(count, paused, demo) {
  const path = join(temp, 'run-' + count + '-' + paused)
  await cp(seed, path, { recursive: true })
  await start(path, 'all')
  const socket = new WebSocket(url.replace('http', 'ws') + '/stream', {
    origin: url,
    headers: { Cookie: cookies[0] },
  })
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
  const controls = [],
    motion = [],
    frameTimes = [],
    latency = []
  let frameAt = 0,
    bytes = 0
  socket.on('message', (data) => {
    const frame = JSON.parse(data)
    if (frame.operatorAck) socket.emit('ack', frame.operatorAck)
    if (!frame.seq) return
    const pilot = frame.players[0].pilot
    if (pilot?.phase === 'active') socket.emit('heading-' + pilot.angle)
    const at = performance.now()
    if (frameAt) frameTimes.push(at - frameAt)
    frameAt = at
  })
  async function control(message) {
    const ack = once(socket, 'ack', { signal: AbortSignal.timeout(5000) })
    socket.send(JSON.stringify(message))
    const [reply] = await ack
    assert.ok(!reply.error, reply.error)
  }
  const launchAt = performance.now()
  await control({ op: 'operator', action: 'launch' })
  const launchAckMs = performance.now() - launchAt
  const lesson = player(4)
  const clients = Array.from({ length: count }, (_, i) => player(i + 5))
  const batch = (op) => Promise.all(clients.map((client) => client(op)))
  const launched = performance.now()
  await lesson('claim')
  await lesson('start')
  await batch('claim')
  await batch('start')
  await wait(Math.max(0, launched + 1300 - performance.now()))
  await lesson('tick')
  await lesson('research')
  await lesson('radius')
  await lesson('cargo')
  const saved = await batch('pause')
  await wait(Math.max(0, launched + 3400 - performance.now()))
  if (!paused) await batch('resume')
  const started = performance.now()
  frameTimes.length = 0
  const until = (t) => wait(Math.max(0, started + t - performance.now()))
  // Synchronized 600 ms requests create a burst on the serial DB queue.
  async function sectors() {
    if (paused) return
    for (let i = 1; i <= 13; i++) {
      await until(i * 600)
      const sent = performance.now()
      await Promise.all(
        clients.map(async (client) => {
          const reply = await client('tick')
          latency.push(performance.now() - sent)
          bytes += Buffer.byteLength(JSON.stringify(reply))
        }),
      )
    }
  }
  async function pilot() {
    // Movement itself has no ACK. Alternate headings, measure the first
    // matching frame, and time the separate marker command's operatorAck.
    for (let i = 0; i < 80 && performance.now() - started < 8000; i++) {
      await until(i * 100)
      const x = i % 2 ? -0.1 : 0.1
      const frame = once(socket, 'heading-' + Math.atan2(0, x), { signal: AbortSignal.timeout(3000) })
      const sent = performance.now()
      const visible = frame.then(() => motion.push(performance.now() - sent))
      socket.send(JSON.stringify({ op: 'operator', action: 'move', x, y: 0 }))
      const markerAt = performance.now()
      await control({ op: 'marker', clear: true })
      controls.push(performance.now() - markerAt)
      await visible
    }
  }
  async function verify() {
    await until(2410)
    const sent = performance.now()
    let result = await lesson('train', { demo, mode: 'stick' })
    while (result.processing && performance.now() - sent < 15000) {
      await wait(40)
      result = await lesson()
    }
    assert.equal(result.result?.passed, true, result.error)
    return Math.round(performance.now() - sent)
  }
  const [verificationMs] = await Promise.all([verify(), sectors(), pilot()])
  const metrics = await api(0, 'admin')
  assert.equal(metrics.arenas.length, 1)
  const [{ p95: stepMs, p99, speed, tanks }] = metrics.arenas
  assert.equal(tanks, 12)
  assert.ok(Number.isFinite(stepMs) && controls.length && frameTimes.length)
  const final = await batch()
  final.forEach((v, i) => {
    if (paused) assert.deepEqual(v.sector, saved[i].sector)
    else assert.ok(v.sector.delivered > 0)
  })
  console.log(
    JSON.stringify({
      count,
      paused,
      tanks,
      stepP95Ms: +stepMs.toFixed(3),
      stepP99Ms: +p99.toFixed(3),
      speed: +speed.toFixed(3),
      frameGapP95Ms: p95(frameTimes),
      launchAckMs: +launchAckMs.toFixed(2),
      moveToFrameP95Ms: p95(motion),
      markerAckP95Ms: p95(controls),
      verificationMs,
      sectorP95Ms: p95(latency),
      requests: latency.length,
      bytes,
      rssMiB: Math.round(metrics.memory / 1048576),
    }),
  )
  socket.close()
  await stop()
}

try {
  const demo = await setup()
  await trial(0, false, demo)
  for (const n of [10, 50]) {
    await trial(n, false, demo)
    await trial(n, true, demo)
  }
} finally {
  await stop()
  if (dirname(temp) === root) await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
