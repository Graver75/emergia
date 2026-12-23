import type { Attempt, Exercise } from './courseReview'

// Propose a short approach on the original training map. Never put a tested
// start or a held-out observation in the next training set.
export function* practiceStarts(stage: Exercise, failure: Attempt, ids: string[]) {
  if (!stage.layout || stage.escort || stage.goal === 'wall') return
  const rule = stage.adaptive?.rules.find((r) => r.title === failure.reason && r.required)
  const member = rule?.scope === 'self' ? (rule.actor ?? 0) : 0
  const starts = stage.layout.filter((p) => p.kind === 'spawn')
  const home = stage.layout.find((p) => p.kind === 'home') ?? { x: stage.returnHome ? -280 : 0, y: 0 }
  const distance = stage.distance ?? 90
  const start =
    starts[member] ??
    (!starts.length && !member && ids.includes('mentorStarts')
      ? stage.goal === 'delivery'
        ? { x: home.x + (home.x > 0 ? -distance : distance), y: home.y }
        : { x: -distance, y: 0 }
      : undefined)
  if (!start) return
  const nearest = (kind: 'material' | 'ore') => {
    const gap = (p: { x: number; y: number }) => Math.hypot(p.x - start.x, p.y - start.y)
    return stage.layout!.filter((p) => p.kind === kind).sort((a, b) => gap(a) - gap(b))[0]
  }
  const target =
    rule?.metric === 'toPoint' && !['>', '>='].includes(rule.op)
      ? { x: rule.x ?? 0, y: rule.y ?? 0 }
      : stage.goal === 'mining'
        ? nearest('ore')
        : stage.goal === 'delivery' && (stage.loaded || stage.cargo)
          ? home
          : nearest('material')
  if (!target) return
  const dx = target.x - start.x,
    dy = target.y - start.y
  const gap = Math.hypot(dx, dy)
  for (const fraction of [0.35, 0.2, 0.1]) {
    const step = Math.min(fraction * gap, gap - (target === home ? 60 : 38))
    if (step < 5) continue
    const practice = structuredClone(stage)
    const point = {
      x: Math.round(start.x + (dx * step) / gap),
      y: Math.round(start.y + (dy * step) / gap),
    }
    if (starts.length) Object.assign(practice.layout!.filter((p) => p.kind === 'spawn')[member], point)
    else practice.layout!.push({ kind: 'spawn', ...point })
    yield {
      ...practice,
      warning:
        'Учебный старт №' +
        (member + 1) +
        ' на ' +
        Math.round(step) +
        ' ед. ближе к цели. На экзамене сохранятся исходные условия.',
    }
  }
}
