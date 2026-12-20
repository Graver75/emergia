import { catalogBase, outputs } from '../brain/net'
import './mentorPanel.css'
function el(tag, cls = '', text = '') {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
const marks = {
  inspectSpecies: '⌬',
  compareFrozen: '◫',
  episodeSummary: '◷',
  expeditionStats: '◈',
  researchPath: '⎔',
  planLesson: '▷',
  proposeDesign: '◇',
  measureSignal: '∿',
  previewWorld: '◎',
  reply: '✦',
}
export function panel(kind, title, sub) {
  const p = el('article', 'card telemetry ' + kind)
  const h = el('div', 'teleTitle')
  h.append(el('span', 'teleMark', marks[kind] ?? '✦'), el('b', '', title), el('i', 'stripes'))
  p.append(h)
  if (sub) p.append(el('small', 'teleSub', sub))
  return p
}
export function line(label, value, tone = '') {
  const e = el('div', 'readout ' + tone)
  e.append(el('span', '', label), el('strong', '', value))
  return e
}
export function metrics(entries) {
  const e = el('div', 'gauges')
  for (const [k, v] of entries) {
    const m = el('div')
    m.append(el('small', '', k), el('strong', '', v))
    e.append(m)
  }
  return e
}
export function gauge(label, value, total, unit = '') {
  const row = line(label, value + ' / ' + total + unit)
  if (total > 0) {
    const bar = el('div', 'meter'),
      level = el('div')
    level.style.width = Math.max(0, Math.min(100, (100 * value) / total)) + '%'
    bar.append(level)
    row.append(bar)
  }
  return row
}
function diagram(s) {
  const box = el('div', 'scope')
  const layers = [s.wires.length, ...s.hidden, s.outputs.length]
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 360 94')
  svg.setAttribute('aria-hidden', 'true')
  function draw(tag, attrs) {
    const n = document.createElementNS(svg.namespaceURI, tag)
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
    svg.append(n)
    return n
  }
  const cols = layers.map((size, i) => {
    const n = Math.min(8, size)
    return Array.from({ length: n }, (_, j) => [
      40 + (280 * i) / (layers.length - 1),
      46 + (j - (n - 1) / 2) * Math.min(24, 72 / Math.max(1, n - 1)),
    ])
  })
  const palette = cols.map((_, i) => (!i ? '#62dffa' : i === cols.length - 1 ? '#ffc472' : '#62f1c6'))
  for (let i = 1; i < cols.length; i++) {
    for (const [x, y] of cols[i - 1])
      for (const [u, v] of cols[i]) {
        const mid = (x + u) / 2
        draw('path', {
          d: 'M' + x + ' ' + y + ' C' + mid + ' ' + y + ' ' + mid + ' ' + v + ' ' + u + ' ' + v,
          fill: 'none',
          stroke: palette[i],
          'stroke-opacity': 0.21,
          'stroke-width': 0.8,
        })
      }
  }
  cols.forEach((col, i) =>
    col.forEach(([cx, cy]) => {
      draw('circle', { cx, cy, r: 4, fill: '#0e2534', stroke: palette[i] })
      draw('circle', { cx, cy, r: 1.75, fill: palette[i] })
    }),
  )
  box.append(svg)
  box.title = 'Схема слоёв. До восьми точек на слой. Числа показывают точный размер.'
  box.append(
    metrics([
      ['Входы', layers[0]],
      ['Скрытые слои', s.hidden.join(' × ') || '—'],
      ['Команды', layers.at(-1)],
    ]),
  )
  return box
}
export function command(k) {
  return (
    { fx: 'Тяга X', fy: 'Тяга Y', turn: 'Поворот' }[k] ?? outputs.find((o) => o.key === k)?.label ?? k
  )
}
export function architecture(row, { spec: s, audit, fleet }) {
  row.append(diagram(s))
  const groups = new Map()
  for (const id of s.wires) {
    const w = catalogBase.wires[id]
    if (!w) continue
    if (!groups.has(w.group)) groups.set(w.group, [])
    groups.get(w.group).push(w.label)
  }
  const rack = el('div', 'signalRack')
  const desc = el('small', 'signalDesc')
  desc.hidden = true
  for (const [group, values] of groups) {
    const label = catalogBase.inputs.find((i) => i.key === group)?.label ?? group
    const b = el('button', 'channel', label + ' · ' + values.length)
    b.type = 'button'
    b.setAttribute('aria-expanded', 'false')
    b.onclick = () => {
      const expand = b.getAttribute('aria-expanded') === 'false'
      for (const c of rack.children) c.setAttribute('aria-expanded', 'false')
      b.setAttribute('aria-expanded', String(expand))
      desc.textContent = values.join(' · ')
      desc.hidden = !expand
    }
    rack.append(b)
  }
  row.append(rack, desc, line('Управление', s.outputs.map(command).join(' · ') || 'Нет команд'))
  if (s.wires.includes(95) && s.wires.includes(96))
    row.append(
      line(
        'Цель навигации',
        { marker: 'Метка Оператора', scout: 'Сообщение разведчика' }[s.kit?.source] ?? 'Своя база',
      ),
    )
  if (audit) {
    row.append(el('h4', '', 'Аудит сигналов'))
    for (const a of audit) {
      const ok = !a.missing.length
      row.append(
        line(a.task, ok ? '✓ Подключены' : '＋ Добавить ' + a.missing.length, ok ? 'ok' : 'warn'),
      )
      if (!ok) row.append(el('small', 'missing', a.missing.join(' · ')))
    }
  }
  if (fleet) {
    const f = line('Рой с нуля', 'до ' + fleet.count + ' шт.', 'fleet')
    const dots = el('span', 'fleetSlots')
    for (let i = 0; i < fleet.count; i++) dots.append(el('i'))
    f.append(dots, el('small', '', 'Лимит · ' + fleet.limits.join(', ')))
    row.append(f)
  }
}
// Build text nodes only. Model responses may contain arbitrary markup.
function inline(parent, text) {
  for (const part of text.split(/(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\n]+\*)/g)) {
    if (/^(?:\*\*|__)/.test(part) && part.length > 4) parent.append(el('strong', '', part.slice(2, -2)))
    else if (part.startsWith('\x60') && part.endsWith('\x60') && part.length > 2)
      parent.append(el('code', '', part.slice(1, -1)))
    else if (/^\*[^*]+\*$/.test(part)) parent.append(el('em', '', part.slice(1, -1)))
    else parent.append(part)
  }
}
export function reply(text, model) {
  const p = panel('reply', 'Наставник', null)
  p.firstChild.lastChild.before(el('small', 'modelTag', model))
  let list = null,
    table = null,
    code = null
  for (let raw of text.split(/\r?\n/)) {
    const s = raw.trim()
    if (s.startsWith('\x60\x60\x60')) {
      if (code) code = null
      else {
        code = el('pre')
        p.append(code)
      }
      list = table = null
      continue
    }
    if (code) {
      code.append(raw + '\n')
      continue
    }
    if (!s || /^[-*_]{3,}$/.test(s)) {
      list = table = null
      continue
    }
    if (s.startsWith('|') && s.endsWith('|')) {
      list = null
      if (/^[|: -]+$/.test(s)) continue
      const first = !table
      if (first) {
        const wrap = el('div', 'tableWrap')
        table = el('table')
        wrap.append(table)
        p.append(wrap)
      }
      const tr = el('tr')
      for (const cell of s.slice(1, -1).split('|')) {
        const c = el(first ? 'th' : 'td')
        inline(c, cell.trim())
        tr.append(c)
      }
      table.append(tr)
      continue
    }
    table = null
    const item = s.match(/^([-*•+]|\d+[.)])\s+(.+)/)
    if (item) {
      const tag = /^\d/.test(item[1]) ? 'ol' : 'ul'
      if (list?.localName !== tag) {
        list = el(tag)
        p.append(list)
      }
      const li = el('li')
      inline(li, item[2])
      list.append(li)
      continue
    }
    list = null
    const n = el(/^#{1,6}\s/.test(s) ? 'h4' : s.startsWith('>') ? 'blockquote' : 'p')
    inline(n, s.replace(/^(?:#{1,6}\s+|>\s*)/, ''))
    p.append(n)
  }
  return p
}

export function resizePanel(dialog) {
  const key = 'emergia.mentor.width'
  const handle = el('div', 'mentorGrip')
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'vertical')
  handle.setAttribute('aria-label', 'Ширина панели наставника')
  handle.title = 'Потяни за край · двойной щелчок вернёт исходную ширину'
  handle.tabIndex = 0
  dialog.append(handle)
  let width = 510,
    drag
  try {
    width = Number(localStorage.getItem(key)) || 510
  } catch {}
  function apply(w) {
    width = Math.round(Math.max(420, Math.min(w, innerWidth - 32)))
    dialog.style.setProperty('--mentor-width', width + 'px')
    handle.setAttribute('aria-valuemin', '420')
    handle.setAttribute('aria-valuenow', width)
    handle.setAttribute('aria-valuemax', Math.max(420, innerWidth - 32))
  }
  function store() {
    try {
      localStorage.setItem(key, String(width))
    } catch {}
  }
  handle.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return
    drag = { id: e.pointerId, x: e.clientX, w: dialog.offsetWidth }
    handle.setPointerCapture(e.pointerId)
    dialog.classList.add('resizing')
  }
  handle.onpointermove = (e) => {
    if (drag?.id === e.pointerId) apply(drag.w + drag.x - e.clientX)
  }
  handle.onlostpointercapture = () => {
    drag = null
    dialog.classList.remove('resizing')
    store()
  }
  handle.ondblclick = () => {
    apply(510)
    store()
  }
  handle.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(e.key)) return
    e.preventDefault()
    apply(
      { Home: 420, End: innerWidth - 32, Enter: 510 }[e.key] ??
        dialog.offsetWidth + (e.key === 'ArrowLeft' ? 32 : -32),
    )
    store()
  }
  const adapt = () => {
    if (innerWidth > 600) apply(width)
  }
  window.addEventListener('resize', adapt)
  adapt()
}

