import { decisionExperiment, type DecisionFrame } from './decision'
import {
  hasMaterial,
  isBase,
  probeDecision,
  vector,
  fmt,
  distance,
  signed,
  materialWires,
  type Probe,
} from './probes'
import { evaluateGoal, ruleTitle, type Goal, type Metrics } from './goals'
import { geometry } from '../engine/geometry'
import { boostCooldown, boosting } from '../engine/boost'
import { commands } from '../brain/net'
import { appliedAction } from '../engine/physics'
import { channels, channelHas } from '../engine/design'
import type { DecisionTrace } from './telemetry'

export type Finding = {
  id: string
  title: string
  text: string
  severity: number
  level: 'snapshot' | 'history' | 'trial'
  evidence: string[]
  next: string
  probe?: Probe
}
export type Report = {
  title: string
  summary: string
  decision?: number
  tick?: number
  source?: string
  version?: number | string
  goal: Goal
  findings: Finding[]
}
const magnitude = (s: { fx: number; fy: number }) => Math.hypot(s.fx, s.fy)
const percent = (v: number) => Math.round(v * 100) + '%'
export function historyMetrics(trace: DecisionTrace) {
  const { dist } = geometry(trace.side)
  const unique = new Map(trace.history.map((s) => [s.tick, s]))
  const rows = [...unique.values()]
    .filter((s) => s.endTick > s.tick && s.tick <= (trace.current?.tick ?? Infinity))
    .sort((a, b) => a.tick - b.tick)
  const m: Metrics = { seconds: 0, picked: 0, delivered: 0, boosts: 0, events: [] }
  let path = 0,
    stalled = 0,
    weak = 0,
    blocked = 0,
    flips = 0,
    damage = 0,
    requests = 0,
    contacts = 0,
    healed = 0,
    gap = !!trace.gap
  for (const [i, s] of rows.entries()) {
    const dt = (s.endTick - s.tick) / 60,
      moved = dist(s, { x: s.endX, y: s.endY })
    m.seconds += dt
    path += moved
    const force = magnitude(s)
    if (force < 0.1) weak++
    if (moved < 3 * dt) {
      stalled += dt
      if (force > 0.4 && (s.wall || s.contact)) blocked += dt
    }
    const prev = rows[i - 1]
    if (prev) {
      if (prev.endTick !== s.tick || prev.decision + 1 !== s.decision) gap = true
      else if (
        force > 0.15 &&
        magnitude(prev) > 0.15 &&
        prev.fx * s.fx + prev.fy * s.fy < -0.7 * force * magnitude(prev)
      )
        flips++
    }
    if (s.wall || s.contact) contacts++
    if (s.boost >= 0.5) requests++
    damage += Math.max(0, s.hp - s.endHp)
    healed += s.healed
    m.alive = s.endHp > 0
    if (s.boostStarted) {
      m.boosts!++
      m.events!.push({ kind: 'boost', value: m.boosts!, time: m.seconds })
    }
    if (s.picked) {
      m.picked! += s.picked
      m.events!.push({ kind: 'pickup', value: m.picked!, time: m.seconds })
    }
    if (s.delivered) {
      m.delivered! += s.delivered
      m.firstDelivery ??= m.seconds
      m.firstLoad ??= s.delivered
      m.events!.push({ kind: 'delivery', value: m.delivered!, time: m.seconds })
    }
  }
  const last = rows.at(-1)
  const displacement = last ? dist(rows[0], { x: last.endX, y: last.endY }) : 0
  return {
    m,
    rows,
    path,
    displacement,
    stalled,
    weak,
    blocked,
    flips,
    damage,
    contacts,
    requests,
    healed,
    gap,
  }
}

