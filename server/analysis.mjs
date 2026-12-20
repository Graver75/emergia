import { PART_BYTES, REPORT_BYTES, reportJSON } from '../src/analysis/cloud.js'
import { ENGINE, goals, required, researchNames } from '../src/analysis/results.js'
import { stats } from '../src/engine/design.ts'
import { hash } from './store.mjs'

export const analysisEnabled = () =>
  process.env.NEURO_ANALYSIS !== 'off' && process.env.VITE_NEURO_ANALYSIS !== 'off'
const uuid = (id) => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)
const sha = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const count = (value, max = 1e9) => Number.isSafeInteger(value) && value >= 0 && value <= max
const metric = (n) => Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER
const key = (s) => typeof s === 'string' && s.length <= 64 && !/[\x00-\x1f]/.test(s)
const array = (xs, max) => Array.isArray(xs) && xs.length <= max
function check(ok, message = 'Проверь формат отчёта', status = 400) {
  if (!ok) throw Object.assign(Error(message), { status })
}
const absent = 'Отчёт недоступен'
const conflict = 'У этого запуска уже есть другой результат'
const quota = 'Недостаточно места для отчёта'
const pendingTTL = 24 * 60 * 60 * 1000

// These client measurements are for inspection only. They never qualify a
// publication for an exam, an unlock or a reward.
function validate(r, spec) {
  check(r.engine === ENGINE, 'Версия формата отчёта не поддерживается')
  check(typeof r.goal === 'string' && Object.hasOwn(goals, r.goal))
  check(
    count(r.created, 8640000000000000) &&
      r.created > 0 &&
      count(r.finished, 8640000000000000) &&
      r.finished >= r.created,
  )
  check(typeof r.only === 'boolean' && typeof r.full === 'boolean')
  const deep = r.mode === 'deep'
  check(!r.full || deep)
  check(count(r.skipped) && count(r.valid))
  check(
    r.neurons === spec.hidden.reduce((sum, width) => sum + width, 0) && r.links === stats(spec).links,
    'Архитектура не совпадает с версией',
  )
  check(array(r.scenarios, 32) && r.scenarios.length)
  check(
    array(r.effects, r.neurons + (deep ? r.links : 0)) &&
      array(r.rows, r.mode === 'express' ? 0 : 200000) &&
      array(r.pairs, deep ? (r.neurons * (r.neurons - 1)) / 2 : 0),
  )
  const episodes = new Set()
  for (const s of r.scenarios) {
    check(s && key(s.id) && s.id.length && typeof s.goal === 'string' && Object.hasOwn(goals, s.goal))
    check(Number.isSafeInteger(s.seed) && Math.abs(s.seed) <= 0xffffffff)
    check(s.only === undefined || s.only === r.only)
    if (s.episode !== undefined) {
      check(key(s.episode) && /^[-\w]{8,64}$/.test(s.episode))
      episodes.add(s.episode)
    }
    if (s.start !== undefined || s.end !== undefined)
      check(count(s.start) && count(s.end) && s.start <= s.end)
  }
  const neurons = new Set(
    spec.hidden.flatMap((width, layer) =>
      Array.from({ length: width }, (_, index) => layer + '.' + index),
    ),
  )
  if (r.focus != null && r.focus !== '')
    check(key(r.focus) && r.focus[0] === 'n' && neurons.has(r.focus.slice(1)), 'Нейрон недоступен')
  const single = (target) =>
    key(target) &&
    ((target[0] === 'n' && neurons.has(target.slice(1))) ||
      (deep && /^l(0|[1-9]\d*)$/.test(target) && Number(target.slice(1)) < r.links))
  function pair(target) {
    if (!deep || !key(target) || target[0] !== 'p') return false
    const [a, b, extra] = target.slice(1).split('-')
    return extra === undefined && a !== b && neurons.has(a) && neurons.has(b)
  }
  const scenario = (i) => count(i, r.scenarios.length - 1)
  const vector = (v) => array(v, 16) && v.every(metric)
  for (const e of r.effects) {
    check(
      array(e, 52) &&
        e.length >= 9 &&
        single(e[0]) &&
        count(e[1]) &&
        count(e[2]) &&
        metric(e[3]) &&
        metric(e[4]) &&
        metric(e[5]) &&
        vector(e[6]) &&
        vector(e[7]) &&
        (scenario(e[8]) || (!e[1] && e[8] === -1)) &&
        e.slice(9).every(metric),
    )
  }
  for (const row of r.rows) {
    check(
      array(row, 32) &&
        row.length >= 14 &&
        (row[0] === 'b' || single(row[0]) || pair(row[0])) &&
        scenario(row[1]) &&
        count(row[2], 1) &&
        (row[3] === -1 || count(row[3], 1)),
    )
    for (let i = 4; i < row.length; i++) check(metric(row[i]) || (i === 13 && key(row[i])))
  }
  for (const p of r.pairs) check(array(p, 8) && p.length >= 2 && pair(p[0]) && p.slice(1).every(metric))
  return episodes
}

