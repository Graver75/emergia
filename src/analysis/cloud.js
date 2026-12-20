// Leave space for the envelope and base64 expansion in a 128 KiB request.
export const PART_BYTES = 90 * 1024
export const REPORT_BYTES = 16 * 1024 * 1024
const encode = (text) => new TextEncoder().encode(text)
async function digest(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
const sorted = (value) =>
  Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, value[key]]),
  )

// Match the normalisation in server/library.mjs, including factory versions.
export async function modelHash(model) {
  const copy = structuredClone(model)
  copy.spec.population = copy.spec.seeded = 1
  delete copy.spec.removed
  const json = JSON.stringify(copy, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? sorted(value) : value,
  )
  return digest(encode(json))
}

// Only compact, completed measurements belong in the cloud. Never serialize a job,
// a model, a replay tape or a checkpoint as part of the report.
const fields = new Set([
  'id',
  'node',
  'created',
  'mode',
  'hash',
  'engine',
  'goal',
  'only',
  'full',
  'focus',
  'scenarios',
  'effects',
  'rows',
  'pairs',
  'skipped',
  'valid',
  'finished',
  'links',
  'neurons',
])
const scenarioFields = new Set(['id', 'seed', 'goal', 'only', 'episode', 'start', 'end'])
export function reportJSON(report) {
  if (
    !report ||
    Object.keys(report).some((key) => !fields.has(key)) ||
    !Array.isArray(report.scenarios) ||
    report.scenarios.some((s) => !s || Object.keys(s).some((key) => !scenarioFields.has(key)))
  )
    throw Error('В отчёте есть неизвестные поля')
  // Only the envelope and scenarios contain objects. Preserve all measurement ordering.
  return JSON.stringify(sorted({ ...report, scenarios: report.scenarios.map(sorted) }))
}

async function post(message) {
  if (import.meta.env?.VITE_NEURO_ANALYSIS === 'off') throw Error('Анализ отключён')
  const response = await fetch('/api/analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  })
  const result = await response.json()
  if (!response.ok) {
    const error = Error(result.error || 'Не удалось синхронизировать отчёт')
    error.status = response.status
    throw error
  }
  return result
}

export async function saveReport(report) {
  if (!report.node || !report.hash || !report.finished) throw Error('Нужен готовый отчёт о версии')
  const data = encode(reportJSON(report))
  if (data.length > REPORT_BYTES) throw Error('Отчёт больше 16 МБ')
  if (data.length <= PART_BYTES) return post({ action: 'save', report })
  const { id, node, mode, hash } = report
  const envelope = { id, node, mode, hash, digest: await digest(data), bytes: data.length }
  for (let offset = 0; offset < data.length; offset += PART_BYTES) {
    const slice = data.subarray(offset, offset + PART_BYTES)
    let binary = ''
    for (let i = 0; i < slice.length; i += 8192)
      binary += String.fromCharCode(...slice.subarray(i, i + 8192))
    const result = await post({
      action: 'part',
      ...envelope,
      index: offset / PART_BYTES,
      chunk: btoa(binary),
    })
    if (result.id === id) return result // A previous commit succeeded before we lost the response.
  }
  return post({ action: 'commit', ...envelope })
}
export async function listReports(node) {
  return post({ action: 'list', node })
}
export async function readReport(id) {
  return post({ action: 'read', id })
}
