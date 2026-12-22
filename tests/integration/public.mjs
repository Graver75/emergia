import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
const dir = await mkdtemp(join(tmpdir(), 'emergia-')),
  url = 'http://127.0.0.1:4293'
let child
async function start() {
  child = spawn(process.execPath, ['.tools/emergia.mjs'], {
    windowsHide: true,
    env: {
      ...process.env,
      PORT: '4293',
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
      EMERGIA_TEST_DB: dir,
      INVITE: 'test',
      ALLOW_PUBLIC: 'yes',
      MAX_ARENAS: '2',
      ADMIN_TOKEN: 'test-only',
      BETA_DIST: '.tools/publicdist',
    },
  })
  child.stderr.pipe(process.stderr)
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server quit')
    }),
  ])
}
async function stop() {
  if (child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
}
const clients = []
async function call(i, path, body, id, expected = 200) {
  const r = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      cookie: clients[i] || '',
      origin: url,
      'content-type': 'application/json',
      ...(id ? { 'idempotency-key': id } : {}),
      ...(path === 'admin' ? { authorization: 'Bearer test-only' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (r.headers.has('set-cookie')) clients[i] = r.headers.get('set-cookie').split(';')[0]
  const data = await r.json()
  assert.equal(r.status, expected, path + ' ' + JSON.stringify(data).slice(0, 100))
  return data
}
try {
  await start()
  await call(0, 'join', { name: 'bad' }, null, 400)
  for (let i = 0; i < 5; i++) {
    await call(i, 'join', { name: 'colony ' + i, invite: 'test' })
    const p = await call(i, 'deploy', { count: 3, version: 0 }, 'deploy-test')
    assert.equal(p.slots.length, i === 4 ? 0 : 3)
    if (i === 4) assert.equal(p.queue.position, 1)
  }
  assert.equal((await call(0, 'deploy', { count: 3, version: 0 }, 'deploy-test')).slots.length, 3)
  const ws = new WebSocket(url.replace('http', 'ws') + '/stream', {
    origin: url,
    headers: { Cookie: clients[0] },
  })
  await new Promise((resolve, reject) => {
    ws.on('error', reject)
    ws.on('message', (m) => {
      const d = JSON.parse(m)
      if (d.diff?.length) {
        assert.equal(d.tanks.length, 3)
        assert.ok(d.tanks.every(t => t[3] === 0))
        assert.equal(d.fog.sources[0].r, 360)
        assert.equal(d.players.reduce((n,p) => n+p.count,0),12)
        assert.ok(d.players.slice(1).every(p => p.bank === undefined && !p.pilot))
        ws.close()
        resolve()
      }
    })
  })
  const tank = (await call(0, 'observe/0')).id
  const capture = { action: 'save', id: 'episode-test', tank }
  const clip = await call(0, 'episodes', capture)
  assert.deepEqual(await call(0, 'episodes', capture), clip)
  await call(1, 'episodes', { action: 'read', id: capture.id }, null, 400)
  await call(1, 'episodes', capture, null, 400)
  assert.equal((await call(0, 'episodes')).length, 1)
  const auth = { login: 'owner', password: 'test-password-only' }
  const { code } = await call(0, 'bind', auth)
  await call(5, 'login', auth)
  await call(6, 'login', auth)
  await call(0, 'me', null, null, 401)
  assert.equal((await call(6, 'episodes'))[0].meta.tank, tank)
  await call(
    6,
    'episodes',
    { action: 'exam', id: capture.id, goal: 'home', start: 0, end: 1, target: 64 },
    null,
    400,
  )
  await call(6, 'episodes', { action: 'delete', id: capture.id })
  assert.equal((await call(6, 'episodes')).length, 0)
  await call(6, 'revoke', {})
  await call(5, 'me', null, null, 401)
  const { link } = await call(6, 'invite', {})
  const invite = new URL(link).hash.slice('#invite='.length)
  assert.ok((await call(7, 'join', { name: 'friend', invite })).target)
  await call(8, 'join', { name: 'repeat', invite }, null, 400)
  await call(0, 'recover', { ...auth, code })
  await call(6, 'recover', { ...auth, code }, null, 400)
  const m = await call(0, 'model/0')
  const lib = (action, data = {}, expected = 200) =>
    call(0, 'library', { action, request: crypto.randomUUID(), ...data }, null, expected)
  const root = (await lib('list')).nodes[0]
  const friend = (action, data = {}, expected = 200) =>
    call(7, 'library', { action, request: crypto.randomUUID(), ...data }, null, expected)
  const versions = []
  for (let i = 0; i < 33; i++) versions.push(await friend('save', { newName: 'F' + i, model: m }))
  for (const n of versions.slice(0, 31)) await friend('publish', n)
  await friend('publish', versions[31], 400)
  await friend('unpublish', versions[1])
  await friend('publish', versions[31])
  assert.equal((await friend('list')).nodes.length, 34)
  assert.equal(root.pub, 0)
  const saved = await lib('save', { id: root.id, newName: 'A', model: m })
  assert.equal((await lib('save', { id: saved.id, model: m })).id, saved.id)
  await call(1, 'library', { action: 'read', id: saved.id }, null, 400)
  const child = await lib('save', {
    id: saved.id,
    origin: 'training',
    training: { risk: true, summary: 'local' },
    model: { ...m, spec: { ...m.spec, name: 'B' } },
  })
  assert.deepEqual((await lib('list')).nodes.find((n) => n.id === child.id).parents, [saved.id])
  await lib('publish', child, 400)
  await call(5, 'login', auth)
  const concurrent = await Promise.all(
    [0, 5].map((i) =>
      call(i, 'library', {
        request: crypto.randomUUID(),
        action: 'save',
        id: saved.id,
        model: { ...m, spec: { ...m.spec, name: 'new' + i } },
      }),
    ),
  )
  const graph = await lib('list')
  assert.deepEqual(
    graph.nodes
      .filter((n) => concurrent.some((v) => v.id === n.id))
      .map((n) => n.num)
      .sort(),
    [3, 4],
  )
  assert.deepEqual(await call(5, 'library', { action: 'read', id: saved.id }), await lib('read', saved))
  await lib(
    'save',
    { id: saved.id, model: { ...m, spec: { ...m.spec, kit: { ...m.spec.kit, ring: 320 } } } },
    400,
  )
  const request = crypto.randomUUID()
  assert.equal((await lib('publish', { ...saved, request })).pub, 1)
  assert.equal((await lib('publish', { ...saved, request })).pub, 1)
  await lib('meta', { ...saved, arch: true }, 400)
  await lib('unpublish', saved)
  await call(0, 'deploy', { count: 1, version: 1 }, null, 400)
  await lib('meta', { ...saved, arch: true })
  await lib('meta', { ...saved, arch: false })
  assert.equal((await lib('publish', saved)).pub, 1)
  assert.equal((await call(0, 'me')).versions.length, 2)
  await call(1, 'recall', {})
  const p = await call(4, 'deploy', { count: 1, version: 0 })
  assert.equal(p.owner, 1)
  await call(0, 'admin', { limit: 2 })
  assert.notEqual((await call(1, 'deploy', { count: 1, version: 0 })).arena, p.arena)
  const linkNow = new URL((await call(0, 'invite', {})).link).hash.slice('#invite='.length)
  await call(0, 'admin', { mode: 'open' })
  const visitor = clients.length
  assert.equal((await call(visitor, 'join', { name: 'Public guest' })).name, 'Public guest')
  await stop()
  await start()
  assert.equal((await call(visitor, 'status')).mode, 'open')
  assert.equal((await call(visitor, 'me')).name, 'Public guest')
  // Old clients may send a stale link or a value from a hidden password field.
  const reused = await call(clients.length, 'join', { name: 'Used link', invite })
  assert.ok(reused.uid)
  assert.ok(!reused.target && !reused.invitation)
  await call(0, 'invite', {}, null, 404)
  const invited = await call(clients.length, 'join', { name: 'Open friend', invite: linkNow })
  assert.ok(invited.uid && !invited.target && !invited.invitation)
  assert.ok(!(await call(visitor, 'accept', { invite: linkNow })).target)
  const stale = await call(visitor, 'join', { name: 'Repeat submit', invite: linkNow })
  assert.equal(stale.name, 'Public guest')
  assert.ok(!stale.target)
  await call(0, 'admin', { mode: 'paused' })
  await call(clients.length, 'join', { name: 'Paused', invite: 'test' }, null, 400)
  await call(0, 'admin', { mode: 'closed' })
  await call(clients.length, 'join', { name: 'Expired invite', invite }, null, 400)
  assert.equal((await call(visitor, 'accept', { invite: linkNow })).target, p.arena)
  await call(clients.length, 'join', { name: 'Missing invite' }, null, 400)
  assert.equal((await call(0, 'me')).slots.length, 3)
  assert.equal((await call(0, 'me')).versions.length, 2)
  assert.equal((await call(4, 'me')).owner, 1)
  await lib('publish', child, 400)
  await lib('publish', { ...child, confirmRisk: true })
  console.log('OK restart, sessions, invitations, queue, multiple rooms, websocket, publication')
} finally {
  await stop()
}
