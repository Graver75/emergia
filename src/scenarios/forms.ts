import { goalNames, hasTarget, rule, ruleTitle, type GoalKind, type Goal } from '../analysis/goals'
import { boostCooldown, boostDuration } from '../engine/boost'
import { north } from '../engine/state'
import { symmetryHint, symmetry } from '../training/symmetry'
import { worlds } from '../beta/worlds'
import { type Scene } from './scene'
import { type library } from './library'
import { labels } from './board'
import { type TrialReport, type Result } from './trials'
export function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
export function button(text: string, doIt: () => void, cls = '') {
  const b = node('button', text, cls)
  b.type = 'button'
  b.onclick = doIt
  return b
}
export const fmt = (n: number) => Number(n.toFixed(2)).toLocaleString('ru')
export function field(title: string, control: HTMLElement) {
  const el = node('label', title)
  el.append(control)
  return el
}
export function choice<T extends string>(
  title: string,
  items: [T, string][],
  selected: T,
  on: (v: T) => void,
) {
  const box = node('select')
  for (const [k, v] of items) box.add(new Option(v, k, false, k === selected))
  box.onchange = () => on(box.value as T)
  return field(title, box)
}
export function numberField(
  title: string,
  v: number,
  min: number,
  max: number,
  on: (v: number) => void,
  step = 1,
) {
  const box = node('input')
  box.type = 'number'
  box.value = String(Number(v.toFixed(4)))
  box.min = String(min)
  box.max = String(max)
  box.step = String(step)
  box.onchange = () => {
    if (!box.value || !Number.isFinite(box.valueAsNumber)) {
      box.value = String(v)
      return
    }
    const value = Math.min(
      max,
      Math.max(min, step === 1 ? Math.round(box.valueAsNumber) : box.valueAsNumber),
    )
    box.value = String(value)
    on(value)
  }
  return field(title, box)
}
export function checkbox(title: string, v: boolean, on: (v: boolean) => void) {
  const box = node('input')
  box.type = 'checkbox'
  box.checked = v
  box.onchange = () => on(box.checked)
  const l = field(title, box)
  l.className = 'scene-check'
  return l
}
type Book = Awaited<ReturnType<typeof library>>
export function properties(
  host: HTMLElement,
  s: Scene,
  index: number,
  lib: Book,
  update: (fn: () => void) => void,
  change: (i: number, v: string) => void,
  remove: () => void,
) {
  const p = s.layout[index]
  host.replaceChildren()
  if (!p) return
  const i = s.layout.slice(0, index).filter((a) => a.kind === 'spawn').length
  const grid = node('div', '', 'scene-grid')
  const heading = node(
    'h3',
    labels[p.kind] + (p.kind === 'spawn' ? ' №' + (i + 1) + (i ? ' · своя сеть' : ' · обучение') : ''),
  )
  if (p.kind !== 'spawn' || i !== 0) heading.append(button('Убрать', remove, 'scene-danger'))
  host.append(heading)
  if (p.kind === 'spawn') {
    const a = s.actors[i],
      active = lib.sources.find((o) => o.version === a.version)
    const families = Array.from(new Set(lib.sources.map((v) => v.family)))
    const family = active?.family ?? 'Недоступно'
    if (!active) families.unshift(family)
    const candidates = lib.sources.filter((x) => x.family === family)
    const selects = node('div', '', 'scene-grid')
    selects.append(
      choice(
        'Вид',
        families.map((f) => [f, f]),
        family,
        (f) => {
          const chosen = lib.sources.filter((n) => n.family === f).at(-1)
          if (chosen) change(i, chosen.version)
        },
      ),
      choice(
        'Версия',
        candidates.map((x) => [x.version, x.title]),
        a.version,
        (v) => change(i, v),
      ),
    )
    host.append(selects)
  }
  host.append(grid)
  grid.append(
    numberField('X', p.x, -720, 720, (v) => update(() => (p.x = v))),
    numberField('Y', p.y, -720, 720, (v) => update(() => (p.y = v))),
  )
  if (p.kind === 'spawn') {
    const a = s.actors[i],
      m = a.initial,
      spec = lib.models[a.version]?.spec
    if (!spec) {
      host.append(node('p', 'Версия недоступна. Выбери другую.'))
      return
    }
    const has = (output: string) => spec.outputs.includes(output)
    const cargo = m.material ?? 0,
      spores = m.spores ?? 0
    grid.append(
      numberField('Материал ◆', cargo, 0, 12, (v) => update(() => (m.material = v)), 0.1),
      numberField('Образцы', spores, 0, 12, (v) => update(() => (m.spores = v))),
      numberField('Здоровье', m.hp ?? 100, 0.01, 100, (v) => update(() => (m.hp = v)), 0.1),
    )
    if (has('turn'))
      grid.append(
        numberField(
          'Угол, °',
          (((m.angle ?? north) * 180) / Math.PI + 360) % 360,
          0,
          360,
          (v) => update(() => (m.angle = (v * Math.PI) / 180)),
          0.1,
        ),
      )
    grid.append(
      numberField('Скорость X', m.vx ?? 0, -5000, 5000, (v) => update(() => (m.vx = v)), 0.1),
      numberField('Скорость Y', m.vy ?? 0, -5000, 5000, (v) => update(() => (m.vy = v)), 0.1),
    )
    const bag = node('div', '', 'scene-bag'),
      fill = node('i')
    fill.style.width = Math.min(100, ((cargo + spores) * 100) / 12) + '%'
    bag.append(fill)
    host.append(node('p', 'Мешок · ' + fmt(cargo + spores) + ' / 12 ◆'), bag)
    if (has('boost')) {
      const ticks = m.boostTicks ?? 0,
        active = ticks > boostCooldown
      host.append(node('h4', 'Ускоритель · ' + (active ? 'рывок' : ticks ? 'охлаждение' : 'готов')))
      const g = node('div', '', 'scene-grid')
      g.append(
        numberField(
          'До готовности, с',
          ticks / 60,
          0,
          (boostCooldown + boostDuration) / 60,
          (v) => update(() => (m.boostTicks = Math.round(v * 60))),
          0.1,
        ),
        numberField(
          'Остаток рывка, с',
          Math.max(0, ticks - boostCooldown) / 60,
          0,
          boostDuration / 60,
          (v) => update(() => (m.boostTicks = boostCooldown + Math.round(v * 60))),
          0.1,
        ),
      )
      host.append(g)
    }
    for (const gun of [false, true]) {
      if (!has(gun ? 'fire' : 'drill')) continue
      const heat = gun ? 'gunHeat' : 'drillHeat',
        locked = gun ? 'gunLocked' : 'drillLocked'
      host.append(node('h4', gun ? 'Курсовая пушка' : 'Пила'))
      const g = node('div', '', 'scene-grid')
      g.append(
        numberField('Нагрев, %', m[heat] ?? 0, 0, 100, (v) =>
          update(() => {
            m[heat] = v
            if (v === 100) m[locked] = true
            if (v <= (gun ? 40 : 35)) m[locked] = false
          }),
        ),
        checkbox('Блокировка', !!m[locked], (v) => update(() => (m[locked] = v))),
      )
      if (gun)
        g.append(
          numberField(
            'Зарядка, с',
            m.gunCooldown ?? 0,
            0,
            1.5,
            (v) => update(() => (m.gunCooldown = v)),
            0.1,
          ),
        )
      host.append(g)
    }
    if (spec.activations[0] === 'gru') {
      host.append(
        node(
          'p',
          a.prior
            ? 'Память до решения. Для сохранения контекста повороты и отражения выключены.'
            : 'Пустая память GRU. Предыдущий маршрут не восстановлен.',
        ),
      )
      if (a.prior) host.append(button('Сбросить память', () => update(() => delete a.prior)))
    }
    const hints = symmetryHint(symmetry(spec), true, true)
    if (!i && hints) host.append(node('p', hints))
  } else if (
    p.kind === 'wall' ||
    p.kind === 'ore' ||
    p.kind === 'material' ||
    p.kind === 'ice' ||
    p.kind === 'sand' ||
    p.kind === 'moss'
  ) {
    const row = ['wall', 'ore', 'material'].includes(p.kind)
    grid.append(
      numberField(row ? 'Длина ряда' : 'Радиус × 32', p.size ?? 1, 1, 12, (v) =>
        update(() => (p.size = v)),
      ),
    )
    if (row) grid.append(checkbox('Вертикально', !!p.vertical, (v) => update(() => (p.vertical = v))))
  }
}
export function goalForm(host: HTMLElement, s: Scene, update: (fn: () => void) => void) {
  host.replaceChildren()
  const grid = node('div', '', 'scene-grid')
  grid.append(
    choice(
      'Мир',
      worlds.map((w) => [w.id, w.title]),
      s.worldId,
      (v) => update(() => (s.worldId = v)),
    ),
    numberField('Заезд, с', s.duration, 1, 60, (v) => update(() => (s.duration = v))),
  )
  host.append(grid)
  if (s.goal.rules.length > 1)
    host.append(
      choice(
        'Выполнить',
        [
          ['all', 'Все обязательные'],
          ['any', 'Любое обязательное'],
        ],
        s.goal.mode,
        (v) => update(() => (s.goal.mode = v)),
      ),
    )
  for (const [i, r] of s.goal.rules.entries()) {
    const g = node('div', '', 'scene-grid')
    const row = node('h4', goalNames[r.kind])
    row.append(button('×', () => update(() => s.goal.rules.splice(i, 1))))
    if (hasTarget(r.kind))
      g.append(
        numberField(
          'Порог',
          r.target,
          0.01,
          r.kind === 'return' ? 12 : 1000,
          (v) => update(() => (r.target = v)),
          0.1,
        ),
      )
    g.append(
      numberField('Срок, с · 0 без лимита', r.seconds, 0, 60, (v) =>
        update(() => {
          r.seconds = v
          s.duration = Math.max(v, s.duration)
        }),
      ),
    )
    host.append(
      row,
      g,
      checkbox('Обязательно', r.required, (v) => update(() => (r.required = v))),
    )
  }
  if (s.goal.rules.length < 8)
    host.append(
      choice(
        'Добавить цель',
        [['', 'Выбери условие'], ...(Object.entries(goalNames) as [string, string][])],
        '',
        (v) => {
          if (v) update(() => s.goal.rules.push(rule(v as GoalKind, v === 'return' ? 8 : 1)))
        },
      ),
    )
  if (!s.goal.rules.some((r) => r.required))
    host.append(node('p', 'Соберём измерения. Для оценки успеха отметь обязательное условие.'))
}
export const outcome = (v: boolean | null) =>
  v == null ? 'Без оценки' : v ? 'Выполнено' : 'Не выполнено'
