import { validateEscortPlan,type EscortConfig } from './escort'
import { labCapacity } from '../beta/policy'
import { extent } from '../engine/design'
import { mote } from '../engine/physics'
import { paint } from '../engine/ore'
import { miningRules } from '../engine/rules'
import { spawn, type World } from '../engine/state'
import { contact, visible, addWall } from '../engine/walls'

export const kinds = ['spawn', 'home', 'operator', 'marker', 'wall', 'ore', 'material', 'ice', 'sand', 'moss'] as const
export const mapTools = {
  operator: ['operator'],
  receptor: ['marker'],
  mentorStarts: ['spawn', 'home'],
  mentorResources: ['ore', 'material'],
  mentorWalls: ['wall'],
  mentorSurface: ['ice', 'sand', 'moss'],
}
export function availableObjects(ids: string[]) {
  if (!ids.includes('mentorMaps')) return []
  return Object.entries(mapTools).flatMap(([key, objects]) => {
    if (
      !ids.includes(key) ||
      (key === 'mentorResources' && !ids.includes('density')) ||
      (key === 'mentorWalls' && !ids.includes('walls')) ||
      (key === 'mentorSurface' && !ids.includes('procedural'))
    )
      return []
    return objects
  })
}
export function lessonGoals(ids: string[], outputs?: string[]) {
  if (!ids.includes('mentorMaps')) return []
  const goals = ['delivery']
  if (ids.includes('drill') && (!outputs || outputs.includes('drill'))) goals.push('mining')
  if (ids.includes('mentorResources') && ids.includes('density')) goals.push('pickup')
  if (ids.includes('mentorWalls') && ids.includes('walls')) goals.push('wall')
  if (['mentorResources', 'procedural', 'walls', 'density', 'geometry'].every((k) => ids.includes(k)))
    goals.push('ore')
  return goals
}
export function miningRequest(text: string) {
  return (
    /(?:^|[^а-яё])(?:руд[аыеуой]|жил(?:[аыуе]|$|\s)|пил[ауыо]|распил|бурен)/i.test(text) &&
    /добы|искать|иска[лт]|ищ[иеу]|найти|поиск|наход|распил|пилить|пили[лт]|пилой|бурить|разруш/i.test(
      text,
    )
  )
}
export function missingMapTech(text: string, ids: string[], lesson = false) {
  if (
    !lesson &&
    (!/карт|полигон|урок|тренир|расстав|размест/i.test(text) ||
      !/созда|сдела|собер|подготов|настро|состав|расстав|размест|постро|добав|постав|нарису/i.test(text))
  )
    return
  if (!ids.includes('mentorMaps')) return 'mentorMaps'
  // Removing an object must not require permission to add it.
  text = text.replace(
    /(?:без|убери|убрать|не добавляй|не ставь)\s+(?:стен|проход|коридор|руд|россып|текстур|мха|песк|льда)[а-яё]*/gi,
    '',
  )
  if (/спавн|точк[аиу] старт|расстав.*(?:танч|юнит)/i.test(text) && !ids.includes('mentorStarts'))
    return 'mentorStarts'
  if (miningRequest(text) && !ids.includes('drill')) return 'drill'
  if (
    ((!miningRequest(text) && /руд[уыаойе]/i.test(text)) ||
      /россып|(?:размест|расстав|постав|добав).*(?:материал|руд|жил)/i.test(text)) &&
    !ids.includes('mentorResources')
  )
    return 'mentorResources'
  if (/стен|проход|коридор/i.test(text) && !ids.includes('mentorWalls')) return 'mentorWalls'
  if (/текстур|мох|мха|песок|песк|лёд/i.test(text) && !ids.includes('mentorSurface'))
    return 'mentorSurface'
}
export type Placement = {
  kind: (typeof kinds)[number]
  x: number
  y: number
  size?: number
  vertical?: boolean
}
export function checkLayout(items: Placement[], ids: string[]) {
  if (!Array.isArray(items) || !items.length || items.length > 40)
    throw Error('На схеме нужно от 1 до 40 объектов')
  if (!ids.includes('mentorMaps')) throw Error('Нужно исследовать «Учебные карты»')
  const allowed = availableObjects(ids)
  let starts = 0,
    homes = 0
  for (const p of items) {
    if (
      !p ||
      !kinds.includes(p.kind) ||
      Object.keys(p).some((k) => !['kind', 'x', 'y', 'size', 'vertical'].includes(k)) ||
      ![p.x, p.y].every((n) => Number.isInteger(n) && Math.abs(n) <= 720) ||
      (p.vertical !== undefined && typeof p.vertical !== 'boolean') ||
      (p.size !== undefined && (!Number.isInteger(p.size) || p.size < 1 || p.size > 12))
    )
      throw Error('Проверь координаты и размеры объектов')
    if (!allowed.includes(p.kind))
      throw Error('Открой расстановку этого объекта в ветке «Учебные карты»')
    if (p.kind === 'operator' || p.kind === 'marker') {
      if ((p.size ?? 1) !== 1 || items.filter(q => q?.kind === p.kind).length > 1)
        throw Error('На карте можно разместить одного оператора и одну метку')
    }
    if (p.kind === 'spawn' && ++starts > labCapacity(ids))
      throw Error('Проверь лимит численности колонии')
    if (p.kind === 'home' && ++homes > 1) throw Error('На карте одна база')
  }
  return items
}

