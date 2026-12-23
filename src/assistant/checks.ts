import {validateEscortPlan,type EscortConfig} from './escort'
import type { Placement } from './lessonMap'

// The model can describe a short, bounded sequence of in-game events, never executable code.
type Lesson = {
  escort?: EscortConfig
  goal: string
  layout?: Placement[]
  returnHome?: boolean
  followMarker?: boolean
  checks?: string[]
}
export const checkSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 8,
  items: { type: 'string', maxLength: 36 },
  description: 'Последовательность событий для самостоятельной проверки. См. правила команд в запросе.',
}

export function checkLabel(step: string) {
  const [op, n] = step.split(' ')
  switch (op) {
    case 'escort': return 'Держаться рядом с оператором'
    case 'localCut': return 'Распилить руду у оператора'
    case 'localCollect': return 'Подобрать материал у оператора'
    case 'remoteCut': return 'Распилить руду у метки'
    case 'remoteCollect': return 'Подобрать материал у метки'
    case 'regroup': return 'Вернуться к оператору'
    case 'via':
      return 'Пройти контрольную точку'
    case 'beacon':
      return 'Дойти до сигнала и погасить его'
    case 'marker':
      return 'Дойти до метки у жилы'
    case 'home':
      return 'Вернуться на базу'
    case 'collect':
      return 'Собрать ' + n + ' ◆'
    case 'deliver':
      return 'Доставить ' + n + ' ◆ за рейс'
    case 'cut':
      return 'Распилить фрагменты · ' + n
    default:
      return 'Проверить действие'
  }
}

export function lessonChecks(p: Lesson, ids: string[], cargo: number) {
  if(p.escort!==undefined) return validateEscortPlan(p,ids,cargo).checks
  if (p.checks === undefined) return
  if (!ids.includes('mentorPlan') || !ids.includes('mentorMaps'))
    throw Error('Нужно исследование «Планирование»')
  const rows = p.layout ?? []
  const mining = p.goal === 'mining'
  if (
    !Array.isArray(p.checks) ||
    !p.checks.length ||
    p.checks.length > 8 ||
    !['mining', 'delivery', 'pickup'].includes(p.goal)
  )
    throw Error('Проверь цели урока')
  const count = (kind: string) =>
    rows.filter((r) => r.kind === kind).reduce((s, r) => s + (r.size ?? 1), 0)
  const ore = mining && !p.layout ? 18 : count('ore')
  const available = !p.layout && p.goal === 'delivery' ? 12 : count('material') + (mining ? ore * 3 : 0)
  let room = 12 - cargo,
    gain = 0,
    cuts = 0
  const steps: string[] = []
  for (const raw of p.checks) {
    if (typeof raw !== 'string' || raw.length > 36) throw Error('Проверь команду цели')
    const step = raw.trim().toLowerCase().replace(/\s+/g, ' ')
    const [op, ...values] = step.split(' ')
    const [n, y, r] = values.map(Number)
    const valid = values.every((x) => /^-?\d{1,3}$/.test(x))
    const based = p.goal === 'delivery' || p.returnHome
    if (!valid) throw Error('Проверь числа в цели')
    if (op === 'via' || op === 'beacon') {
      if (
        !p.layout ||
        values.length !== (op === 'via' ? 3 : 2) ||
        Math.abs(n) > 720 ||
        Math.abs(y) > 720 ||
        (op === 'via' && (r < 16 || r > 120))
      )
        throw Error('Проверь координаты цели и радиус от 16 до 120')
      if (
        op === 'beacon' &&
        (p.goal !== 'delivery' ||
          !ids.includes('receptor') ||
          !ids.includes('mentorStarts') ||
          count('spawn') > 1 ||
          steps.some((s) => s.startsWith('beacon ')))
      )
        throw Error('Нужны Рецептор, расстановка стартов, один юнит и одна метка')
      // Reject centres placed inside any segment of a solid wall.
      for (const row of rows.filter((x) => x.kind === 'wall')) {
        const dx = Math.abs(row.x - n),
          dy = Math.abs(row.y - y)
        if ((row.vertical ? dx : dy) < 16 && (row.vertical ? dy : dx) < 16 * (row.size ?? 1))
          throw Error('Стена перекрывает контрольную точку')
      }
    } else if (op === 'marker') {
      if (values.length || !mining || !p.followMarker || !ids.includes('receptor'))
        throw Error('Нужна метка у жилы')
    } else if (op === 'home') {
      if (values.length || !based || count('spawn') > 1)
        throw Error('Нужна база и один юнит для возвращения')
    } else if (op === 'cut' && mining) {
      if (values.length !== 1 || n < 1 || (cuts += n) > ore)
        throw Error('Проверь число фрагментов для распила')
    } else if (op === 'collect') {
      if (values.length !== 1 || n < 1 || n > room || (gain += n) > available)
        throw Error('Проверь запас материала и свободное место в мешке')
      room -= n
    } else if (op === 'deliver' && based) {
      if (values.length !== 1 || n < 1 || n > 12 || n > cargo + available || (p.returnHome && n !== 12))
        throw Error('Проверь объём разгрузки за один рейс')
      room = 12
    } else throw Error('Проверь команду цели и тип урока')
    steps.push(step)
  }
  if (
    mining &&
    (!cuts ||
      (p.followMarker && !steps.includes('marker')) ||
      (p.returnHome && steps.at(-1) !== 'deliver 12'))
  )
    throw Error(
      'Проверь маршрут добычи. Нужен распил, при метке также marker, при возврате в конце deliver 12',
    )
  if (p.goal === 'pickup' && !gain) throw Error('Нужна цель подбора collect')
  if (p.goal === 'delivery' && !steps.some((x) => x.startsWith('deliver ') || x === 'home'))
    throw Error('Нужна разгрузка или возвращение к базе')
  return steps
}

export function examTurns(turns: unknown): number[] {
  if (turns === undefined) return [0,1,3]
  if (!Array.isArray(turns) || turns.length!==3 || new Set(turns).size!==3 ||
    !turns.every(x=>Number.isInteger(x) && x>=0 && x<=3)) throw Error('Нужны три разных направления проверки')
  return turns
}
export function missedLabel(kind: string) {
  return kind === 'wall' ? 'Задел стену' : kind === 'lost' ? 'Юнит погиб'
    : kind === 'marker' ? 'Дойти до метки' : checkLabel(kind)
}
