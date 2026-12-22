import { deserialize } from 'node:v8'
import { step, frame, account } from '../../src/beta/arena.ts'
import { release } from '../../src/beta/operator.ts'
import { connect } from '../../server/store.mjs'
import { mentor } from '../../server/mentor.mjs'
import { episodes } from '../../server/episodes.mjs'
import { library } from '../../server/library.mjs'
import { onboarding } from '../../server/onboarding.mjs'
import assert from 'node:assert/strict'
if (
  !/^postgresql:\/\/\/emergia_stage7_\d+\?host=\/var\/run\/postgresql$/.test(process.env.DATABASE_URL)
)
  throw Error('Requires isolated database')
const db = await connect()
try {
  await mentor(db,f=>f());await mentor(db,f=>f());const before = async () => {
    const rows = []
    for (const table of [
      'accounts',
      'models',
      'research',
      'proofs',
      'expeditions',
      'arenas',
      'colonies',
    ]) {
      rows.push(
        (
          await db.q(
            "select count(*) n, md5(string_agg(t::text,'' order by t::text)) hash from " + table + ' t',
          )
        )[0],
      )
    }
    return rows
  }
  const original = await before()
  for (const row of await db.q('select owners,state from arenas')) {
    const a = deserialize(row.state)
    a.events = []
    a.players = await Promise.all(
      row.owners.map((key) =>
        key ? db.load(key) : { name: 'Свободно', slots: [], total: 0, bank: 0 },
      ),
    )
    for (const p of a.players) {
      release(p)
      if (!p.key) continue
      const info = account(a, p)
      assert.equal(info.bank, p.bank)
      assert.equal(info.slots.length, p.slots.length)
      assert(Number.isFinite(info.used.mass))
    }
    for (let i = 0; i < 120; i++) step(a)
    for (const p of frame(a).players) assert(Number.isFinite(p.bank) && p.bank >= 0)
  }
  const existing = (await db.q("select to_regclass('publications') table_name"))[0].table_name
    ? await db.q('select uid,version,active from publications')
    : []
  for (let i = 0; i < 2; i++) {
    const lib = await library(db, {})
    await (await onboarding(db, {}, lib, (f) => f())).report()
    await episodes(db, {}, lib)
    for (const { uid } of await db.q('select distinct uid from models')) {
      const { nodes } = await lib.command(uid, { action: 'list' })
      const models = await db.q('select version,data from models where uid=$1', uid)
      assert.equal(nodes.filter((n) => n.pub != null).length, models.length)
      for (const m of models) {
        const n = nodes.find((n) => n.pub === m.version)
        assert.equal(
          n.active,
          existing.find((row) => row.uid === uid && row.version === m.version)?.active ?? true,
        )
        assert.deepEqual(await lib.command(uid, { action: 'read', id: n.id }), m.data)
      }
    }
    assert.deepEqual(await before(), original)
  }
  console.log(
    'Verified twice. Accounts, models, research, proofs, expeditions, arenas, colonies',
    original.map((x) => x.n),
  )
} finally {
  await db.close()
}
