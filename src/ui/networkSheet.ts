import { catalogBase, type Spec } from '../brain/net'
import { gateSignals } from '../brain/routes'
import { destinations, removeLayer, removeNeuron } from '../brain/links'
import { describe } from '../engine/design'
import { cosIcon } from './cosmos'
import { signalInfo } from './discovery'
import {
  changeLink,
  clearRow,
  finishWiring,
  moveNeuron,
  pathFor,
  putPath,
  rowFor,
  wireLayer,
  type Edge,
} from './wiring'
import './networkSheet.css'

type Entry = { key: string; label: string }
type Config = { width: number; layers: number; groups: Entry[]; activations: Entry[]; outputs: Entry[] }
type Point = { x: number; y: number }
type Pin = Point & {
  id: string
  kind: 'input' | 'neuron' | 'output'
  index: number
  layer: number
  label: string
  w: number
  el: HTMLButtonElement
}
type Link = Edge & { start: Pin; end: Pin; path: Path2D; skip: boolean }
const sky = '#72caff',
  mint = '#53eed4',
  lilac = '#bf9dff',
  amber = '#ffbf70'
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi))
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const n = document.createElement(tag)
  n.className = cls
  n.textContent = text
  return n
}
function button(text: string, fn: () => void, cls = '', icon = '', title = text) {
  const n = el('button', cls, text)
  n.type = 'button'
  if (icon) n.insertAdjacentHTML('afterbegin', cosIcon(icon, 17))
  n.title = title
  n.setAttribute('aria-label', title)
  n.onclick = fn
  return n
}
function select(label: string, items: [string, string][], value: string, fn: (v: string) => void) {
  const n = el('select')
  n.setAttribute('aria-label', label)
  for (const [k, text] of items) n.add(new Option(text, k))
  n.value = value
  n.onchange = () => fn(n.value)
  return n
}
const layerName = (l: number) => (l === -1 ? 'Команды' : 'Слой ' + (l + 1))
const num = (n: number) => String(n).padStart(2, '0')
const pos = (n: HTMLElement, x: number, y: number, w: number) => {
  Object.assign(n.style, { left: x + 'px', top: y + 'px', width: w + 'px' })
}
export function openSheet(original: Spec, cfg: Config, apply: (spec: Spec) => void) {
  if (!original.wires.length || !original.outputs.length) return
  let s = structuredClone(original)
  type State = { s: Spec; focus: string }
  const undo: State[] = [],
    redo: State[] = []
  let focus = '',
    hover = '',
    edge: Link | undefined,
    solo = false
  const root = el('dialog', 'network-sheet')
  root.setAttribute('aria-label', 'Полноэкранная нейросхема')
  const header = el('header', 'ns-header'),
    brand = el('div', 'ns-brand'),
    stats = el('div', 'ns-stats')
  brand.innerHTML = cosIcon('net', 24)
  brand.append(el('strong', '', 'Нейросхема'), el('span', '', s.name))
  const back = button('', () => history(undo, redo), '', 'history', 'Отменить правку · Ctrl+Z')
  const again = button('', () => history(redo, undo), 'ns-redo', 'history', 'Повторить · Ctrl+Shift+Z')
  const save = button(
    'Применить',
    () => {
      try {
        finishWiring(s)
        if (
          structureChanged() &&
          !confirm(
            'Изменились скрытые слои. Для новой схемы потребуются новые веса. Применить к черновику?',
          )
        )
          return
        apply(s)
        root.close()
      } catch (e) {
        say((e as Error).message)
      }
    },
    'ns-apply',
    'check',
  )
  const close = () => {
    if (!undo.length || confirm('Закрыть лист без применения правок?')) root.close()
  }
  const sideToggle = button(
    '',
    () => {
      root.classList.toggle('ns-hide')
      resize()
    },
    '',
    'settings',
    'Настройки узла',
  )
  header.append(
    brand,
    stats,
    back,
    again,
    sideToggle,
    save,
    button('', close, '', 'cross', 'Закрыть без применения'),
  )
  const stage = el('div', 'ns-stage'),
    plane = el('div', 'ns-plane'),
    canvas = el('canvas', 'ns-lines')
  const ctx = canvas.getContext('2d')!
  const side = el('aside', 'ns-side'),
    tools = el('div', 'ns-toolbar'),
    searchBox = el('div', 'ns-search')
  const search = el('input')
  search.type = 'search'
  search.placeholder = 'Найти сигнал или узел'
  search.setAttribute('aria-label', search.placeholder)
  const results = el('div', 'ns-results')
  searchBox.innerHTML = cosIcon('search', 16)
  searchBox.append(search, results)
  const filter = button(
    'Только выбранное',
    () => {
      solo = !solo
      filter.setAttribute('aria-pressed', String(solo))
      redraw()
    },
    'ns-filter',
    'eye',
    'Показывать только связи выбранного узла',
  )
  const add = button(
    'Слой',
    () => {
      change(
        (next) => {
          next.cuts = next.cuts?.filter(([l, f]) => l !== -1 || f < 0)
          next.hidden.push(Math.min(8, cfg.width))
          next.activations.push('tanh')
        },
        'h' + s.hidden.length + '-0',
      )
      fit()
    },
    '',
    'plus',
    'Добавить слой',
  )
  tools.append(searchBox, filter, add)
  const zooms = el('div', 'ns-zooms')
  const percent = button('100%', () => zoom(1), 'ns-percent', '', 'Масштаб 100%')
  zooms.append(
    button('−', () => zoom(scale / 1.2), '', '', 'Уменьшить'),
    percent,
    button('+', () => zoom(scale * 1.2), '', '', 'Увеличить'),
    button('Вся схема', () => fit(), '', 'expand'),
  )
  const radar = el('canvas', 'ns-radar')
  radar.width = 300
  radar.height = 190
  radar.title = 'Перетащи рамку, чтобы перейти к другой части схемы'
  const note = el('div', 'ns-toast')
  note.setAttribute('role', 'status')
  const warning = el('div', 'ns-warn', 'Слои изменились · веса будут сброшены')
  stage.append(canvas, plane, tools, zooms, radar, note, warning)
  root.append(header, stage, side)
  document.body.append(root)
  root.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  let toast = 0,
    frame = 0,
    dpr = 1
  const say = (text: string) => {
    note.textContent = text
    clearTimeout(toast)
    toast = window.setTimeout(() => (note.textContent = ''), 3600)
  }
  const structureChanged = () =>
    s.hidden.join() !== original.hidden.join() || s.activations.join() !== original.activations.join()
  const pins = new Map<string, Pin>()
  let edges: Link[] = [],
    width = 0,
    height = 0,
    scale = 1,
    tx = 0,
    ty = 0,
    w = 0,
    h = 0
  let fitMode: 'start' | 'all' | undefined
  const groupOf = (i: number) => catalogBase.wires[i].group
  const signal = (i: number) => signalInfo(i, s.kit?.source)
  const command = (k: string) => cfg.outputs.find((o) => o.key === k)?.label ?? k
  const wireId = (i: number) => 'i' + i
  const targetId = (l: number, i: number | string) => (l < 0 ? 'o' + i : 'h' + l + '-' + i)
  const nextLayer = (l: number) => (l + 1 === s.hidden.length ? -1 : l + 1)
  const source = (p: Pin) => (p.kind === 'input' ? ~p.index : p.index)
  const target = (p: Pin) => (p.kind === 'output' ? s.outputs[p.index] : p.index)
  const layers = () => [...s.hidden.map((_, i) => i), -1]
  function history(from: State[], to: State[]) {
    const prior = from.pop()
    if (!prior) return
    to.push({ s, focus })
    s = prior.s
    focus = prior.focus
    render()
  }
  function change(fn: (next: Spec) => void, id = focus) {
    const next = structuredClone(s)
    try {
      fn(next)
      finishWiring(next)
    } catch (e) {
      say((e as Error).message)
      inspect()
      return
    }
    if (JSON.stringify(s) === JSON.stringify(next)) return
    undo.push({ s, focus })
    if (undo.length > 80) undo.shift()
    redo.length = 0
    s = next
    focus = id
    render()
  }
  function pin(
    kind: Pin['kind'],
    x: number,
    y: number,
    w: number,
    index: number,
    layer: number,
    label: string,
  ) {
    const id =
      kind === 'input' ? wireId(index) : targetId(layer, kind === 'output' ? s.outputs[index] : index)
    const n = button('', () => choose(id), 'ns-pin ns-' + kind, '', label)
    n.dataset.node = id
    n.dataset.layer = String(layer)
    const p = { kind, index, layer, x, y, w, el: n, id, label }
    pins.set(id, p)
    pos(n, x, y, w)
    if (kind !== 'input') n.append(el('i', 'ns-port ns-in'))
    if (kind === 'neuron') {
      n.textContent = ''
      n.append(el('i', 'ns-port ns-in'), el('b', '', String(index + 1)))
      n.title = label + ' · перетащи в другой слой'
    } else {
      const text = el('span', '', label)
      n.append(text)
      if (kind === 'input') {
        const r = pathFor(s, index)
        if (r.gate != null) n.append(el('b', 'ns-gate', r.invert ? '◇ 0' : '◇ 1'))
        if (r.to.length !== 1 || r.to[0] !== 0) n.classList.add('ns-routed')
        n.title =
          label +
          ' · ' +
          r.to.map(layerName).join(' + ') +
          (r.gate != null ? ' · ' + signal(r.gate).label + ' = ' + (r.invert ? 0 : 1) : '')
      }
    }
    if (kind !== 'output') {
      const dot = el('i', 'ns-port ns-out')
      dot.title = 'Протяни связь к узлу или заголовку слоя'
      n.append(dot)
    }
    n.onpointerenter = () => {
      if (!drag) {
        hover = id
        redraw()
      }
    }
    n.onpointerleave = () => {
      if (hover === id) {
        hover = ''
        redraw()
      }
    }
    n.onfocus = () => {
      if (n.matches(':focus-visible')) {
        choose(id)
        reveal(p)
      }
    }
    plane.append(n)
    return p
  }
  function build() {
    pins.clear()
    edges = []
    plane.replaceChildren()
    // Each signal has one physical card, just before its earliest live destination.
    // The output heads come after all hidden layers even though their key is -1.
    const arrivals = new Map<number, number>()
    const local = new Map<number, number[]>()
    for (const l of layers()) if (l !== 0) local.set(l, [])
    for (const i of s.wires) {
      const first = layers().find((l) => rowFor(s, ~i, l).length) ?? 0
      arrivals.set(i, first)
      local.get(first)?.push(i)
    }
    const groups = cfg.groups
      .map((g) => ({
        ...g,
        wires: s.wires.filter((i) => arrivals.get(i) === 0 && groupOf(i) === g.key),
      }))
      .filter((g) => g.wires.length)
    // Keep a common row grid so links can pass between adjacent columns.
    const banks: (typeof groups)[] = []
    const total = groups.reduce((n, g) => n + g.wires.length + 1, 0)
    const bankCount = Math.min(5, Math.max(1, Math.ceil(total / 22)))
    const rows = Math.ceil((total + bankCount - 1) / bankCount)
    const rowCount = (bank: typeof groups) => bank.reduce((n, g) => n + g.wires.length + 1, 0)
    for (const g of groups) {
      const ids = [...g.wires]
      while (ids.length) {
        let bank = banks.at(-1)
        const left = rows - (bank ? rowCount(bank) : 0)
        if (!bank || left < 2 || (left < 4 && ids.length >= left && banks.length < bankCount)) {
          bank = []
          banks.push(bank)
        }
        let take = banks.length === bankCount ? ids.length : bank.length ? left - 1 : rows - 1
        // Avoid leaving the last member of a sensor family alone in the next column.
        if (ids.length > take) {
          const family = (i: number) => signal(i).label.split(' · ').slice(0, -1).join(' · ')
          const name = family(ids[take])
          if (
            name &&
            name === family(ids[take - 1]) &&
            (ids.length === take + 1 || name !== family(ids[take + 1]))
          )
            take++
        }
        bank.push({ ...g, wires: ids.splice(0, take) })
      }
    }
    const multi = banks.length > 1
    const bankWidth = multi ? 248 : 0,
      cardWidth = multi ? 216 : 234,
      step = multi ? 39 : 40
    const lastBankX = (banks.length - 1) * bankWidth
    const maxRows = Math.max(0, ...banks.map(rowCount))
    const pitch = multi ? 252 : 320
    const columns = [lastBankX + (multi ? 400 : 443)]
    const localWidth = 190
    const clearance = (l: number) => (l === -1 ? 166 : 112)
    const radius = (l: number) => (l === -1 ? (s.outputs.length - 1) * 33 : (s.hidden[l] - 1) * 34)
    const offset = (l: number) =>
      Math.max(radius(l), radius(l === -1 ? s.hidden.length - 1 : l - 1)) + 66
    let extent = Math.max(240, (maxRows * step) / 2, ...layers().map((l) => radius(l) + 100))
    for (const [l, ids] of local) {
      const gap = ids.length ? localWidth + clearance(l) + 144 : l === -1 ? (multi ? 284 : 322) : pitch
      columns.push(columns.at(-1)! + gap)
      if (ids.length) extent = Math.max(extent, offset(l) + Math.ceil(ids.length / 2) * step)
    }
    const end = columns.at(-1)! - 82
    const bypass = extent + 20
    height = (extent + 48) * 2
    width = end + 165
    plane.style.width = width + 'px'
    plane.style.height = height + 'px'
    plane.classList.toggle('ns-multi', multi)
    banks.forEach((bank, b) => {
      let y = height / 2 + (Math.floor((maxRows - rowCount(bank)) / 2) - maxRows / 2) * step
      for (const g of bank) {
        const label = el('div', 'ns-group')
        label.innerHTML = cosIcon(
          g.key === 'body'
            ? 'hex'
            : g.key === 'marker'
              ? 'flag'
              : g.key === 'operator'
                ? 'pilot'
                : 'aim',
          15,
        )
        label.append(el('b', '', g.label), el('small', '', num(g.wires.length)))
        pos(label, b * bankWidth, y + 4, cardWidth)
        plane.append(label)
        y += step
        for (const i of g.wires) {
          const p = pin('input', b * bankWidth, y + step / 2, cardWidth, i, -2, signal(i).label)
          if (p.label.startsWith(g.label + ' · '))
            p.el.querySelector('span')!.textContent = p.label.slice(g.label.length + 3)
          y += step
        }
      }
    })
    // Mirror late inputs around the dense fan of connections between two layers.
    for (const [l, ids] of local) {
      const x = columns[l === -1 ? s.hidden.length : l] - clearance(l) - localWidth
      ids.forEach((i, j) => {
        const distance = offset(l) + Math.floor(j / 2) * step
        const y = height / 2 + (j % 2 ? distance : -distance)
        pin('input', x, y, localWidth, i, -2, signal(i).label)
      })
    }
    const headerAt = (layer: number, x: number, y: number, detail: string) => {
      const header = button(
        '',
        () => choose(targetId(layer, layer < 0 ? s.outputs[0] : 0)),
        'ns-layer',
        layer < 0 ? 'pilot' : 'layer',
        layerName(layer),
      )
      header.append(el('b', '', layerName(layer)), el('small', '', detail))
      header.dataset.layer = String(layer)
      pos(header, x - 84, y, 168)
      plane.append(header)
    }
    for (const [l, count] of s.hidden.entries()) {
      const x = columns[l],
        y = (height - count * 68) / 2
      headerAt(l, x, y - 52, count + ' · ' + s.activations[l])
      for (let j = 0; j < count; j++)
        pin('neuron', x - 22, y + 34 + j * 68, 44, j, l, layerName(l) + ' · Нейрон ' + (j + 1))
    }
    const top = (height - s.outputs.length * 66) / 2
    headerAt(-1, end + 82, top - 53, String(s.outputs.length))
    s.outputs.forEach((key, i) => pin('output', end, top + 33 + i * 66, 165, i, -1, command(key)))
    for (const a of pins.values()) {
      if (a.kind === 'output') continue
      const from = source(a)
      const ls = a.kind === 'input' ? pathFor(s, a.index).to : [nextLayer(a.layer)]
      for (const l of ls)
        for (const to of rowFor(s, from, l)) {
          const b = pins.get(targetId(l, to))!
          let x = a.x + a.w
          const path = new Path2D()
          path.moveTo(x, a.y)
          let origin = a.y
          if (from < 0 && a.x < lastBankX) {
            const lane = a.y - step / 2 + (a.x === 0 ? -1.4 : 1.4)
            path.bezierCurveTo(x + 19, a.y, x + 9, lane, x + 27, lane)
            x = lastBankX + cardWidth + 12
            path.lineTo(x, lane)
            origin = lane
          }
          const dx = b.x - x
          const skip = from < 0 && l !== 0
          const first = arrivals.get(a.index)
          if (skip && first !== l) {
            const sign = a.y < height / 2 ? -1 : 1
            const via = height / 2 + sign * (bypass + (a.index % 7) * 3)
            const sx = x + (first === 0 ? 48 : 12),
              ex = l === -1 ? end - 60 : columns[l] - 96
            path.bezierCurveTo(sx, origin, sx, via, sx + 36, via)
            path.lineTo(ex - 36, via)
            path.bezierCurveTo(ex, via, ex, via, ex, via - sign * 36)
            path.bezierCurveTo(ex, b.y, ex, b.y, b.x, b.y)
          } else if (skip) {
            const lane = b.x - (l < 0 ? 48 : 74)
            path.bezierCurveTo(lane, origin, lane, b.y, b.x, b.y)
          } else path.bezierCurveTo(x + dx * 0.48, origin, x + dx * 0.52, b.y, b.x, b.y)
          edges.push({ from, layer: l, to, start: a, end: b, path, skip })
        }
    }
  }

  const info = (text: string) => el('p', 'ns-copy', text)
  function choose(id: string, link?: Link) {
    if (focus !== id || link) side.scrollTop = 0
    focus = id
    edge = link
    inspect()
    redraw()
  }
  function inspect() {
    side.replaceChildren()
    const p = pins.get(focus)
    if (!p) return
    const inCount = edges.filter((e) => e.end === p).length
    const outCount = edges.filter((e) => e.start === p).length
    const name = p.kind === 'input' ? 'Сигнал' : p.kind === 'neuron' ? 'Нейрон' : 'Команда'
    const title = el('div', 'ns-kicker', edge ? 'Связь' : name)
    title.insertAdjacentHTML(
      'afterbegin',
      cosIcon(edge ? 'net' : p.kind === 'input' ? 'pulse' : p.kind === 'output' ? 'pilot' : 'hex', 18),
    )
    title.append(button('', () => reveal(p, true), '', 'aim', 'Найти на схеме'))
    side.append(title)
    if (edge) {
      const chosen = edge
      side.append(
        el('h2', '', chosen.start.label),
        el('h3', '', '→ ' + chosen.end.label),
        info('Можно перенести эту связь на другой узел. Остальные связи останутся на месте.'),
      )
      const ls = chosen.from < 0 ? layers() : [chosen.layer]
      const ids = ls.flatMap((l) => destinations(s, l).map((i) => targetId(l, i)))
      const picker = select(
        'Перенести связь',
        ids.map((id) => [id, pins.get(id)!.label]),
        chosen.end.id,
        (id) => {
          const to = pins.get(id)!
          change((n) => {
            changeLink(n, { from: chosen.from, layer: to.layer, to: target(to) }, true)
            changeLink(n, chosen, false)
          }, chosen.start.id)
        },
      )
      side.append(
        el('h4', '', 'Получатель'),
        picker,
        button(
          'Отключить связь',
          () => change((n) => changeLink(n, chosen, false)),
          'ns-remove',
          'cross',
        ),
        button('К узлу', () => choose(focus), '', 'back'),
      )
      return
    }
    const meta = el('div', 'ns-meta')
    if (p.kind !== 'input') meta.append(el('span', '', 'Входящих · ' + inCount))
    if (p.kind !== 'output') meta.append(el('span', '', 'Исходящих · ' + outCount))
    side.append(el('h2', '', p.label), meta)
    if (p.kind === 'input') {
      const id = p.index,
        route = pathFor(s, id)
      side.append(info(signal(id).hint))
      const label = el('h4', '', 'Передавать сигнал')
      const gate = select(
        'Передавать сигнал',
        [
          ['', 'Всегда'],
          ...gateSignals
            .filter((i) => i !== id && s.wires.includes(i))
            .map((i): [string, string] => [String(i), signal(i).label]),
        ],
        String(route.gate ?? ''),
        (v) =>
          change((n) =>
            putPath(n, v ? { wire: id, to: route.to, gate: +v } : { wire: id, to: route.to }),
          ),
      )
      const gates = el('div', 'ns-gates')
      gates.append(gate)
      if (route.gate != null)
        gates.append(
          select(
            'Условие',
            [
              ['1', '1 · да'],
              ['0', '0 · нет'],
            ],
            route.invert ? '0' : '1',
            (v) => change((n) => putPath(n, { ...route, invert: v === '0' })),
          ),
        )
      side.append(label, gates)
      if (route.gate != null)
        side.append(info('При невыполнении условия все получатели этого сигнала видят 0.'))
      if (gate.options.length === 1)
        side.append(info('Для условия включи двоичный вход в конструкторе, например «Мешок полон».'))
    }
    if (p.kind === 'neuron') {
      const l = p.layer
      const bar = el('div', 'ns-step')
      const minus = button(
        '',
        () => change((n) => removeNeuron(n, l, p.index), targetId(l, Math.max(0, p.index - 1))),
        '',
        'cross',
        'Удалить этот нейрон',
      )
      minus.disabled = s.hidden[l] === 1
      const plus = button(
        '',
        () => change((n) => n.hidden[l]++, targetId(l, s.hidden[l])),
        '',
        'plus',
        'Добавить нейрон',
      )
      plus.disabled = s.hidden[l] >= cfg.width
      bar.append(el('span', '', s.hidden[l] + ' нейр.'), minus, plus)
      bar.append(
        select(
          'Функция слоя',
          cfg.activations.filter((a) => !l || a.key !== 'gru').map((a) => [a.key, a.label]),
          s.activations[l],
          (v) => change((n) => (n.activations[l] = v)),
        ),
      )
      side.append(el('h4', '', 'Параметры слоя'), bar)
      if (s.hidden.length > 1) {
        side.append(
          select(
            'Переместить нейрон',
            [
              ['', 'Переместить в слой…'],
              ...s.hidden.flatMap((_, i): [string, string][] =>
                i === l ? [] : [[String(i), layerName(i)]],
              ),
            ],
            '',
            (v) => {
              if (v) moveUnit(p, +v)
            },
          ),
        )
      }
      side.append(
        info(
          'При переносе нейрон получает связи нового слоя. Изменение размера или активации слоя сбросит веса в новой версии.',
        ),
      )
    }
    if (p.kind !== 'output') {
      const from = source(p)
      side.append(el('h4', '', 'Получатели'))
      for (const layer of p.kind === 'input' ? layers() : [nextLayer(p.layer)]) {
        const all = destinations(s, layer),
          active = rowFor(s, from, layer)
        const box = el('div', 'ns-targets')
        const top = el('div', 'ns-tbar')
        const full = active.length === all.length
        const batch = button(
          full ? 'Снять' : 'Все',
          () =>
            change((n) => {
              if (!full) {
                if (from < 0) wireLayer(n, ~from, layer)
                else clearRow(n, from, layer)
              } else for (const to of all) changeLink(n, { layer, from, to }, false)
            }),
          '',
          '',
          (full ? 'Снять все · ' : 'Все · ') + layerName(layer),
        )
        top.append(
          el('b', '', layerName(layer)),
          el('small', '', active.length + ' / ' + all.length),
          batch,
        )
        box.append(top)
        const row = el('div', 'ns-chips')
        for (const to of all) {
          const id = targetId(layer, to)
          const b = button(
            typeof to === 'number' ? String(to + 1) : command(to),
            () => change((n) => changeLink(n, { layer, from, to }, !active.includes(to))),
            '',
            '',
            pins.get(id)!.label,
          )
          b.dataset.target = id
          b.setAttribute('aria-pressed', String(active.includes(to)))
          b.onpointerenter = () => {
            preview = id
            redraw()
          }
          b.onpointerleave = () => {
            preview = ''
            redraw()
          }
          row.append(b)
        }
        box.append(row)
        side.append(box)
      }
      if (p.kind === 'input') {
        side.append(
          button(
            'Сбросить пути входа',
            () =>
              change((n) => {
                putPath(n, { wire: p.index, to: [0] })
                n.cuts = n.cuts?.filter((c) => c[1] !== from)
              }),
            'ns-reset',
            'history',
          ),
        )
      }
    }
    if (p.kind !== 'input') {
      const box = el('details', 'ns-incoming')
      box.open = p.kind === 'output'
      box.append(el('summary', '', 'Входящие связи · ' + inCount))
      for (const e of edges.filter((e) => e.end === p)) {
        const row = el('div', 'ns-lineitem')
        row.append(
          button(e.start.label, () => {
            choose(e.start.id)
            reveal(e.start)
          }),
          button(
            '',
            () => change((n) => changeLink(n, e, false)),
            '',
            'cross',
            'Отключить · ' + e.start.label,
          ),
        )
        box.append(row)
      }
      side.append(box)
      if (p.kind === 'neuron' && s.hidden.length > 1)
        side.append(
          button(
            'Удалить слой ' + (p.layer + 1),
            () => {
              if (confirm('Удалить слой целиком вместе с его связями?'))
                change((n) => removeLayer(n, p.layer), 'h0-0')
            },
            'ns-remove',
            'cross',
          ),
        )
    }
    const help = el('div', 'ns-help')
    help.append(
      el('strong', '', 'Как редактировать'),
      info(
        'Протяни линию из правого порта к узлу или заголовку слоя. Нажми на линию для переноса или удаления.',
      ),
      info(
        'Перетащи сам вход в другой слой, чтобы сменить получателей. Перетащи фон для обзора, колесо меняет масштаб.',
      ),
    )
    side.append(help)
  }
  function moveUnit(p: Pin, l: number) {
    if (p.layer === l || l < 0) return
    const id = targetId(l, s.hidden[l])
    change((n) => moveNeuron(n, p.layer, p.index, l, cfg.width), id)
    const result = pins.get(id)
    if (result) reveal(result)
  }
  function render() {
    const sy = side.scrollTop
    hover = ''
    preview = ''
    edge = undefined
    const oldW = width,
      oldH = height
    build()
    if (fitMode) fit(fitMode === 'start')
    else if (oldW) {
      tx += ((oldW - width) * scale) / 2
      ty += ((oldH - height) * scale) / 2
    }
    if (!pins.has(focus)) focus = wireId(s.routes?.[0]?.wire ?? s.wires[0])
    back.disabled = !undo.length
    again.disabled = !redo.length
    add.disabled = s.hidden.length >= cfg.layers
    warning.hidden = !structureChanged()
    const cost = describe(s)
    stats.replaceChildren()
    for (const [label, value] of [
      ['Входы', s.wires.length],
      ['Нейроны', s.hidden.reduce((a, b) => a + b, 0)],
      ['Связи', cost.links],
      ['Решения', s.kit && !s.kit.classic ? cost.hz + ' Гц' : '10 Гц'],
    ]) {
      const cell = el('span', '', String(label))
      cell.append(el('b', '', String(value)))
      stats.append(cell)
    }
    stats.title =
      'Нагрузка ядра ' +
      Math.round(cost.load) +
      ' / ' +
      cost.core +
      (s.activations[0] === 'gru' ? ' · включая внутренние связи памяти GRU' : '')
    inspect()
    if (root.open && !root.contains(document.activeElement)) root.focus({ preventScroll: true })
    side.scrollTop = sy
    redraw()
  }

  let preview = ''
  function redraw() {
    if (!frame) frame = requestAnimationFrame(draw)
  }
  function draw() {
    frame = 0
    tx = clamp(tx, Math.min(w * 0.25, w - width * scale - 160), w * 0.75)
    ty = clamp(ty, Math.min(h * 0.25, h - height * scale - 100), h * 0.75)
    plane.style.transform = 'translate3d(' + tx + 'px,' + ty + 'px,0) scale(' + scale + ')'
    stage.style.backgroundPosition = tx + 'px ' + ty + 'px'
    const grid = scale * 32 * (scale < 0.55 ? 2 : 1)
    stage.style.backgroundSize = grid + 'px ' + grid + 'px'
    percent.textContent = Math.round(scale * 100) + '%'
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.translate(tx, ty)
    ctx.scale(scale, scale)
    const active = drag?.pin?.id || hover || focus
    const lit = new Set<string>()
    const selected: Link[] = []
    const thin = edges.length > 200 ? 0.105 : 0.21
    ctx.lineWidth = 1 / scale
    ctx.globalAlpha = thin
    let color = ''
    for (const e of edges) {
      const on = edge && !hover ? edge === e : e.start.id === active || e.end.id === active
      if (on) {
        selected.push(e)
        lit.add(e.start.id)
        lit.add(e.end.id)
      } else if (!solo) {
        const c = e.skip ? lilac : '#62c1dc'
        if (color !== c) ctx.strokeStyle = color = c
        ctx.stroke(e.path)
      }
    }
    for (const e of selected) {
      const hit = !preview || e.end.id === preview
      ctx.globalAlpha = hit ? (selected.length > 30 ? 0.56 : 0.91) : 0.18
      ctx.strokeStyle = e.skip ? lilac : e.end.id === active ? sky : mint
      ctx.lineWidth = (edge === e || preview === e.end.id ? 3 : 1.75) / scale
      ctx.stroke(e.path)
      if (hit && selected.length <= 32) {
        const x = e.end.x - 11,
          y = e.end.y
        ctx.beginPath()
        ctx.moveTo(x - 6, y - 3)
        ctx.lineTo(x, y)
        ctx.lineTo(x - 6, y + 3)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
    for (const p of pins.values()) {
      p.el.classList.toggle('picked', p.id === active)
      p.el.classList.toggle('related', lit.has(p.id) || p.id === preview)
      p.el.classList.toggle('faint', solo && p.id !== active && !lit.has(p.id))
      const chosen = String(p.id === focus)
      if (p.el.getAttribute('aria-pressed') !== chosen) p.el.setAttribute('aria-pressed', chosen)
    }
    if (drag?.pin && drag.moved) {
      const a = drag.pin,
        b = world(drag.pt),
        x = a.x + a.w,
        mid = (b.x + x) / 2
      ctx.beginPath()
      ctx.moveTo(x, a.y)
      ctx.bezierCurveTo(mid, a.y, mid, b.y, b.x, b.y)
      ctx.setLineDash([6 / scale, 4 / scale])
      ctx.strokeStyle = drag.port ? mint : lilac
      ctx.lineWidth = 2 / scale
      ctx.stroke()
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.arc(b.x, b.y, 6 / scale, 0, 2 * Math.PI)
      ctx.fillStyle = ctx.strokeStyle
      ctx.fill()
    }
    const m = radar.getContext('2d')!
    m.clearRect(0, 0, 300, 190)
    for (const p of pins.values()) {
      m.fillStyle =
        p.id === active ? 'white' : p.kind === 'input' ? sky : p.kind === 'output' ? amber : mint
      m.fillRect(10 + (p.x / width) * 280, 10 + (p.y / height) * 170, (p.w / width) * 280, 3)
    }
    m.strokeStyle = mint
    m.lineWidth = 2
    m.fillStyle = '#51e3d721'
    const x = clamp(10 - (tx / scale / width) * 280, 2, 298),
      y = clamp(10 - (ty / scale / height) * 170, 2, 188)
    const rw = clamp(10 + ((w - tx) / scale / width) * 280 - x, 0, 298 - x),
      rh = clamp(10 + ((h - ty) / scale / height) * 170 - y, 0, 188 - y)
    m.fillRect(x, y, rw, rh)
    m.strokeRect(x, y, rw, rh)
  }
  function resize() {
    if (w && h) {
      tx += (stage.clientWidth - w) / 2
      ty += (stage.clientHeight - h) / 2
    }
    w = stage.clientWidth
    h = stage.clientHeight
    dpr = Math.min(2, devicePixelRatio)
    canvas.width = w * dpr
    canvas.height = h * dpr
    if (fitMode) fit(fitMode === 'start')
    redraw()
  }
  const world = (p: Point) => ({ x: (p.x - tx) / scale, y: (p.y - ty) / scale })
  const point = (e: MouseEvent) => {
    const rect = stage.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  function zoom(z: number, p = { x: w / 2, y: h / 2 }) {
    fitMode = undefined
    const c = world(p)
    scale = clamp(z, 0.035, 3)
    tx = p.x - c.x * scale
    ty = p.y - c.y * scale
    redraw()
  }
  function fit(start = false) {
    fitMode = start ? 'start' : 'all'
    const byWidth = (w - 56) / width,
      byHeight = (h - 154) / height
    scale = clamp(
      start
        ? Math.max(Math.min(0.64, byWidth), Math.min(byWidth, byHeight))
        : Math.min(byWidth, byHeight),
      0.035,
      1.3,
    )
    tx = (w - width * scale) / 2
    ty = (h - height * scale) / 2 - 12
    redraw()
  }
  function reveal(p: Pin, center = false) {
    if (scale < 0.78) zoom(0.95)
    const x = tx + p.x * scale,
      y = ty + p.y * scale
    if (center || x < 20 || x + p.w * scale > w - 20 || y < 90 || y > h - 100) fitMode = undefined
    if (center || x < 20 || x + p.w * scale > w - 20) tx = w / 2 - (p.x + p.w / 2) * scale
    if (center || y < 90 || y > h - 100) ty = h / 2 - p.y * scale
    redraw()
  }
  function jump(e: PointerEvent) {
    fitMode = undefined
    const r = radar.getBoundingClientRect()
    tx = w / 2 - (((((e.clientX - r.left) * 300) / r.width - 10) * width) / 280) * scale
    ty = h / 2 - (((((e.clientY - r.top) * 190) / r.height - 10) * height) / 170) * scale
    redraw()
  }
  radar.onpointerdown = (e) => {
    radar.setPointerCapture(e.pointerId)
    jump(e)
  }
  radar.onpointermove = (e) => {
    if (radar.hasPointerCapture(e.pointerId)) jump(e)
  }
  stage.addEventListener(
    'wheel',
    (e) => {
      if ((e.target as Element).closest('.ns-toolbar')) return
      e.preventDefault()
      zoom(scale * Math.exp(-e.deltaY * (e.deltaMode ? 0.035 : 0.0014)), point(e))
    },
    { passive: false },
  )
  function pickLine(p: Point) {
    const v = world(p)
    ctx.save()
    ctx.resetTransform()
    ctx.lineWidth = 9 / scale
    let found: Link | undefined
    for (const e of edges) {
      const active = e.start.id === focus || e.end.id === focus
      if (!active && solo) continue
      if (v.x < e.start.x + e.start.w || v.x > e.end.x) continue
      if (ctx.isPointInStroke(e.path, v.x, v.y)) {
        found = e
        if (active) break
      }
    }
    ctx.restore()
    return found
  }
  type Drag = {
    id: number
    start: Point
    pt: Point
    x: number
    y: number
    pin?: Pin
    port: boolean
    moved: boolean
  }
  let drag: Drag | undefined,
    drop: HTMLElement | undefined,
    space = false
  const touches = new Map<number, Point>()
  let pinch: { d: number; scale: number; origin: Point } | undefined
  function gesture() {
    const [a, b] = Array.from(touches.values())
    return {
      d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    }
  }
  function dropAt(e: PointerEvent) {
    return (
      document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.ns-plane [data-layer]') ??
      undefined
    )
  }
  function reset() {
    drop?.classList.remove('ns-drop')
    drop = drag = undefined
    stage.classList.remove('dragging')
    redraw()
  }
  stage.onpointerdown = (e) => {
    const target = e.target as Element
    if (e.button > 1 || target.closest('.ns-toolbar,.ns-zooms,.ns-radar,.ns-layer')) return
    results.replaceChildren()
    const pos = point(e)
    touches.set(e.pointerId, pos)
    if (touches.size >= 2) {
      stage.setPointerCapture(e.pointerId)
      reset()
      const m = gesture()
      pinch = { d: m.d, scale, origin: world(m.center) }
      return
    }
    const id = target.closest<HTMLElement>('[data-node]')?.dataset.node
    const pin = !space && !e.button && id ? pins.get(id) : undefined
    drag = {
      id: e.pointerId,
      start: pos,
      pt: pos,
      x: tx,
      y: ty,
      pin,
      port: !!target.closest('.ns-out'),
      moved: false,
    }
    stage.setPointerCapture(e.pointerId)
    hover = ''
  }
  stage.onpointermove = (e) => {
    if (!touches.has(e.pointerId)) return
    const pt = point(e)
    touches.set(e.pointerId, pt)
    if (pinch && touches.size >= 2) {
      fitMode = undefined
      const { d, center } = gesture()
      scale = clamp((pinch.scale * d) / pinch.d, 0.035, 3)
      tx = center.x - pinch.origin.x * scale
      ty = center.y - pinch.origin.y * scale
      redraw()
      return
    }
    if (!drag || drag.id !== e.pointerId) return
    const dx = pt.x - drag.start.x,
      dy = pt.y - drag.start.y
    if (!drag.moved && Math.hypot(dx, dy) < 5) return
    stage.classList.add('dragging')
    drag.moved = true
    drag.pt = pt
    if (!drag.pin || drag.pin.kind === 'output') {
      fitMode = undefined
      tx = drag.x + dx
      ty = drag.y + dy
    } else {
      const over = dropAt(e)
      if (over !== drop) {
        drop?.classList.remove('ns-drop')
        drop = over
        drop?.classList.add('ns-drop')
      }
    }
    redraw()
  }
  stage.onpointercancel = (e) => {
    touches.delete(e.pointerId)
    pinch = undefined
    reset()
  }
  stage.onpointerup = (e) => {
    touches.delete(e.pointerId)
    if (touches.size < 2) pinch = undefined
    if (!drag || e.pointerId !== drag.id) return
    const { pin: a, port, moved } = drag
    reset()
    if (!moved) {
      if (a) choose(a.id)
      else {
        const link = pickLine(point(e))
        if (link) choose(link.start.id, link)
        else choose(focus)
      }
      return
    }
    if (!a || a.kind === 'output') return
    const dest = dropAt(e)
    if (!dest) return
    const l = Number(dest.dataset.layer)
    const b = pins.get(dest.dataset.node ?? '')
    if (l === -2 || a === b) return
    if (!port && !e.shiftKey) {
      if (a.kind === 'neuron') {
        if (l < 0) say('Перемещать нейроны можно между скрытыми слоями.')
        else moveUnit(a, l)
      } else change((n) => wireLayer(n, a.index, l, true), a.id)
      return
    }
    if (a.kind === 'neuron' && l !== nextLayer(a.layer)) {
      say('Нейрон можно соединить с узлом следующего слоя. Для переноса тяни за центр.')
      return
    }
    if (!b)
      change((n) => (a.kind === 'input' ? wireLayer(n, a.index, l) : clearRow(n, a.index, l)), a.id)
    else {
      const current = edges.find((link) => link.start === a && link.end === b)
      if (current && !e.altKey) choose(a.id, current)
      else change((n) => changeLink(n, { layer: l, from: source(a), to: target(b) }, !e.altKey), a.id)
    }
  }
  search.oninput = () => {
    results.replaceChildren()
    const q = search.value.toLowerCase().trim()
    if (!q) return
    for (const p of pins.values())
      if (p.label.toLowerCase().includes(q)) {
        results.append(
          button(p.label, () => {
            results.replaceChildren()
            search.value = ''
            choose(p.id)
            reveal(p, true)
            search.blur()
          }),
        )
      }
    if (!results.childElementCount) results.append(info('Ничего не найдено'))
  }
  search.onkeydown = (e) => {
    if (e.key === 'Enter') results.querySelector('button')?.click()
  }
  root.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Escape' && results.childElementCount) {
      e.preventDefault()
      results.replaceChildren()
      search.value = ''
      return
    }
    if ((e.target as Element).matches('input,select')) return
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault()
      if (e.shiftKey) again.click()
      else back.click()
    }
    if (e.key === 'Delete' && edge) {
      const current = edge
      change((n) => changeLink(n, current, false))
    }
    if (e.code === 'Space' && !(e.target as Element).matches('button')) space = true
    if (e.key === '+' || e.key === '=') zoom(scale * 1.2)
    if (e.key === '-') zoom(scale / 1.2)
    if (e.key === '0') fit()
  }
  root.onkeyup = (e) => {
    if (e.code === 'Space') space = false
  }
  const ro = new ResizeObserver(resize)
  root.onclose = () => {
    ro.disconnect()
    clearTimeout(toast)
    cancelAnimationFrame(frame)
    root.remove()
  }
  root.showModal()
  ro.observe(stage)
  resize()
  render()
  fit(true)
}
