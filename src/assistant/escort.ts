import type { Placement } from './lessonMap'

export const escortModes = ['follow', 'local', 'signal', 'switch', 'delivery'] as const
export type EscortMode = (typeof escortModes)[number]
export type EscortConfig = {
  mode: EscortMode
  min: number
  max: number
  speed: number
  hold: number
  delay: number
  axis: number
}
export const escortLimits = {
  min: [40, 70],
  max: [140, 200],
  speed: [20, 120],
  hold: [1, 10],
  delay: [0, 15],
  axis: [0, 3],
} as const
export const escortDefaults: EscortConfig = {
  mode: 'switch',
  min: 50,
  max: 150,
  speed: 60,
  hold: 3,
  delay: 2,
  axis: 0,
}

export function validEscortConfig(c: EscortConfig): boolean {
  return (
    !!c &&
    typeof c === 'object' &&
    !Array.isArray(c) &&
    Object.keys(c).length === 7 &&
    escortModes.includes(c.mode) &&
    (Object.keys(escortLimits) as (keyof typeof escortLimits)[]).every((k) => {
      const [lo, hi] = escortLimits[k]
      return Number.isInteger(c[k]) && c[k] >= lo && c[k] <= hi
    })
  )
}
export function escortPoint(c: EscortConfig, x: number, y: number) {
  for (let i = 0; i < c.axis; i++) [x, y] = [-y, x]
  return { x: x || 0, y: y || 0 }
}
export const hasSignal = (c: EscortConfig) => !['follow', 'local'].includes(c.mode)
export function escortSteps(c: EscortConfig) {
  const local = ['escort', 'localCut', 'localCollect'],
    remote = ['marker', 'remoteCut', 'remoteCollect']
  switch (c.mode) {
    case 'follow':
      return ['escort']
    case 'local':
      return local
    case 'signal':
      return remote
    case 'switch':
      return [...local, ...remote, 'regroup']
    case 'delivery':
      return [...local, ...remote, 'deliver 12', 'regroup']
  }
}
// The preset uses known geometry. Custom placement permissions don't apply to its fixed points.
export function escortLayout(c: EscortConfig) {
  const rows: Placement[] = [{ kind: 'spawn', ...escortPoint(c, -280, 0) }]
  const vein = (x: number, size: number) =>
    rows.push({ kind: 'ore', ...escortPoint(c, x, 0), size, vertical: c.axis % 2 === 0 })
  if (hasSignal(c)) vein(240, c.mode === 'delivery' ? 12 : 5)
  if (!['signal', 'follow'].includes(c.mode)) vein(-90, 3)
  if (c.mode === 'delivery') rows.push({ kind: 'home', ...escortPoint(c, 0, 280) })
  return rows
}
export function escortRequired(c: EscortConfig) {
  return ['mentorPlan', 'mentorMaps', 'operator', 'drill', ...(hasSignal(c) ? ['receptor'] : [])]
}
export function validateEscortPlan(
  plan: {
    goal: string
    escort?: EscortConfig
    layout?: Placement[]
    checks?: string[]
    returnHome?: boolean
    followMarker?: boolean
  },
  ids: string[],
  cargo: number,
) {
  const c = plan.escort
  if (
    !c ||
    !validEscortConfig(c) ||
    plan.goal !== 'mining' ||
    cargo !== 0 ||
    !!plan.returnHome !== (c.mode === 'delivery') ||
    !!plan.followMarker !== hasSignal(c)
  )
    throw Error('Проверь параметры сопровождения оператора')
  const tech = escortRequired(c).find((id) => !ids.includes(id))
  if (tech)
    throw Error(
      'Для урока нужно исследование «' +
        (
          {
            mentorPlan: 'Планирование',
            mentorMaps: 'Учебные карты',
            operator: 'Оператор',
            drill: 'Пила',
            receptor: 'Рецептор',
          } as Record<string, string>
        )[tech] +
        '»',
    )
  const checks = escortSteps(c)
  if (
    plan.checks !== undefined &&
    (!Array.isArray(plan.checks) ||
      checks.length !== plan.checks.length ||
      checks.some((s, i) => s !== plan.checks![i]))
  )
    throw Error('Цели сопровождения не совпали с маршрутом')
  const fixed = escortLayout(c)
  if (
    plan.layout !== undefined &&
    (!Array.isArray(plan.layout) ||
      fixed.length !== plan.layout.length ||
      fixed.some((row, i) => {
        const actual = plan.layout![i]
        return (
          !actual ||
          actual.kind !== row.kind ||
          actual.x !== row.x ||
          actual.y !== row.y ||
          actual.size !== row.size ||
          !!actual.vertical !== !!row.vertical
        )
      }))
  )
    throw Error('У сопровождения фиксированный маршрут. Измени направление всего маршрута.')
  return { config: c, layout: fixed, checks }
}
export const escortTitles: Record<EscortMode, string> = {
  follow: 'Сопровождение оператора',
  local: 'Добыча рядом с оператором',
  signal: 'Добыча у метки',
  switch: 'Смена цели и возврат к оператору',
  delivery: 'Смена цели, разгрузка и возврат',
}
export function escortStage(config: EscortConfig) {
  return {
    goal: 'mining' as const,
    title: escortTitles[config.mode],
    escort: config,
    distance: 100,
    loaded: false,
    cargo: 0,
    followMarker: hasSignal(config),
    returnHome: config.mode === 'delivery',
    checks: escortSteps(config),
    layout: escortLayout(config),
  }
}

