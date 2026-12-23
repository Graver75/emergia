import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { listReports, modelHash, readReport, saveReport } from '../../src/analysis/cloud.js'
import { ENGINE } from '../../src/analysis/results.js'

// An isolated loopback server and a disposable in-memory database. Only the
// fixture accounts receive access; no production credentials are used.
const bundle = '.tools/analysis-cloud-' + randomUUID() + '.mjs'
const seriesBundle = bundle.replace('.mjs', '-series.mjs')
const migrationBundle = bundle.replace('.mjs', '-migration.mjs')
await build({
  entryPoints: ['tests/integration/analysisMigration.mjs'],
  outfile: migrationBundle,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
})
try {
  const migration = spawn(process.execPath, [migrationBundle, ...process.argv.slice(2)], {
    windowsHide: true,
    stdio: 'inherit',
  })
  assert.equal((await once(migration, 'exit'))[0], 0)
} finally {
  await unlink(migrationBundle)
}
await Promise.all([
  build({
    entryPoints: ['src/analysis/series.js'],
    outfile: seriesBundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
  }),
  build({
    entryPoints: ['server/public.mjs'],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    plugins: [
      {
        name: 'analysis-fixtures',
        setup(builder) {
          builder.onLoad({ filter: /server[\\/]public\.mjs$/ }, async ({ path }) => ({
            contents: (await readFile(path, 'utf8'))
              .replace(
                'db.save(guest(uid, name))',
                "db.save({...guest(uid, name),tech:name==='locked'?[]:name==='basic'?['neuroMap']:['neuroMap','neuroTrial','neuroDeep']})",
              )
              .replace("console.log('Emergia ready', origin)", 'console.log(http.address().port)'),
          }))
        },
      },
    ],
  }),
])
const server = spawn(process.execPath, [bundle], {
  windowsHide: true,
  env: {
    ...process.env,
    NEURO_ANALYSIS: '',
    VITE_NEURO_ANALYSIS: '',
    PORT: '0',
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    EMERGIA_TEST_DB: 'memory://',
    INVITE: 'local',
    ARION_API_KEY: '',
    ADMIN_TOKEN: '',
  },
})
server.stderr.pipe(process.stderr)
const fetchLocal = globalThis.fetch
try {
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Test server failed')
    }),
  ])
  const port = Number(line.toString().trim())
  assert.ok(port > 0)
  let cookie = '',
    interrupt = false,
    corrupt = false
  const call = (path, body) =>
    fetchLocal('http://127.0.0.1:' + port + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin: 'http://127.0.0.1:0', 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
  async function join(name) {
    cookie = ''
    const response = await call('join', { name, invite: 'local' })
    assert.equal(response.status, 200)
    cookie = response.headers.get('set-cookie').split(';')[0]
    return cookie
  }
  globalThis.fetch = (url, init) => {
    assert.equal(url, '/api/analysis')
    const message = JSON.parse(init.body)
    if (interrupt && message.action === 'part' && message.index === 1) throw Error('offline')
    if (corrupt && message.action === 'part' && message.index === 1)
      message.chunk = (message.chunk[0] === 'A' ? 'B' : 'A') + message.chunk.slice(1)
    return call('analysis', message)
  }
  assert.equal((await call('analysis', { action: 'list' })).status, 401)
  const owner = await join('owner')
  const version = async () => {
    const { nodes } = await (await call('library')).json()
    const node = nodes[0].id
    const model = await (await call('library', { action: 'read', id: node })).json()
    return { node, hash: await modelHash(model) }
  }
  const { node, hash } = await version()
  const now = Date.now()
  const report = {
    id: randomUUID(),
    node,
    hash,
    created: now,
    finished: now + 1,
    goal: 'home',
    mode: 'express',
    engine: ENGINE,
    full: false,
    focus: 'n0.1',
    only: true,
    scenarios: [{ id: 'home', goal: 'home', seed: 42, only: true }],
    valid: 1,
    skipped: 0,
    neurons: 5,
    links: 40,
    effects: [
      [
        'n0.1',
        1,
        0,
        0.3,
        0.3,
        1,
        [1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        [0.7, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        0,
        0.2,
        0,
        0,
      ],
    ],
    rows: [],
    pairs: [],
  }
  const initial = await saveReport(report)
  assert.deepEqual(await saveReport(report), initial)
  assert.deepEqual(await listReports(node), [initial])
  assert.deepEqual(await readReport(report.id), report)
  await assert.rejects(saveReport({ ...report, goal: 'detour' }), { status: 409 })
  const invalid = async (delta, status = 400) =>
    assert.rejects(saveReport({ ...report, id: randomUUID(), ...delta }), { status })
  await invalid({ hash: 'f'.repeat(64) }, 409)
  await invalid({ engine: 'unsupported' })
  await invalid({ mode: 'anything' })
  await invalid({ goal: 'unavailable' })
  await invalid({ neurons: 4 })
  await invalid({ focus: 'n0.6' })
  await invalid({ effects: [[...report.effects[0], ...Array(41).fill(0)]] })
  await invalid({ full: true })
  await invalid({ effects: [['n0.9', 1, 0, 1, 1, 1, [1, 0], [1, 0], 0]] })
  await invalid({ effects: [['n0.1', 1, 0, 1, 1, 1, [null, 0], [1, 0], 0]] })
  await invalid({ scenarios: [{ id: 'test', goal: 'home', episode: randomUUID(), seed: 42 }] }, 404)
  assert.equal(
    (await call('analysis', { action: 'save', report: { ...report, weights: {} } })).status,
    400,
  )
  assert.equal((await call('analysis', { action: 'part', chunk: 'A'.repeat(131072) })).status, 413)
  assert.equal(
    (
      await call('analysis', {
        action: 'part',
        id: randomUUID(),
        node,
        hash,
        mode: 'express',
        digest: hash,
        bytes: 16 * 1024 * 1024 + 1,
      })
    ).status,
    413,
  )
  const scenarios = Array.from({ length: 32 }, (_, i) => ({
    id: 'trial-' + i,
    goal: 'home',
    seed: 42 + i,
  }))
  const keys = ['b', ...Array.from({ length: report.links }, (_, i) => 'l' + i)]
  const rows = scenarios.flatMap((_, i) =>
    keys.map((k) => [
      k,
      i,
      1,
      1,
      0.875,
      12,
      0,
      0,
      1,
      0,
      1,
      12,
      129,
      'пример для проверки загрузки',
      1,
      1,
    ]),
  )
  const deep = {
    ...report,
    id: randomUUID(),
    mode: 'deep',
    full: true,
    created: now + 1,
    rows,
    scenarios,
  }
  interrupt = true
  await assert.rejects(saveReport(deep), /offline/)
  assert.deepEqual(await listReports(node), [initial])
  await assert.rejects(readReport(deep.id), { status: 404 })
  interrupt = false
  corrupt = true
  await assert.rejects(saveReport(deep), { status: 409 })
  assert.deepEqual(await listReports(node), [initial])
  corrupt = false
  const final = await saveReport(deep)
  assert.deepEqual(await saveReport(deep), final)
  assert.deepEqual(await readReport(deep.id), deep)
  assert.deepEqual(await listReports(node), [final, initial])
  const { series } = await import(pathToFileURL(seriesBundle))
  const model = await (await call('library', { action: 'read', id: node })).json()
  for (const mode of ['express', 'standard', 'deep']) {
    const it = series({ ...report, id: randomUUID(), mode, model }, () => {})
    let step = it.next()
    while (!step.done) step = it.next()
    const actual = step.value
    const saved = await saveReport(actual)
    assert.deepEqual(await readReport(saved.id), JSON.parse(JSON.stringify(actual)))
  }
  await join('other')
  await assert.rejects(readReport(report.id), { status: 404 })
  await assert.rejects(listReports(node), { status: 404 })
  await assert.rejects(saveReport(report), { status: 404 })
  await join('locked')
  await assert.rejects(saveReport(report), { status: 403 })
  await join('basic')
  await invalid({ ...(await version()), mode: 'standard' }, 403)
  cookie = owner
  assert.deepEqual((await (await call('me')).json()).proofs, [])
  assert.deepEqual(await readReport(report.id), report)
  console.log('Analysis API passed. Schema, access, idempotency, interruption, recovery, isolation.')
} finally {
  globalThis.fetch = fetchLocal
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  await Promise.all([unlink(bundle), unlink(seriesBundle)])
}
