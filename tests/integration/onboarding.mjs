// Run with Node 24. This test bundles its own public server under .tools,
// creates a private on-disk PGlite database and never points at a running game.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../../', import.meta.url))
const tools = resolve(root, '.tools')
await mkdir(tools, { recursive: true })
const dir = await mkdtemp(join(tools, 'onboarding-api-'))
const bundle = join(dir, 'server.mjs'),
  database = join(dir, 'data')
const invite = randomUUID()
const adminToken = randomUUID()
const monitorToken = randomUUID()
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
listener.close()
await once(listener, 'close')
const origin = 'http://127.0.0.1:' + port
let child,
  now = Date.now()

// Only the test can advance the main thread clock. Physics and networking
// still use the real endpoints. A lesson worker barrier makes the restart
// between receiving and completing a recording reproducible on fast machines.
const bootstrap = `
import { isMainThread as mainTest, workerData as testData } from 'node:worker_threads'
if (mainTest) {
  let now=Number(process.env.TEST_CLOCK)
  Date.now=()=>now
  process.on('message', value=>{
    if(value==='stop')process.emit('SIGTERM')
    else { now=value; process.send(value) }
  })
} else if (testData?.lesson && process.env.TEST_HOLD==='yes')
  await new Promise(resolve=>setTimeout(resolve,10000))
`

async function start(audience, hold = false) {
  child = fork(bundle, [], {
    windowsHide: true,
    silent: true,
    execArgv: [],
    env: {
      ...process.env,
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
      EMERGIA_TEST_DB: database,
      EMERGIA_ONBOARDING: audience,
      INVITE: invite,
      ADMIN_TOKEN: adminToken,
      EMERGIA_MONITOR_TOKEN: monitorToken,
      PORT: String(port),
      TEST_CLOCK: String(now),
      TEST_HOLD: hold ? 'yes' : '',
      MAX_ARENAS: '',
    },
  })
  child.stderr.pipe(process.stderr)
  const signal = AbortSignal.timeout(60000)
  const first = await Promise.race([
    once(child.stdout, 'data', { signal }),
    once(child, 'exit', { signal }).then(([status]) => {
      throw Error('Server exited ' + status)
    }),
  ])
  assert.match(String(first[0]), /Emergia ready/)
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode) return
  const exit = once(child, 'exit')
  child.send('stop')
  const timer = setTimeout(() => child.kill(), 10000)
  const [status] = await exit
  clearTimeout(timer)
  assert.equal(status, 0)
}
async function advance(ms) {
  now += ms
  const ack = once(child, 'message', { signal: AbortSignal.timeout(5000) })
  child.send(now)
  assert.equal((await ack)[0], now)
}

class Player {
  tab = randomUUID()
  cookie = ''
  async api(path, body, status = 200) {
    const res = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie: this.cookie, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    })
    const data = await res.json()
    assert.equal(res.status, status, path + ' ' + (body?.op ?? '') + ' ' + (data.error ?? ''))
    const cookie = res.headers.get('set-cookie')
    if (cookie) this.cookie = cookie.split(';')[0]
    return data
  }
  async read() {
    return (this.state = await this.api('onboarding'))
  }
  request(op, fields = {}) {
    return { op, request: randomUUID(), rev: this.state.rev, tab: this.tab, ...fields }
  }
  async send(request) {
    const state = await this.api('onboarding', request)
    assert.ok(!state.conflict, request.op)
    return (this.state = state)
  }
  act(op, fields) {
    return this.send(this.request(op, fields))
  }
  async twice(op, fields) {
    const request = this.request(op, fields)
    const first = await this.send(request)
    const replay = await this.send(request)
    assert.equal(replay.rev, first.rev)
    assert.equal(replay.step, first.step)
    assert.deepEqual(replay.sector, first.sector)
    return replay
  }
  async reject(op, fields) {
    const prev = this.state
    const response = await this.api('onboarding', this.request(op, fields), 400)
    assert.ok(response.error)
    await this.read()
    assert.equal(this.state.rev, prev.rev)
    assert.equal(this.state.step, prev.step)
    assert.deepEqual(this.state.sector, prev.sector)
  }
  async waitResult(expected = 'result') {
    for (let i = 0; i < 100; i++) {
      const s = await this.read()
      if (!s.processing) {
        assert.equal(s.step, expected, s.error)
        return s.result
      }
      await sleep(100)
    }
    assert.fail('Worker did not finish')
  }
}
function checkStock({ sector: s }) {
  assert.equal(s.remaining + s.held + s.delivered, 100)
  assert.equal(s.items.length, s.remaining)
  assert.equal(new Set(s.items.map((x) => x.id)).size, s.remaining)
  assert.equal(s.units.length, 3)
  assert.equal(
    s.units.reduce((n, x) => n + x.cargo, 0),
    s.held,
  )
}

