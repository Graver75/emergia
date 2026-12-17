import { connect } from '../../server/store.mjs'
import { library } from '../../server/library.mjs'
import assert from 'node:assert/strict'
if (
  !/^postgresql:\/\/\/emergia_stage7_\d+\?host=\/var\/run\/postgresql$/.test(process.env.DATABASE_URL)
)
  throw Error('Requires isolated database')
const db = await connect()
try {
  const before = async () => {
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
  const existing = (await db.q("select to_regclass('publications') table_name"))[0].table_name
    ? await db.q('select uid,version,active from publications')
    : []
  for (let i = 0; i < 2; i++) {
    const lib = await library(db, {})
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
