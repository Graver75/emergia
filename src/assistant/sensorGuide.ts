import type { Point } from '../engine/state'
import { operatorRange, operatorSpeed, type Kit } from '../engine/design'
import type { DemoLeg } from './demoRoute'
import type { EscortConfig } from './escort'

// Only connected, sampled inputs belong here. No world objects, objective
// coordinates, true inventory, unsampled contacts or future marker position.
export type GuideFrame = {
  routes?: import('../brain/routes').Route[]
  inputs: { index: number; value: number }[]
  angle: number
  side: number
  radius: number
  kit?: Kit
  escort?: EscortConfig
  mining: boolean
  returning: boolean
  saw: boolean
  ring: number
  dome: number
}
type Vec = Point & { d?: number }
type Tip = Pick<DemoLeg, 'name' | 'hint' | 'color'> & { points: Point[]; action: string }
const cyan = '#66eed9',
  purple = '#ceafff',
  gold = '#ffc579',
  sky = '#86d6ff'
const length = (v: Point) => Math.hypot(v.x, v.y)
const times = (v: Point, k: number) => ({ x: v.x * k, y: v.y * k })
const polar = (a: number, d: number) => ({ x: d * Math.cos(a), y: d * Math.sin(a) })
const unit = (v: Point) => times(v, 1 / (length(v) || 1))
const bearing = (v: Point) => Math.atan2(v.y, v.x)
const tip = (action: string, name: string, hint: string, color = sky, points: Point[] = []): Tip => ({
  action,
  name,
  hint,
  color,
  points,
})

