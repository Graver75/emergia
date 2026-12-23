import type { Point } from '../engine/state'
import type { Adaptive } from './adaptive'
import { escortPoint, escortSteps, type EscortConfig } from './escort'
import { along, demoPathfinder, distance } from './demoPath'
import { checkLabel } from './checks'

export type DemoScene = {
  side: number
  walls: number[]
  start: Point
  radius: number
  cargo: number
  ore: Point[]
  loot: Point[]
  home?: Point | null
  marker?: Point | null
  operator?: (Point & { vx?: number; vy?: number }) | null
  goal?: string
  escort?: EscortConfig
  adaptive?: Adaptive
  steps?: string[]
  returnHome?: boolean
  followMarker?: boolean
  participant?: number
}
export type DemoLeg = {
  kind: string
  name: string
  hint: string
  points: Point[]
  color: string
  duration: number
}
export type DemoRoute = { legs: DemoLeg[]; problem?: string }

export function adaptiveSteps(adaptive: Adaptive, participant = 0): string[] {
  // Limit suggestions to positive, spatial goals. Don't invert an avoidance task.
  const steps: string[] = []
  for (const r of adaptive.rules) {
    if (!r.required || (r.scope === 'self' && (r.actor ?? 0) !== (participant ?? 0))) continue
    if (r.metric.startsWith('to')) {
      if (r.op !== '<' && r.op !== '<=') continue
      if (r.metric === 'toPoint') steps.push(['via', r.x ?? 0, r.y ?? 0, r.value].join(' '))
      if (r.metric === 'toMarker') steps.push('marker')
      if (r.metric === 'toBase') steps.push('home')
      if (r.metric === 'toMaterial') steps.push('material')
      if (r.metric === 'toOre') steps.push('vein')
      if (r.metric === 'toOperator') steps.push('regroup')
    } else if (r.value > 0 && !r.op.startsWith('<')) {
      const n = Math.min(12, Math.ceil(r.value))
      if (['cut', 'sharedCut', 'work'].includes(r.metric)) steps.push('cut ' + n)
      if (r.metric === 'pickup') steps.push('collect ' + n)
      if (r.metric === 'remoteCut') steps.push('remoteCut')
      if (r.metric === 'remotePickup') steps.push('remoteCollect')
      if (['deliver', 'trip', 'firstTrip', 'minedDelivery'].includes(r.metric))
        steps.push('deliver ' + n)
    }
  }
  return steps
}
export function demoSteps(s: DemoScene): string[] {
  if (s.adaptive?.replace) return adaptiveSteps(s.adaptive, s.participant)
  if (s.steps?.length) return s.steps
  if (s.escort) return escortSteps(s.escort)
  if (s.goal === 'wall' && s.marker) return ['marker']
  if (s.goal === 'mining' || s.goal === 'ore') {
    if (s.home && s.cargo >= 12) return ['deliver 12']
    return [
      ...(s.followMarker ? ['marker'] : []),
      'cut 1',
      'collect 1',
      ...(s.returnHome ? ['deliver 12'] : []),
    ]
  }
  if (s.home && s.cargo > 0) return ['deliver ' + s.cargo]
  return [...(s.loot.length ? ['collect 1'] : []), ...(s.home ? ['deliver 1'] : [])]
}

function ring(center: Point, radius: number, from: Point) {
  const angle = Math.atan2(from.y - center.y, from.x - center.x)
  return Array.from({ length: 16 }, (_, i) => {
    const a = angle + ((i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI) / 8
    return { x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) }
  })
}

