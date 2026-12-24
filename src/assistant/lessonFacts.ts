import { slots } from '../brain/net'
import { metrics, validateAdaptive } from './adaptive'
import { scoringSchema } from './lessonRules'

export type Roster = { index: number; name: string; outputs: string[] }[]
const label = (v: unknown, length = 80) => (typeof v === 'string' ? v.slice(0, length) : undefined)
const rows = (v: unknown): Record<string, any>[] =>
  Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []
const outputs = (v: unknown) => (Array.isArray(v) ? slots.filter((k) => v.includes(k)) : [])
const count = (v: unknown) => (Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : undefined)
const status = (v: unknown) =>
  ['passed', 'running', 'failed', 'error', 'unclear'].includes(String(v)) ? String(v) : undefined
const amounts = (v: unknown, keys: string[]) =>
  Object.fromEntries(
    Object.entries(v && typeof v === 'object' ? v : {}).filter(
      ([k, n]) => keys.includes(k) && Number.isFinite(n),
    ),
  )

export function lessonRoster(input: unknown, lead?: number): Roster {
  const roster: Roster = []
  for (const row of rows(input)) {
    const index = count(row.index),
      name = label(row.name, 32)?.trim()
    if (index == null || !name || index === lead || roster.some((r) => r.index === index)) continue
    roster.push({ index, name, outputs: outputs(row.outputs) })
    if (roster.length === 10) break
  }
  return roster
}

// Use the same allow-list on both sides of the request. Never serialize a
// world, model, UI attachment, trajectory, training example or private ID.
export function lessonFacts(data: Record<string, any>, lead?: number) {
  const keys = Object.keys(scoringSchema.properties)
  const check = data.check
  const rules = data.adaptive ? validateAdaptive(data.adaptive) : undefined
  const facts = {
    roster: lessonRoster(data.roster, lead),
    name: label(data.name, 32),
    mode: label(data.mode, 12),
    enabled: typeof data.enabled === 'boolean' ? data.enabled : undefined,
    home: typeof data.home === 'boolean' ? data.home : undefined,
    wires: Array.isArray(data.wires)
      ? data.wires.filter((i: unknown) => (count(i) ?? Infinity) <= 148).slice(0, 149)
      : undefined,
    outputs: outputs(data.outputs),
    values: amounts(data.values, keys),
    own: keys.filter((k) => Array.isArray(data.own) && data.own.includes(k)),
    stats: Object.fromEntries(
      keys.flatMap((k) => {
        const s = data.stats?.[k]
        return count(s?.count) != null && Number.isFinite(s.sum)
          ? [[k, { count: s.count, sum: s.sum }]]
          : []
      }),
    ),
    course: data.course && {
      index: count(data.course.index),
      goal: label(data.course.goal),
      count: count(data.course.count),
      demos: count(data.course.demos),
    },
    skills: Array.isArray(data.skills)
      ? data.skills.slice(0, 4).map((s: unknown) => label(s))
      : undefined,
    escort: data.escort && {
      mode: label(data.escort.mode),
      ...amounts(data.escort, ['min', 'max', 'speed', 'hold', 'delay', 'axis']),
    },
    adaptive: rules,
    recentEvents: rows(data.recentEvents)
      .slice(-5)
      .map((e) => ({ tick: count(e.tick), title: label(e.title, 140) })),
    results: amounts(data.results, Object.keys(metrics)),
    outdated: !!data.outdated,
    check: check && {
      status: status(check.status),
      ticks: count(check.ticks),
      final: !!check.final,
      skills: rows(check.skills)
        .slice(0, 4)
        .map((s) => ({
          index: count(s.index),
          status: status(s.status) ?? (s.passed ? 'passed' : 'failed'),
          issue: label(s.issue),
          reason: label(s.reason, 160),
          suggestion: label(s.suggestion, 240),
          wins: count(s.wins) ?? rows(s.trials).filter((t) => t.passed).length,
          count: count(s.count) ?? rows(s.trials).length,
        })),
    },
    omittedRules: count(data.omittedRules),
  }
  if (JSON.stringify(facts).length > 15500) facts.stats = {}
  while (JSON.stringify(facts).length > 15500 && facts.adaptive?.rules.length) {
    facts.adaptive.rules.pop()
    facts.omittedRules = (facts.omittedRules ?? 0) + 1
  }
  if (facts.adaptive?.replace && !facts.adaptive.rules.some((r) => r.required)) {
    facts.omittedRules = (facts.omittedRules ?? 0) + facts.adaptive.rules.length
    facts.adaptive = undefined
  }
  return facts
}