export function signalBoard(before, after) {
  const board = el('div', 'signalBoard')
  const header = el('div', 'wireTitle')
  const prev = new Set(before),
    next = new Set(after)
  const ids = [...new Set([...before, ...after])].sort((a, b) => a - b)
  const groups = new Map()
  const counts = { added: 0, kept: 0, removed: 0 }
  for (const id of ids) {
    const wire = catalogBase.wires[id]
    if (!wire) continue
    const prefix = wire.label.match(/^(круг|купол|было|касание) (\d+) /)
    const group = prefix ? prefix[1] + ' ' + prefix[2] : wire.group
    const caption = prefix
      ? prefix[1].replace('было', 'память') + ' ' + prefix[2]
      : ({ body: 'Корпус', point: 'Точка', marker: 'Маркер', lidar: 'Лидар' }[group] ?? group)
    if (!groups.has(group)) {
      const lane = el('div', 'wireLane')
      const title = el('span', 'wireLabel', caption)
      const inputs = el('div', 'wireInputs')
      lane.append(title, inputs)
      groups.set(group, { lane, inputs })
    }
    const state = !next.has(id) ? 'removed' : prev.has(id) ? 'kept' : 'added'
    counts[state]++
    const short = wire.label.replace(prefix?.[0] ?? /^маркер |^точка /, '')
    const chip = el('span', 'wireChip ' + state)
    const symbol = { added: '+', kept: '•', removed: '−' }[state]
    const description = { added: 'Подключится', kept: 'Останется', removed: 'Отключится' }[state]
    chip.append(el('i', '', symbol), short)
    chip.title = description + ' · ' + wire.label
    chip.setAttribute('aria-label', chip.title)
    groups.get(group).inputs.append(chip)
  }
  header.append(el('b', '', 'Сигналы'), el('span', 'wireTotal', before.length + ' → ' + after.length))
  const legend = el('div', 'wireLegend')
  for (const [key, text] of [
    ['added', '+ Новые'],
    ['kept', '• Без изменений'],
    ['removed', '− Снятые'],
  ]) {
    if (counts[key]) legend.append(el('span', key, text + ' ' + counts[key]))
  }
  board.append(header, legend, ...Array.from(groups.values(), (g) => g.lane))
  return board
}