// Coordinates relative to the centre of a standard 1600 × 1600 lab.
export type MapGoal = 'delivery' | 'pickup' | 'wall' | 'mining'
export function pickupPreset(distance: number): Placement[] {
  return [{ kind: 'material', x: -Math.round(distance / 3), y: 0 }]
}
// This fixed exercise does not grant permission to place custom objects.
export function miningPreset(): Placement[] {
  return [
    { kind: 'ore', x: 0, y: 0, size: 5, vertical: true },
    { kind: 'ore', x: -180, y: -160, size: 6 },
    { kind: 'ore', x: 130, y: 180, size: 7 },
  ]
}
export function oreBearing(spec: { wires: number[]; kit?: { filters?: string[] } }) {
  const has = (id: number) => spec.wires.includes(id)
  return (
    spec.wires.some(i=>i>=131 && i<139) ||
    [0, 7, 14].some((i) => has(i) && has(i + 6)) ||
    [60, 69, 78].some((i, slot) => {
      const filter = spec.kit?.filters?.[slot] ?? 'any'
      return (filter === 'any' || filter === 'ore') && has(i) && has(i + 7) && has(i + 8)
    })
  )
}
export function initialCargo(goal: string, loaded: boolean, cargo?: number): number {
  const amount = cargo === undefined ? (loaded ? 12 : 0) : cargo
  if (
    typeof loaded !== 'boolean' ||
    !Number.isInteger(amount) ||
    amount < 0 ||
    amount > 12 ||
    (loaded && amount !== 12)
  )
    throw Error('Укажи целый стартовый груз от 0 до 12. Полный мешок вмещает 12.')
  if (goal === 'mining' && amount === 12)
    throw Error('Оставь место для добычи. Стартовый груз от 0 до 11.')
  if (cargo !== undefined && amount > 0 && goal !== 'delivery' && goal !== 'mining')
    throw Error('Стартовый груз доступен для доставки и добычи')
  return amount
}
// Use the very same snapped wall cells and hull radius as the simulation.
export function checkRoute(w: World, steps?: string[], detour = false) {
  const radius = extent(w.groups[0].b.s.kit)
  for (const s of steps ?? []) {
    const [kind, x, y] = s.split(' ')
    if (kind !== 'via' && kind !== 'beacon') continue
    const point = { x: w.side / 2 + Number(x), y: w.side / 2 + Number(y) }
    if (contact(w, point, radius))
      throw Error('Стена мешает юниту пройти через центр цели. Сдвинь её или расширь проход')
  }
  if (detour && w.home && w.tanks.length === 1 && visible(w, w.tanks[0], w.home))
    throw Error(
      'Стена не перекрывает прямой путь от старта к базе. Используй gate и смести проход в сторону',
    )
}

