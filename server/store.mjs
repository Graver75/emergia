import { randomUUID, randomBytes, createHash, argon2, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
export const token = () => randomBytes(32).toString('hex')
export const hash = (s) => createHash('sha256').update(s).digest('hex')
const derive = promisify(argon2)
let running = 0
export async function password(text, encoded) {
  if (typeof text !== 'string' || text.length < 10 || text.length > 128)
    throw Error('Пароль должен содержать 10–128 знаков')
  if (running >= 3) throw Error('Повторите через несколько секунд')
  running++
  try {
    const salt = encoded?.split('.')[0] || token()
    const key = await derive('argon2id', {
      message: text,
      nonce: salt,
      memory: 19456,
      passes: 2,
      parallelism: 1,
      tagLength: 32,
    })
    if (encoded) return timingSafeEqual(key, Buffer.from(encoded.split('.')[1], 'hex'))
    return salt + '.' + key.toString('hex')
  } finally {
    running--
  }
}
export async function connect() {
  let db
  if (process.env.DATABASE_URL) {
    const { Client } = await import('pg')
    db = new Client({ connectionString: process.env.DATABASE_URL })
    await db.connect()
    if (!(await db.query('select pg_try_advisory_lock(1840714) ok')).rows[0].ok)
      throw Error('Already running')
  } else {
    if (!process.env.EMERGIA_TEST_DB || process.env.PUBLIC_ORIGIN)
      throw Error('Production requires PostgreSQL')
    const { PGlite } = await import('@electric-sql/pglite')
    db = new PGlite(process.env.EMERGIA_TEST_DB)
  }
  const q = async (sql, ...args) => (await db.query(sql, args)).rows
  await db.exec?.('SELECT 1')
  for (const sql of [
    'create table if not exists accounts(id text primary key,login text unique,pass text,recovery text,blocked bigint default 0,created bigint not null)',
    'create table if not exists sessions(token text primary key,uid text references accounts on delete cascade,started bigint,expires bigint)',
    'create table if not exists colonies(uid text primary key references accounts on delete cascade,name text unique,data jsonb)',
    'create table if not exists models(uid text references accounts on delete cascade,version int,data jsonb,primary key(uid,version))',
    'create table if not exists research(uid text references accounts on delete cascade,data jsonb,primary key(uid))',
    'create table if not exists proofs(uid text references accounts on delete cascade,data jsonb,primary key(uid))',
    'create table if not exists expeditions(uid text primary key references accounts on delete cascade,arena text,slots jsonb)',
    'create table if not exists arenas(id text primary key,owners jsonb,state bytea)',
    'create table if not exists world_maps(id text primary key, world text not null, title text not null, seed int not null, asleep bigint, next_event bigint)',
    'create table if not exists fog_charts(uid text references colonies on delete cascade, arena text references world_maps on delete cascade, state bytea not null, primary key(uid,arena))',
    'create table if not exists world_favorites(uid text references accounts on delete cascade, arena text references world_maps on delete cascade, primary key(uid,arena))',
    'create table if not exists world_queue(uid text primary key references accounts on delete cascade, joined bigint not null, data jsonb not null)',
    'create table if not exists events(uid text,at bigint,kind text,data jsonb)',
    'create index if not exists event_time on events(at)',
    // A previous delivery still counts after spending the last spore. Research
    // alone is insufficient evidence, as legacy upgrades could be granted.
    `update colonies c set data = c.data || '{"migoDiscovered":true}'::jsonb
       where c.data->>'migoDiscovered' is distinct from 'true'
       and ((c.data->>'spores')::numeric > 0 or c.uid in
            (select uid from events where kind='spore_delivery'))`,
    'create table if not exists invites(code text primary key,arena text,expires bigint)',
    'create table if not exists operations(uid text references accounts on delete cascade,id text,primary key(uid,id))',
    'create table if not exists settings(id int primary key,data jsonb)',
  ])
    await q(sql)
  async function tx(fn) {
    await q('BEGIN')
    try {
      const r = await fn()
      await q('COMMIT')
      return r
    } catch (e) {
      await q('ROLLBACK')
      throw e
    }
  }
  const json = JSON.stringify
  async function save(p, map) {
    const { key, tech, proofs, models, slots, ...profile } = p
    await q(
      `insert into colonies values($1,$2,$3) on conflict(uid) do update set data =
       case when colonies.data->>'migoDiscovered' = 'true'
       then excluded.data || '{"migoDiscovered":true}'::jsonb else excluded.data end`,
      key,
      p.name,
      json(profile),
    )
    for (const [table, data] of [
      ['research', tech],
      ['proofs', proofs],
    ])
      await q(
        'insert into ' + table + ' values($1,$2) on conflict(uid) do update set data=excluded.data',
        key,
        json(data),
      )
    if (models?.length)
      await q(
        'insert into models values($1,$2,$3) on conflict do nothing',
        key,
        models.length - 1,
        json(models.at(-1)),
      )
    if (slots.length)
      await q(
        'insert into expeditions values($1,$2,$3) on conflict(uid) do update set arena=excluded.arena,slots=excluded.slots',
        key,
        map,
        json(slots),
      )
    else await q('delete from expeditions where uid=$1', key)
  }
  async function load(key) {
    const [p] = await q(
      'select c.data,r.data tech,t.data proofs,e.slots from colonies c join research r using(uid) join proofs t using(uid) left join expeditions e using(uid) where uid=$1',
      key,
    )
    if (!p) throw Error('Колония недоступна')
    return {
      ...p.data,
      key,
      tech: p.tech,
      proofs: p.proofs,
      slots: p.slots || [],
      models: (await q('select data from models where uid=$1 order by version', key)).map(
        (x) => x.data,
      ),
    }
  }
  async function event(uid, kind, data = {}) {
    await q('insert into events values($1,$2,$3,$4)', uid, Date.now(), kind, json(data))
  }
  async function session(uid) {
    const secret = token(),
      now = Date.now()
    await q(
      'delete from sessions where expires<$1 or token in (select token from sessions where uid=$2 order by started desc offset 1)',
      now,
      uid,
    )
    await q('insert into sessions values($1,$2,$3,$4)', hash(secret), uid, now, now + 30 * 86400000)
    return secret
  }
  return { q, tx, save, load, event, session, close: () => (db.end ? db.end() : db.close()) }
}