export function attachment(item, target, description = '') {
  const kind =
    { local: 'Сеть', version: 'Версия', episode: 'Запись', blueprint: 'Схема', tech: 'Наука' }[
      item.type
    ] ?? 'Объект'
  const symbol = { local: '∿', version: '◈', episode: '▷', blueprint: '◇', tech: '✧' }[item.type] ?? '@'
  const title = item.label.replace(/^(Снимок схемы|Эпизод|Наука) · /, '') + description
  const chip = target ?? el('span')
  chip.classList.add('sampleChip', item.type)
  chip.append(el('i', '', symbol), el('span', '', title))
  if (target) chip.append(el('i', 'removeSample', '×'))
  chip.title = kind + ' · ' + title
  chip.setAttribute('aria-label', (target ? 'Открепить · ' : '') + chip.title)
  return chip
}
export function costStrip(t, status) {
  const bar = el('div', 'costStrip')
  bar.dataset.state = t.state
  const level = el('span', 'creditMeter')
  const fill = el('i')
  fill.style.width = (t.budget > 0 ? Math.min(100, (t.spent / t.budget) * 100) : 0) + '%'
  level.append(fill)
  bar.append(
    el('span', 'jobState', status),
    level,
    el('span', 'usage', t.spent + ' / ' + t.budget + ' кр.'),
  )
  bar.title = t.model.name + ' · Расход за вопрос и его лимит'
  return bar
}