// A geometric rehearsal, never fed to the policy or to the exam. Each cut opens
// a passage in this private copy. Actual drops vary, so show the pickup area.
export function demoRoute(
  s: DemoScene,
  onStep?: (step: string, start: Point, ore: Point[], loot: Point[], cargo: number) => void,
): DemoRoute {
  const ore = [...s.ore],
    loot = [...s.loot],
    c = s.escort
  const find = demoPathfinder(s, ore)
  const offset = (p: Point) => ({ x: s.side / 2 + p.x, y: s.side / 2 + p.y })
  const at = (x: number, y: number) => offset(c ? escortPoint(c, x, y) : { x, y })
  const signal = s.marker ?? (c ? at(240, 0) : null)
  let current = s.start,
    cargo = s.cargo
  const legs: DemoLeg[] = []
  const steps = demoSteps(s)
  if (!steps.length) return { legs, problem: 'В этом уроке нет цели с определённым местом на карте.' }
  for (const step of steps) {
    onStep?.(step, current, ore, loot, cargo)
    const [kind, ...args] = step.split(' ')
    const [n, y, radius] = args.map(Number)
    const points = [current]
    let name = checkLabel(step),
      hint = '',
      color = '#65eddb',
      duration = 0
    const go = (targets: Point[]) => {
      const path = find(current, targets)
      if (!path) return false
      points.push(...path.slice(1))
      current = points[points.length - 1]
      return true
    }
    const remote = kind.startsWith('remote') || (c?.mode === 'delivery' && kind === 'deliver')
    const center = remote ? signal : kind.startsWith('local') && c ? (s.operator ?? at(-90, 0)) : null
    const nearby = (list: Point[]) =>
      list
        .filter((p) => !center || distance(center, p) <= (center === s.operator && c ? c.max : 110))
        .sort((a, b) => distance(a, current) - distance(b, current))
    const cut = () => {
      const chunks = nearby(ore).slice(0, 40)
      const candidates = chunks.flatMap((p) => ring(p, s.radius + 11, current))
      if (!go(candidates)) return false
      const chunk = chunks.find((p) => distance(p, current) <= s.radius + 12)!
      ore.splice(ore.indexOf(chunk), 1)
      // One guaranteed drop. Additional random drops can shorten the route.
      loot.push(along(chunk, current, 18 / distance(chunk, current)))
      return true
    }
    const collect = (amount: number) => {
      for (let i = 0; i < amount; i++) {
        if (cargo >= 12) return false
        if (!nearby(loot).length && !cut()) return false
        const options = nearby(loot).slice(0, 40)
        if (!go(options.flatMap((p) => [p, ...ring(p, s.radius + 4, current)]))) return false
        const piece = options.find((p) => distance(p, current) <= s.radius + 5)!
        loot.splice(loot.indexOf(piece), 1)
        cargo++
      }
      return true
    }
    let ok = true
    if (kind === 'escort' && c && s.operator) {
      const op = s.operator,
        lane = escortPoint(c, -(c.min + c.max) / 2, 0)
      const forward = escortPoint(c, 0, 1)
      const direction = (op.vx ?? 0) * forward.x + (op.vy ?? 0) * forward.y < 0 ? -1 : 1
      const end = at(-180, direction > 0 ? 80 : 0)
      ok = go([{ x: end.x + lane.x, y: end.y + lane.y }])
      hint = 'Держись в кольце и двигайся параллельно оператору.'
    } else if (kind === 'escort' && c) {
      const lane = -180 - (c.min + c.max) / 2
      const travel = c.speed * c.hold
      // The unit starts halfway along the parallel lane. Mirror the operator's
      // direction at half speed so the separation stays within the allowed band.
      const stops = []
      for (let d = 160; d < travel; d += 160) stops.push(d)
      stops.push(travel)
      for (const d of stops) {
        const p = at(lane, 80 - Math.abs((d % 320) - 160) / 2)
        if (!go([p])) {
          ok = false
          break
        }
      }
      duration = c.hold
      hint = 'Двигайся параллельно оператору ' + c.hold + ' с, в кольце ' + c.min + '–' + c.max + ' ед.'
    } else if (kind === 'regroup') {
      const op = s.operator ?? (c && at(-180, 0))
      ok = !!op && go(ring(op, c ? (c.min + c.max) / 2 : 80, current))
      hint = 'Вернись в кольцо вокруг оператора. Ориентируйся на его текущее положение.'
    } else if (kind === 'marker' || kind === 'beacon' || kind === 'via') {
      color = '#d4b1ff'
      const p = kind === 'marker' ? signal : offset({ x: n, y })
      const r = kind === 'via' ? radius : c ? 60 : 40
      ok = !!p && go([p, ...ring(p, r * 0.88, current)])
      hint =
        kind === 'via'
          ? 'Проведи юнита через отмеченную область.'
          : c && ['switch', 'delivery'].includes(c.mode)
            ? 'Дождись сигнала' +
              (c.delay ? ' через ' + c.delay + ' с' : '') +
              ' и двигайся к дальней жиле.'
            : 'Войди в круг метки. Достаточно подойти на ' + r + ' ед.'
    } else if (kind === 'vein' || kind === 'cut' || kind.endsWith('Cut')) {
      color = '#ffab60'
      if (kind === 'vein') {
        ok = go(
          nearby(ore)
            .slice(0, 40)
            .flatMap((p) => ring(p, s.radius + 11, current)),
        )
        name = 'Подойти к жиле'
        hint = 'Остановись у края руды.'
      } else {
        for (let i = 0; i < (n || 1); i++)
          if (!cut()) {
            ok = false
            break
          }
      }
      if (kind !== 'vein')
        hint =
          'У края жилы включи пилу. ' +
          (kind === 'localCut'
            ? 'Держись в зоне оператора.'
            : 'Удерживай контакт до разрушения фрагмента.')
    } else if (kind === 'material' || kind === 'collect' || kind.endsWith('Collect')) {
      color = '#ffdc83'
      ok = collect(n || 1)
      if (kind === 'material') name = 'Подойти к материалу'
      hint =
        kind === 'localCollect'
          ? 'Подбери выпавший материал рядом с оператором.'
          : 'Подойди вплотную к материалу. Место выпадения может отличаться.'
    } else if (kind === 'home' || kind === 'deliver') {
      const more = kind === 'deliver' && cargo < n
      ok = !!s.home && (!more || collect(Math.ceil(n - cargo))) && go([s.home])
      hint = more
        ? 'Сначала набери ' + n + ' ◆, затем вези на базу. Если мешок полон, сразу поворачивай домой.'
        : kind === 'home'
          ? 'Вернись к базе.'
          : 'Зайди в центр базы и разгрузи мешок.'
      cargo = 0
    } else ok = false
    if (!ok)
      return {
        legs,
        problem: 'Не удалось проложить путь для шага «' + name + '». Проверь объекты и ширину проходов.',
      }
    const length = points.slice(1).reduce((a, p, i) => a + distance(points[i], p), 0)
    legs.push({ kind, name, hint, points, color, duration: duration || Math.max(1.25, length / 130) })
  }
  return { legs }
}
