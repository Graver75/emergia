// Data only. The visual editor, model tools, worker and frozen exam share this vocabulary.
export const metrics: Record<string, string> = {
  seconds: 'Время с начала, с',
  hp: 'Здоровье',
  speed: 'Скорость',
  fuel: 'Энергия',
  load: 'Весь груз',
  material: 'Материал в мешке',
  spores: 'Споры в мешке',
  marker: 'Есть метка (1/0)',
  toMarker: 'До метки',
  toBase: 'До базы',
  toOperator: 'До оператора',
  toOre: 'До видимой жилы',
  toMaterial: 'До видимого материала',
  toPoint: 'До точки X/Y',
  toAlly: 'До союзника',
  cut: 'Распилено фрагментов',
  work: 'Работа пилы в долях фрагмента',
  pickup: 'Материал в мешок',
  spore: 'Спор подобрано',
  deliver: 'Материала доставлено',
  deliverSpore: 'Спор доставлено',
  minedDelivery: 'Доставлено из жил',
  assistedDelivery: 'Доставлено из добычи союзника',
  minedSporeDelivery: 'Спор из руды на базе',
  killSporeDelivery: 'Спор от врагов на базе',
  assistedSporeDelivery: 'Спор от союзника на базе',
  remoteCut: 'Распил у метки',
  remotePickup: 'Материал у метки',
  recover: 'Груз павшего союзника',
  sharedCut: 'Совместный распил',
  healCost: 'Потрачено на лечение',
  killSpore: 'Споры от Ми-Го в мешок',
  impacts: 'Ударов после предупреждения',
  knockback: 'Попаданий под ударную волну',
  evasion: 'Ударов, которых удалось избежать',
  turretDown: 'Разрушенная турель (1/0)',
  toTurret: 'До действующей турели',
  toPatrol: 'До ближайшего патруля',
  operatorTurn: 'Разворотов оператора',
  boostDistance: 'Путь за текущий рывок',
  turn: 'Изменений курса на 45°',
  powered: 'Есть питание (1/0)',
  collision: 'Столкновений юнитов',
  frontal: 'Ударов в лобовую броню',
  choiceSpore: 'Выбор споры при совместном касании',
  collector: 'Собрано модулем на расстоянии',
  regrown: 'Восстановлено жил',
  tentacle: 'Уничтожено нитей',
  chargingTentacle: 'Уничтожено заряжающихся нитей',
  sporeAvailable: 'Есть спора на карте (1/0)',
  oreAvailable: 'Есть руда на карте (1/0)',
  boosting: 'Идёт рывок (1/0)',
  moving: 'Юнит движется (1/0)',
  crossX: 'Пересечений по X вправо',
  crossY: 'Пересечений по Y вниз',
  sameTrip: 'Материала за рейс со спорами',
  tripSpores: 'Спор в том же рейсе',
  trip: 'Лучший рейс, ◆',
  firstTrip: 'Первый рейс, ◆',
  trips: 'Разгрузок',
  heal: 'Здоровья восстановлено',
  hit: 'Попаданий',
  kill: 'Побед над Ми-Го',
  fullContact: 'Касаний при полном мешке',
  boost: 'Рывков',
  wall: 'Касаний стены',
  damage: 'Получено урона',
  heat: 'Нагрев пилы',
  overheat: 'Блокировок пилы',
  danger: 'В зоне удара (1/0)',
  outside: 'Вне зоны после предупреждения (1/0)',
  threats: 'Предупреждений',
  travel: 'Пройдено единиц',
  tiles: 'Посещено участков',
  deaths: 'Потерь',
  shots: 'Выстрелов',
}
export const actions: Record<string, string> = {
  none: 'Только оценка',
  launch: 'Выпустить участника роя',
  marker: 'Поставить метку',
  removeMarker: 'Снять метку',
  material: 'Добавить материал',
  ore: 'Добавить руду',
  meteor: 'Предупредить об ударе',
  open: 'Открыть проход',
  close: 'Закрыть проход',
  faster: 'Ускорить оператора',
  slower: 'Замедлить оператора',
  spore: 'Добавить спору',
  nest: 'Создать гнездо',
  patrol: 'Гнездо с патрулём',
}
export type AdaptiveRule = {
  title: string
  metric: string
  op: '>=' | '<=' | '==' | '<' | '>'
  value: number
  scope: 'any' | 'all' | 'team' | 'self'
  hold: number
  priority: number
  group: string
  reward: number
  required: boolean
  action: string
  limit: number
  while?: number
  current?: boolean
  either?: string
  zone?: number
  vx?: number
  vy?: number
  after?: number
  x?: number
  y?: number
  actor?: number
  participant?: number
}
export type Adaptive = {
  strictness: 'quick' | 'balanced' | 'strict'
  guard: boolean
  cap: number
  hints: boolean
  fade: number
  replace: boolean
  rules: AdaptiveRule[]
  duration?: number
  initialHp?: number
}
export function defaultAdaptive(): Adaptive {
  return {
    strictness: 'balanced',
    guard: true,
    cap: 5,
    hints: false,
    fade: 60,
    replace: false,
    rules: [],
  }
}
const choices = (values: string[]) => ({ type: 'string', enum: values })
const num = (minimum: number, maximum: number, integer = false) => ({
  type: integer ? 'integer' : 'number',
  minimum,
  maximum,
})
const bool = { type: 'boolean' }
const fields = {
  title: { type: 'string', maxLength: 70 },
  metric: choices(Object.keys(metrics)),
  op: choices(['>=', '<=', '==', '<', '>']),
  value: num(-100000, 100000),
  scope: choices(['self', 'team', 'any', 'all']),
  hold: num(0, 300),
  priority: num(0, 100, true),
  group: { type: 'string', maxLength: 24 },
  reward: num(-100, 100),
  required: bool,
  action: choices(Object.keys(actions)),
  limit: num(1, 100, true),
  while: num(1, 23, true),
  current: bool,
  either: { type: 'string', maxLength: 24 },
  zone: num(1, 720),
  vx: num(-120, 120),
  vy: num(-120, 120),
  after: num(1, 23, true),
  actor: num(0, 49, true),
  participant: num(1, 49, true),
  x: num(-720, 720),
  y: num(-720, 720),
}
export const adaptiveSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    strictness: choices(['quick', 'balanced', 'strict']),
    guard: bool,
    cap: num(0, 100),
    hints: bool,
    fade: num(1, 600),
    replace: bool,
    duration: num(10, 600, true),
    initialHp: num(1, 100, true),
    rules: {
      type: 'array',
      maxItems: 24,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: fields,
        required: ['title', 'metric', 'value'],
      },
    },
  },
}
function check(obj: any, schema: Record<string, any>) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error('Проверь формат условий урока')
  for (const [k, v] of Object.entries(obj)) {
    const f = schema[k]
    if (
      !Object.hasOwn(schema, k) ||
      !(f.type === 'array'
        ? Array.isArray(v) && v.length <= f.maxItems
        : f.type === 'boolean'
          ? typeof v === 'boolean'
          : f.type === 'string'
            ? typeof v === 'string' &&
              (f.enum ? f.enum.includes(v) : v.length <= f.maxLength && !/[\x00-\x1f<>]/.test(v))
            : typeof v === 'number' &&
              Number.isFinite(v) &&
              v >= f.minimum &&
              v <= f.maximum &&
              (f.type !== 'integer' || Number.isInteger(v)))
    )
      throw Error('Проверь параметр урока «' + k.slice(0, 40) + '»')
  }
}
export function validateAdaptive(input: unknown, ids?: string[]): Adaptive {
  check(input, adaptiveSchema.properties)
  if (ids && (!ids.includes('mentorPlan') || !ids.includes('mentorMaps')))
    throw Error('Нужно планирование уроков и учебные карты')
  const config = { ...defaultAdaptive(), ...(input as Adaptive) }
  if (ids && config.initialHp !== undefined && !ids.includes('mentorStarts'))
    throw Error('Для настройки здоровья нужны старты на учебной карте')
  const launches = new Set()
  config.rules = config.rules.map((row, i) => {
    check(row, fields)
    const r: AdaptiveRule = Object.assign(
      {
        scope: 'self',
        op: '>=',
        action: 'none',
        priority: 50,
        group: '',
        hold: 0,
        reward: 0,
        limit: 1,
        required: true,
      },
      row,
    )
    if (
      !r.title?.trim() ||
      !r.metric ||
      r.value == null ||
      (r.after !== undefined && r.after > i) ||
      (r.while !== undefined && r.while > i)
    )
      throw Error(
        'Правило ' + (i + 1) + ' требует название, условие и ссылку только на предыдущий пункт',
      )
    r.title = r.title.trim()
    r.group = r.group.trim()
    if (r.either) r.either = r.either.trim()
    if (r.action === 'launch') {
      if (
        !r.participant ||
        launches.has(r.participant) ||
        r.limit !== 1 ||
        (r.scope === 'self' && r.actor === r.participant)
      )
        throw Error('Для старта выбери другого участника и один выпуск')
      launches.add(r.participant)
    }
    if (ids && r.action === 'marker' && !ids.includes('receptor'))
      throw Error('Для метки нужен Рецептор')
    if (
      ids &&
      ['open', 'close'].includes(r.action) &&
      (!ids.includes('mentorWalls') || !ids.includes('walls'))
    )
      throw Error('Изучи стены полигона')
    if (
      ids &&
      ['material', 'ore', 'spore'].includes(r.action) &&
      (!ids.includes('mentorResources') || !ids.includes('density'))
    )
      throw Error('Изучи ресурсы полигона')
    if (ids && ['spore', 'nest', 'patrol'].includes(r.action) && !ids.includes('diagnose'))
      throw Error('Проверь доступ к Ассистенту')
    return r
  })
  if (config.replace && !config.rules.some((r) => r.required))
    throw Error('Для своего зачёта отметь хотя бы одно обязательное условие')
  return config
}