export function diagnose(frame: DecisionFrame, title: string, goal: Goal, history: boolean): Report {
  const { net: b, decision, tick, source, version, telemetry: t, training } = frame.decisionCopy
  const d = decisionExperiment(frame).before
  const a = vector(b, d),
    s = t?.current
  const sees = (wire: number) => b.s.wires.includes(wire)
  const v = (wire: number) => (sees(wire) ? d.obs[wire] : undefined)
  const output = (key: string) => d.outputs[b.s.outputs.indexOf(key)]?.value
  const findings: Finding[] = []
  let level: Finding['level'] = 'snapshot'
  function add(
    id: string,
    severity: number,
    title: string,
    text: string,
    next: string,
    evidence: string[] = [],
    probe?: Probe,
  ) {
    findings.push({ id, title, text, severity, level, evidence, next, probe })
  }
  const free = t?.mode === 'frozen'
  const actual = appliedAction(b, commands(b, d.pass))
  const mismatch = s && free && s.action.some((n, i) => Math.abs(n - (actual[i] ?? 0)) > 1e-5)
  const differs = frame.commands.some((c, i) => Math.abs(d.outputs[i].value - c.value) > 1e-5)
  if (differs || mismatch || source === 'species' || !s || !free) {
    const reason =
      differs || mismatch
        ? 'Пересчёт расходится с записанным ответом. Проверь версию и память.'
        : source === 'species'
          ? 'Показан ответ сети вида на входах выбранного представителя. У юнита могут быть свои веса.'
          : t?.mode === 'manual'
            ? 'В этот момент команды задавал игрок.'
            : training || t?.mode === 'train' || t?.mode === 'random'
              ? 'Во время обучения или случайного движения применённая команда может отличаться от прогноза.'
              : 'Состояние физики для этого решения не записано.'
    add(
      'origin',
      differs || mismatch ? 99 : 41,
      'Разбираем прогноз сети',
      reason,
      'Выбери личную сеть в автономном режиме и дождись решения.',
      s ? ['Приложенная тяга · ' + fmt(magnitude(s))] : [],
    )
  }
  const motion = b.s.outputs.includes('fx') || b.s.outputs.includes('fy')
  const weak = motion && a.thrust < 0.1
  const measured = !!s && s.tick === tick
  const strength = measured ? magnitude(s) : a.thrust
  const forceLine = 'X ' + signed(a.x) + ' · Y ' + signed(a.y) + ' · длина ' + fmt(a.thrust)
  if (s?.samples) {
    const ages = channels.flatMap((key) => {
      const last = s.samples?.[key]
      if (last == null || last >= s.tick || !b.s.wires.some((i) => channelHas(key, i))) return []
      const name = {
        body: 'Тело',
        ring: 'Круг',
        dome: 'Сектор',
        memory: 'Память',
        point: 'Точка',
        field: 'Системы',
        touch: 'Касание',
        lidar: 'Лидар',
        marker: 'Метка',
        operator: 'Оператор',
      }[key]
      return [{ name, age: (s.tick - last) / 60 }]
    })
    if (ages.length)
      add(
        'scan-age',
        ages.some((x) => x.age >= 0.2) ? 55 : 21,
        'Сигналы разных тактов',
        'Некоторые входы сохранили предыдущее показание. За это время юнит мог сдвинуться.',
        'Сверь частоту сенсора с частотой решений.',
        ages.map((x) => x.name + ' · ' + fmt(x.age) + ' с до решения'),
      )
  }
  const saturated = frame.commands.flatMap((cmd, i) => {
    const out = d.outputs[i]
    return cmd.kind !== 'binary' && Math.abs(out.value) > 0.99
      ? [cmd.name + ' · сумма ' + signed(out.raw) + ' → ' + signed(out.value)]
      : []
  })
  if (saturated.length)
    add(
      'saturated',
      29,
      'Выход близок к пределу',
      'После преобразования большой суммы команда почти не меняется даже при заметном изменении входа.',
      'Сравни вклад связи и движение юнита при её отключении.',
      saturated,
    )
  let cancel = false
  const sums: string[] = []
  for (const [i, c] of frame.commands.entries()) {
    if (!['fx', 'fy'].includes(c.key)) continue
    const parts = [...c.weights.map((w, j) => w * d.pass.h[j]), c.bias]
    const plus = parts.reduce((sum, n) => sum + Math.max(0, n), 0)
    const minus = parts.reduce((sum, n) => sum + Math.min(0, n), 0)
    const raw = d.outputs[i].raw
    if (plus > 0.2 && minus < -0.2 && Math.abs(raw) < 0.1 * (plus - minus)) {
      cancel = true
      sums.push(
        c.name +
          ' · ' +
          signed(plus) +
          ' и ' +
          signed(minus) +
          ' дают ' +
          signed(raw) +
          ' с учётом смещения ' +
          signed(c.bias),
      )
      const lead = parts
        .slice(0, -1)
        .map((v, index) => ({ v, index }))
        .sort((x, y) => Math.abs(y.v) - Math.abs(x.v))[0]
      if (lead && Math.abs(lead.v) > 0.2) {
        const probe: Probe = { kind: 'link', layer: b.s.hidden.length, index: i, from: lead.index }
        const result = probeDecision(frame, probe)
        const other = i === b.s.outputs.indexOf('fx') ? result.after.x : result.after.y
        sums.push(
          'Самый большой вклад нейрона · №' +
            (lead.index + 1) +
            ' даёт ' +
            signed(lead.v) +
            '. Без этой связи ' +
            c.name +
            ' = ' +
            signed(other),
        )
        add(
          'link-' + c.key,
          45,
          'Вклад в команду «' + c.name + '»',
          'Без связи от нейрона №' +
            (lead.index + 1) +
            ' длина тяги меняется с ' +
            fmt(a.thrust) +
            ' до ' +
            fmt(result.after.thrust) +
            '.',
          'Проверь, поможет ли это в движении.',
          [sums.at(-1)!],
          probe,
        )
      }
    }
  }
  const boostBlock = a.boost != null && (s ? s.boost >= 0.5 : a.boost >= 0.5) && strength < 0.1
  if (weak || cancel || boostBlock) {
    const low = weak || boostBlock
    add(
      'thrust',
      low ? 90 : 37,
      low ? (cancel ? 'Вклады гасят тягу' : 'Слабая тяга') : 'Компенсация по одной оси',
      (cancel ? 'Положительные и отрицательные вклады почти совпали по величине. ' : '') +
        (boostBlock
          ? 'При тяге ' + fmt(strength) + ' новый рывок не начнётся. Нужно хотя бы 0,1.'
          : low
            ? 'Проверь, как долго это длится и движется ли юнит по инерции.'
            : 'Одна ось близка к нулю. Проверь направление второй.'),
      'Сравни вклад каждого нейрона и результат без него.',
      [
        forceLine,
        ...sums,
        ...(s ? ['Скорость в начале решения · ' + fmt(Math.hypot(s.vx, s.vy), 1) + ' ед/с'] : []),
      ],
    )
  }
  const material = hasMaterial(b) && materialWires.some((i) => !!v(i))
  const base = isBase(b) && [93, 94, 95, 96].some((i) => !!v(i))
  if (material || base) {
    const edits: Probe[] = [
      ...(material ? [{ kind: 'material' } as const] : []),
      ...(base ? [{ kind: 'base' } as const] : []),
      ...(material && base ? [{ kind: 'both' } as const] : []),
    ]
    const comparisons = edits.map((p) => probeDecision(frame, p))
    const [m, h] = comparisons
    const opposed =
      h &&
      distance(a, m.after) > 0.05 &&
      distance(a, h.after) > 0.05 &&
      (m.after.x - a.x) * (h.after.x - a.x) + (m.after.y - a.y) * (h.after.y - a.y) <
        -0.7 * distance(a, m.after) * distance(a, h.after)
    const largest = comparisons.reduce((best, q) =>
      distance(a, q.after) > distance(a, best.after) ? q : best,
    )
    const effect = distance(a, largest.after)
    const text = opposed
      ? 'Изменения тяги при отключении двух групп по отдельности направлены в разные стороны. Проверим, мешает ли это доставке.'
      : effect < 0.01
        ? 'В этом решении отключение доступных сигналов почти не меняет тягу.'
        : largest.label +
          ' длина тяги меняется с ' +
          fmt(a.thrust) +
          ' до ' +
          fmt(largest.after.thrust) +
          '. Разница векторов ' +
          fmt(effect) +
          '.'
    add(
      'signals',
      opposed ? 93 : effect > 0.15 ? 69 : 25,
      opposed
        ? 'Возможен конфликт материала и базы'
        : material && base
          ? 'Материал и база'
          : 'Влияние сигнала ' + (base ? 'базы' : 'материала'),
      text,
      'Проведи парные заезды с одной отключённой группой. Предметы останутся на карте.',
      [
        'Исходная тяга · ' + fmt(a.thrust),
        ...comparisons.map(
          (x) =>
            x.label +
            ' · ' +
            fmt(x.after.thrust) +
            ' (X ' +
            signed(x.after.x) +
            ', Y ' +
            signed(x.after.y) +
            ')',
        ),
      ],
      edits[opposed ? 0 : comparisons.indexOf(largest)],
    )
  }
  if (a.boost != null) {
    const ticks = s?.boostTicks
    const phase =
      ticks == null
        ? v(124) === 0
          ? 'При нуле датчика возможны и активный рывок, и перезарядка.'
          : v(124) === 1
            ? 'Датчик сообщает о готовности.'
            : 'Таймер неизвестен.'
        : boosting(ticks)
          ? 'Рывок уже идёт. Осталось ' + fmt((ticks - boostCooldown) / 60, 2) + ' с.'
          : ticks
            ? 'До готовности ' + fmt(ticks / 60, 2) + ' с.'
            : 'В начале решения модуль готов.'
    const launched = s?.boostStarted
    add(
      'boost',
      boostBlock ? 79 : a.boost >= 0.5 && ticks && !launched ? 54 : 24,
      launched ? 'Рывок начался' : 'Запрос ускорителя · ' + percent(a.boost),
      phase +
        ' ' +
        (s
          ? 'Команда ' + (s.boost >= 0.5 ? 'включена' : 'выключена') + '.'
          : 'Вероятность команды показана для выбранной сети.'),
      sees(124)
        ? 'Измени только вход готовности. Физический таймер останется прежним.'
        : 'Сравни заезды с разным временем до готовности.',
      [
        'Порог команды · 50% · минимальная тяга 0,1',
        ...(s
          ? [
              'Приложенная тяга · ' + fmt(strength),
              launched ? 'Запуск зарегистрирован' : 'Новый запуск пока не зафиксирован',
            ]
          : []),
      ],
      sees(124) ? { kind: 'boost', value: v(124) ? 0 : 1 } : undefined,
    )
  }

  const cargo = s ? s.material + s.spores : v(55) != null ? d.obs[55] * 12 : undefined
  if (motion && (sees(55) || sees(147) || sees(107))) {
    const other = s?.spores ?? Math.round((v(108) ?? 0) * 12)
    const space = Math.max(0, 12 - other)
    const target =
      goal.rules.find((r) => r.kind === 'return')?.target ?? Math.ceil(s?.material ?? cargo ?? 1)
    const levels = Array.from(new Set([0, 1, target - 1, target, target + 1, space - 1, space]))
      .filter((x) => x >= 0 && x <= space)
      .sort((a, b) => a - b)
    const samples = levels.map((n) => {
      const test = decisionExperiment(frame)
      if (sees(55)) test.values[55] = (n + other) / 12
      if (sees(147)) test.values[147] = Number(n + other >= 12)
      if (sees(107)) test.values[107] = n / 12
      const q = vector(b, test.calculate())
      return { n, q, impact: distance(a, q) }
    })
    const peak = samples.reduce((x, y) => (x.impact >= y.impact ? x : y))
    const toward = isBase(b) && sees(95) && sees(96) && Math.hypot(d.obs[95], d.obs[96]) > 0.5
    const home = (v: typeof a) => v.x * d.obs[95] + v.y * d.obs[96]
    const turns = samples.find(
      (z, i) => i > 0 && toward && home(z.q) > 0.1 && home(samples[i - 1].q) <= 0.1,
    )
    add(
      'load',
      turns || peak.impact > 0.5 ? 60 : 25,
      'Как влияет груз',
      turns
        ? 'При ' +
            fmt(turns.n, 2) +
            ' ◆ появляется заметная тяга к базе. В остальных входах ничего не меняли.'
        : 'Среди проверенных значений сильнее всего ответ отличается при ' +
            fmt(peak.n, 2) +
            ' ◆. Изменение вектора ' +
            fmt(peak.impact) +
            '.',
      'Поставь соседние значения груза в редакторе и сравни первую разгрузку.',
      samples.map(
        ({ n, q }) =>
          fmt(n, 2) +
          ' ◆ · X ' +
          signed(q.x) +
          ' · Y ' +
          signed(q.y) +
          (toward ? ' · к базе ' + signed(home(q)) : ''),
      ),
    )
  }
  if (cargo != null && cargo >= 12 - 1e-6 && material)
    add(
      'full',
      67,
      'Мешок заполнен',
      'В поле зрения есть материал, но места для него нет. Приближение само по себе не доказывает попытку подбора.',
      'Сверь контакт с материалом, действие подбора и путь до разгрузки.',
      [
        'Груз · ' + fmt(cargo, 2) + ' из 12',
        'Контакт · ' + (v(109) == null ? 'датчик не подключён' : v(109) ? 'да' : 'нет'),
      ],
      { kind: 'material' },
    )
  if (goal.rules.some((r) => r.kind === 'return') && !sees(55) && !sees(147) && !sees(107))
    add(
      'no-cargo',
      76,
      'Сеть не видит заполнение',
      'У сети нет прямого сигнала количества материала. Различать 7 и 8 ◆ ей придётся косвенно.',
      'Добавь вход заполнения мешка и повтори оба старта.',
    )
  if (goal.rules.some((r) => ['return', 'delivery'].includes(r.kind)) && !isBase(b))
    add(
      'no-base',
      64,
      'Нет прямого сигнала базы',
      'Сеть не получает координаты базы через «Точку».',
      'Проверь источник навигации и сравни маршрут с направлением к базе.',
    )
  if (s && (s.contact || s.wall) && strength > 0.3 && Math.hypot(s.vx, s.vy) < 3)
    add(
      'obstacle',
      83,
      'Тяга есть, движение ограничено',
      s.wall
        ? 'Зафиксировано касание стены.'
        : 'Есть контакт корпуса. По одному касанию причина остановки неизвестна.',
      'Сравни длительность контакта и простой рядом с препятствием.',
      [forceLine],
    )
  if (s && output('drill') != null && s.action[10] >= 0.5)
    add(
      'drill',
      s.drillLocked ? 69 : 36,
      s.drillLocked ? 'Пила заблокирована' : 'Работает команда пилы',
      s.drillLocked
        ? 'Установка перегрета.'
        : v(113) === 0
          ? 'В момент сканирования датчик не видел руду под пилой.'
          : 'При распиле малая скорость может быть полезна.',
      'Проверь контакт с жилой и изменение её формы.',
      ['Нагрев · ' + fmt(s.drillHeat, 1) + '%'],
    )
  if (s && output('fire') != null && s.action[3] >= 0.5)
    add(
      'fire',
      s.fired ? 21 : 63,
      s.fired ? 'Выстрел зарегистрирован' : 'Команда огня без выстрела',
      s.gunLocked
        ? 'Пушка перегрета.'
        : s.gunCooldown > 0
          ? 'До выстрела оставалось ' + fmt(s.gunCooldown, 2) + ' с.'
          : 'Проверь направление ствола и препятствия на линии огня.',
      'Сравни запрос с выстрелами в истории.',
      ['Нагрев · ' + fmt(s.gunHeat, 1) + '%'],
    )
  if (s && output('heal') != null && s.action[13] >= 0.5)
    add(
      'heal',
      s.material <= 0 ? 56 : 23,
      'Запрошено лечение',
      s.hp >= 100
        ? 'Здоровье уже полное.'
        : s.material <= 0
          ? 'В мешке нет материала для лечения.'
          : 'Лечение расходует материал из мешка.',
      'Сопоставь расход с доставленным грузом.',
      ['Здоровье · ' + fmt(s.hp, 1) + ' HP', 'Восстановлено · ' + fmt(s.healed, 2) + ' HP'],
    )
  if (v(117))
    add(
      'danger',
      62,
      'Сенсор заметил опасность',
      'В зоне датчика ожидается удар. Манёвр может быть уклонением.',
      'Сравни движение и полученный урон до и после удара.',
    )
  const slots = [63, 72, 81].filter((i) => !!v(i))
  if (slots.length > 1) {
    const impacts = slots.map((index) => probeDecision(frame, { kind: 'input', index, value: 0 }))
    add(
      'slots',
      50,
      'Несколько целей в обзоре',
      'Проверяем каждый обнаруженный объект отдельно, сохраняя остальные слоты.',
      'Сравни результаты без ближайшей и следующей цели.',
      impacts.map(
        (r, j) =>
          'Круг ' + (1 + (slots[j] - 63) / 9) + ' · изменение вектора ' + fmt(distance(a, r.after)),
      ),
    )
  }
  if (b.s.activations[0] === 'gru') {
    const r = probeDecision(frame, { kind: 'memory' })
    add(
      'memory',
      distance(a, r.after) > 0.15 ? 64 : 20,
      'Вклад памяти',
      'При сбросе предыстории вектор тяги меняется на ' + fmt(distance(a, r.after)) + '.',
      'Сравни одинаковые условия после разных маршрутов.',
      ['Без памяти · ' + fmt(r.after.thrust)],
      { kind: 'memory' },
    )
  }
  // Explore all hidden units on small policies. Cap interactive work for large networks.
  const tests: { id: string; probe: Probe; effect: number }[] = []
  const total = b.s.hidden.reduce((n, x) => n + x, 0)
  const budget = Math.min(
    96,
    Math.max(4, Math.floor(350000 / Object.values(b.p).reduce((n, x) => n + x.length, 0))),
  )
  const test = decisionExperiment(frame)
  for (let l = b.s.hidden.length - 1; l >= 0 && tests.length < budget; l--) {
    for (let i = 0; i < b.s.hidden[l] && tests.length < budget; i++) {
      const after = test.calculate([{ layer: l, index: i }])
      const effect = distance(a, vector(b, after))
      tests.push({
        id: 'Слой ' + (l + 1) + ' · №' + (i + 1),
        probe: { kind: 'neuron', layer: l, index: i },
        effect,
      })
    }
  }
  if (tests.length && motion) {
    tests.sort((x, y) => y.effect - x.effect)
    const top = tests[0]
    add(
      'neuron',
      top.effect > 0.15 ? 53 : 14,
      'Чувствительность к нейронам',
      top.id + ' · без него вектор тяги меняется на ' + fmt(top.effect) + '. Измерено на одном решении.',
      'Отключи нейрон в парном заезде и проверь доставку.',
      [
        'Проверено ' + tests.length + ' из ' + total,
        ...tests.slice(0, 5).map((q) => q.id + ' · Δ ' + fmt(q.effect)),
      ],
      top.probe,
    )
  }
  let summary = forceLine
  if (history) {
    level = 'history'
    if (!t?.history.length)
      add(
        'need-history',
        39,
        'Нужна запись движения',
        'Истории этого юнита пока нет.',
        'Выбери личную сеть, дай юниту проехать и открой новый снимок.',
      )
    else {
      const {
        m,
        rows,
        weak,
        stalled,
        blocked,
        path,
        displacement,
        flips,
        requests,
        damage,
        contacts,
        healed,
        gap,
      } = historyMetrics(t)
      const span = rows.length + ' решений · ' + fmt(m.seconds, 2) + ' с'
      summary += ' · ' + span
      if (gap)
        add(
          'gap',
          59,
          'Есть пропуски',
          'Учтены только доступные интервалы. Порядок событий за пропущенное время неизвестен.',
          'Повтори опыт с открытым монитором.',
        )
      add(
        'movement',
        stalled > 1 ? 77 : 34,
        'Путь за ' + fmt(m.seconds, 1) + ' с',
        'Пройдено ' +
          fmt(path, 1) +
          ' ед. На малой скорости — ' +
          fmt(stalled, 2) +
          ' с. Слабая тяга в ' +
          weak +
          ' из ' +
          rows.length +
          ' решений.',
        'Выбери отрезок перед остановкой и проверь контакт с препятствиями.',
        [
          span,
          'Смещение · ' + fmt(displacement, 1) + ' ед.',
          'Подобрано ' + fmt(m.picked!, 2) + ' ◆ · доставлено ' + fmt(m.delivered!, 2) + ' ◆',
          'Полученный урон по изменению HP · ' + fmt(damage, 1) + ' · лечение ' + fmt(healed, 1),
        ],
      )
      if (blocked > 0.35)
        add(
          'blocked',
          87,
          'Движение сдерживает контакт',
          'При тяге выше 0,4 юнит двигался медленнее 3 ед/с в контакте ' + fmt(blocked, 2) + ' с.',
          'Проверь тот же старт без препятствия или второго юнита.',
          ['Решений с контактом · ' + contacts],
        )
      if (flips >= 3 || (!gap && path > 100 && displacement < path * 0.15))
        add(
          'loops',
          61,
          'Возвраты и развороты',
          'Резких смен тяги · ' +
            flips +
            '. Смещение ' +
            fmt(displacement, 1) +
            ' ед. при пути ' +
            fmt(path, 1) +
            ' ед.',
          'Сверь развороты с разгрузками. Замкнутый маршрут может быть полезен.',
        )
      if (requests)
        add(
          'boost-history',
          !m.boosts && requests >= 3 ? 66 : 31,
          'Ускоритель в движении',
          'Запрос в ' +
            requests +
            ' решениях. Фактических запусков · ' +
            m.boosts +
            '. Удержание команды во время рывка учитывается отдельно от запуска.',
          'Сравни с продолжительностью перезарядки.',
          [
            span,
            'Запросов при тяге ниже 0,1 · ' +
              rows.filter((z) => z.boost >= 0.5 && magnitude(z) < 0.1).length,
          ],
        )
      const failures = rows.filter((z) => z.pickup === true && z.material + z.spores >= 12 - 1e-6)
      if (failures.length)
        add(
          'full-contacts',
          72,
          'Подбор при полном мешке',
          'Положительных решений при касании · ' +
            failures.length +
            '. Проверь, освободилось ли место после лечения или разгрузки.',
          'Сравни с курсом на базу и настройкой штрафа за полный мешок.',
        )
      const result = evaluateGoal(goal, m)
      if (goal.rules.length) {
        const outcome = gap || !m.seconds ? null : result.success
        add(
          'goals',
          outcome === false ? 98 : 57,
          outcome == null
            ? 'Цель за видимый отрезок'
            : outcome
              ? 'Условия выполнены на отрезке'
              : 'Есть отклонение от цели',
          'Начало отсчёта — первое записанное решение. Полный рейс может выходить за границы истории.',
          'Проверь цель в отдельном заезде с известным стартом.',
          goal.rules.map(
            (r, i) =>
              (r.required ? 'Обязательно' : 'Желательно') +
              ' · ' +
              ruleTitle(r) +
              ' · ' +
              (gap || !m.seconds || result.results[i] == null
                ? 'нет данных'
                : result.results[i]
                  ? 'да'
                  : 'нет'),
          ),
        )
      }
    }
  }
  if (!findings.length)
    add(
      'neutral',
      0,
      'Явный конфликт не обнаружен',
      'Для уверенного вывода проверь действия на отрезке.',
      'Перейди к истории.',
    )
  return {
    title,
    source,
    version,
    decision,
    tick,
    goal,
    summary,
    findings: findings.sort((a, b) => b.severity - a.severity),
  }
}