export function arrange(
  w: World,
  layout: Placement[] | undefined,
  ids: string[],
  distance: number,
  loaded: boolean,
  goal: MapGoal = 'delivery',
  options: { returnHome?: boolean; followMarker?: boolean; cargo?: number; escort?: EscortConfig; checks?: string[] } = {},
) {
  const cargo = initialCargo(goal, loaded, options.cargo)
  const mining = goal === 'mining'
  const { returnHome = false, followMarker = false } = options
  if (
    typeof returnHome !== 'boolean' ||
    typeof followMarker !== 'boolean' ||
    (!mining && (returnHome || followMarker))
  )
    throw Error('Проверь параметры маршрута добычи')
  if (mining) {
    if (!lessonGoals(ids).includes('mining')) throw Error('Нужны «Учебные карты» и «Пила»')
    if (followMarker && !ids.includes('receptor')) throw Error('Для метки нужен «Рецептор»')
    if (!w.groups[0].b.s.outputs.includes('drill')) throw Error('Подключи выход «Пила» в конструкторе')
  }
  const escort = options.escort !== undefined ? validateEscortPlan({...options,layout,goal}, ids,cargo) : undefined
  const items = escort?.layout ?? (mining && layout === undefined ? miningPreset() : checkLayout(layout ?? [], ids))
  if (mining && escort?.config.mode!=='follow' && !items.some((p) => p.kind === 'ore')) throw Error('Нужна хотя бы одна жила руды')
  const noBase = goal !== 'delivery' && !returnHome
  if (noBase && items.some((p) => p.kind === 'home')) throw Error('Для урока без базы убери объект базы')
  if (goal === 'pickup' && (loaded || !items.some((p) => p.kind === 'material')))
    throw Error('Нужны материал и пустой мешок для подбора')
  if (goal === 'wall' && !items.some((p) => p.kind === 'wall')) throw Error('Нужна стена для объезда')
  const at = (p: Placement) => ({ x: 800 + p.x, y: 800 + p.y })
  const base = items.find((p) => p.kind === 'home')
  const center = base ? at(base) : { x: returnHome ? 520 : 800, y: 800 }
  w.home = noBase ? null : center
  w.miningRoute = returnHome || followMarker ? { returnHome, followMarker } : undefined
  const operator = items.find(p => p.kind === 'operator')
  const marker = items.find(p => p.kind === 'marker')
  w.operator = operator ? { ...at(operator), vx: 0, vy: 0, angle: -Math.PI / 2 } : null
  if (marker && followMarker) throw Error('Выбери свою метку или автоматическую метку у жилы')
  w.marker.active = false
  if (marker) w.marker = { ...at(marker), active: true, vx: 0, vy: 0, at: -1, targets: null }
  const starts = items.filter((p) => p.kind === 'spawn').map(at)
  if (!starts.length)
    starts.push(
      mining
        ? { x: 800 - distance, y: 800 }
        : { x: center.x + (noBase || center.x > 800 ? -distance : distance), y: center.y },
    )
  w.drill = null
  w.tanks = []
  w.loot = []
  w.ores = []
  w.walls = []
  w.ground = []
  const g = w.groups[0],
    radius = extent(g.b.s.kit)
  g.cap = g.quota = g.b.s.population = g.b.s.seeded = starts.length
  g.born = 0
  for (const p of starts) {
    if (w.tanks.some((t) => Math.hypot(p.x - t.x, p.y - t.y) < 2 * radius + 2))
      throw Error('Раздвинь точки старта')
    const tank = spawn(w, 0, p)
    if (!tank) throw Error('Точка старта занята')
    tank.material = cargo
  }
  placeObjects(w, items)
  if (w.operator && contact(w, w.operator, 16)) throw Error('Оператор внутри стены')
  if (marker && contact(w, w.marker, 2)) throw Error('Метка внутри стены')
  if (mining) {
    if (
      returnHome &&
      w.ores.some((o) => o.chunks.some((c) => Math.hypot(c.x - center.x, c.y - center.y) < 70))
    )
      throw Error('Раздвинь базу и руду, чтобы юнит мог разгрузиться')
    if (followMarker && !escort) {
      const vein = items.find((p) => p.kind === 'ore')!
      w.marker = { ...at(vein), active: true, vx: 0, vy: 0, at: -1, targets: [0] }
    }
    w.name = 'Поиск и добыча руды · ' + g.b.s.name
    // Keep the source network and its reward settings untouched.
    g.overrides = miningRules(!!w.miningRoute, !!followMarker, !!returnHome)
    for (const rule of [...w.sheet.rewards, ...w.sheet.penalties]) rule.on = rule.key === 'approachPopup'
  }
}

