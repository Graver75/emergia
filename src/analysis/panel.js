import {inputColumn,layout} from '../brain/routes'
import { catalogBase } from '../brain/net'
import { field } from '../episodes/field'
import { signalLink } from '../ui/signalLinks'
import { targets } from './experiments'
import { explainCommand } from './influence'
import {
  evaluate,
  unitName,
  scoreSummary,
  goals,
  modes,
  researchNames,
  ENGINE,
  hasMarker,
} from './results'
import {
  allowed,
  prepare,
  run,
  pause,
  cancel,
  compare,
  history,
  reopen,
  resolveSource,
  upload,
} from './controller'
import './panel.css'

const fmt = (n, d = 2) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: d })
const signed = (n) => (n > 0 ? '+' : '') + fmt(n, 4)
const make = (tag, text = '', cls = '') => {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
const node = (t, c) => make('div', t, c)
const small = (t) => make('small', t)
const strong = (t) => make('strong', t)
const line = (...children) => {
  const a = node('', 'na-line')
  a.append(...children)
  return a
}
function button(label, fn, cls = '') {
  const e = make('button', label, cls)
  e.type = 'button'
  e.onclick = fn
  return e
}
function picker(label, choices, value, fn) {
  const select = make('select')
  select.setAttribute('aria-label', label)
  for (const [key, name, off] of choices) {
    const o = new Option(name, key)
    o.disabled = !!off
    select.add(o)
  }
  select.value = value
  select.onchange = () => fn(select.value)
  return select
}
const title = (t) => make('h3', t)
const stat = (key, v) => {
  const item = line(small(key), strong(v))
  item.classList.add('na-stat')
  return item
}
const labels = {
  confirmed: 'Подтверждено на испытаниях',
  hypothesis: 'Гипотеза',
  unknown: 'Мало данных',
  neutral: 'Нет устойчивой разницы',
}
const matrixNames = {
  'hidden.keep': 'Сохранение',
  'hidden.reset': 'Сброс',
  'hidden.memory': 'Память',
  policy_binary: 'Переключатель',
  policy_mean: 'Команда',
}
function linkName(t, spec) {
  const head = matrixNames[t.matrix] || 'Слой ' + (t.layer + 1)
  const input = inputColumn(spec,t.layer,t.from)
  const origin =
    t.matrix === 'hidden.memory'
      ? 'Память ' + (t.from + 1)
      : input != null
        ? catalogBase.wires[spec.wires[input]].label
        : t.layer ? 'Слой ' + t.layer + ' №' + (t.from + 1) : 'Память ' + (t.from - layout(spec).taps[0].length + 1)
  const target = t.matrix.startsWith('policy')
    ? spec.outputs.filter((x) => ['fx', 'fy', 'turn'].includes(x) === (t.matrix === 'policy_mean'))[
        t.index
      ]
    : null
  const cmd = {
    fx: 'Тяга X',
    fy: 'Тяга Y',
    turn: 'Поворот',
    boost: 'Ускоритель',
    fire: 'Огонь',
    bolt: 'Снаряд',
    divide: 'Деление',
  }
  return origin + ' → ' + (cmd[target] || head + ' №' + (t.index + 1))
}
function label(key, ts, spec) {
  if (key.startsWith('l')) return linkName(ts.links[Number(key.slice(1))], spec)
  if (key.startsWith('p'))
    return key
      .slice(1)
      .split('-')
      .map((t) => unitName('n' + t))
      .join(' + ')
  return unitName(key)
}
function describe(s, i) {
  if (s.episode) return 'Эпизод · ' + fmt((s.end - s.start + 1) / 60, 1) + ' с'
  return (
    (s.id.startsWith('verify-') ? 'Новый старт ' : 'Старт ') + (s.seed >= 20 ? s.seed - 19 : s.seed + 1)
  )
}
const vector = (a) => a.slice(0, 2).map(signed).join(' / ')
const measureNames = {
  home: 'Доставка, ед. груза',
  collect: 'Собрано, ед. груза',
  escape: 'Дальность',
  marker: 'Приближение к метке',
  detour: 'Приближение к цели',
}
function readings(eff) {
  const box = make('details')
  box.append(make('summary', 'Условия и направление тяги'))
  box.append(small('Изменение после отключения. Плюс означает усиление тяги в указанном направлении.'))
  for (const [i, t] of ['К своей базе', 'К материалу', 'Поворот', 'К метке'].entries()) {
    const start = 16 + 3 * i
    const [n, pos, neg] = eff.slice(start, start + 3)
    if (n)
      box.append(
        stat(t, signed(eff[9 + i])),
        small('Усиление в ' + pos + ' реш. · ослабление в ' + neg + ' из ' + n),
      )
  }
  if (eff[14]) box.append(stat('Переключений команд', String(eff[14])))
  if (eff[15]) box.append(stat('Исходные команды не совпали', String(eff[15])))
  box.append(small('Среднее изменение команды в разных условиях. В скобках указано число решений.'))
  for (const [i, t] of [
    'Мешок пуст',
    'Есть груз',
    'Полный мешок',
    'Путь свободен от контакта',
    'Контакт',
    'Виден материал',
    'Есть направление домой',
    'Есть направление к метке',
  ].entries()) {
    const n = eff[28 + i * 2]
    if (n) box.append(stat(t + ' (' + n + ')', fmt(eff[29 + i * 2], 4)))
  }
  return box
}
function detailsForSkill(s) {
  const more = make('details')
  more.append(make('summary', 'Как менялся результат'), small('Исходная сеть → с отключением'))
  const rows = s.examples.filter((x) => x.base[2] && x.row[2] && x.row[3] >= 0 && x.base[3] >= 0)
  const average = (k, i) => {
    let values = rows.map((x) => x[k][i]).filter((n) => Number.isFinite(n) && (i !== 12 || n >= 0))
    return values.length ? fmt(values.reduce((a, b) => a + b) / values.length) : '—'
  }
  const score = scoreSummary(rows)
  if (score) {
    more.append(stat('Вклад · ' + measureNames[s.goal], signed(score.median)))
    if (score.interval)
      more.append(
        small(
          'Медиана на 10 новых стартах. Интервал от ' +
            signed(score.interval[0]) +
            ' до ' +
            signed(score.interval[1]) +
            '.',
        ),
      )
    else more.append(small('Медиана парных разниц на доступных стартах. Плюс в пользу исходной сети.'))
  }
  const columns = [
    [5, 'Доставлено, ед. груза'],
    [6, 'Собрано, ед. груза'],
    [7, 'Простой, с'],
    [9, 'Контакты'],
    [12, 'До успеха, с'],
    [16, 'Здоровье, HP'],
  ]
  if (rows.some((x) => x.base[15] > 1))
    columns.push([10, 'Выжило в группе'], [11, 'Доставка группы, ◆'], [17, 'Сбор группы, ◆'])
  for (const [i, t] of columns) more.append(stat(t, average('base', i) + ' → ' + average('row', i)))
  if (s.hold) more.append(small('Новых стартов · ' + s.hold + '. По ним рассчитываем уверенность.'))
  if (s.source === 'episodes') more.append(small('Вывод относится только к сохранённым ситуациям.'))
  return more
}
function keySkills(table, key, filter) {
  return Array.from(table.get(key)?.values() || []).filter((s) => !filter || s.source === filter)
}
function verdict(skill) {
  if (!skill || !skill.count) return 'Нет данных'
  if (!skill.delta) return 'Нет устойчивой разницы'
  return skill.delta > 0 ? 'Помогает' : 'Мешает'
}
function datum(key, table, filter, goal, effects) {
  const skills = keySkills(table, key, filter)
  const current = skills.filter((s) => s.goal === goal && s.count)
  const win = current.some((s) => s.delta > 0),
    loss = current.some((s) => s.delta < 0)
  if (win && loss) return 'both'
  if (win) return 'helps'
  if (loss) return 'hurts'
  if (current.length) return 'equal'
  const effect = effects.get(key)
  return !filter && effect?.[1] ? (effect[3] ? 'signal' : 'equal') : 'none'
}
function ports(direction, list, choose) {
  const side = node('', 'na-ports')
  side.append(small(direction))
  for (const [index, t, name] of list) {
    const b = button(name, () => choose('l' + index), 'na-port')
    b.dataset.link = index
    b.append(strong(signed(t.weight)))
    side.append(b)
  }
  return side
}
function drawLinks(layers, ts, key) {
  if (!layers.isConnected) return
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  const rect = layers.getBoundingClientRect()
  const anchor = layers.querySelector('[data-unit="' + key + '"]')
  if (!anchor) return
  const loc = (e) => {
    const r = e.getBoundingClientRect()
    return [
      r.left - rect.left + r.width / 2 + layers.scrollLeft,
      r.top - rect.top + r.height / 2 + layers.scrollTop,
    ]
  }
  const [x, y] = loc(anchor)
  for (const end of layers.querySelectorAll('[data-link]')) {
    const [a, b] = loc(end),
      m = (a + x) / 2,
      t = ts.links[+end.dataset.link]
    const path = document.createElementNS(ns, 'path')
    path.setAttribute(
      'd',
      'M' + a + ' ' + b + ' C' + m + ' ' + b + ' ' + m + ' ' + y + ' ' + x + ' ' + y,
    )
    const style = signalLink(t.weight)
    path.setAttribute('stroke', style.color)
    path.setAttribute('stroke-opacity', String(style.opacity))
    path.setAttribute('stroke-width', String(style.width))
    svg.append(path)
  }
  svg.setAttribute('width', layers.scrollWidth)
  svg.setAttribute('height', layers.scrollHeight)
  layers.prepend(svg)
}
function graph(ts, spec, state, choose) {
  const wrap = node('', 'na-map')
  const layers = node('', 'na-layers')
  const meta = state.job.report
  const selected = state.key.startsWith('n') ? state.key : state.unit || 'n0.0'
  const [layer, index] = selected.slice(1).split('.').map(Number)
  const connected = ts.links
    .map((t, i) => [i, t])
    .sort((a, b) => Math.abs(b[1].weight) - Math.abs(a[1].weight))
  const left = connected.filter(([, t]) => t.layer === layer && t.index === index).slice(0, 4)
  const right = connected.filter(([, t]) => t.layer === layer + 1 && t.from === index).slice(0, 4)
  const names = (list, i) => list.map(([id, t]) => [id, t, linkName(t, spec).split(' → ')[i]])
  layers.append(ports('Входящие', names(left, 0), choose))
  const max = Math.max(0.00001, ...meta.effects.slice(0, ts.neurons.length).map((x) => x[3]))
  for (const [l, count] of spec.hidden.entries()) {
    const col = node('', 'na-col')
    col.append(small('Слой ' + (l + 1) + ' · ' + spec.activations[l]))
    const stack = node('', 'na-stack')
    for (let j = 0; j < count; j++) {
      const key = 'n' + l + '.' + j,
        value = state.effects.get(key)
      const mark = datum(key, state.table, state.filter, state.skill, state.effects)
      const b = button(String(j + 1), () => choose(key), 'na-unit ' + mark)
      b.dataset.unit = key
      b.setAttribute('aria-label', unitName(key))
      b.setAttribute('aria-pressed', String(selected === key))
      b.style.setProperty('--mag', String(((value?.[3] || 0) / max) * 100) + '%')
      const token = { helps: '＋', hurts: '−', both: '±', equal: '=', signal: '•', none: '' }[mark]
      if (meta.mode !== 'express') b.append(make('i', token))
      stack.append(b)
    }
    col.append(stack)
    layers.append(col)
  }
  layers.append(ports('Исходящие', names(right, 1), choose))
  wrap.append(
    layers,
    small('С каждой стороны показано до четырёх самых сильных связей. Чем толще и ярче линия, тем больше вес по модулю. Нажми на связь для разбора.'),
  )
  requestAnimationFrame(() => drawLinks(layers, ts, selected))
  if (meta.mode === 'express') return wrap
  const legend = line()
  for (const [k, t] of [
    ['helps', '+ Помогает'],
    ['hurts', '− Мешает'],
    ['both', '± Зависит от условий'],
    ['equal', '= Без перевеса'],
    ['signal', '• Меняет команды'],
  ])
    legend.append(make('span', t, k))
  wrap.append(legend)
  return wrap
}
function compareFields(parent, job, key, s, back) {
  const abort = new AbortController()
  const top = line(
    button('← К результатам', back),
    strong(goals[job.scenarios[s].goal] + ' · ' + describe(job.scenarios[s])),
  )
  const body = node('Восстанавливаем обе траектории…', 'na-pair')
  const controls = node('', 'na-line')
  parent.replaceChildren(top, body, controls)
  let raf, observer
  compare(job, key, s, abort.signal)
    .then((pair) => {
      if (abort.signal.aborted) return
      body.replaceChildren()
      const canvases = pair.map((v, i) => {
        if (!v.frames?.length) throw Error('Нет кадров для выбранного интервала.')
        const box = node('', 'na-field'),
          canvas = make('canvas'),
          readout = small('')
        box.append(
          line(
            strong(i ? 'С отключением' : 'Исходная сеть'),
            small(v.ok ? 'Цель достигнута' : 'Цель не достигнута'),
          ),
          canvas,
          readout,
        )
        body.append(box)
        return { canvas, readout, path: v.frames.map((f) => [f.x, f.y]) }
      })
      const slider = make('input'),
        out = make('output')
      const first = Math.min(...pair.map((r) => r.frames[0].k)),
        last = Math.max(...pair.map((r) => r.frames.at(-1).k))
      slider.type = 'range'
      slider.min = first
      slider.max = last
      slider.value = last
      slider.setAttribute('aria-label', 'Общая перемотка')
      function paint() {
        const k = slider.valueAsNumber
        out.textContent = fmt((k - first) / 60, 1) + ' / ' + fmt((last - first) / 60, 1) + ' с'
        const frames = pair.map(
          ({ frames }) =>
            frames[
              Math.max(
                0,
                frames.findLastIndex((f) => f.k <= k),
              )
            ],
        )
        const separate = Math.hypot(frames[0].x - frames[1].x, frames[0].y - frames[1].y) > 260
        pair.forEach((v, i) => {
          const f = frames[i],
            { canvas, readout, path } = canvases[i]
          readout.textContent =
            (f.alive === false ? 'Погиб' : 'Груз ' + fmt(f.cargo) + ' ◆') +
            ' · Доставлено ' +
            fmt(f.delivered ?? 0) +
            ' ◆ · ' +
            fmt(f.hp) +
            ' HP'
          const center = separate ? [f.x, f.y] : [frames[0].x, frames[0].y]
          field(
            canvas,
            v.scene,
            f,
            path.slice(0, v.frames.indexOf(f) + 1),
            i ? '#ffbf67' : '#5ee6da',
            center,
          )
        })
      }
      let start, offset
      function stop() {
        cancelAnimationFrame(raf)
        raf = 0
        play.textContent = '▶ Смотреть'
      }
      function advance(now) {
        const n = offset + Math.floor((now - start) * 0.06)
        slider.value = n
        paint()
        if (n >= last) stop()
        else raf = requestAnimationFrame(advance)
      }
      const play = button('▶ Смотреть', () => {
        if (raf) return stop()
        start = performance.now()
        offset = slider.valueAsNumber >= last ? first : slider.valueAsNumber
        play.textContent = 'Ⅱ Пауза'
        raf = requestAnimationFrame(advance)
      })
      const different = pair[0].frames.find((a, i) => {
        const b = pair[1].frames[i]
        return !b || Math.hypot(a.x - b.x, a.y - b.y) > 0.01 || a.hp !== b.hp || a.cargo !== b.cargo
      })
      const onset = button(different ? 'Первое расхождение' : 'Пути совпали', () => {
        stop()
        slider.value = different.k
        paint()
      })
      onset.disabled = !different
      slider.oninput = () => {
        stop()
        paint()
      }
      controls.append(play, slider, out, onset)
      observer = new ResizeObserver(paint)
      observer.observe(body)
      paint()
    })
    .catch((e) => {
      if (!abort.signal.aborted) body.textContent = e.message
    })
  return () => {
    abort.abort()
    cancelAnimationFrame(raf)
    observer?.disconnect()
  }
}

export async function show(input, initial, options = {}) {
  const dialog = make('dialog', '', 'na-dialog')
  dialog.setAttribute('aria-label', 'Функциональный анализ сети')
  const top = node('', 'na-top'),
    head = node('', 'na-head')
  const close = button('×', () => dialog.close(), 'na-close')
  close.setAttribute('aria-label', 'Закрыть анализ')
  head.append(small('EMERGIA　/　ЛАБОРАТОРИЯ'), make('h2', 'Функции сети'))
  top.append(head, close)
  const content = node('Загружаем версию…', 'na-content')
  dialog.append(top, content)
  document.body.append(dialog)
  dialog.showModal()
  const error = node('', 'na-error')
  error.setAttribute('role', 'alert')
  const state = {
    job: initial,
    key: options.focus || initial?.focus || 'n0.0',
    view: 'neurons',
    filter: '',
    skill: initial?.goal || options.goal || 'home',
    page: 0,
  }
  let current = initial,
    source,
    version = 0,
    cleanup,
    library = [],
    selectedEpisodes = new Set(),
    linkFilter = 'all'
  function safe(fn) {
    return async (...args) => {
      error.textContent = ''
      try {
        await fn(...args)
      } catch (e) {
        error.textContent = e.message || 'Ошибка анализа'
      }
    }
  }
  let lastDraw = 0
  const progress = (e) => {
    if (current && current === e.detail && dialog.open) {
      renderStatus()
      if (!cleanup && (current.status !== 'running' || performance.now() - lastDraw > 900)) {
        renderMap(false)
        lastDraw = performance.now()
      }
    }
  }
  const resize = () => {
    if (source && state.table && current && !cleanup) {
      if (!compact.matches) setSheet(false)
      renderMap(false)
    }
  }
  window.addEventListener('resize', resize)
  window.addEventListener('neuro-progress', progress)
  dialog.onclose = () => {
    version++
    cleanup?.()
    window.removeEventListener('neuro-progress', progress)
    window.removeEventListener('resize', resize)
    dialog.remove()
    options.onBack?.(current, state.key)
  }
  function popView(e) {
    if (cleanup) {
      e.preventDefault()
      back()
    } else if (dialog.classList.contains('na-sheet-open')) {
      e.preventDefault()
      setSheet(false)
    }
  }
  dialog.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') popView(e)
  })
  dialog.oncancel = popView
  try {
    source = await resolveSource(input)
  } catch (e) {
    content.textContent = e.message
    return
  }
  if (!dialog.open) return
  const spec = source.model.spec,
    ts = targets(source.model)
  const modesAvailable = Object.keys(modes).filter((k) => allowed(source, k))
  head.lastChild.textContent =
    'Функции сети · ' + spec.name + (source.pub != null ? ' · v' + source.pub : '')
  if (!modesAvailable.length) {
    content.replaceChildren(
      title('Открой «Карту влияния»'),
      node(
        source.tech?.includes('intervention')
          ? 'В древе Ассистента изучи «Карту влияния». Проверки не расходуют ИИ-кредиты.'
          : 'В древе Ассистента изучи «Влияние нейронов», затем «Карту влияния». Проверки не расходуют ИИ-кредиты.',
      ),
    )
    return
  }
  const config = node('', 'na-config'),
    progressBox = node('', 'na-status')
  progressBox.setAttribute('aria-live', 'polite')
  const stage = node('', 'na-stage'),
    map = node('', 'na-card na-mapbox'),
    inspector = node('', 'na-card na-inspect')
  const pair = node('', 'na-replay')
  const compact = matchMedia('(max-width:940px)')
  const openSheet = button('Подробнее', () => setSheet(true), 'na-sheet-toggle')
  const hideSheet = button('↓ К схеме', () => setSheet(false), 'na-sheet-close')
  const shade = node('', 'na-shade')
  shade.onclick = () => setSheet(false)
  const sheet = node('', 'na-sheet')
  sheet.append(hideSheet, inspector)
  stage.append(map, openSheet, shade, sheet)
  function setSheet(on) {
    if (!on && !dialog.classList.contains('na-sheet-open')) return
    dialog.classList.toggle('na-sheet-open', on)
    openSheet.setAttribute('aria-expanded', String(on))
    for (const item of [config, progressBox, map, openSheet]) item.inert = on
    if (on) {
      inspector.scrollTop = 0
      hideSheet.focus({ preventScroll: true })
    } else if (compact.matches && !stage.hidden) openSheet.focus({ preventScroll: true })
  }
  pair.hidden = true
  content.replaceChildren(config, error, progressBox, stage, pair)
  let mode = initial?.mode || options.mode || 'express',
    goal = state.skill,
    only = initial?.only ?? options.only ?? true,
    full = initial?.full ?? false
  if (!modesAvailable.includes(mode)) mode = modesAvailable[0]
  const hasSkills = !source.online || source.tech?.includes('skills')
  if (!hasSkills || !goals[goal]) goal = 'home'
  const marker = hasMarker(spec)
  if (!marker && ['marker', 'detour'].includes(goal)) goal = 'home'
  const modeChoice = picker(
    'Режим анализа',
    Object.keys(modes).map((k) => [
      k,
      modes[k] + (allowed(source, k) ? '' : ' · нужно «' + researchNames[k] + '»'),
      !allowed(source, k),
    ]),
    mode,
    (k) => {
      mode = k
      full = false
      refresh()
    },
  )
  const goalChoice = picker(
    'Цель проверки',
    Object.entries(goals).map(([k, t]) => [
      k,
      t,
      (!hasSkills && k !== 'home') || (!marker && ['marker', 'detour'].includes(k)),
    ]),
    goal,
    (k) => {
      goal = k
      refresh()
    },
  )
  const scope = picker(
    'Кому отключать нейроны',
    [
      ['one', 'Выбранный юнит'],
      ['all', 'Вся группа этой версии'],
    ],
    only ? 'one' : 'all',
    (v) => {
      only = v === 'one'
      refresh()
    },
  )
  const all = make('input')
  all.type = 'checkbox'
  all.checked = full
  all.onchange = () => {
    full = all.checked
    refresh()
  }
  const exhaustive = make('label')
  exhaustive.append(all, ' Все пары')
  const sourcePicker = make('details', '', 'na-archive')
  const historySlot = node()
  const groups = [
    ['Глубина', modeChoice],
    ['Задача', goalChoice],
    ['Отключение', scope],
  ]
  for (const [text, el] of groups) {
    const group = make('label')
    group.append(small(text), el)
    config.append(group)
  }
  config.append(exhaustive, sourcePicker, historySlot)
  const entries = new Map((source.archive || []).map((x) => [x.id, x.meta]))
  if (source.episode && !entries.has(source.episode))
    entries.set(source.episode, { title: 'Этот эпизод', tank: source.clip?.tank })
  const setEpisodes = (ids) => {
    selectedEpisodes = new Set(ids)
    drawEpisodes()
  }
  function drawEpisodes() {
    sourcePicker.replaceChildren(make('summary', 'Эпизоды · ' + selectedEpisodes.size))
    const pop = node('', 'na-menu')
    pop.append(
      strong('Испытания + до 3 записей'),
      small(entries.size ? 'Из архива этой версии' : 'Пока доступны только стандартные испытания.'),
    )
    for (const [id, m] of entries) {
      const label = make('label'),
        check = make('input')
      check.type = 'checkbox'
      check.checked = selectedEpisodes.has(id)
      check.onchange = () => {
        if (check.checked && selectedEpisodes.size >= 3) {
          check.checked = false
          error.textContent = 'Выбери до трёх записей.'
          return
        }
        if (check.checked) selectedEpisodes.add(id)
        else selectedEpisodes.delete(id)
        sourcePicker.firstChild.textContent = 'Эпизоды · ' + selectedEpisodes.size
        refresh()
      }
      label.append(
        check,
        m.title + ' · №' + m.tank + (m.seconds ? ' · ' + fmt(m.seconds, 1) + ' с' : ''),
      )
      pop.append(label)
    }
    pop.append(
      button('Готово', () => {
        sourcePicker.open = false
      }),
    )
    sourcePicker.append(pop)
  }
  setEpisodes(
    initial
      ? initial.scenarios.flatMap((s) => (s.episode ? [s.episode] : []))
      : source.episode
        ? [source.episode]
        : Array.from(entries.keys()).slice(0, 3),
  )
  function changeConfig() {
    mode = current.mode
    goal = current.goal
    only = current.only
    full = current.full
    modeChoice.value = mode
    goalChoice.value = goal
    scope.value = only ? 'one' : 'all'
    all.checked = full
    exhaustive.hidden = mode !== 'deep' || ts.neurons.length <= 16
    setEpisodes(current.scenarios.flatMap((s) => (s.episode ? [s.episode] : [])))
  }
  async function refreshHistory() {
    library = await history(source)
    if (!dialog.open) return
    const items = library.map((x, i) => [
      String(i),
      (x.paused ? 'Ⅱ ' : '') +
        modes[x.mode] +
        ' · ' +
        (goals[x.goal] || 'Отчёт') +
        ' · ' +
        new Date(x.created).toLocaleString('ru-RU'),
    ])
    const list = picker(
      'Сохранённые расчёты',
      [['', 'История · ' + items.length], ...items],
      '',
      safe(async (key) => {
        if (key === '') return
        const generation = ++version,
          job = await reopen(source, library[+key])
        if (generation !== version) return
        current = job
        changeConfig()
        useJob()
      }),
    )
    list.disabled = !library.length || current?.status === 'running'
    historySlot.replaceChildren(list)
  }
  function useJob() {
    state.job = current
    state.skill = current.goal
    state.page = 0
    state.view = 'neurons'
    state.filter = ''
    state.key =
      (current === initial && options.focus) ||
      current.focus ||
      options.focus ||
      current.report.effects.filter((e) => e[0][0] === 'n').sort((a, b) => b[3] - a[3])[0]?.[0] ||
      'n0.0'
    state.unit = state.key
    renderStatus()
    renderMap()
    if (current.sync === 'pending' && current.status === 'done') void upload(current)
  }
  const refresh = safe(async (focus) => {
    setSheet(false)
    const gen = ++version
    current = null
    progressBox.textContent = 'Подбираем старты…'
    stage.hidden = true
    all.checked = full
    exhaustive.hidden = mode !== 'deep' || ts.neurons.length <= 16
    try {
      const j = await prepare(source, {
        ...options,
        mode,
        goal,
        only,
        full,
        episodes: [...selectedEpisodes],
        focus: focus || options.focus,
      })
      if (gen !== version) return
      current = j
      useJob()
    } catch (e) {
      if (gen === version) {
        progressBox.textContent = ''
        throw e
      }
    }
  })
  function renderStatus() {
    const job = current,
      busy = job.status === 'running',
      done = job.status === 'done'
    progressBox.replaceChildren()
    config.querySelectorAll('input,select').forEach((el) => {
      el.disabled = busy
    })
    const controls = line(),
      left = node('', 'na-info')
    const ready = job.status === 'ready'
    const eta =
      busy && job.eta > 2
        ? ' · осталось примерно ' +
          (job.eta < 60 ? Math.ceil(job.eta) + ' с' : Math.ceil(job.eta / 60) + ' мин')
        : ''
    left.append(
      strong(
        ready
          ? 'Серия на копии сети'
          : done
            ? 'Анализ завершён'
            : busy
              ? job.stage + ' · ' + job.done + ' / ' + job.total + eta
              : job.status === 'paused'
                ? 'Пауза · ' + job.done + ' / ' + job.total
                : job.error || 'Расчёт остановлен',
      ),
    )
    const shots = job.total - job.neurons - (job.mode === 'deep' ? job.links : 0)
    const decisions = job.report.valid + ' решений · пропущено ' + job.report.skipped
    const info = [
      job.scenarios.length + ' стартов',
      job.neurons + ' нейр.',
      job.mode === 'deep' ? job.links + ' связей · ' + fmt(job.pairCount) + ' пар' : '',
      done ? decisions : 'до ' + fmt(shots) + ' заездов',
      job.storageError ? 'Не удалось сохранить на устройстве' : '',
      job.sync === 'synced'
        ? 'Сохранено в колонии'
        : job.sync === 'sending'
          ? 'Синхронизация…'
          : job.sync === 'pending'
            ? 'Ожидает синхронизации'
            : job.storageError
              ? 'Только в этой вкладке'
              : 'На устройстве',
    ]
    left.append(small(info.filter(Boolean).join('  ·  ')))
    controls.append(left)
    if (busy) controls.append(button(job.waiter ? 'Не ждать' : 'Пауза', () => pause(job)))
    else if (!done) {
      if (job.status === 'paused' || job.status === 'error')
        controls.append(
          button(
            'Отменить расчёт',
            safe(async () => {
              await cancel(job)
              await refresh()
            }),
          ),
        )
      const start = button(
        ready ? '▶ Запустить' : '▶ Продолжить',
        safe(async () => {
          start.disabled = true
          sourcePicker.open = false
          await run(job)
          if (current === job && dialog.open) {
            renderMap()
            await refreshHistory()
          }
        }),
        'na-primary',
      )
      controls.append(start)
    } else if (job.sync === 'pending') {
      controls.append(button('Повторить отправку', () => upload(job)))
      if (job.syncError) left.append(small(job.syncError))
    }
    progressBox.append(controls)
    if (!ready && !done) {
      const meter = make('progress')
      meter.value = job.done
      meter.max = job.total
      progressBox.append(
        meter,
        small('Предварительные результаты · можно изучать уже проверенные нейроны.'),
      )
    } else if (ready)
      progressBox.append(
        small(
          mode === 'express'
            ? 'Измерим, как отключения меняют команды в одних и тех же ситуациях.'
            : job.mode === 'standard' && job.focus
              ? unitName(job.focus) +
                ' · Сравним заезды с нейроном и без него с одинаковых стартов. Без обучения и ИИ-кредитов.'
              : 'Сравним исходную и изменённую сеть на одинаковых стартах. Обучение и расход ИИ-кредитов отключены.',
        ),
      )
    if (done && mode !== 'express') {
      const covered = new Set(job.report.rows.filter((r) => r[2] && r[3] >= 0).map((r) => r[0]))
      const n = [...covered].filter((k) => k[0] === 'n').length
      const l = [...covered].filter((k) => k[0] === 'l').length
      progressBox.append(
        small(
          'В заездах проверено нейронов ' +
            n +
            ' из ' +
            job.neurons +
            (mode === 'deep' ? ' · связей ' + l + ' из ' + job.links : ''),
        ),
      )
      if (mode === 'deep')
        progressBox.append(
          small(
            'Пары · проверено ' +
              job.report.pairs.length +
              ' · исключено ' +
              (job.pairCount - job.report.pairs.length) +
              ' · вне выборки ' +
              fmt((job.neurons * (job.neurons - 1)) / 2 - job.pairCount),
          ),
        )
    }
    if (job.scenarios.some((x) => x.episode && !x.clip))
      progressBox.append(small('Некоторые записи недоступны. Сохранены численные результаты.'))
  }

  function back() {
    cleanup?.()
    cleanup = null
    pair.hidden = true
    stage.hidden = config.hidden = progressBox.hidden = false
    renderStatus()
    renderMap(false)
    if (dialog.classList.contains('na-sheet-open')) hideSheet.focus({ preventScroll: true })
  }
  function viewPair(index) {
    const key = state.key
    config.hidden = stage.hidden = progressBox.hidden = true
    pair.hidden = false
    cleanup = compareFields(pair, current, key, index, back)
    pair.querySelector('button').focus()
  }
  function choose(k) {
    if (k.startsWith('n')) state.unit = k
    state.key = k
    renderMap()
    if (compact.matches) setSheet(true)
    else
      map
        .querySelector('[aria-pressed=true][data-unit], .na-entry[aria-pressed=true]')
        ?.focus({ preventScroll: true })
  }
  function renderMap(reset = true) {
    if (!current || cleanup) return
    const report = current.report
    stage.hidden = false
    if (reset || !state.table || state.count !== report.rows.length) {
      state.table = evaluate(report)
      state.count = report.rows.length
    }
    state.effects = new Map(report.effects.map((e) => [e[0], e]))
    const tabs = line()
    for (const [id, t] of [
      ['neurons', 'Нейроны'],
      ['links', 'Связи'],
      ['pairs', 'Пары'],
    ]) {
      const b = button(t, () => {
        state.view = id
        state.page = 0
        renderMap()
      })
      b.setAttribute('aria-pressed', String(state.view === id))
      tabs.append(b)
    }
    const filters = line()
    const tasks = Array.from(new Set(current.scenarios.map((s) => s.goal)))
    if (current.mode !== 'express') {
      filters.append(
        picker(
          'Показать навык',
          tasks.map((k) => [k, goals[k]]),
          state.skill,
          (k) => {
            state.skill = k
            renderMap()
          },
        ),
      )
      if (current.scenarios.some((s) => s.episode))
        filters.append(
          picker(
            'Источник',
            [
              ['', 'Все ситуации'],
              ['tests', 'Испытания'],
              ['episodes', 'Эпизоды'],
            ],
            state.filter,
            (f) => {
              state.filter = f
              renderMap()
            },
          ),
        )
    }
    map.replaceChildren(line(tabs, filters))
    if (state.view === 'neurons') {
      map.append(graph(ts, spec, state, choose))
      const layers = map.querySelector('.na-layers')
      layers.scrollTop = state.scrollY || 0
      layers.scrollLeft = state.scrollX ?? (layers.scrollWidth - layers.clientWidth) / 2
      layers.onscroll = () => {
        state.scrollX = layers.scrollLeft
        state.scrollY = layers.scrollTop
      }
      map.append(
        small(
          report.effects.length
            ? 'Чем длиннее дуга, тем сильнее в среднем меняются команды при отключении нейрона.' +
                (current.mode === 'express'
                  ? ' Чтобы оценить навык, сравни заезды с нейроном и без него.'
                  : ' Знак относится к успеху в выбранной задаче.')
            : 'Выбери нейрон на схеме. После запуска здесь появится карта его влияния.',
        ),
      )
    } else if (current.mode !== 'deep') {
      map.append(
        title('Взаимодействие нейронов'),
        node('Проверка всех связей и пар доступна в глубоком режиме.'),
      )
      if (allowed(source, 'deep') && current.status !== 'running')
        map.append(
          button('Настроить глубокий анализ', () => {
            modeChoice.value = mode = 'deep'
            refresh()
          }),
        )
    } else {
      let entries = []
      if (state.view === 'links') {
        const groups = [...new Set(ts.links.map((t) => t.matrix))]
        const filter = picker(
          'Матрица',
          [
            ['all', 'Все соединения'],
            ...groups.map((g) => [g, matrixNames[g] || 'В слой ' + (+g.split('.')[1] + 1)]),
          ],
          linkFilter,
          (k) => {
            linkFilter = k
            state.page = 0
            renderMap()
          },
        )
        map.append(line(filter, small('Среднее изменение команды')))
        entries = ts.links
          .flatMap((t, i) => {
            if (linkFilter !== 'all' && linkFilter !== t.matrix) return []
            const key = 'l' + i
            return [[key, state.effects.get(key)?.[3]]]
          })
          .sort((a, b) => (b[1] ?? -1) - (a[1] ?? -1))
      } else {
        map.append(
          small(
            'Совместное влияние на успех сверх суммы двух отдельных эффектов. Оно не доказывает прямого соединения.',
          ),
        )
        entries = report.pairs
        if (!entries.length) map.append(node('Результаты появятся после проверки пар.'))
      }
      const prev = button('← Назад', () => {
          state.page--
          renderMap()
        }),
        next = button('Далее →', () => {
          state.page++
          renderMap()
        })
      prev.disabled = state.page === 0
      next.disabled = (state.page + 1) * 12 >= entries.length
      for (const [k, v] of entries.slice(state.page * 12, (state.page + 1) * 12)) {
        const b = button(label(k, ts, spec), () => choose(k), 'na-entry')
        b.append(strong(v == null ? '—' : signed(v)))
        b.setAttribute('aria-pressed', String(state.key === k))
        map.append(b)
      }
      if (entries.length > 12)
        map.append(line(prev, small(state.page + 1 + ' / ' + Math.ceil(entries.length / 12)), next))
    }
    const k = state.key,
      eff = state.effects.get(k)
    const keep = reset ? 0 : inspector.scrollTop
    const opened = new Set([...inspector.querySelectorAll('details[open]')].map((e) => e.dataset.skill))
    openSheet.textContent = label(k, ts, spec) + '  ·  Подробнее ↑'
    inspector.replaceChildren(
      small('ВЫБРАНО  /  ' + (k[0] === 'p' ? 'ПАРА' : k[0] === 'l' ? 'СВЯЗЬ' : 'НЕЙРОН')),
      title(label(k, ts, spec)),
    )
    if (k.startsWith('l')) {
      const link = ts.links[+k.slice(1)]
      inspector.append(stat('Вес связи', signed(link.weight)))
      if (link.zero) inspector.append(small('Вес уже нулевой. Повторно использован исходный заезд.'))
      if (current.mode !== 'deep')
        inspector.append(small('Для проверки отдельной связи нужен глубокий анализ.'))
    }
    if (current.report.engine !== ENGINE)
      inspector.append(node('Устаревший отчёт · для воспроизведения запусти новую серию.', 'na-warning'))
    const invalid = report.rows.filter((x) => x[0] === 'b' && !x[2])
    if (invalid.length)
      inspector.append(
        node('Исключено стартов · ' + invalid.length + ' · ' + invalid[0][13], 'na-warning'),
      )
    const skills = keySkills(state.table, k, state.filter).sort(
      (a, b) => Number(b.goal === state.skill) - Number(a.goal === state.skill),
    )
    if (!skills.length) {
      inspector.append(
        node(
          !eff
            ? 'Влияние пока не измерено.'
            : !eff[1]
              ? 'Нет пригодных решений.'
              : explainCommand(eff, current.goal),
          'na-hint',
        ),
      )
      if (current.status === 'done' && k[0] === 'n' && allowed(source, 'standard') && mode !== 'deep') {
        inspector.append(
          button(
            'Проверить в заездах',
            () => {
              modeChoice.value = mode = 'standard'
              refresh(k)
            },
            'na-primary',
          ),
        )
      }
    }
    if (eff?.[1]) {
      const details = make('details')
      details.dataset.skill = 'command-metrics'
      details.open = !reset && opened.has(details.dataset.skill)
      details.append(
        make('summary', 'Среднее изменение команды · ' + fmt(eff[3], 4)),
        small(
          'В каждом решении берём команду, которая сильнее всего изменилась при отключении. Затем усредняем величину изменения по всем решениям.',
        ),
        stat('Максимум', fmt(eff[4], 4)),
      )
      if (eff.length >= 44) details.append(stat('Медиана', fmt(eff[13], 4)))
      const sample = report.scenarios[eff[8]]
      details.append(
        small(
          'Сильнейшее изменение · ' +
            (sample?.episode ? 'эпизод' : 'испытание') +
            ' · ' +
            goals[sample?.goal] +
            ' · ' +
            fmt((eff[5] - (sample?.start || 0)) / 60, 2) +
            ' с',
        ),
        stat('Тяга X / Y', vector(eff[6])),
        stat('С отключением', vector(eff[7])),
      )
      for (let i = 2; i < eff[6].length; i++)
        if (eff[6][i] !== eff[7][i])
          details.append(
            stat(
              i === 2 ? 'Поворот' : 'Команда ' + (i + 1),
              signed(eff[6][i]) + ' → ' + signed(eff[7][i]),
            ),
          )
      inspector.append(details)
      if (eff.length >= 44) inspector.append(readings(eff))
    }
    if (skills.some((a) => a.delta > 0 && skills.some((b) => b.delta < 0 && a.goal !== b.goal)))
      inspector.append(node('Конфликт навыков · влияние меняется от задачи к задаче.', 'na-warning'))
    if (skills.some((a) => a.delta > 0 && skills.some((b) => b.delta < 0 && a.goal === b.goal)))
      inspector.append(node('Испытания и эпизоды дали разные результаты.', 'na-warning'))
    for (const s of skills) {
      const details = make('details', '', 'na-skill')
      details.dataset.skill = s.goal + s.source
      details.open = !reset && opened.size ? opened.has(details.dataset.skill) : s === skills[0]
      const header = make(
        'summary',
        goals[s.goal] + ' · ' + (s.source === 'tests' ? 'испытания' : 'эпизоды'),
      )
      const cls = s.delta > 0 ? 'helps' : s.delta < 0 ? 'hurts' : 'equal'
      const v = make('span', verdict(s), cls)
      details.append(
        header,
        line(v, small(current.status === 'done' ? labels[s.confidence] : 'Предварительно')),
        stat('Исходные успехи', s.with + ' из ' + s.count),
        stat('С отключением', s.without + ' из ' + s.count),
      )
      if (s.count)
        details.append(
          small(
            'С отключением · лучше ' + s.losses + ' · хуже ' + s.wins + ' · без изменений ' + s.ties,
          ),
          detailsForSkill(s),
        )
      const sorted = [...s.examples].sort(
        (a, b) => Math.abs(b.base[3] - b.row[3]) - Math.abs(a.base[3] - a.row[3]),
      )
      for (const { i, base, row } of sorted) {
        if (!base[2] || !row[2] || base[3] < 0 || row[3] < 0) {
          details.append(small(base[13] || row[13] || 'Старт исключён'))
          continue
        }
        const name = describe(current.scenarios[i])
        const btn = button('▷ ' + name, () => viewPair(i), 'na-entry')
        btn.append(small((base[3] ? 'успех' : 'нет') + ' → ' + (row[3] ? 'успех' : 'нет')))
        if (
          (current.scenarios[i].episode && !current.scenarios[i].clip) ||
          current.report.engine !== ENGINE
        )
          btn.disabled = true
        details.append(btn)
        if (!only && base[15] > 1)
          details.append(
            small('Справились в группе · ' + base[14] + ' → ' + row[14] + ' из ' + base[15]),
          )
      }
      inspector.append(details)
    }
    inspector.scrollTop = keep
  }
  if (current) {
    changeConfig()
    useJob()
  } else await refresh()
  await refreshHistory()
}
