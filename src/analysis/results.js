// Reports use compact rows so even complete pair searches can sync without trajectories.
// [target, scenario, valid, success, score, delivered, picked, idle, alive, contacts,
//  groupAlive, groupDelivered, firstSuccess, reason, ...]. 'b' is the matched control.
export const goals = {
  home: 'Возврат с грузом',
  collect: 'Подбор материала',
  escape: 'Выход из затора',
  marker: 'К метке',
  detour: 'Обход стены',
}
export const modes = { express: 'Экспресс', standard: 'Стандартный', deep: 'Глубокий' }
export const required = { express: 'neuroMap', standard: 'neuroTrial', deep: 'neuroDeep' }
export const researchNames = {
  express: 'Карта влияния',
  standard: 'Поведенческий анализ',
  deep: 'Взаимодействие нейронов',
}
export const ENGINE = 'fn-2'
export const hasMarker = (spec) =>
  spec.wires.some((i) => (i >= 87 && i <= 92) || (spec.kit?.source === 'marker' && i >= 93 && i <= 96))
export const round = (n) => (Number.isFinite(n) ? Math.round(n * 1e5) / 1e5 : 0)
export const unitKey = (t) => 'n' + t.layer + '.' + t.index
export const pairKey = (a, b) => 'p' + a.slice(1) + '-' + b.slice(1)
export function indices(key) {
  const [layer, index] = key.slice(1).split('.').map(Number)
  return { layer: layer + 1, index: index + 1 }
}
export const unitName = (k) => {
  const { layer, index } = indices(k)
  return 'Слой ' + layer + ' · №' + index
}
export function lookup({ neurons, links }) {
  const map = new Map(neurons.map((t) => [unitKey(t), t]))
  links.forEach((v, i) => map.set('l' + i, v))
  return (key) =>
    key === 'b'
      ? []
      : key.startsWith('p')
        ? key
            .slice(1)
            .split('-')
            .map((x) => map.get('n' + x))
        : [map.get(key)]
}
// Exact two-sided sign test for independent, discordant matched starts.
export function signP(wins, losses) {
  const n = wins + losses
  let c = 1,
    sum = 1
  for (let i = 1; i <= Math.min(wins, losses); i++) {
    c *= (n - i + 1) / i
    sum += c
  }
  return Math.min(1, (2 * sum) / 2 ** n)
}
// A paired descriptive interval for a numeric score. With ten fresh starts the
// sign interval [2nd, 9th] covers the population median with probability >= .978.
export function scoreSummary(examples) {
  const all = [],
    hold = []
  for (const { base, row, verify } of examples) {
    if (!base[2] || !row[2] || base[3] < 0 || row[3] < 0 || !Number.isFinite(base[4] - row[4])) continue
    const delta = base[4] - row[4]
    all.push(delta)
    if (verify) hold.push(delta)
  }
  const series = hold.length === 10 ? hold : all
  if (!series.length) return
  series.sort((a, b) => a - b)
  const median = round((series[(series.length - 1) >> 1] + series[series.length >> 1]) / 2)
  return { median, interval: series === hold ? [round(series[1]), round(series[8])] : null }
}
export function evaluate(report) {
  const controls = new Map(),
    table = new Map(),
    families = new Map()
  // A retried batch or a renamed copy of a start must never inflate confidence.
  const starts = new Map(),
    seen = new Set()
  for (const [i, s] of report.scenarios.entries()) {
    const identity = s.episode ? 'episode:' + s.episode : s.goal + ':' + s.seed
    if (!starts.has(identity)) starts.set(identity, i)
  }
  const unique = new Set(starts.values())
  for (const row of report.rows) if (row[0] === 'b') controls.set(row[1], row)
  for (const row of report.rows) {
    const [key, i] = row,
      base = controls.get(i),
      s = report.scenarios[i]
    if (!base || !s || key === 'b' || !unique.has(i)) continue
    const run = key + '#' + i
    if (seen.has(run)) continue
    seen.add(run)
    if (!table.has(key)) table.set(key, new Map())
    const skills = table.get(key),
      src = s.episode ? 'episodes' : 'tests',
      group = s.goal + src
    if (!skills.has(group))
      skills.set(group, {
        goal: s.goal,
        source: src,
        wins: 0,
        losses: 0,
        ties: 0,
        count: 0,
        with: 0,
        without: 0,
        examples: [],
        holdWins: 0,
        holdLosses: 0,
        hold: 0,
      })
    const skill = skills.get(group)
    skill.examples.push({ i, base, row, verify: s.id.startsWith('verify-') })
    if (!base[2] || !row[2] || row[3] < 0 || base[3] < 0) continue
    const diff = base[3] - row[3]
    skill.with += base[3]
    skill.without += row[3]
    skill.count++
    skill[diff > 0 ? 'wins' : diff < 0 ? 'losses' : 'ties']++
    if (s.id.startsWith('verify-')) {
      skill.hold++
      if (diff) skill[diff > 0 ? 'holdWins' : 'holdLosses']++
    }
  }
  for (const [key, skills] of table)
    for (const skill of skills.values()) {
      const { wins, losses, count, hold, holdWins, holdLosses, goal } = skill
      skill.delta = count ? (wins - losses) / count : 0
      skill.confidence = !count ? 'unknown' : wins === losses ? 'neutral' : 'hypothesis'
      if (hold >= 10 && key.startsWith('n') && skill.source === 'tests') {
        skill.p = signP(holdWins, holdLosses)
        if (!families.has(goal)) families.set(goal, [])
        families.get(goal).push(skill)
      }
    }
  // Holm correction within the family of preselected hypotheses for this skill.
  for (const family of families.values()) {
    family.sort((a, b) => a.p - b.p)
    for (const [i, s] of family.entries()) {
      if (s.p > 0.05 / (family.length - i)) break
      if (Math.abs(s.holdWins - s.holdLosses) >= 2 && (s.holdWins - s.holdLosses) * s.delta > 0)
        s.confidence = 'confirmed'
    }
  }
  return table
}
export function summary(report) {
  const data = evaluate(report)
  const top = report.effects
    .filter((e) => e[0].startsWith('n') && e[1] > 0)
    .map(([key, , , mean, peak, tick, original, changed, scenario]) => {
      const skills = Array.from(
        data.get(key)?.values() ?? [],
        ({ goal, source, wins, losses, ties, count, confidence }) => ({
          goal,
          source,
          wins,
          losses,
          ties,
          count,
          confidence,
        }),
      )
      return { ...indices(key), mean, peak, example: { tick, original, changed, scenario }, skills }
    })
    .sort((a, b) => b.mean - a.mean || b.peak - a.peak)
    .slice(0, 5)
  return {
    mode: report.mode,
    goal: report.goal,
    only: report.only,
    valid: report.valid,
    skipped: report.skipped,
    neurons: report.neurons,
    links: report.links,
    pairs: report.pairs.length,
    checked: data.size,
    top,
  }
}
export function interactions(rows) {
  const values = new Map(),
    pairs = new Map()
  for (const [key, i, valid, ok] of rows) {
    if (!valid || ok < 0) continue
    if (key[0] !== 'p') {
      values.set(key + ':' + i, ok)
      continue
    }
    const [a, b] = key.slice(1).split('-')
    const joint =
      ok - values.get('n' + a + ':' + i) - values.get('n' + b + ':' + i) + values.get('b:' + i)
    if (!Number.isFinite(joint)) continue
    const x = pairs.get(key) ?? [0, 0]
    x[0] += joint
    x[1]++
    pairs.set(key, x)
  }
  return Array.from(pairs, ([k, [sum, n]]) => [k, round(sum / n), n]).sort(
    (a, b) => Math.abs(b[1]) - Math.abs(a[1]),
  )
}
