import { reviewSummary } from './examRecording'
import { rates, type World } from '../engine/state'
import { escortRates, totals, requires, sections } from '../engine/rules'
import defaults from '../protocol/defaults.json'
import type { Spec } from '../brain/net'

const keys = new Set(Object.values(sections).flat())
const { rewards, penalties } = defaults.snapshot.sheet
export const lessonRules = [...rewards, ...penalties].filter((row) => keys.has(row.key))

const coachRules = [
  ...lessonRules,
  {
    key: 'escortRange',
    value: escortRates.escortRange,
    max: 5,
    label: 'Сближение с кольцом оператора и удаление от него',
  },
  {
    key: 'escortPace',
    value: escortRates.escortPace,
    max: 5,
    label: 'Движение с оператором и против его хода',
  },
]
export const scoringSchema = {
  type: 'object',
  additionalProperties: false,
  description:
    'Изменения правил вида поверх набора урока. Штрафы тоже задавай положительным числом. Ноль отключает правило.',
  properties: Object.fromEntries(
    coachRules.map((r) => [
      r.key,
      {
        type: 'number',
        minimum: 0,
        maximum: r.max,
        description: r.label + ' · ориентир ' + r.value,
      },
    ]),
  ),
}

export function checkedScoring(
  input: unknown,
  spec?: Pick<Spec, 'outputs' | 'wires'>,
  escort?: boolean,
) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Нужны правила обучения вида')
  const result: Record<string, number> = {}
  for (const [key, value] of Object.entries(input)) {
    if (escort === false && Object.hasOwn(escortRates, key)) throw Error('Нужен этап с оператором')
    const row = coachRules.find((r) => r.key === key)
    if (!row) throw Error('Такого правила обучения нет в лаборатории')
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > row.max)
      throw Error(row.label + ' · укажи число от 0 до ' + row.max)
    const reason = value && spec && requires(spec, key)
    if (reason) throw Error(row.label + ' · ' + reason)
    result[key] = value
  }
  return result
}

export function scoringSummary(scoring?: Record<string, number>) {
  return coachRules
    .filter((r) => scoring?.[r.key] != null)
    .map(
      (r) =>
        r.label +
        ' ' +
        (scoring![r.key] === 0
          ? 'выкл.'
          : scoring![r.key].toLocaleString('ru-RU', { maximumFractionDigits: 8 })),
    )
    .join(' · ')
}

export function lessonContext(w: World, index: number) {
  const g = w.groups[index]
  if (!g || g.b.s.removed) throw Error('Выбери вид для настройки обучения')
  const inherited = rates(w)
  const values: Record<string, number> = {}
  for (const { key } of lessonRules) {
    const n = g.overrides[key] ?? inherited[key]
    if (n || key in g.overrides || key === 'fullPickup' || key === 'drillFull') values[key] = n ?? 0
  }
  if (w.escort) Object.assign(values, w.escort.rates ?? escortRates)
  const { wires, outputs } = g.b.s
  const c = w.course
  const report = w.review
  const check =
    report && (w.adaptive || w.crew)
      ? {
          status: report.status,
          ticks: report.ticks,
          final: report.final,
          skills: report.skills.map(({ index, status, issue, reason, suggestion, trials }) => ({
            index,
            status,
            issue,
            reason,
            suggestion,
            wins: trials.filter((t) => t.passed).length,
            count: trials.length,
          })),
        }
      : reviewSummary(report)
  const roster = w.groups
    .flatMap(({ b }, index) => (b.s.removed ? [] : [{ index, name: b.s.name, outputs: b.s.outputs }]))
    .slice(0, 10)
  return {
    roster,
    ...(w.adaptive && {
      adaptive: w.adaptive.config,
      recentEvents: w.adaptive.log.slice(-5),
      results: w.adaptive.events,
    }),
    env: w.id,
    index,
    mode: w.mode,
    enabled: w.rewardsEnabled,
    home: !!w.home,
    wires,
    outputs,
    values,
    name: g.b.s.name,
    escort: w.escort?.config,
    own: [...Object.keys(g.overrides), ...Object.keys(w.escort?.rates ?? {})],
    stats: totals(g, w.ticks),
    ...(c && {
      course: { id: c.id, index: c.index, goal: c.goal, count: c.count, demos: c.demonstrations ?? 0 },
      skills: w.curriculum?.map((step) => step.escort?.mode ?? step.goal),
      check,
      outdated: !!w.review && w.ticks !== w.review.ticks,
    }),
  }
}