export function reportPanel(host: HTMLElement, r: TrialReport, goal: Goal, trained: boolean) {
  host.replaceChildren()
  let table = node('div', '', 'scene-table')
  const row = (label: string, a: string, b: string, score = 0) => {
    const tone = trained && a !== b && score ? (score > 0 ? 'gain' : 'loss') : ''
    table.append(node('span', label), node('span', a), node('span', b, tone))
  }
  const num = (n: number | undefined) => (n == null ? '—' : fmt(n))
  const checks = r.checks
  const sum = (l: Result[], fn: (v: Result) => number) => l.reduce((s, v) => s + fn(v), 0)
  const rates = (l: Result[]) => (60 * sum(l, (v) => v.delivered ?? 0)) / sum(l, (v) => v.seconds)
  const successes = (l: Result[]) => {
    const valid = l.filter((v) => v.success != null)
    return valid.length ? valid.filter((v) => v.success).length + ' / ' + valid.length : '—'
  }
  const both = (text: string, cb: (l: Result[]) => number | string, sign = 0) => {
    const a = cb(checks.map((p) => p.before)),
      b = cb(checks.map((p) => p.after))
    const fmtVal = (v: number | string) => (typeof v === 'string' ? v : num(v))
    row(
      text,
      trained ? fmtVal(a) : '',
      fmtVal(b),
      typeof a === 'number' && typeof b === 'number' ? sign * (b - a) : 0,
    )
  }
  const single = (text: string, cb: (v: Result) => number | undefined, sign = 0) => {
    const a = cb(r.original.before),
      b = cb(r.original.after)
    row(text, trained ? num(a) : '', num(b), a != null && b != null ? sign * (b - a) : 0)
  }
  host.append(node('h3', trained ? 'Проверка копии' : 'Проверка сети'))
  if (trained && checks.length) {
    host.append(
      node(
        'p',
        goal.rules.length ? 'На новых стартах · по условиям' : 'На новых стартах · по объёму доставки',
      ),
    )
    const results = node('div', '', 'scene-results')
    results.append(
      node('strong', 'Лучше ' + r.wins, 'gain'),
      node('span', 'Так же ' + (checks.length - r.wins - r.losses - r.unrated)),
      node('strong', 'Хуже ' + r.losses, 'loss'),
    )
    host.append(results)
    if (r.unrated) host.append(node('p', 'Без оценки · ' + r.unrated))
  }
  row('Учебный старт', trained ? 'Было' : '', trained ? 'Стало' : 'Итог')
  if (goal.rules.some((rule) => rule.required))
    row('Цель', trained ? outcome(r.original.before.success) : '', outcome(r.original.after.success))
  single('Стартовый груз', (v) => v.load)
  single('Подобрано', (v) => v.picked)
  single('Доставлено', (v) => v.delivered, 1)
  single('Первая сдача, с', (v) => v.firstDelivery, -1)
  single('Простой, с', (v) => v.idle, -1)
  single('Рывки', (v) => v.boosts)
  single('Здоровье', (v) => v.hp, 1)
  if (r.oldSkill)
    row(
      'Из пустого мешка, ◆',
      trained ? num(r.oldSkill.before.delivered) : '',
      num(r.oldSkill.after.delivered),
    )
  host.append(table)
  const rated = goal.rules.some((rule) => rule.required)
  if (r.training.length)
    host.append(
      node(
        'p',
        'Тренировочные варианты · ' + (rated ? 'успешно ' + successes(r.training) : r.training.length),
      ),
    )
  if (r.accepted)
    host.append(
      node(
        'p',
        'Маршрут выполнил цель на дополнительных стартах · ' +
          r.accepted +
          '. Эти примеры вошли в обучение.',
      ),
    )
  host.append(node('h4', 'Новые старты · ' + checks.length + ' из ' + r.requested))
  if (checks.length) {
    table = node('div', '', 'scene-table')
    if (rated) both('Успехи', successes)
    both('Доставка, ◆/мин', rates, 1)
    both('Гибель', (l) => l.filter((x) => !x.alive).length, -1)
    both('Без разгрузки', (l) => l.filter((x) => !x.firstDelivery).length, -1)
    both('Простой, с/заезд', (l) => sum(l, (v) => v.idle) / l.length, -1)
    for (const [i, rule] of goal.rules.entries())
      both(ruleTitle(rule), (l) => successes(l.map((v) => ({ ...v, success: v.results[i] }))))
    host.append(table)
    if (trained) {
      if (r.oldSkill && (r.oldSkill.after.delivered ?? 0) + 1e-6 < (r.oldSkill.before.delivered ?? 0))
        host.append(
          node('p', 'С пустым мешком на старте копия доставила меньше. Проверь прежний навык.', 'warn'),
        )
      else if (r.risk)
        host.append(node('p', 'Устойчивого улучшения пока нет. Проверь ещё несколько стартов.', 'warn'))
    }
  }
  if (r.skipped)
    host.append(
      node('p', 'Пропущено ' + r.skipped + ' стартов. Не хватило разных допустимых расстановок.'),
    )
  if (r.correction && r.difficulty)
    host.append(
      node(
        'p',
        'Условие «' +
          ruleTitle(goal.rules[r.difficulty.rule]) +
          '» не выполнено в ' +
          r.difficulty.count +
          ' из ' +
          r.training.length +
          ' тренировочных заездов. Покажи решение на одном из этих стартов.',
      ),
    )
}
