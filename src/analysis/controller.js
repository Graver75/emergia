import { targets } from './experiments'
import { estimate, emptyReport, descriptor } from './series'
import { ENGINE, goals, required, researchNames } from './results'
import { modelHash, readReport, listReports, saveReport } from './cloud'
import { restore, persist, discard, saved } from './checkpoints'
export { summary } from './results'

export const enabled = import.meta.env?.VITE_NEURO_ANALYSIS !== 'off'
const active = new Map()
const runs = new Map()
const hot = new Map()
const pending = new Map()
const supports = (source, id) => !source.online || source.tech?.includes(id)
export function allowed(source, mode) {
  return enabled && Object.hasOwn(required, mode) && supports(source, required[mode])
}
const events = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
const account = (source) =>
  source.online ? 'colony:' + source.uid : 'local:' + (source.uid || 'sandbox')
const scope = (j) =>
  JSON.stringify([
    ENGINE,
    j.owner,
    j.hash,
    j.node,
    j.mode,
    j.goal,
    j.only,
    j.focus || '',
    j.full,
    j.scenarios.map(descriptor),
  ])
const send = (job) => window.dispatchEvent(new CustomEvent('neuro-progress', { detail: job }))
async function api(path, body) {
  const res = await fetch(
    '/api/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  const data = await res.json()
  if (!res.ok || data.error) throw Error(data.error || 'Данные недоступны')
  return data
}
async function clipById(id) {
  const { data } = await api('episodes', { action: 'read', id })
  return new Response(
    new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))])
      .stream()
      .pipeThrough(new DecompressionStream('gzip')),
  ).json()
}
export async function resolveSource(input) {
  const source = { ...input, online: input.online ?? !!input.uid }
  if (source.online && !source.uid) throw Error('Нужен профиль колонии')
  if (source.ready) return source
  if (source.episode && !source.clip) source.clip = await clipById(source.episode)
  if (source.clip) {
    const c = source.clip,
      pub = c.actors[c.tank]?.version
    if (pub == null || (source.pub != null && source.pub !== pub)) throw Error('Эпизод другой версии')
    source.pub = pub
    source.model ??= c.models[pub]
  }
  if (source.online && source.pub != null && !source.node) {
    const catalog = await api('library')
    source.node = catalog.nodes.find((n) => n.pub === source.pub)?.id
  }
  if (!source.model && source.online && source.node)
    source.model = await api('library', { action: 'read', id: source.node })
  if (!source.model?.weights || !source.model?.spec)
    throw Error('Нужна версия с весами или сохранённый эпизод.')
  source.hash = await modelHash(source.model)
  if (source.clip && source.hash !== (await modelHash(source.clip.models[source.pub])))
    throw Error('Эпизод относится к другой сети.')
  if (source.node && source.online) {
    try {
      source.archive = (await api('episodes')).filter((r) => r.meta.parent === source.node)
    } catch {
      source.archive = []
      source.offline = true
    }
  }
  source.ready = true
  return source
}
async function makeScenarios(source, { mode, goal, only, episodes, start, end }) {
  const canMarker = source.model.spec.wires.some((i) => i >= 87 && i <= 92)
  if (['marker', 'detour'].includes(goal) && !canMarker)
    throw Error('Для этой проверки подключи сигнал метки.')
  if (goal !== 'home' && !supports(source, 'skills'))
    throw Error('Для проверки навыков нужно исследование «Контроль навыков».')
  const scenarios = []
  const add = (g, seed, verify = false) =>
    scenarios.push({ id: (verify ? 'verify-' : 'test-') + g + '-' + seed, goal: g, seed, only })
  const n = mode === 'express' ? 2 : 5
  for (let i = 0; i < n; i++) add(goal, i)
  if (supports(source, 'skills'))
    for (const other of ['home', 'collect', 'escape', ...(canMarker ? ['marker', 'detour'] : [])])
      if (other !== goal) add(other, 0)
  const ids =
    episodes ?? (source.episode ? [source.episode] : source.archive?.slice(0, 3).map((r) => r.id) || [])
  const clips = await Promise.all(
    ids.slice(0, 3).map(async (id) => {
      if (id === source.episode && source.clip) return [id, source.clip]
      if (!source.archive?.some((r) => r.id === id)) throw Error('Запись другой версии или удалена.')
      return [id, await clipById(id)]
    }),
  )
  if (!ids.length && source.clip && !source.episode) clips.push(['', source.clip])
  const seen = new Set()
  for (const [id, clip] of clips) {
    const pub = clip.actors[clip.tank]?.version
    if (pub == null || (await modelHash(clip.models[pub])) !== source.hash)
      throw Error('Эпизод не совпадает с версией.')
    const from = Math.max(
      clip.start,
      Math.round(id === source.episode ? (start ?? clip.start) : clip.start),
    )
    const to = Math.min(clip.end, Math.round(id === source.episode ? (end ?? clip.end) : clip.end))
    if (!(to > from)) throw Error('Выбери более длинный отрезок записи.')
    // Overlapping saves of the same situation are one observation.
    if ([...seen].some((x) => x.tank === clip.tank && x.from <= to && x.to >= from)) continue
    seen.add({ tank: clip.tank, from, to })
    scenarios.push({
      id: 'episode-' + (id || 'local'),
      seed: 0,
      episode: id || 'local',
      goal,
      start: from,
      end: to,
      clip,
      only,
    })
  }
  if (mode !== 'express') for (let i = 20; i < 30; i++) add(goal, i, true)
  return scenarios
}
function adopt(job, old) {
  if (!old || old.report.engine !== ENGINE || old.report.hash !== job.hash) return job
  const { id, created, done, total, report, savedCounts, sync } = old
  Object.assign(job, {
    id,
    created,
    done,
    total,
    report,
    savedCounts,
    sync,
    status: report.finished ? 'done' : 'paused',
  })
  return job
}
const matching = (job, r) =>
  r.engine === ENGINE &&
  r.node === job.node &&
  r.hash === job.hash &&
  r.mode === job.mode &&
  r.only === job.only &&
  r.goal === job.goal &&
  r.full === job.full &&
  JSON.stringify(r.scenarios.map((s) => [s.id, s.start, s.end])) ===
    JSON.stringify(job.scenarios.map((s) => [s.id, s.start, s.end]))
