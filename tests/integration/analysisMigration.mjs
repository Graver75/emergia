import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { serialize, deserialize } from 'node:v8'
import { mkdtemp, rm } from 'node:fs/promises'
import { join as pathJoin, resolve, dirname } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { testPostgres } from './analysisPostgres.mjs'
import { connect } from '../../server/store.mjs'
import { library } from '../../server/library.mjs'
import { episodes } from '../../server/episodes.mjs'
import { analysis } from '../../server/analysis.mjs'
import { mentor } from '../../server/mentor.mjs'
import { newArena, join, deploy, step } from '../../src/beta/arena.ts'

// Bundled and run by analysisCloud.mjs. Never use an inherited database connection.
const root = resolve('.tools')
const dir = await mkdtemp(pathJoin(root, 'analysis-migration-'))
assert.equal(dirname(dir), root)
Object.assign(process.env, {
  DATABASE_URL: '',
  PUBLIC_ORIGIN: '',
  EMERGIA_TEST_DB: pathJoin(dir, 'before'),
  ARION_API_KEY: '',
})
const postgres = process.argv.includes('--docker') ? await testPostgres() : null
if (postgres) process.env.DATABASE_URL = postgres.url
const uid = randomUUID(),
  map = randomUUID()
async function snapshot(db) {
  const rows = {}
  for (const name of [
    'accounts',
    'colonies',
    'models',
    'research',
    'proofs',
    'expeditions',
    'arenas',
    'species',
    'species_versions',
    'model_blobs',
    'publications',
    'version_evaluations',
    'episodes',
    'ai_wallet',
  ]) {
    const result = await db.q('select * from ' + name)
    assert.ok(result.length, 'Empty fixture: ' + name)
    rows[name] = result
  }
  return rows
}
let db
try {
  db = await connect()
  const arena = newArena()
  const player = join(arena, uid, 'Снимок колонии')
  player.tech = ['learning', 'orient', 'diagnose', 'intervention', 'skills']
  player.bank = 1357
  player.proofs = [{ version: 0, scenario: 1, passed: ['cargo'], summary: 'Проверка доставки' }]
  deploy(arena, player, 0, 1)
  for (let i = 0; i < 60; i++) step(arena)
  await db.q('insert into accounts(id,created) values($1,$2)', uid, Date.now())
  await db.save(player, map)
  await db.q('insert into arenas values($1,$2,$3)', map, JSON.stringify([uid]), serialize(arena))
  const lib = await library(db, {})
  const [v] = (await lib.command(uid, { action: 'list' })).nodes
  await episodes(db, {}, lib)
  await db.q(
    'insert into episodes values($1,$2,$3,$4,$5)',
    uid,
    randomUUID(),
    Date.now(),
    JSON.stringify({ parent: v.id, title: 'До обновления' }),
    Buffer.from([1, 2, 3]),
  )
  await mentor(db, (fn) => fn())
  await db.q('insert into ai_wallet(uid,balance) values($1,$2)', uid, 23)
  const before = await snapshot(db)
  const preAnalysis = async () =>
    assert.deepEqual(
      (
        await db.q(
          "select to_regclass('analysis_reports') as report, to_regclass('analysis_parts') as parts",
        )
      )[0],
      { report: null, parts: null },
    )
  await preAnalysis()
  await db.close()
  db = null
  let dump
  if (postgres) {
    dump = await postgres.restore()
    process.env.DATABASE_URL = dump.url
  } else {
    const disk = await PGlite.create(process.env.EMERGIA_TEST_DB)
    try {
      dump = await disk.dumpDataDir('gzip')
    } finally {
      await disk.close()
    }
    assert.ok(dump.size > 0)
    process.env.EMERGIA_TEST_DB = pathJoin(dir, 'restored')
    const restored = await PGlite.create(process.env.EMERGIA_TEST_DB, { loadDataDir: dump })
    await restored.close()
  }
  assert.ok(dump.size > 0)
  db = await connect()
  await preAnalysis()
  assert.deepEqual(await snapshot(db), before)
  for (let i = 0; i < 2; i++) {
    const api = await analysis(db)
    assert.deepEqual(await snapshot(db), before)
    assert.equal((await db.q('select * from analysis_reports')).length, 0)
    assert.equal((await db.q('select * from analysis_parts')).length, 0)
    await assert.rejects(api(uid, { action: 'list', node: v.id }), { status: 403 })
  }
  const world = deserialize((await db.q('select state from arenas where id=$1', map))[0].state)
  const ticks = world.w.time
  for (let i = 0; i < 60; i++) step(world)
  assert.ok(world.w.time > ticks)
  assert.equal((await db.load(uid)).bank, player.bank)
  console.log(
    postgres
      ? 'PostgreSQL pg_dump and pg_restore passed. Bytes'
      : 'PGlite dump and restore passed. Gzip bytes',
    dump.size,
    'tables unchanged after two migrations',
    Object.keys(before).length,
    'SHA-256',
    createHash('sha256').update(JSON.stringify(before)).digest('hex'),
  )
} finally {
  try {
    await db?.close()
  } finally {
    await postgres?.close()
  }
  if (dirname(dir) === root) await rm(dir, { recursive: true, force: true })
}