// Shared by mentor maps and per-unit scenario starts. All actors must already exist.
export function placeObjects(w: World, items: Placement[]) {
  for (const p of items) {
    const q = { x: 800 + p.x, y: 800 + p.y },
      n = p.size ?? 1
    if (p.kind === 'ice' || p.kind === 'sand' || p.kind === 'moss')
      w.ground.push({ ...q, kind: p.kind, r: n * 32 })
    if (p.kind !== 'ore' && p.kind !== 'material' && p.kind !== 'wall') continue
    for (let i = 0; i < n; i++) {
      const d = (i - (n - 1) / 2) * (p.kind === 'wall' ? 32 : 16)
      const point = { x: q.x + (p.vertical ? 0 : d), y: q.y + (p.vertical ? d : 0) }
      if ([point.x, point.y].some((n) => n < 16 || n > 1584)) throw Error('Ряд выходит за край карты')
      if (p.kind === 'wall') {
        if (!addWall(w, point)) throw Error('Стена перекрывает базу, старт или ресурс')
      } else {
        if (
          w.tanks.some((t) => Math.hypot(t.x - point.x, t.y - point.y) < extent(t.l.b.s.kit) + 10) ||
          w.ores.some((o) => o.chunks.some((c) => Math.hypot(c.x - point.x, c.y - point.y) < 13)) ||
          w.loot.some((c) => Math.hypot(c.x - point.x, c.y - point.y) < 13)
        )
          throw Error('Ресурс пересекает старт или другой ресурс')
        if (p.kind === 'ore') paint(w, point)
        else mote(w, point)
        if (
          ![...w.loot, ...w.ores.flatMap((o) => o.chunks)].some(
            (c) => c.x === point.x && c.y === point.y,
          )
        )
          throw Error('Ресурс внутри стены')
      }
    }
  }
}

const names = {
  operator: 'Оператор',
  marker: 'Метка',
  home: 'База',
  spawn: 'Старт',
  wall: 'Стена',
  material: 'Материал',
  ore: 'Руда',
  ice: 'Лёд',
  sand: 'Песок',
  moss: 'Мох',
}
export function describeLayout(
  items: Placement[],
  goal: MapGoal = 'delivery',
  options: { returnHome?: boolean } = {},
) {
  const routeHome = goal === 'mining' && options.returnHome
  const relative = goal === 'delivery' || routeHome
  const base = items.find((p) => p.kind === 'home') ?? { x: routeHome ? -280 : 0, y: 0 }
  const objects = items.filter((p) => p.kind !== 'home')
  const locations = objects.slice(0, 10).map((p) => {
    const dx = p.x - base.x,
      dy = p.y - base.y
    const direction = [
      dx < 0 ? 'слева' : dx > 0 ? 'справа' : '',
      dy < 0 ? 'сверху' : dy > 0 ? 'снизу' : '',
    ]
      .filter(Boolean)
      .join(' ')
    return '- ' + names[p.kind] + ' — ' + (direction || (relative ? 'на базе' : 'в центре'))
  })
  if (objects.length > 10) locations.push('- Остальные объекты видны на схеме')
  return locations.length
    ? (relative ? 'Расположение относительно базы\n' : 'Карта без базы · от центра поля\n') +
        locations.join('\n')
    : 'База отмечена на схеме.'
}

// Use the engine's Y-down coordinates for spatial claims. Preserve the model's other advice.
export function mapReply(answer: string, items: Placement[]) {
  const paragraphs = answer.split(/\n\s*\n/)
  const advice = paragraphs.filter(
    (text) =>
      !/(сверху|снизу|справа|слева|выше|ниже|вверх|вниз|правее|левее|восток|запад|север|юг[аеу]?\s)/i.test(
        text,
      ),
  )
  if (advice.length === paragraphs.length) return answer
  if (!advice.some((text) => text.includes('Открыть на паузе')))
    advice.push('Проверь схему и нажми «Открыть на паузе».')
  return [describeLayout(items), ...advice].join('\n\n')
}
