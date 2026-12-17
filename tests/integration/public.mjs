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
        assert.equal(d.tanks.length, 12)
        ws.close()
        resolve()
      }
    })
  })
  const auth = { login: 'owner', password: 'test-password-only' }
  const { code } = await call(0, 'bind', auth)
  await call(5, 'login', auth)
  await call(6, 'login', auth)
  await call(0, 'me', null, null, 401)
  await call(6, 'revoke', {})
  await call(5, 'me', null, null, 401)
  const { link } = await call(6, 'invite', {})
  const invite = new URL(link).hash.slice('#invite='.length)
  assert.ok((await call(7, 'join', {name:'friend',invite})).target)
  await call(8, 'join', {name:'repeat',invite},null,400)
  await call(0, 'recover', { ...auth, code })
  await call(6, 'recover', { ...auth, code }, null, 400)
  const m = await call(0, 'model/0')
  await call(0, 'model', m)
  assert.equal((await call(0, 'me')).versions.length, 2)
  await call(1, 'recall', {})
  const p = await call(4, 'deploy', { count: 1, version: 0 })
  assert.equal(p.owner, 1)
  await call(0, 'admin', { limit: 2 })
  assert.notEqual((await call(1, 'deploy', { count: 1, version: 0 })).arena, p.arena)
  await stop()
  await start()
  assert.equal((await call(0, 'me')).slots.length, 3)
  assert.equal((await call(0, 'me')).versions.length, 2)
  assert.equal((await call(4, 'me')).owner, 1)
  console.log('OK restart, sessions, invitations, queue, multiple rooms, websocket, publication')
} finally {
  await stop()
}