export async function analysis({ q, tx }) {
  await tx(async () => {
    await q(`create table if not exists analysis_reports(
      uid text references accounts on delete cascade, id text,
      node text not null references species_versions on delete cascade,
      mode text not null, created bigint not null, hash text not null,
      digest text not null, bytes int not null, data jsonb not null, primary key(uid,id))`)
    await q('create index if not exists analysis_history on analysis_reports(uid,node,created desc)')
    await q(`create table if not exists analysis_parts(
      uid text references accounts on delete cascade, id text, part int, digest text not null,
      created bigint not null, data bytea not null, primary key(uid,id,part))`)
    await q('create index if not exists analysis_expiry on analysis_parts(created)')
  })
  const expire = () => q('delete from analysis_parts where created<$1', Date.now() - pendingTTL)
  await expire()
  let nextSweep = Date.now() + 3600000
  const metadata = `r.id,r.node,r.created::float8 created,r.mode,r.hash,
    r.data->>'engine' engine,r.data->>'goal' goal,r.data->'full' "full",r.data->'only' "only",
    r.data->>'focus' focus`
  const join = `from analysis_reports r join species_versions v
    on v.uid=r.uid and v.id=r.node and v.hash=r.hash where r.uid=$1`
  return async (uid, m) => {
    check(analysisEnabled(), 'Анализ отключён', 403)
    check(['list', 'read', 'save', 'part', 'commit'].includes(m?.action))
    const [access] = await q('select data from research where uid=$1', uid)
    const tech = access?.data ?? []
    const modes = Object.keys(required).filter((mode) => tech.includes(required[mode]))
    check(modes.includes('express'), 'Сначала изучи «Карту влияния»', 403)
    if (m.action === 'read') {
      check(uuid(m.id))
      const [row] = await q(
        `select r.data ${join} and r.id=$2 and r.mode=any($3::text[])`,
        uid,
        m.id,
        modes,
      )
      check(row, absent, 404)
      return row.data
    }
    const head = m.action === 'save' ? m.report : m
    check(uuid(head?.node))
    const [version] = await q(
      `select v.hash,b.data->'spec' spec from species_versions v
      join model_blobs b using(uid,hash) where v.uid=$1 and v.id=$2`,
      uid,
      head.node,
    )
    check(version, 'Версия недоступна', 404)
    if (m.action === 'list')
      return q(
        `select ${metadata} ${join} and r.node=$2 and r.mode=any($3::text[])
        order by r.created desc,r.id`,
        uid,
        m.node,
        modes,
      )
    check(
      uuid(head.id) &&
        sha(head.hash) &&
        typeof head.mode === 'string' &&
        Object.hasOwn(required, head.mode),
    )
    check(modes.includes(head.mode), 'Сначала изучи «' + researchNames[head.mode] + '»', 403)
    check(head.hash === version.hash, 'Отпечаток версии изменился', 409)
    if (Date.now() >= nextSweep) {
      await expire()
      nextSweep = Date.now() + 3600000
    }
    const id = head.id
    const direct = m.action === 'save'
    if (!direct) {
      check(sha(m.digest) && count(m.bytes) && m.bytes > PART_BYTES)
      check(m.bytes <= REPORT_BYTES, 'Отчёт больше 16 МБ', 413)
    }
    const digest = direct ? hash(reportJSON(m.report)) : m.digest
    const [prior] = await q(`select ${metadata},r.digest ${join} and r.id=$2`, uid, id)
    if (prior) {
      check(
        prior.digest === digest && prior.mode === head.mode && prior.node === head.node,
        conflict,
        409,
      )
      delete prior.digest
      return prior
    }
    const [pending] = await q(
      'select digest from analysis_parts where uid=$1 and id=$2 limit 1',
      uid,
      id,
    )
    check(!pending || pending.digest === digest, conflict, 409)
    const total = direct ? 0 : Math.ceil(m.bytes / PART_BYTES)
    if (m.action === 'part') {
      check(count(m.index, total - 1) && typeof m.chunk === 'string')
      const bytes = Buffer.from(m.chunk, 'base64')
      check(
        bytes.length === Math.min(PART_BYTES, m.bytes - m.index * PART_BYTES) &&
          bytes.toString('base64') === m.chunk,
      )
      const [existing] = await q(
        'select data from analysis_parts where uid=$1 and id=$2 and part=$3',
        uid,
        id,
        m.index,
      )
      if (existing) check(bytes.equals(existing.data), conflict, 409)
      else {
        const [usage] = await q(
          `select count(distinct id) n,coalesce(sum(octet_length(data)),0) bytes
          from analysis_parts where uid=$1`,
          uid,
        )
        check((pending || +usage.n < 8) && +usage.bytes + bytes.length <= REPORT_BYTES * 2, quota, 413)
        await q(
          'insert into analysis_parts values($1,$2,$3,$4,$5,$6)',
          uid,
          id,
          m.index,
          digest,
          Date.now(),
          bytes,
        )
      }
      return { index: m.index }
    }
    let report = m.report
    if (!direct) {
      const parts = await q(
        'select part,data from analysis_parts where uid=$1 and id=$2 order by part',
        uid,
        id,
      )
      check(parts.length === total && parts.every((p, i) => p.part === i), 'Загрузка не завершена', 409)
      const bytes = Buffer.concat(parts.map((p) => p.data))
      if (bytes.length !== m.bytes || hash(bytes) !== digest) {
        // A corrupt part must not block a clean retry of the same completed run.
        await q('delete from analysis_parts where uid=$1 and id=$2', uid, id)
        check(false, 'Контрольная сумма не совпала', 409)
      }
      report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      check(
        report?.id === id &&
          report.node === head.node &&
          report.mode === head.mode &&
          report.hash === head.hash,
      )
    }
    const episodes = validate(report, version.spec)
    const json = reportJSON(report)
    const size = Buffer.byteLength(json)
    check(size <= REPORT_BYTES, 'Отчёт больше 16 МБ', 413)
    check(hash(json) === digest, 'Неверный формат загрузки')
    return tx(async () => {
      if (episodes.size) {
        const clips = await q(
          `select id from episodes where uid=$1 and meta->>'parent'=$2
          and id=any($3::text[])`,
          uid,
          head.node,
          [...episodes],
        )
        check(clips.length === episodes.size, 'Эпизод недоступен для этой версии', 404)
      }
      const [usage] = await q(
        `select count(*) n,coalesce(sum(bytes),0) bytes from analysis_reports
        where uid=$1`,
        uid,
      )
      check(+usage.n < 256 && +usage.bytes + size <= REPORT_BYTES * 4, quota, 413)
      const [saved] = await q(
        `insert into analysis_reports as r
        values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning ${metadata}`,
        uid,
        id,
        head.node,
        head.mode,
        report.created,
        head.hash,
        digest,
        size,
        json,
      )
      if (pending) await q('delete from analysis_parts where uid=$1 and id=$2', uid, id)
      return saved
    })
  }
}