// Keep planning and ordinary questions distinct from requests to assemble a lesson.
export function escortRequest(text: string) {
  const q = text.toLowerCase().replace(/ё/g, 'е')
  return (
    /оператор/.test(q) &&
    /руд|жил[ауые]|майнер|шахт[её]р|добы|сопровож|сопроваж|эскорт|держат|держал|держи|следова|следу|ехал|ездил|рядом|близост/.test(
      q,
    ) &&
    /урок|тренир|курс|полигон|карт[ауые]|науч|обуч|собер|созда|разраб|хочу|должен|пусть|задач|застав|сдела|нужен|настро|подготов|сопровождение|добыча с оператором/.test(
      q,
    ) &&
    !/не (?:создавай|делай|нуж|надо)|без (?:участия )?оператор|почему|объясни|можно ли|как (?:мне )?научить|что нужно|возможно ли|сможе[тш]|[?]|(?:^|\s)план(?:\s|$)/.test(
      q,
    )
  )
}

export function escortProposal(text: string, single: boolean) {
  if (
    !escortRequest(text) ||
    /стен|препятств|враг|стрел|атак|спавн|расста|сдвин|перемест|координат|защит|с полным мешком на старте|старт с|[0-9]/i.test(
      text,
    )
  )
    return
  const mine = /добы|майнер|руд|пил|шахт|жил/i.test(text) && !/без (?:добычи|руды|пилы)/i.test(text)
  const signal = /метк|меточк|марк[её]р|маяк/i.test(text) && !/без (?:метки|маркера|маяка)/i.test(text)
  if (signal && !mine) return
  const delivery =
    /достав|на баз|к баз|разгруз|домой/i.test(text) &&
    !/без (?:базы|возврата|доставки)|не (?:нужна база|возвращ|доставл)/i.test(text)
  if (delivery && !signal) return
  const modes: EscortMode[] = !mine
    ? ['follow']
    : !signal
      ? ['follow', 'local']
      : ['follow', 'local', 'signal', delivery ? 'delivery' : 'switch']
  const chosen = single ? modes.slice(-1) : modes
  return {
    stages: chosen.map((mode, i) => escortStage({ ...escortDefaults, mode, axis: i })),
    warning: signal
      ? 'В лаборатории сигнал ставит учебный оператор. В экспедиции ставь метку через «Маяк».'
      : '',
  }
}

export const escortSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode'],
  properties: {
    mode: { type: 'string', enum: [...escortModes] },
    ...Object.fromEntries(
      Object.entries(escortLimits).map(([k, [minimum, maximum]]) => [
        k,
        { type: 'integer', minimum, maximum },
      ]),
    ),
  },
}