export function guide(frame: GuideFrame, step: string): Tip {
  const { angle, kit, radius, escort: c } = frame
  const values = new Map(
    frame.inputs.filter((r) => Number.isFinite(r.value)).map((r) => [r.index, r.value]),
  )
  // Evaluate every gate against the same raw sample, even for cross-gated flags.
  const muted = frame.routes?.filter(
    r => r.gate != null && ((values.get(r.gate) ?? 0) > 0.5) === !!r.invert,
  )
  for (const r of muted ?? []) values.delete(r.wire)
  const has = (i: number) => values.has(i),
    read = (i: number) => values.get(i) ?? 0
  const [kind, amount] = step.split(' ')
  const nav = (i: number, scale: number): Vec | undefined => {
    if (!has(i + 2) || !has(i + 3) || (has(i) && read(i) <= 0)) return
    const v = { x: read(i + 2), y: read(i + 3) }
    if (length(v) < 0.001) {
      if (read(i) > 0 && has(i + 1) && read(i + 1) === 0) return { x: 0, y: 0, d: 0 }
      return
    }
    return { ...unit(v), d: has(i + 1) ? read(i + 1) * scale : undefined }
  }
  const span = frame.side / Math.SQRT2
  const op = nav(125, operatorRange)
  const mark = nav(87, span) ?? (kit?.source === 'marker' ? nav(93, span) : undefined)
  const home = !kit || kit.source === 'home' ? nav(93, span) : undefined
  const cargo = read(147) ? 12 : has(55) ? read(55) * 12 : has(107) ? read(107) * 12 : undefined
  const atSaw = has(113) ? read(113) > 0 : [42, 46, 50].some((i) => read(i) > 0)
  const slots = (type: 0 | 3) => {
    const list: Vec[] = []
    let connected = false,
      partial = false
    for (let i = 0; i < 3; i++) {
      const base = 60 + i * 9,
        cone = i * 7,
        filter = kit?.filters?.[i]
      const specific = filter === (type === 0 ? 'ore' : 'material')
      if ((!filter || filter === 'any' || specific) && (has(base + type) || specific)) {
        const right = read(base + 7),
          ahead = read(base + 8)
        if (has(base + 7) && has(base + 8)) {
          connected = true
          if ((has(base + type) ? read(base + type) > 0 : specific) && Math.hypot(right, ahead) > 0.001)
            list.push({
              ...polar(angle + Math.atan2(right, ahead), 1),
              d: has(base + 6) ? read(base + 6) * (kit?.ring ?? frame.ring) : undefined,
            })
        } else if (read(base + type) > 0) partial = true
      }
      if (has(cone + type)) {
        if (has(cone + 6)) {
          connected = true
          if (read(cone + type) > 0)
            list.push({
              ...polar(angle + (read(cone + 6) * (kit?.arc ?? 67) * Math.PI) / 360, 1),
              d: has(cone + 5)
                ? read(cone + 5) * (kit?.dome ?? frame.dome) + (type === 0 ? 10 : 0)
                : undefined,
            })
        } else if (read(cone + type) > 0) partial = true
      }
    }
    if (type === 0) for (let i = 0; i < 8; i++) {
      if (!has(131 + i)) continue
      connected = true
      const signal = read(131 + i)
      if (signal > 0) list.push({ ...polar(angle + i * Math.PI / 4, 1), d: (1 - signal) * (kit?.lidar ?? 256) + 10 })
    }
    return { connected, partial, list: list.sort((a, b) => (a.d ?? Infinity) - (b.d ?? Infinity)) }
  }
  const local = kind.startsWith('local'),
    remote = kind.startsWith('remote') || (kind === 'deliver' && c?.mode === 'delivery')
  const min = c?.min ?? 50,
    max = c?.max ?? 150
  const missingOp = () =>
    tip('missing', 'Нет направления к оператору', 'Проверь связь и оба входа направления на оператора.')
  const missingMark = () =>
    tip(
      'missing',
      'Нет направления к метке',
      'Дождись сигнала. Нужны оба направления метки или «Точка» с источником «Маркер».',
      purple,
    )
  const missingHome = () =>
    tip(
      'missing',
      'Нет направления к базе',
      'Проверь источник «База» и входы «К базе по X» и «К базе по Y».',
    )
  const move = (v: Vec, name: string, hint: string, color = cyan, stop = 0, action = 'move') => {
    const d = v.d == null ? 68 : Math.max(0, v.d - stop)
    return tip(action, name, hint, color, d > 1 ? [times(v, Math.min(d, 180))] : [])
  }
  const toBase = () =>
    home ? move(home, 'Возврат на базу', 'Двигайся по сигналу базы до разгрузки.') : missingHome()
  const toMarker = () =>
    mark
      ? move(
          mark,
          'К сигналу метки',
          'Ориентируйся на метку. Руду ищи после прибытия.',
          purple,
          c ? 48 : 30,
        )
      : missingMark()
  const search = (ore: boolean, anchor?: Vec) => {
    const what = ore ? 'Руда' : 'Материал'
    if (anchor?.d != null) {
      const orbit = local || kind === 'regroup' || kind === 'escort'
      const r = orbit ? (min + max) / 2 : 65
      if (anchor.d > r + 42)
        return move(
          anchor,
          orbit ? 'Поиск у оператора' : 'Поиск у метки',
          what + ' вне обзора. Сначала приблизься к ориентиру.',
          sky,
          r,
          'search',
        )
      const a = bearing(anchor) + Math.PI
      const points = Array.from({ length: 6 }, (_, i) => {
        const k = (i + 1) / 6,
          p = polar(a + k * 0.9, anchor.d! + (r - anchor.d!) * k)
        return { x: p.x + anchor.x * anchor.d!, y: p.y + anchor.y * anchor.d! }
      })
      return tip(
        'search',
        orbit ? 'Поиск вокруг оператора' : 'Поиск у метки',
        what + ' вне обзора. Пройди по дуге, пока не появится сигнал.',
        sky,
        points,
      )
    }
    if (anchor)
      return move(
        anchor,
        'Поиск у ориентира',
        what + ' вне обзора. Нет входа расстояния, проверяй дистанцию.',
        sky,
        0,
        'search',
      )
    return tip(
      'search',
      ore ? 'Поиск руды' : 'Поиск материала',
      what + ' вне обзора. Разведай участок перед собой до появления сигнала.',
      sky,
      [polar(angle, 72)],
    )
  }
  function advice(): Tip {
    if (kind === 'unknown')
      return tip(
        'wait',
        'Смотри условия этапа',
        'Для текущей цели нет однозначного направления по сигналам сети.',
      )
    if (kind === 'done')
      return tip('wait', 'Показ завершён', 'Закончи показ и проверь самостоятельную попытку.', cyan)
    if (kind === 'wait')
      return tip('wait', 'Ждём сигнал', 'Оставайся рядом с оператором до появления метки.', purple)
    if (kind === 'via')
      return tip(
        'missing',
        'Точка не передаётся сети',
        'Это условие зачёта. Для показа направления используй метку с приёмником.',
      )
    if (kind === 'home') return toBase()
    if (kind === 'gather' && frame.returning && cargo == null && !has(147))
      return tip(
        'missing',
        'Не видно заполнения мешка',
        'Для возврата с полным мешком нужен вход загрузки.',
      )
    if (kind === 'gather' && frame.returning && cargo != null && cargo >= 11.9999) return toBase()
    if (kind === 'marker' || kind === 'beacon') return toMarker()
    if (kind === 'escort' || kind === 'regroup') {
      if (!op) return missingOp()
      if (op.d == null)
        return move(
          op,
          'К оператору',
          'Для удержания дистанции нужен вход расстояния до оператора.',
          sky,
        )
      if (op.d > max || op.d < min) {
        const delta = op.d - (min + max) / 2
        return tip('move', 'Вернись в кольцо', 'Держи дистанцию ' + min + '–' + max + ' ед.', cyan, [
          times(op, delta),
        ])
      }
      if (kind === 'regroup') return tip('wait', 'Ты рядом с оператором', 'Оставайся в кольце.', cyan)
      const velocity = { x: read(129) * operatorSpeed, y: read(130) * operatorSpeed }
      if (!has(129) || !has(130) || length(velocity) < 1)
        return tip(
          'wait',
          'Держись в кольце',
          'Следи за дистанцией. Движение оператора пока не определено.',
        )
      return move(
        unit(velocity),
        'Держаться рядом с оператором',
        'Следуй за движением оператора в пределах ' + min + '–' + max + ' ед.',
        cyan,
      )
    }
    if (kind === 'deliver' && cargo == null && !(has(147) && +amount === 12))
      return tip(
        'missing',
        'Не видно заполнения мешка',
        'Подключи заполнение мешка или количество материала для решения о возврате.',
      )
    if (kind === 'deliver' && cargo != null && cargo + 1e-5 >= +amount) return toBase()
    if (cargo != null && cargo >= 11.9999)
      return frame.returning
        ? toBase()
        : tip('wait', 'Мешок полон', 'Освободи место перед сбором или перезапусти показ.', gold)
    if (local && !op) return missingOp()
    if (remote && !mark) return missingMark()
    const anchor = local ? op : remote ? mark : undefined
    const reach = local ? max : 110
    const inZone = (v: Vec) => {
      if (anchor?.d == null || v.d == null) return true
      return Math.hypot(v.x * v.d - anchor.x * anchor.d, v.y * v.d - anchor.y * anchor.d) <= reach + 1e-4
    }
    const cut = kind === 'cut' || kind.endsWith('Cut') || kind === 'vein'
    const material = slots(3),
      ore = slots(0)
    const piece = material.list.find(inZone),
      rock = ore.list.find(inZone)
    if (!cut && piece)
      return move(piece, 'Материал в обзоре', 'Подойди к обнаруженному материалу и подбери его.', gold)
    if (!cut && (read(109) || [43, 47, 51].some((i) => read(i) > 0)))
      return tip('touch', 'Контакт с материалом', 'Подбери материал.', gold)
    const mining = cut || ((kind === 'deliver' || kind === 'gather') && frame.mining)
    if (mining && (atSaw || rock) && kind !== 'vein' && !frame.saw)
      return tip('missing', 'Нет команды «Пила»', 'Проверь выход пилы в конструкторе.', gold)
    if (
      mining &&
      atSaw &&
      kind !== 'vein' &&
      (!anchor || rock || (anchor.d != null && anchor.d <= reach - radius - 12))
    ) {
      if (read(112)) return tip('wait', 'Пила перегрета', 'Отключи пилу и дождись охлаждения.', gold)
      return tip('saw', 'Руда в контакте', 'Включи пилу и сохраняй контакт до распила.', gold)
    }
    if (mining && rock) {
      approachingOre = true
      return move(
        rock,
        'Руда в обзоре',
        'Приблизься к обнаруженной жиле. Включай пилу при контакте.',
        gold,
        radius + 11,
      )
    }
    const slot = mining ? ore : material
    if (!slot.connected)
      return tip(
        'missing',
        slot.partial
          ? 'Виден тип, нет направления'
          : mining
            ? 'Нет обзора руды'
            : 'Нет обзора материала',
        'В одном слоте нужны тип и направление. Проверь фильтр и оба входа направления круга или угол купола.',
      )
    if (anchor && anchor.d != null && anchor.d > reach)
      return move(
        anchor,
        local ? 'К оператору' : 'К метке',
        'Вернись в район поиска по доступному сигналу.',
        sky,
        reach * 0.65,
        'search',
      )
    if ((mining ? ore : material).list.length)
      return tip('wait', 'Цель вне района', 'Держись в заданном районе и ищи другую цель.', sky)
    return search(mining, anchor)
  }
  let approachingOre = false
  const result = advice()
  // A solid return can be the mining target itself.
  if (result.points.length) {
    const dir = bearing(result.points[0])
    const obstacle = (i: number) => Math.max(read(97 + i), approachingOre ? 0 : read(139 + i))
    const rays = Array.from({ length: 8 }, (_, i) => ({
      a: angle + (i * Math.PI) / 4,
      d: (1 - obstacle(i)) * (kit?.lidar ?? 256),
      on: has(97 + i) || has(139 + i),
      hit: obstacle(i) > 0,
    }))
    const near = rays.find(
      (r) =>
        r.hit && Math.cos(r.a - dir) > 0.9 && r.d < radius + Math.min(96, length(result.points.at(-1)!)),
    )
    if (near || read(105) || (read(148) && !atSaw)) {
      const free = rays
        .filter((r) => r.on && r.d > radius + 48 && Math.cos(r.a - dir) < 0.9)
        .sort((a, b) => Math.cos(b.a - dir) - Math.cos(a.a - dir))[0]
      return tip(
        'avoid',
        'Препятствие',
        free ? 'Сместись в сторону свободного луча.' : 'Свободного направления пока не видно.',
        purple,
        free ? [polar(free.a, 48)] : [],
      )
    }
  }
  return result
}
