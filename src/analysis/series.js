import { round, pairKey, unitKey, lookup, interactions, ENGINE } from './results'
import { experiment, targets, createProbe } from './experiments'

export const pairLimit = (n, full) =>
  n <= 16 || full ? (n * (n - 1)) / 2 : Math.min(128, (n * (n - 1)) / 2)
export function estimate(n, links, mode, scenarios, full) {
  const count = scenarios.filter((s) => !s.id.startsWith('verify-')).length
  const pairs = mode === 'deep' ? pairLimit(n, full) : 0
  const shots = mode === 'deep' ? n + links + pairs : mode === 'standard' ? Math.min(n, 8) : 0
  return {
    pairCount: pairs,
    total:
      scenarios.length +
      n +
      (mode === 'deep' ? links : 0) +
      shots * count +
      (scenarios.length - count) * Math.min(n, 3),
  }
}
function affinity(a = [], b = []) {
  let x = 0,
    y = 0,
    z = 0
  for (let i = 0; i < Math.min(128, a.length, b.length); i++) {
    x += a[i] * b[i]
    y += a[i] ** 2
    z += b[i] ** 2
  }
  return x / Math.sqrt(y * z || 1)
}
// Reserve a share for low-impact or unrelated units; a strong individual effect
// is not required for the loss of two redundant paths to matter.
export function choosePairs(keys, full, activation = new Map(), effects = []) {
  const all = []
  for (let i = 0; i < keys.length; i++)
    for (let j = i + 1; j < keys.length; j++) all.push([keys[i], keys[j]])
  const size = pairLimit(keys.length, full)
  if (all.length === size) return all.map((p) => pairKey(...p))
  const scores = new Map(effects.map((e) => [e[0], e[2] ? (e[3] * e[1]) / (e[1] + e[2]) : e[3]]))
  const ranked = all.map(([a, b], i) => {
    const corr = affinity(activation.get(a), activation.get(b)),
      sum = scores.get(a) + scores.get(b) || 0
    return {
      key: pairKey(a, b),
      same: corr / (0.01 + sum),
      reverse: -corr,
      power: sum,
      random: Math.imul(i + 73, 2654435761) >>> 0,
    }
  })
  const chosen = new Set()
  for (const [field, fraction] of [
    ['same', 0.3],
    ['reverse', 0.5],
    ['power', 0.8],
    ['random', 1],
  ]) {
    ranked.sort((a, b) => b[field] - a[field])
    for (const pair of ranked) {
      chosen.add(pair.key)
      if (chosen.size >= Math.ceil(fraction * size)) break
    }
  }
  return [...chosen]
}
export const descriptor = ({ clip, only, ...s }) => s
export function emptyReport(job) {
  const { id, node, created, mode, hash, goal, only, full, scenarios, neurons, links, focus } = job
  return {
    id,
    node,
    created,
    mode,
    hash,
    engine: ENGINE,
    goal,
    only,
    full,
    focus,
    scenarios: scenarios.map(descriptor),
    effects: [],
    rows: [],
    pairs: [],
    skipped: 0,
    valid: 0,
    finished: 0,
    links,
    neurons,
  }
}
function rowOf(k, i, r) {
  return [
    k,
    i,
    +!!r.valid,
    r.ok == null ? -1 : +r.ok,
    round(r.score),
    round(r.delivered),
    round(r.picked),
    round(r.idle),
    +!!r.alive,
    round(r.contacts),
    round(r.group?.alive),
    round(r.group?.delivered),
    round(r.firstSuccess ?? -1),
    String(r.reason || '').slice(0, 64),
    round(r.group?.success),
    round(r.group?.total),
    round(r.hp),
    round(r.group?.picked),
  ]
}
export function* series(job, notify) {
  const { model, scenarios, mode, full } = job
  const report = job.report || emptyReport(job)
  const ts = targets(model),
    get = lookup(ts)
  const neurons = ts.neurons.map(unitKey),
    links = ts.links.map((_, i) => 'l' + i)
  const tested = new Set(report.rows.map((r) => r[0] + '#' + r[1]))
  const probes = new Set(report.effects.map((e) => e[0]))
  const controls = [],
    bundles = [],
    activation = new Map()
  const probe = createProbe(model)
  const deep = mode === 'deep'
  let done = tested.size + probes.size
  for (let i = 0; i < scenarios.length; i++) {
    const s = scenarios[i],
      verify = s.id.startsWith('verify-')
    const r = yield* experiment(model, s, [], { samples: !verify })
    controls.push(rowOf('b', i, r))
    if (mode !== 'express' && !tested.has('b#' + i)) report.rows.push(controls[i])
    if (!tested.has('b#' + i)) done++
    if (!verify) bundles.push({ i, samples: r.samples || [] })
    notify('Исходные заезды', done, report)
    yield
  }
  const taskBest = new Map()
  for (const key of [...neurons, ...(deep ? links : [])]) {
    // Rebuild only the small activation sample needed for deterministic selection.
    if (probes.has(key) && key[0] !== 'n') continue
    let count = 0,
      skipped = 0,
      sum = 0,
      peak = -1,
      tick = 0,
      original = [],
      changed = [],
      at = 0,
      switches = 0,
      mismatched = 0
    const values = [],
      changes = []
    const axes = ['home', 'material', 'turn', 'marker'].map((name) => ({
      name,
      sum: 0,
      n: 0,
      positive: 0,
      negative: 0,
    }))
    const bins = ['empty', 'loaded', 'full', 'clear', 'contact', 'material', 'home', 'marker'].map(
      (name) => ({ name, n: 0, sum: 0 }),
    )
    for (const { i, samples } of bundles) {
      const p = probe(samples, get(key))
      count += p.count
      skipped += p.skipped || 0
      sum += p.mean * p.count || 0
      changes.push(...p.changes)
      switches += p.switches
      mismatched += p.mismatched
      for (const a of axes) {
        const x = p.signs[a.name]
        if (!x) continue
        a.sum += p.directions[a.name] * x.count
        a.n += x.count
        a.positive += x.positive
        a.negative += x.negative
      }
      for (const bin of bins) {
        const x = p.conditions[bin.name]
        if (x) {
          bin.n += x.count
          bin.sum += x.mean * x.count
        }
      }
      if (p.example && p.peak > peak) {
        peak = p.peak
        tick = p.example.tick
        original = Array.from(p.example.original, round)
        changed = Array.from(p.example.changed, round)
        at = i
      }
      if (p.activations) values.push(...p.activations.slice(0, 20))
      const goal = scenarios[i].goal
      if (key[0] === 'n' && p.count && (!taskBest.has(goal) || taskBest.get(goal).mean < p.mean))
        taskBest.set(goal, { key, mean: p.mean })
      yield
    }
    if (values.length) activation.set(key, values)
    if (probes.has(key)) continue
    changes.sort((a, b) => a - b)
    const median = (changes[(count - 1) >> 1] + changes[count >> 1]) / 2
    // Columns 9..12: means over decisions where that direction was known.
    // 13..15: median, switches, mismatches. Then four sign counts and eight condition bins.
    report.effects.push([
      key,
      count,
      skipped,
      round(sum / count),
      round(Math.max(0, peak)),
      tick,
      original,
      changed,
      at,
      ...axes.map((a) => round(a.sum / a.n)),
      round(median),
      switches,
      mismatched,
      ...axes.flatMap((a) => [a.n, a.positive, a.negative]),
      ...bins.flatMap((b) => [b.n, round(b.sum / b.n)]),
    ])
    if (key === neurons[0]) {
      report.valid = count
      report.skipped = skipped
    }
    notify(key[0] === 'n' ? 'Влияние нейронов' : 'Влияние связей', ++done, report)
  }
  if (mode !== 'express') {
    const rank = report.effects
      .filter((e) => e[0][0] === 'n')
      .sort((a, b) => b[3] - a[3] || b[4] - a[4])
      .map((e) => e[0])
    const selected = [
      ...new Set(
        [job.focus, ...Array.from(taskBest.values(), (v) => v.key), ...rank].filter((k) =>
          neurons.includes(k),
        ),
      ),
    ]
    const pairs = deep ? choosePairs(neurons, full, activation, report.effects) : []
    const keys = deep ? [...selected, ...links, ...pairs] : selected.slice(0, 8)
    for (const key of keys) {
      const checkpoint =
        key[0] === 'p' ? 'Пары нейронов' : key[0] === 'l' ? 'Проверка связей' : 'Проверка навыков'
      for (const [i, s] of scenarios.entries()) {
        const verify = s.id.startsWith('verify-')
        if ((verify && !selected.slice(0, 3).includes(key)) || tested.has(key + '#' + i)) continue
        const base = controls[i],
          mask = get(key)
        if (!base[2] || mask[0]?.zero) report.rows.push([key, ...base.slice(1)])
        else report.rows.push(rowOf(key, i, yield* experiment(model, s, mask, {})))
        notify(verify ? 'Независимые старты' : checkpoint, ++done, report)
        yield
      }
    }
    report.pairs = interactions(report.rows)
  }
  report.finished = Date.now()
  return report
}
export function* replay(job, key, i) {
  const s = job.scenarios[i],
    get = lookup(targets(job.model))
  if (!s || (s.episode && !s.clip)) throw Error('Для сравнения нужна исходная запись.')
  const base = yield* experiment(job.model, s, [], { frames: true })
  if (!base.valid) throw Error(base.reason || 'Исходный заезд не воспроизвёлся.')
  const alt = yield* experiment(job.model, s, get(key), { frames: true })
  if (!alt.valid) throw Error(alt.reason || 'Сравнение недоступно.')
  return [base, alt]
}
