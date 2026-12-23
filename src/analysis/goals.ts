export const goalNames = {
  return: 'Первая доставка от',
  delivery: 'Доставить всего от',
  pickup: 'Подобрать от',
  marker: 'Достичь метки',
  detour: 'Обойти стену',
  survive: 'Выжить',
  boost: 'Запустить ускоритель',
  drill: 'Разрушить участки руды',
  group: 'Доставить всем роем от',
}
export type GoalKind = keyof typeof goalNames
export type Rule = { kind: GoalKind; target: number; required: boolean; seconds: number }
export type Goal = { mode: 'all' | 'any'; rules: Rule[] }
export type Metrics = {
  seconds: number
  delivered?: number
  picked?: number
  firstLoad?: number
  firstDelivery?: number
  alive?: boolean
  marker?: boolean
  detour?: boolean
  boosts?: number
  drilled?: number
  groupDelivered?: number
  // Optional times at which an event occurred. A final total alone cannot date a pickup.
  events?: { time: number; kind: GoalKind; value: number }[]
}
export const automatic = (): Goal => ({ mode: 'all', rules: [] })
export function rule(kind: GoalKind, target = 1): Rule {
  return { kind, target, required: true, seconds: 0 }
}
export const hasTarget = (k: GoalKind) => !['marker', 'detour', 'survive'].includes(k)
export function ruleTitle(r: Rule) {
  return (
    goalNames[r.kind] +
    (hasTarget(r.kind) ? ' ' + r.target + (['boost', 'drill'].includes(r.kind) ? '' : ' ◆') : '') +
    (r.seconds ? ' за ' + r.seconds + ' с' : '')
  )
}
function match(r: Rule, m: Metrics): boolean | null {
  const values = {
    delivery: m.delivered,
    pickup: m.picked,
    return: m.firstLoad,
    marker: m.marker,
    detour: m.detour,
    survive: m.alive,
    boost: m.boosts,
    drill: m.drilled,
    group: m.groupDelivered,
  }
  const value = values[r.kind]
  if (value == null) {
    if (
      r.kind === 'return' &&
      m.delivered === 0 &&
      (!r.seconds || m.seconds >= r.seconds || m.alive === false)
    )
      return false
    return null
  }
  const meets = typeof value === 'boolean' ? value : value + 1e-6 >= r.target
  if (!r.seconds) return meets
  if (r.kind === 'survive') {
    if (m.seconds + 1e-6 < r.seconds) return value ? null : false
    return m.seconds > r.seconds && !value ? null : meets
  }
  if (!meets)
    return m.seconds + 1e-6 >= r.seconds ||
      m.alive === false ||
      (r.kind === 'return' && m.firstLoad != null)
      ? false
      : null
  if (r.kind === 'return' && m.firstDelivery != null) return m.firstDelivery <= r.seconds
  if (m.seconds <= r.seconds) return true
  const recorded = m.events?.filter((e) => e.kind === r.kind)
  return recorded?.length
    ? recorded.some((e) => e.time <= r.seconds && e.value + 1e-6 >= r.target)
    : null
}
export function evaluateGoal(goal: Goal, metrics: Metrics) {
  const results = goal.rules.map((r) => match(r, metrics))
  const hard = results.filter((_, i) => goal.rules[i].required)
  const all = goal.mode === 'all'
  const success =
    hard.length === 0 ? null : hard.includes(!all) ? !all : hard.includes(null) ? null : all
  return { success, results }
}
export function outcome(goal: Goal, pair: { before: Metrics; after: Metrics }) {
  const a = evaluateGoal(goal, pair.before),
    b = evaluateGoal(goal, pair.after)
  if (goal.rules.some((r) => r.required)) {
    if (a.success == null || b.success == null) return null
    if (a.success !== b.success) return b.success ? 1 : -1
  }
  let wishes = 0
  for (const [i, r] of goal.rules.entries()) {
    if (r.required) continue
    if (a.results[i] == null || b.results[i] == null) return null
    wishes += Number(b.results[i]) - Number(a.results[i])
  }
  if (wishes) return Math.sign(wishes)
  if (goal.rules.length) return 0
  return pair.before.delivered == null || pair.after.delivered == null
    ? null
    : Math.sign(pair.after.delivered - pair.before.delivered)
}
