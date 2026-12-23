import { cosIcon } from '../ui/cosmos'
import { unitCount } from '../ui/units'
import { element, meter, thumbnail } from './mapPanels'
import type { Appearance } from './appearance'
import type { Player } from './arena'
import { byId } from './tree'
import { migoDiscovered, sampleAmount } from '../ui/discovery'
import './report.css'
import { worlds } from './worlds'
import { versionLabel, type VersionNumbers } from './versionLabel'

type Life = NonNullable<Player['lives']>[number]
type Stat = {
  income: number
  trips: number
  seconds: number
  full: number
  stuck: number
  contacts: number
  idle?: number
  sum: number
  max: number
}
type Entry = {
  at: number | string
  kind: string
  data?: {
    version?: number
    count?: number
    map?: string
    x?: number
    y?: number
    price?: number
    fine?: number
    cargo?: number
    spores?: number
    cause?: string
    id?: string
  }
}
type Report = VersionNumbers & {
  versions: Record<number, { name: string; look?: Appearance }>
  stats: Record<number, Stat>
  total: number
  active: number | null
  activeMaps?: Record<number, {
    name: string
    worldId?: string
    startedAt?: number
    currentTanks: number[]
    slots?: number
    coverage?: { explored: number; cells: number }
  }>
  startedAt?: number
  currentTanks: number[]
  lives: Life[]
  events: Entry[]
}
type Summary = { id: number; seconds: number; income: number; trips: number; versions: number[] }
type Mission = Summary & { crew: Life[]; startedAt?: number }
type View = 'overview' | 'runs' | 'versions' | 'events'
const num = (n: number, precision = 0) => n.toLocaleString('ru-RU', { maximumFractionDigits: precision })
const plural = new Intl.PluralRules('ru')
const trips = (n: number) =>
  num(n) +
  ' ' +
  (plural.select(n) === 'one' ? 'разгрузка' : plural.select(n) === 'few' ? 'разгрузки' : 'разгрузок')
const money = (value: number) => num(value, 2) + ' ◆'
const rate = (s: Summary) => (s.seconds > 0 ? (60 * s.income) / s.seconds : 0)
function duration(seconds: number) {
  const value = Math.max(0, Math.round(seconds))
  const h = Math.floor(value / 3600),
    m = Math.floor(value / 60) % 60,
    s = value % 60
  return [h && h + ' ч', m && m + ' мин', !h && s && s + ' с'].filter(Boolean).join(' ') || '0 с'
}
const day = (t: number) =>
  new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
const time = (t: number, seconds = false) =>
  new Date(t).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
  })
