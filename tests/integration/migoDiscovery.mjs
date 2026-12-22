import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../server/store.mjs'

if (process.env.DATABASE_URL || process.env.PUBLIC_ORIGIN) throw Error('isolated only')
const directory = await mkdtemp(join(tmpdir(), 'emergia-discovery-'))
process.env.EMERGIA_TEST_DB = directory
let db
try {
  db = await connect()
  for (const key of ['spent', 'wallet', 'lost', 'gift']) {
    await db.q('insert into accounts(id,created) values($1,1)', key)
    await db.save({
      key,
      name: key,
      spores: key === 'wallet' ? 1 : 0,
      tech: key === 'gift' ? ['relay', 'diagnose'] : [],
      slots: [],
      proofs: [],
      models: [],
    })
  }
  await db.event('spent', 'spore_delivery', { spores: 3 })
  await db.event('lost', 'tank_death', { spores: 2, cause: 'migo' })
  await db.close()
  db = undefined
  db = await connect()
  for (const key of ['spent', 'wallet']) {
    const p = await db.load(key)
    assert.equal(p.migoDiscovered, true)
    await db.save({ ...p, migoDiscovered: false, spores: 0 })
    assert.equal((await db.load(key)).migoDiscovered, true)
  }
  for (const key of ['lost', 'gift']) assert.ok(!(await db.load(key)).migoDiscovered)
  assert.deepEqual((await db.load('gift')).tech, ['relay', 'diagnose'])
  console.log('Mi-Go discovery migration and retention passed')
} finally {
  await db?.close()
  await rm(directory, { recursive: true, force: true })
}
