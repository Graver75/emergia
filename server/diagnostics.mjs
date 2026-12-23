import { analysisEnabled } from './analysis.mjs'
import { hash } from './store.mjs'
import { goalNames } from '../src/analysis/goals.ts'

export function check(value, message = 'Проверь данные диагностики') {
  if (!value) throw Error(message)
}

export const exact = (obj, keys) =>
  obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).every((key) => keys.includes(key))
export const range = (n, low, high) => Number.isFinite(n) && low <= n && n <= high
export const count = (n, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && range(n, 0, max)
export const text = (value, limit) => typeof value === 'string' && value.length <= limit
export const goals = Object.keys(goalNames)
export function validateGoal(value) {
  check(exact(value, ['rules', 'mode']) && ['all', 'any'].includes(value.mode))
  check(Array.isArray(value.rules) && value.rules.length <= 8)
  for (const goal of value.rules) {
    check(exact(goal, ['kind', 'target', 'required', 'seconds']) && goals.includes(goal.kind))
    check(
      range(goal.target, 0.01, goal.kind === 'return' ? 12 : 1000) &&
        range(goal.seconds, 0, 60) &&
        typeof goal.required === 'boolean',
    )
  }
}

// Personal notes on a local run are never accepted as proof of progression.
// In particular no stored task, checkpoint, replay, model or arbitrary nested
// payload can be uploaded in a diagnostic report.
export function validateReport(r) {
  check(
    exact(r, [
      'format',
      'title',
      'summary',
      'source',
      'version',
      'decision',
      'tick',
      'goal',
      'findings',
    ]),
  )
  check(
    r.format === 1 &&
      text(r.title, 200) &&
      r.title.trim() &&
      text(r.summary, 1000) &&
      text(r.source, 80),
  )
  check(r.version == null || text(r.version, 100) || count(r.version))
  check([r.decision, r.tick].every((v) => v == null || count(v)))
  validateGoal(r.goal)
  check(Array.isArray(r.findings) && r.findings.length <= 60)
  for (const row of r.findings) {
    check(exact(row, ['id', 'title', 'text', 'level', 'severity', 'evidence', 'next']))
    check(text(row.id, 100) && text(row.title, 200) && text(row.text, 800) && text(row.next, 400))
    check(['snapshot', 'history', 'trial'].includes(row.level) && range(row.severity, -1e6, 1e6))
    check(
      Array.isArray(row.evidence) &&
        row.evidence.length <= 10 &&
        row.evidence.every((v) => text(v, 280)),
    )
  }
  check(Buffer.byteLength(JSON.stringify(r)) <= 100000, 'Слишком большой отчёт')
}

export async function diagnostics({ q }) {
  await q(`create table if not exists diagnostic_reports(
    uid text references accounts on delete cascade, id text, created bigint not null,
    data jsonb not null, primary key(uid,id))`)
  return async (uid, m) => {
    check(analysisEnabled(), 'Анализ временно отключён')
    check(m.owner == null || m.owner === uid, 'Открыта другая колония')
    if (m.action === 'list')
      return q(
        `select id,created::float8 created,data->>'title' title,data->'decision' decision,data->'version' version
       from diagnostic_reports where uid=$1 order by created desc,id`,
        uid,
      )
    if (m.action === 'read' || m.action === 'delete') {
      check(text(m.id, 64) && /^[a-f0-9]{64}$/.test(m.id))
      const [row] = await q(
        m.action === 'read'
          ? 'select data from diagnostic_reports where uid=$1 and id=$2'
          : 'delete from diagnostic_reports where uid=$1 and id=$2 returning id',
        uid,
        m.id,
      )
      check(row, 'Отчёт недоступен')
      return row.data ?? row
    }
    check(m.action === 'save')
    validateReport(m.report)
    const body = JSON.stringify(m.report, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, value[k]]),
          )
        : value,
    )
    const id = hash(body)
    const [existing] = await q(
      'select id,created::float8 created from diagnostic_reports where uid=$1 and id=$2',
      uid,
      id,
    )
    if (existing) return existing
    const [total] = await q('select count(*)::int n from diagnostic_reports where uid=$1', uid)
    check(total.n < 100, 'Сохранено 100 отчётов. Удали ненужный отчёт и повтори сохранение.')
    const created = Date.now()
    await q('insert into diagnostic_reports values($1,$2,$3,$4)', uid, id, created, body)
    return { id, created }
  }
}