const div = (cls: string, ...nodes: (Node | string)[]) => {
  const box = element('div', cls)
  box.append(...nodes)
  return box
}
const text = (value: string, cls = '') => element('span', cls, value)
function icon(name: string, size = 17) {
  const node = text('', 'rh-icon')
  node.innerHTML = cosIcon(name, size)
  return node
}
function button(title: string, glyph: string, handler: () => void, cls = '') {
  const node = element('button', cls, title)
  node.type = 'button'
  if (glyph) node.prepend(icon(glyph))
  node.onclick = handler
  return node
}
function selector(label: string, items: [string, string][], selected: string, set: (v: string) => void) {
  const select = element('select', '')
  select.setAttribute('aria-label', label)
  for (const [id, title] of items) select.add(new Option(title, id))
  select.value = selected
  select.onchange = () => set(select.value)
  return select
}
function missions(data: Report) {
  const list = new Map<number, Mission>()
  function add(id: number, startedAt?: number) {
    let item = list.get(id)
    if (!item) {
      item = { id, startedAt, income: 0, seconds: 0, trips: 0, crew: [], versions: [] }
      list.set(id, item)
    }
    return item
  }
  for (const life of data.lives) {
    const row = add(life.expedition, life.startedAt)
    row.income += life.delivered
    row.seconds += life.seconds
    row.trips += life.trips
    row.crew.push(life)
    if (!row.versions.includes(life.version)) row.versions.push(life.version)
  }
  if (data.active != null) add(data.active, data.startedAt)
  for (const [run, map] of Object.entries(data.activeMaps ?? {})) add(+run, map.startedAt)
  return [...list.values()].sort((a, b) => b.id - a.id)
}
function version(data: Report, id: number) {
  return (data.versions[id]?.name || 'Вид') + ' · ' + versionLabel(data, id)
}
function badge(title: string, live = false) {
  return text(title, 'rh-badge' + (live ? ' on' : ''))
}
function metrics(item: Summary) {
  const metric = (label: string, value: string, symbol: string) =>
    div('rh-metric', div('rh-sub', icon(symbol, 15), label), element('strong', '', value))
  return div(
    'rh-metrics',
    metric('Доставлено', money(item.income), 'box'),
    metric('Разгрузки', num(item.trips), 'flag'),
    metric('На юнит в минуту', item.seconds ? money(rate(item)) : '—', 'pulse'),
  )
}
function empty(message: string) {
  return div('rh-empty', icon('history', 30), message)
}
function overview(data: Report, open: (id: number) => void) {
  const panel = div('rh-detail rh-overview')
  const runs = missions(data).filter(run => data.activeMaps?.[run.id])
  if (!runs.length) {
    panel.append(empty('Сейчас нет активных экспедиций. Завершённые рейсы доступны во вкладке «Экспедиции».'))
    return panel
  }
  const total: Summary = { id: 0, income: 0, trips: 0, seconds: 0, versions: [] }
  let units = 0, repairs = 0, explored = 0, cells = 0
  const list = div('rh-map-list')
  const percent = (n: number, all: number) => all ? num(100 * n / all, 1) + '%' : '—'
  const field = (label: string, value: string) => div('rh-field', text(label,'rh-sub'), element('strong','',value))
  for (const run of runs) {
    const map = data.activeMaps![run.id]
    const count = map.currentTanks.length
    units += count
    repairs += Math.max(0, (map.slots ?? count) - count)
    total.income += run.income
    total.seconds += run.seconds
    total.trips += run.trips
    explored += map.coverage?.explored ?? 0
    cells += map.coverage?.cells ?? 0
    const row = button('', '', () => open(run.id), 'rh-map-row')
    const world = worlds.find(w => w.id === map.worldId)?.title
    row.append(
      div('rh-field', text([world, '№' + run.id].filter(Boolean).join(' · '), 'rh-sub'),
        element('strong','',map.name)),
      field('Юнитов', num(count)),
      field('Разведано', map.coverage ? percent(map.coverage.explored, map.coverage.cells) : '—'),
      field('Доставлено', money(run.income)),
      field('Разгрузки', num(run.trips)),
      field('На юнит / мин', run.seconds ? money(rate(run)) : '—'),
      text('›','rh-arrow'),
    )
    list.append(row)
  }
  panel.append(
    div('rh-head', element('h3', '', 'Активные экспедиции'), badge(unitCount(units) + (repairs ? ' · в ремонте ' + repairs : ''), true)),
    div('rh-sub', 'Карт в работе · ' + runs.length + '   /   Разведано ' + percent(explored, cells) + ' их общей площади'),
    metrics(total), list,
    div('rh-sub','Нажми на карту для разбора по юнитам. Темп учитывает время каждого юнита в активных экспедициях. Разведка сохраняется между вылетами.'),
  )
  if (data.lives.length >= 128) panel.append(div('rh-sub','Доставка и темп рассчитаны по доступным записям истории.'))
  return panel
}
function missionPanel(data: Report, run: Mission) {
  const map = data.activeMaps?.[run.id]
  const live = !!map || run.id === data.active
  const head = div(
    'rh-head',
    element('h3', '', 'Экспедиция №' + run.id),
    badge(map?.name ?? (live ? 'На карте' : 'Завершена'), live),
  )
  const panel = div('rh-detail', head)
  if (run.startedAt)
    panel.append(div('rh-sub', 'Старт · ' + day(run.startedAt) + ' в ' + time(run.startedAt) +
      (map?.coverage?.cells ? ' · Разведано ' + num(100 * map.coverage.explored / map.coverage.cells, 1) + '%' : '')))
  panel.append(metrics(run))
  if (!run.crew.length) {
    panel.append(empty('Рой на старте. Обнови отчёт через несколько секунд.'))
    return panel
  }
  const max = Math.max(...run.crew.map((t) => t.delivered))
  const roster = div('rh-crew')
  roster.append(
    div(
      'rh-grid rh-labels',
      text('Юнит и версия'),
      text('Время'),
      text('Рейсы'),
      text('Доставлено'),
      text(''),
    ),
  )
  for (const t of [...run.crew].sort((a, b) => b.delivered - a.delivered || a.tank - b.tank)) {
    const row = element('details', 'rh-crew-row')
    const summary = element('summary', 'rh-grid')
    const name = div('rh-name', element('strong', '', '№' + t.tank), text(version(data, t.version)))
    if (live && (map?.currentTanks ?? data.currentTanks).includes(t.tank)) name.classList.add('present')
    const amount = div('rh-amount', money(t.delivered), meter(max ? t.delivered / max : 0, false))
    summary.append(name, text(duration(t.seconds)), text(num(t.trips)), amount, icon('down', 15))
    const facts = div('rh-facts')
    const line = (label: string, value: string) =>
      facts.append(div('', text(label), element('strong', '', value)))
    line('Собрано', money(t.collected))
    line('Пройдено', num(t.distance) + ' ед.')
    line('С полным грузом', duration(t.full))
    line('Почти без движения', duration(t.idle))
    line('Контакты с юнитами', num(t.contacts))
    if (t.lost != null) line('Выпало при гибели', money(t.lost))
    row.append(summary, facts)
    roster.append(row)
  }
  panel.append(
    roster,
    div(
      'rh-hint',
      icon('down', 14),
      'Нажми на юнит, чтобы увидеть пройденный путь, сбор и время простоя.',
    ),
  )
  if (data.lives.length >= 128 && run.id === data.lives[0].expedition)
    panel.append(
      div(
        'rh-hint warn',
        'Сохранены последние 128 записей о юнитах. Итог этой экспедиции может быть неполным.',
      ),
    )
  return panel
}
function versionPanel(data: Report, item: Summary) {
  const stat = data.stats[item.id]
  const panel = div(
    'rh-detail',
    div(
      'rh-head',
      thumbnail(data.versions[item.id]?.look),
      element('h3', '', version(data, item.id)),
      badge('За всё время'),
    ),
    metrics(item),
  )
  const distance = div(
    'rh-dist',
    div(
      '',
      text('В среднем от базы'),
      element('strong', '', stat.seconds ? num(stat.sum / stat.seconds) + ' ед.' : '—'),
    ),
    div(
      '',
      text('Дальше всего от базы'),
      element('strong', '', stat.seconds ? num(stat.max) + ' ед.' : '—'),
    ),
    div(
      '',
      text('Без разгрузки подряд'),
      element('strong', '', stat.idle == null ? '—' : duration(stat.idle)),
    ),
  )
  panel.append(
    distance,
    div('rh-head', element('h4', '', 'Время всех юнитов'), text(duration(stat.seconds))),
  )
  const activity = div('rh-activity')
  for (const [label, seconds] of [
    ['С полным грузом', stat.full],
    ['Почти без движения', stat.stuck],
    ['В контакте с юнитами', stat.contacts],
  ] as const) {
    const share = stat.seconds ? seconds / stat.seconds : 0
    activity.append(
      div(
        '',
        div(
          'rh-head',
          text(label),
          text(duration(seconds)),
          element('strong', '', stat.seconds ? num(share * 100, 1) + '%' : '—'),
        ),
        meter(share),
      ),
    )
  }
  panel.append(
    activity,
    div(
      'rh-hint',
      icon('clock', 15),
      'Время суммируется по всем юнитам версии. Например, простой с полным мешком входит в обе шкалы.',
    ),
  )
  return panel
}
function journal(data: Report) {
  const list = div('rh-timeline')
  let previous = ''
  for (const e of data.events) {
    const d = e.data,
      v = d?.version == null ? '' : version(data, d.version)
    let glyph = 'history',
      title = '',
      note = '',
      tone = ''
    switch (e.kind) {
      case 'deploy':
        glyph = 'pilot'
        title = 'Выпуск роя'
        note = [d?.map, v, d?.count && unitCount(d.count)].filter(Boolean).join(' · ')
        break
      case 'recall':
        glyph = 'back'
        title = v || d?.count ? 'Часть роя отозвана' : 'Отряд отозван'
        note = [d?.map, v, d?.count && unitCount(d.count)].filter(Boolean).join(' · ')
        break
      case 'expired':
        glyph = 'clock'
        title = 'Экспедиция завершена'
        note = d?.map ?? ''
        break
      case 'marker':
        glyph = 'flag'
        tone = 'blue'
        title = d?.x == null ? 'Метка снята' : 'Метка установлена'
        if (d?.x != null && d.y != null) note = 'X ' + Math.round(d.x) + '   Y ' + Math.round(d.y)
        break
      case 'model':
        glyph = 'tree'
        title = 'Опубликована версия'
        note = v
        break
      case 'delivery':
        glyph = 'box'
        title = 'Первая доставка'
        break
      case 'unlock':
        if (!migoDiscovered && byId.get(d?.id ?? '')?.currency === 'spores') continue
        glyph = 'tech'
        tone = 'violet'
        title = 'Исследование завершено'
        note = byId.get(d?.id ?? '')?.name ?? ''
        break
      case 'spore_delivery':
        glyph = 'tech'
        tone = 'violet'
        title = migoDiscovered ? 'Доставлены споры Ми-Го' : 'Образцы доставлены'
        note = v + ' · +' + sampleAmount(d?.spores ?? 0)
        break
      case 'tank_death':
        glyph = 'cross'
        tone = 'red'
        title = 'Юнит уничтожен'
        note =
          v +
          (d?.cause === 'migo'
            ? migoDiscovered
              ? ' · Ми-Го'
              : ' · неизвестное существо'
            : d?.cause === 'meteor'
              ? ' · метеорит'
              : d?.cause === 'contact'
                ? ' · столкновение'
                : '') +
          (d?.cargo != null ? ' · выпало ' + money(d.cargo) : '') +
          (d?.spores ? ' + ' + sampleAmount(d.spores) : '')
        break
      case 'tank_recovery':
        glyph = 'pulse'
        title = 'Быстрый ремонт'
        note = v + ' · −' + money(d?.price ?? 0)
        break
      case 'operator_launch':
        glyph = 'pilot'
        title = 'Выход Оператора'
        note = '−' + money(d?.price ?? 0)
        break
      case 'operator_death':
        glyph = 'cross'
        tone = 'red'
        title = 'Оператор погиб'
        note = d?.fine ? 'Штраф −' + money(d.fine) : 'Без штрафа'
        break
      default:
        continue
    }
    const date = day(+e.at)
    if (previous !== date) list.append(div('rh-day cos-label', date))
    previous = date
    list.append(
      div(
        'rh-event ' + tone,
        text(time(+e.at, true)),
        icon(glyph),
        div('', element('strong', '', title), text(note)),
      ),
    )
  }
  return list.childElementCount
    ? div('rh-journal', div('rh-sub', 'Последние события по местному времени · до 60 записей'), list)
    : empty('Здесь появятся выпуски роя, метки и другие события колонии.')
}