function completed(job, r) {
  return {
    ...job,
    id: r.id,
    created: r.created,
    report: r,
    status: 'done',
    sync: 'synced',
    done: job.total,
  }
}
export async function prepare(input, opts = {}) {
  const mode = opts.mode ?? 'express',
    goal = opts.goal ?? 'home',
    only = opts.only !== false,
    full = mode === 'deep' && !!opts.full
  const source = await resolveSource(input)
  if (!allowed(source, mode)) throw Error('Сначала изучи «' + researchNames[mode] + '»')
  if (!Object.hasOwn(goals, goal)) throw Error('Неизвестная задача')
  const scenarios = await makeScenarios(source, { ...opts, mode, goal, only })
  const ts = targets(source.model),
    neurons = ts.neurons.length,
    links = ts.links.length
  const job = {
    id: crypto.randomUUID(),
    created: Date.now(),
    owner: account(source),
    node: source.online ? (source.node ?? null) : null,
    mode,
    goal,
    only,
    full,
    focus: opts.focus,
    model: source.model,
    hash: source.hash,
    source,
    scenarios,
    neurons,
    links,
    done: 0,
    status: 'ready',
    ...estimate(neurons, links, mode, scenarios, full),
  }
  job.key = scope(job)
  if (active.has(job.key)) return active.get(job.key)
  if (hot.has(job.key)) return hot.get(job.key)
  const local = await restore(job.key).catch(() => null)
  if (local) return adopt(job, local)
  if (job.node && !opts.focus && !source.offline) {
    const latest = await listReports(job.node).catch(() => [])
    const best = latest.find((r) => r.mode === mode && r.hash === job.hash)
    if (best) {
      const report = await readReport(best.id).catch(() => null)
      if (report && matching(job, report)) return completed(job, report)
    }
  }
  // Reuse a completed adaptive search when continuing with the remaining pairs.
  if (full) {
    const partial = await restore(scope({ ...job, full: false })).catch(() => null)
    if (partial?.report.finished) {
      job.report = {
        ...partial.report,
        id: job.id,
        created: job.created,
        full: true,
        finished: 0,
        pairs: [],
      }
      job.done = partial.done
    }
  }
  if (!job.report) job.report = emptyReport(job)
  return job
}
export async function history(input) {
  const source = await resolveSource(input)
  const [local, remote] = await Promise.all([
    saved(account(source)).catch(() => []),
    source.online && source.node ? listReports(source.node).catch(() => []) : [],
  ])
  const set = new Map()
  for (const r of remote) if (allowed(source, r.mode)) set.set(r.id, { ...r, cloud: true })
  for (const x of local) {
    if (
      x.header.hash !== source.hash ||
      x.header.node !== (source.online ? (source.node ?? null) : null) ||
      !allowed(source, x.header.mode)
    )
      continue
    set.set(x.id, {
      id: x.id,
      key: x.key,
      mode: x.header.mode,
      created: x.created,
      goal: x.header.goal,
      paused: !x.header.finished,
      focus: x.focus,
      sync: x.sync,
    })
  }
  return [...set.values()].sort((a, b) => b.created - a.created)
}
export async function reopen(input, item) {
  const source = await resolveSource(input)
  const data = item.key ? await restore(item.key) : null
  const r = data?.report ?? (await readReport(item.id))
  if (
    !allowed(source, r.mode) ||
    r.hash !== source.hash ||
    r.node !== (source.online ? (source.node ?? null) : null)
  )
    throw Error('Этот отчёт недоступен для текущей версии.')
  const scenarios = r.scenarios.map((s) => ({ ...s, only: r.only }))
  for (const s of scenarios)
    if (s.episode) {
      try {
        const clip =
          s.episode === source.episode && source.clip ? source.clip : await clipById(s.episode)
        if ((await modelHash(clip.models[clip.actors[clip.tank].version])) === source.hash) s.clip = clip
      } catch {
        /* Keep the summary when its tape was deleted. */
      }
    }
  const { mode, goal, only, full, neurons, links, hash, node } = r
  const job = {
    mode,
    goal,
    only,
    full,
    neurons,
    links,
    hash,
    node,
    source,
    scenarios,
    model: source.model,
    owner: account(source),
    focus: item.focus,
    ...estimate(neurons, links, mode, scenarios, full),
  }
  job.key = item.key || scope(job)
  if (!r.finished && (r.engine !== ENGINE || scenarios.some((s) => s.episode && !s.clip)))
    throw Error('Условия изменились. Запусти новую проверку.')
  return active.get(job.key) ?? (data ? adopt(job, data) : completed(job, r))
}
export async function upload(job) {
  if (!job.node || !job.report?.finished || job.sync === 'synced') return
  job.sync = 'sending'
  send(job)
  try {
    const me = await api('me')
    if (me.uid !== job.source.uid) throw Error('Профиль сменился')
    await saveReport(job.report)
    job.sync = 'synced'
    pending.delete(job.id)
  } catch (e) {
    job.sync = 'pending'
    job.syncError = e.message
    pending.set(job.id, job)
  }
  if (!job.storageError)
    await persist(job).catch(() => {
      job.storageError = true
    })
  send(job)
}
function payload(job) {
  const { model, scenarios, mode, full, focus, report } = job
  return { model, scenarios, mode, full, focus, report }
}
function calculate(job) {
  return new Promise((ok, fail) => {
    const worker = events()
    const start = performance.now(),
      initial = job.done
    let lastSave = 0,
      write = Promise.resolve()
    function checkpoint() {
      write = write
        .then(() => persist(job))
        .catch(() => {
          job.storageError = true
        })
      lastSave = performance.now()
    }
    function finish(error) {
      runs.delete(job.key)
      worker.terminate()
      if (error) {
        job.error = error.message
        job.status = 'error'
      }
      checkpoint()
      write.then(() => (error ? fail(error) : ok(job)))
    }
    runs.set(job.key, worker)
    worker.onerror = (e) => finish(Error(e.message || 'Ошибка фонового расчёта'))
    worker.onmessage = ({ data }) => {
      if (data.error) return finish(Error(data.error))
      if (data.paused) {
        job.status = 'paused'
        return finish()
      }
      if (data.finished) {
        job.report.finished = data.finished
        job.report.pairs = data.pairs
        job.done = job.total
        job.status = 'done'
        job.stage = 'Готово'
        if (job.node) job.sync = 'pending'
        return finish()
      }
      job.stage = data.stage
      job.done = data.done
      for (const row of data.rows) job.report.rows.push(row)
      for (const effect of data.effects) job.report.effects.push(effect)
      job.report.valid = data.valid
      job.report.skipped = data.skipped
      if (job.done > initial + 2)
        job.eta = (((performance.now() - start) / 1000) * (job.total - job.done)) / (job.done - initial)
      if (performance.now() - lastSave > 1800) checkpoint()
      send(job)
    }
    worker.postMessage({ job: payload(job) })
  })
}
export async function run(job, onUpdate) {
  if (!allowed(job.source, job.mode)) throw Error('Нет доступа к исследованию')
  if (job.status === 'done') return job
  if (active.has(job.key)) return active.get(job.key).promise
  const listener = (e) => {
    if (e.detail === job) onUpdate?.(job)
  }
  window.addEventListener('neuro-progress', listener)
  const execute = async (lock) => {
    if (!lock)
      throw Error('Расчёт уже идёт в другой вкладке. Здесь можно открыть результат после завершения.')
    const old = await restore(job.key).catch(() => null)
    if (old) adopt(job, old)
    if (job.status === 'done' || job.stopRequested) {
      job.stopRequested = false
      return job
    }
    job.status = 'running'
    job.stage = 'Подготовка'
    job.error = ''
    send(job)
    await calculate(job)
    if (job.status === 'done' && job.node) await upload(job)
    return job
  }
  job.stopRequested = false
  active.set(job.key, job)
  job.promise = (
    navigator.locks
      ? navigator.locks.request('analysis:' + job.key, { ifAvailable: true }, execute)
      : execute(true)
  )
    .catch((e) => {
      job.status = 'error'
      job.error = e.message
      throw e
    })
    .finally(() => {
      active.delete(job.key)
      hot.set(job.key, job)
      if (hot.size > 3) hot.delete(hot.keys().next().value)
      send(job)
      window.removeEventListener('neuro-progress', listener)
    })
  return job.promise
}
export function pause(job) {
  const current = active.get(job.key)
  if (current) current.stopRequested = true
  runs.get(job.key)?.postMessage({ op: 'pause' })
}
export async function cancel(job) {
  if (active.has(job.key)) {
    pause(job)
    await active.get(job.key).promise.catch(() => {})
  }
  hot.delete(job.key)
  await discard(job.key, job.id)
  job.status = 'cancelled'
  send(job)
}
export function compare(job, key, scenario, signal) {
  return new Promise((resolve, reject) => {
    if (job.report.engine !== ENGINE)
      return reject(Error('Отчёт другой версии симуляции. Выполни новую проверку.'))
    const w = events()
    const finish = (e, pair) => {
      w.terminate()
      signal?.removeEventListener('abort', abort)
      if (e) reject(Error(e))
      else resolve(pair)
    }
    const abort = () => finish('Остановлено')
    signal?.addEventListener('abort', abort)
    w.onmessage = ({ data }) => finish(data.error, data.pair)
    w.onerror = (e) => finish(e.message || 'Сравнение недоступно')
    w.postMessage({
      op: 'replay',
      job: { model: job.model, scenarios: [job.scenarios[scenario]] },
      key,
      scenario: 0,
    })
  })
}
export async function openAnalysis(job) {
  return (await import('./panel')).show(job.source, job)
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    for (const j of pending.values()) void upload(j)
  })
  window.addEventListener('pagehide', () => active.forEach(pause))
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) active.forEach(pause)
  })
}