const training = (n, y, short = false) => ({
  mode: 'keyboard',
  demo: {
    short,
    commands: Array.from({ length: n }, (_, i) => [-1, y(i)]),
  },
})
const miss = training(127, (i) => (i < 35 ? 0 : i < 65 ? 1 : -1))
const correction = training(47, (i) => (i < 24 ? 1 : 0), true)
const full = training(127, (i) => (i < 40 ? 0 : i < 80 ? 1 : -1))
const launch = { count: 1, worldId: 'cradle', confirm: true }

// Fill a returning player's library through the usual save + publish path.
async function fillLibrary(player) {
  const model = await player.api('model/0')
  const factory = (await player.api('library')).nodes[0]
  for (let i = 1; i < 32; i++) {
    model.spec.name = 'Резерв ' + i
    const { id } = await player.api('library', {
      request: randomUUID(),
      action: 'save',
      id: factory.id,
      model,
    })
    const { pub } = await player.api('library', { request: randomUUID(), action: 'publish', id })
    assert.equal(pub, i)
  }
}

async function publish(player, name, paint) {
  const checked = structuredClone(player.state.model)
  const versions = player.state.profile.versions.length
  const factory = await player.api('model/0')
  await player.reject('save', { name, paint: '#000000' })
  await player.reject('save', { name, paint: [42, 17, 0] })
  const { node } = await player.twice('save', { name, paint })
  assert.equal(player.state.step, 'publish')
  checked.spec.name = name
  if (paint) checked.spec.color = [81, 226, 194]
  else {
    checked.spec.color = player.state.model.spec.color
    assert.notDeepEqual(checked.spec.color, factory.spec.color)
  }
  assert.deepEqual(await player.api('library', { action: 'read', id: node }), checked)
  if (versions === 32) {
    const occupied = (await player.api('library')).nodes.find((n) => n.pub === 1)
    assert.equal(player.state.retirable.length, 30)
    assert.ok(player.state.retirable.every((v) => v.version > 1))
    await player.reject('publish')
    await player.reject('free', { id: occupied.id })
    assert.equal(player.state.node, node)
    await player.twice('free', { id: player.state.retirable[0].id })
  }
  await player.twice('publish')
  assert.equal(player.state.step, 'outro')
  const { pub } = player.state
  assert.equal(pub, versions)
  assert.deepEqual(await player.api('model/' + pub), checked)
  assert.deepEqual(await player.api('model/0'), factory)
  const { nodes, families } = await player.api('library')
  assert.equal(nodes.length, versions + 1)
  assert.equal(nodes.filter((n) => n.active).length, Math.min(32, versions + 1))
  const child = nodes.find((x) => x.pub === pub)
  assert.ok(child.active)
  assert.equal(child.id, node)
  assert.notEqual(child.family, nodes.find((x) => x.pub === 0).family)
  assert.equal(families.find((f) => f.id === child.family).name, name)
  assert.deepEqual(child.parents, [nodes.find((x) => x.pub === 0).id])
  assert.equal(child.origin, 'training')
  return pub
}