// Keep only the current colony's last successful report while the page is open.
let historyState: {
  uid: string
  next: number
  limited?: boolean
  saved?: { report: Report; at: number }
}
export function openReport(request: (path: string) => Promise<Report>, uid: string) {
  if (document.getElementById('missionHistory')) return
  if (historyState?.uid !== uid) historyState = { uid, next: 0 }
  const state = historyState
  const dialog = element('dialog', '')
  dialog.id = 'missionHistory'
  dialog.setAttribute('aria-labelledby', 'rh-title')
  const title = element('h2', '', 'История экспедиций')
  title.id = 'rh-title'
  const close = button('', 'cross', () => dialog.close(), 'rh-action')
  const refresh = button('', 'history', () => void load(), 'rh-action')
  close.title = 'Закрыть'
  refresh.title = 'Обновить отчёт'
  for (const node of [close, refresh]) node.setAttribute('aria-label', node.title)
  const total = div('rh-total')
  const top = div('rh-top', icon('history', 23), title, total, refresh, close)
  const tabs = div('rh-tabs')
  const content = div('rh-content')
  const status = div('rh-status')
  status.setAttribute('role', 'status')
  dialog.append(top, tabs, content, status)
  let timer: number
  dialog.onclose = () => {
    window.clearTimeout(timer)
    dialog.remove()
  }
  document.body.append(dialog)
  dialog.showModal()
  let data: Report
  let view: View = 'runs',
    sort = 'number'
  const selected: Partial<Record<View, number>> = {}
  for (const [key, label, glyph] of [
    ['overview', 'Сводка', 'chart'],
    ['runs', 'Экспедиции', 'pilot'],
    ['versions', 'Версии', 'layer'],
    ['events', 'Журнал', 'clock'],
  ] as const) {
    const tab = button(label, glyph, () => {
      view = key
      render()
    })
    tab.dataset.view = key
    tabs.append(tab)
  }
  function render() {
    for (const tab of tabs.querySelectorAll('button'))
      tab.setAttribute('aria-pressed', String(tab.dataset.view === view))
    total.replaceChildren(text('Всего доставлено'), element('strong', '', money(data.total)))
    if (view === 'overview') {
      content.replaceChildren(overview(data, id => {
        selected.runs = id
        view = 'runs'
        render()
      }))
      return
    }
    if (view === 'events') {
      content.replaceChildren(journal(data))
      return
    }
    const runs = view === 'runs'
    const items: Summary[] = runs
      ? missions(data)
      : Object.entries(data.stats).map(([v, s]) => ({ ...s, id: +v, versions: [+v] }))
    if (!items.length) {
      content.replaceChildren(
        empty(
          runs
            ? 'Отправь рой на карту, чтобы увидеть результаты экспедиции.'
            : 'Результаты версий появятся после первого выпуска роя.',
        ),
      )
      return
    }
    const order = selector(
      'Сортировка',
      [
        ['number', runs ? 'Сначала новые' : 'По номеру версии'],
        ['income', 'По доставке'],
        ['rate', 'По темпу добычи'],
      ],
      sort,
      (key) => {
        sort = key
        delete selected[view]
        render()
        content.querySelector('select')?.focus()
      },
    )
    items.sort(
      (a, b) =>
        (sort === 'income' ? b.income - a.income : sort === 'rate' ? rate(b) - rate(a) : 0) ||
        b.id - a.id,
    )
    const value = (row: Summary) => (sort === 'rate' ? rate(row) : row.income)
    const peak = Math.max(...items.map(value))
    const label = (row: Summary) => (runs ? 'Экспедиция №' + row.id : version(data, row.id))
    const menu = selector(
      runs ? 'Выбери экспедицию' : 'Выбери версию',
      items.map((row) => [String(row.id), label(row)]),
      '',
      (id) => choose(+id),
    )
    menu.className = 'rh-picker'
    const choices = div('rh-choices')
    const left = div('rh-side', div('rh-filters', order, menu), choices)
    const right = div('rh-right')
    right.setAttribute('aria-live', 'polite')
    const buttons = new Map<number, HTMLButtonElement>()
    function choose(id: number) {
      const row = items.find((r) => r.id === id) ?? items[0]
      selected[view] = row.id
      menu.value = String(row.id)
      for (const [key, node] of buttons) node.setAttribute('aria-pressed', String(key === row.id))
      right.replaceChildren('crew' in row ? missionPanel(data, row as Mission) : versionPanel(data, row))
      right.scrollTop = 0
    }
    for (const row of items) {
      const active = runs && (row.id === data.active || !!data.activeMaps?.[row.id])
      const btn = button('', '', () => choose(row.id), 'rh-option')
      const identity = div('rh-ident', element('strong', '', label(row)))
      if (active) identity.append(badge('На карте', true))
      const stat = div(
        'rh-option-stat',
        text(sort === 'rate' ? money(value(row)) + ' / мин' : money(value(row))),
        text(trips(row.trips)),
      )
      if (runs) {
        const mission = row as Mission
        const caption = mission.startedAt
          ? day(mission.startedAt) + ' · ' + time(mission.startedAt)
          : row.versions.map((v) => version(data, v)).join(', ')
        identity.append(text([data.activeMaps?.[row.id]?.name, caption].filter(Boolean).join(' · '), 'rh-sub'))
      }
      btn.title =
        sort === 'rate'
          ? 'Темп одного юнита в минуту относительно лучшего результата'
          : 'Доставка относительно максимума в списке'
      const main = div('rh-opt-main', identity, stat, meter(peak ? value(row) / peak : 0, false))
      if (!runs) btn.append(thumbnail(data.versions[row.id]?.look))
      btn.append(main)
      buttons.set(row.id, btn)
      choices.append(btn)
    }
    content.replaceChildren(div('rh-columns', left, right))
    choose(selected[view] ?? items[0].id)
    const current = buttons.get(selected[view]!)!
    if (current.offsetTop + current.offsetHeight > choices.clientHeight)
      choices.scrollTop = current.offsetTop
  }
  function show(next: Report) {
    if (!data && Object.keys(next.activeMaps ?? {}).length > 1) view = 'overview'
    else if (!data && !next.lives.length && next.active == null && Object.keys(next.stats).length)
      view = 'versions'
    data = next
    render()
    tabs.hidden = false
  }
  function countdown(retry: boolean) {
    if (!dialog.open) return
    const seconds = Math.ceil((state.next - Date.now()) / 1000)
    if (seconds <= 0) {
      refresh.disabled = false
      if (retry) void load()
      else status.textContent = 'Данные на ' + time(state.saved!.at, true)
      return
    }
    const stamp = state.limited
      ? 'Лимит обновлений · '
      : retry
        ? ''
        : 'Данные на ' + time(state.saved!.at, true) + ' · '
    status.textContent = stamp + (retry ? 'Обновим через ' : 'Можно обновить через ') + seconds + ' с'
    if (!data && state.limited && !content.childElementCount)
      content.append(empty('Слишком много обновлений. История откроется автоматически.'))
    timer = window.setTimeout(() => countdown(retry), 1000)
  }
  async function load() {
    if (refresh.disabled || !dialog.open) return
    refresh.disabled = true
    tabs.hidden = !data
    if (Date.now() < state.next) return countdown(true)
    state.limited = false
    if (!data) content.replaceChildren()
    state.next = Date.now() + 3000
    status.textContent = 'Получаем сводку…'
    try {
      const next = await request('history/report')
      if (!dialog.open) return
      show(next)
      state.saved = { report: next, at: Date.now() }
      countdown(false)
    } catch (error) {
      if (!dialog.open) return
      if (
        error instanceof Error &&
        (('status' in error && error.status === 429) ||
          error.message.startsWith('Слишком много запросов'))
      ) {
        state.limited = true
        state.next = Date.now() + 60000
        return countdown(true)
      }
      state.next = 0
      if (!data) content.replaceChildren(empty('Не удалось загрузить историю экспедиций.'))
      status.replaceChildren(
        state.saved
          ? 'Сбой обновления. Данные на ' + time(state.saved.at, true)
          : 'Не удалось обновить отчёт.',
        button('Повторить', '', () => void load()),
      )
      refresh.disabled = false
    }
  }
  if (state.saved) {
    show(state.saved.report)
    // Let the new report select the latest expedition unless the player picks one.
    delete selected[view]
  }
  void load()
}