try {
  await build({
    entryPoints: [join(root, 'server/public.mjs')],
    outfile: bundle,
    platform: 'node',
    bundle: true,
    packages: 'external',
    format: 'esm',
    banner: { js: bootstrap },
  })
  const old = new Player(),
    guest = new Player(),
    second = new Player()
  // Start a real expedition before the onboarding rollout.
  await start('')
  const legacy = await old.api('join', { name: 'Стаж', invite })
  assert.equal(legacy.onboarding, false)
  await fillLibrary(old)
  const live = await old.api('deploy', { ...launch, version: 1 })
  assert.equal(live.slots.length, 1)
  await stop()
  // Fixture for an account which already purchased the ring before rollout.
  const fixture = new PGlite(database)
  try {
    await fixture.query('update research set data=$1 where uid=$2', [JSON.stringify(['r1']), legacy.uid])
  } finally {
    await fixture.close()
  }

  await start('all', true)
  const returned = await old.api('me')
  assert.equal(returned.onboarding, true)
  assert.equal(returned.arena, live.arena)
  assert.deepEqual(returned.tech, ['r1'])
  await guest.api('onboarding', undefined, 401)
  const fresh = await guest.api('join', { name: 'Первый шаг', invite })
  assert.equal(fresh.onboarding, true)
  assert.equal(fresh.bank, 0)
  for (const [path, payload] of [
    ['deploy', { ...launch, version: 0 }],
    ['unlock', { id: 'r1', revision: 0 }],
    ['world', {}],
    ['tank-repair', {}],
    ['library', { action: 'unpublish' }],
  ]) {
    assert.match((await guest.api(path, payload, 400)).error, /знакомство/)
  }
  for (const player of [old, guest]) {
    const initial = await player.read()
    assert.equal(initial.step, 'intro')
    assert.equal(initial.sector.remaining, 100)
    await player.twice('claim')
    await player.reject('research')
    await player.twice('start')
    await player.reject('research')
    await player.act('resume')
  }
  await advance(1500)
  for (const player of [old, guest]) {
    await player.twice('tick')
    assert.equal(player.state.sector.delivered, 3)
    checkStock(player.state)
  }
  const oldPaid = await old.twice('research')
  assert.equal(oldPaid.step, 'radius')
  assert.equal(oldPaid.bank, oldPaid.profile.total)
  assert.ok(oldPaid.bank >= 3)
  assert.equal(oldPaid.profile.slots[0].id, live.slots[0].id)

  // Bind the guest, sign in elsewhere, and transfer control with a stale
  // request still held by the first session. Paused time is never credited.
  const paused = await guest.act('pause')
  await advance(8000)
  const pass = { login: 'first-step', password: randomUUID() }
  const stale = new Player()
  stale.cookie = guest.cookie
  assert.equal((await guest.api('bind', pass)).uid, fresh.uid)
  await stale.api('onboarding', undefined, 401)
  assert.equal((await second.api('login', pass)).uid, fresh.uid)
  assert.deepEqual((await second.read()).sector, paused.sector)
  const abandoned = guest.request('tick')
  await second.twice('claim')
  const conflict = await guest.api('onboarding', abandoned)
  assert.ok(conflict.conflict)
  assert.deepEqual(conflict.sector, paused.sector)
  assert.ok((await guest.api('onboarding', { ...abandoned, rev: conflict.rev })).conflict)
  await second.act('resume')
  // The six-input Courier crosses the 60-material threshold in a batch.
  while (second.state.sector.tick < 1620) {
    await advance(1500)
    await second.act('tick')
    checkStock(second.state)
    assert.equal(second.state.bank, second.state.sector.delivered)
  }
  assert.equal(second.state.bank, 59)
  await second.reject('research')
  await second.act('resume')
  await advance(1500)
  assert.equal((await second.twice('tick')).bank, 68)
  await advance(1500)
  await second.act('tick')
  assert.equal(second.state.bank, 68)
  assert.equal(second.state.sector.held, 5)
  const saved = await second.twice('research')
  assert.equal(saved.step, 'radius')
  assert.equal(saved.bank, 8)
  assert.deepEqual(saved.profile.tech, ['r1'])
  assert.deepEqual(saved.model.weights, (await second.api('model/0')).weights)
  assert.equal(saved.model.spec.kit.ring, 64)
  await second.reject('train', full)
  await second.act('radius')
  assert.equal(second.state.model.spec.kit.ring, 120)
  assert.deepEqual(second.state.model.weights, saved.model.weights)
  await second.act('cargo')
  await second.reject('save', { name: 'Рано' })
  await second.reject('train', correction)
  await second.reject(
    'train',
    training(901, () => 0),
  )
  await second.reject(
    'train',
    training(2, () => 42),
  )
  const pending = await second.twice('train', miss)
  assert.equal(pending.processing, true)
  assert.equal(pending.attempt, 1)
  await stop()
  await start('all')
  assert.equal((await second.read()).processing, true)
  const failed = await second.waitResult()
  assert.equal(failed.manualDelivered, 2)
  assert.equal(failed.delivered, 1)
  assert.equal(failed.passed, false)
  assert.equal(failed.updates, 64)
  await second.reject('save', { name: 'Ручной рейс' })
  const previous = second.state.model
  await second.act('retry')
  assert.equal(second.state.attempt, 2)
  assert.equal(second.state.canShort, true)
  assert.deepEqual(second.state.model, previous)
  await second.act(
    'train',
    training(1, () => 1, true),
  )
  await second.waitResult('show')
  assert.match(second.state.error, /прерван/)
  assert.equal(second.state.attempt, 2)
  assert.deepEqual(second.state.model, previous)
  await second.act('train', correction)
  const passed = await second.waitResult()
  assert.equal(passed.passed, true)
  assert.equal(passed.updates, 24)
  assert.equal(passed.single, 1)
  assert.equal(passed.manualCargo, 2)
  assert.deepEqual(
    passed.run.events.map((e) => [e.item, e.amount]),
    [
      [1, 1],
      [2, 1],
      [undefined, 2],
    ],
  )
  assert.notDeepEqual(second.state.model.weights, previous.weights)
  assert.deepEqual(second.state.sector, saved.sector)
  assert.equal(second.state.bank, saved.bank)
  const pub = await publish(second, 'Двойной рейс', '#51e2c2')
  await second.reject('deploy', { ...launch, confirm: false })
  await second.reject('deploy', { ...launch, count: 0 })
  await second.reject('deploy', { ...launch, target: 'unknown-map' })
  await second.act('queue', { target: live.arena, worldId: 'cradle' })
  assert.equal(second.state.step, 'outro')
  assert.equal(second.state.bank, saved.bank)
  assert.deepEqual(second.state.sector, saved.sector)
  const done = await second.twice('deploy', { ...launch, version: 0, target: live.arena })
  assert.equal(done.step, 'done')
  assert.equal(done.pub, pub)
  assert.equal(done.sector, undefined)
  const joined = await guest.api('me')
  assert.equal(joined.onboarding, false)
  assert.deepEqual(
    joined.slots.map((x) => x.version),
    [pub],
  )
  assert.equal(joined.arena, live.arena)
  assert.equal((await guest.read()).step, 'done')
  assert.equal((await guest.act('start')).step, 'done')
  const history = await guest.api('history')
  assert.equal(history.filter((e) => e.kind === 'unlock').length, 1)
  assert.equal(history.filter((e) => e.kind === 'deploy').length, 1)
  const attempts = history.filter((e) => e.kind === 'courseAttempt')
  assert.equal(attempts.filter((e) => !e.data.error).length, 2)
  assert.ok(attempts.every((e) => !('weights' in e.data) && !('commands' in e.data)))

  // The expedition was not recalled or replaced when the course began.
  await old.read()
  assert.equal(old.state.profile.arena, live.arena)
  assert.ok(old.state.profile.time > live.time)
  assert.equal(old.state.profile.slots[0].version, 1)
  await old.act('radius')
  await old.act('cargo')
  await old.act('train', full)
  assert.ok((await old.waitResult()).passed)
  const oldPub = await publish(old, 'Мой второй рейс')
  await old.reject('deploy', launch)
  assert.equal(old.state.step, 'outro')
  assert.equal(old.state.profile.slots[0].version, 1)
  await old.act('switch', { trained: true })
  await old.act('switch', { trained: false })
  await old.act('resume')
  // After a swap a last piece can be outside the factory's 64-unit ring.
  // Use the same «Перезапустить заводских» action as the player.
  let lastDelivery = old.state.sector.tick
  while (old.state.sector.delivered < 100 && old.state.sector.tick < 6000) {
    const before = old.state.sector.delivered
    await advance(1500)
    await old.act('tick')
    checkStock(old.state)
    if (old.state.sector.delivered !== before) lastDelivery = old.state.sector.tick
    if (old.state.sector.tick - lastDelivery >= 600) {
      await old.act('switch', { trained: false })
      assert.equal(old.state.sector.delivered, before)
      checkStock(old.state)
      await old.act('resume')
      lastDelivery = old.state.sector.tick
    }
  }
  assert.equal(old.state.sector.delivered, 100)
  const after = await old.api('me')
  assert.ok(after.bank >= 100)
  assert.equal(after.bank, after.total)
  assert.equal(after.slots.length, 1)
  await old.api('recall', {})
  assert.equal((await old.act('deploy', { ...launch, target: live.arena })).step, 'done')
  const report = await fetch(origin + '/api/admin?onboarding', {
    headers: { authorization: 'Bearer ' + adminToken },
  })
  assert.equal(report.status, 200)
  assert.equal((await report.json()).passed, 2)
  const bot = { headers: { authorization: 'Bearer ' + monitorToken } }
  assert.equal((await fetch(origin + '/api/monitor')).status, 403)
  assert.equal((await fetch(origin + '/api/admin', bot)).status, 403)
  const metrics = await (await fetch(origin + '/api/monitor', bot)).json()
  assert.ok(metrics.colonies >= 2 && metrics.arenas.length)
  assert.ok(!metrics.users && !metrics.settings && !metrics.analysisAccess)
  assert.equal((await (await fetch(origin + '/api/monitor?onboarding', bot)).json()).passed, 2)
  assert.deepEqual(
    (await old.api('me')).slots.map((x) => x.version),
    [oldPub],
  )
  await stop()
  await start('all')
  for (const player of [old, guest]) {
    assert.equal((await player.api('me')).onboarding, false)
    const closed = await player.read()
    assert.equal(closed.step, 'done')
    assert.ok(!closed.sector)
  }
  console.log(
    'Onboarding API passed: two sessions, 59/68 and 100, pending replay after restart, custom species published and deployed, existing swarm preserved.',
  )
} finally {
  await stop()
  const path = resolve(dir)
  assert.equal(dirname(path), tools)
  assert.ok(basename(path).startsWith('onboarding-api-'))
  await rm(path, { recursive: true, force: true, maxRetries: 3 })
}
