import { openSheet } from './networkSheet'
import { filteredCuts, removeLayer, removeNeuron } from '../brain/links'
import {editRoutes} from './routeEditor'
import {filteredRoutes} from '../brain/routes'
import { repairQuote } from '../beta/economy'
import { capacity as fleetSize, emptyUsage, swarmBudget } from '../beta/swarm'
import { filterName } from './discovery'
import {
  modules,
  capacity,
  recharge,
  switches,
  pods,
  sockets,
  type ModuleKey,
  standard,
  describe,
  bounds,
  frequencies,
  armorTypes,
  ringFilters,
  type RingFilter,
  type Kit,
  type Channel,
} from '../engine/design'
import { canInherit } from '../brain/inherit'
import type { Spec } from '../brain/net'
import type { Snapshot } from '../protocol/snapshot'
import './equipment.css'
import { showAdvice } from './networkAdvice'
import { equipmentRange } from './equipmentRange'

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
const labels: Record<Channel, string> = {
  dome: 'Купол',
  ring: 'Ближний круг',
  touch: 'Касания',
  memory: 'Память купола',
  marker: 'Маркер',
  operator: 'Оператор',
  point: 'Точка',
  lidar: 'Лидар',
  body: 'Тело',
  field: 'Среда и системы',
}
const fmt = (n: number) => String(+n.toFixed(2))
function equipment(
  host: HTMLElement,
  spec: Spec,
  draft: { kit?: Kit; editing: number | null; reference?: string; wantWeights?: boolean },
  snap: Snapshot,
  refresh: (toggle?: string) => void,
  advisor: HTMLElement,
  apply: (widths: number[]) => void,
) {
  const access = window.colonyLimits
  const opened = new Set(
    Array.from(host.querySelectorAll('details[open]'), (el) => el.querySelector('summary')?.textContent),
  )
  const initialized = !!host.firstChild
  host.replaceChildren()
  const kit = draft.kit ?? standard(draft.editing == null ? 1 : snap.ring / 64)
  kit.lidar ??= 256
  kit.scans.lidar ??= 10
  if (draft.editing == null) draft.kit = kit
  const title = element('strong', 'Конструкция')
  const summary = element('div')
  summary.className = 'device-summary'
  const warning = element('small')
  const load = element('div')
  load.className = 'core-load'
  load.setAttribute('role', 'meter')
  load.setAttribute('aria-label', 'Загрузка ядра')
  load.setAttribute('aria-valuemin', '0')
  load.setAttribute('aria-valuemax', '100')
  host.append(title, summary, warning, load)
  const balance = element('small')
  const footnotes: Partial<Record<Channel, HTMLElement>> = {}
  function update() {
    const d = describe(spec, kit)
    balance.textContent = d.peak
      ? 'Корпус и системы ' +
        fmt(d.energy - d.peak) +
        ' эн/с · модули до ' +
        fmt(d.peak) +
        ' эн/с.' +
        (kit.battery
          ? ' Запас ' +
            capacity +
            ' · заряд +' +
            recharge +
            '/с. ' +
            (d.peak > recharge
              ? 'На пике хватит на ' + fmt(capacity / (d.peak - recharge)) + ' с. Пауза до 25% заряда.'
              : 'Заряда хватает непрерывно.')
          : ' Без ограничения заряда.')
      : ''
    balance.classList.toggle('warn', !!kit.battery && d.peak > recharge)
    const old = !draft.kit || !!draft.kit.classic
    const hz = old ? 10 : d.hz
    const factory =
      draft.reference === 'courier' &&
      !!draft.wantWeights &&
      spec.wires.length === snap.courier.wires.length &&
      spec.outputs.length === snap.courier.outputs.length &&
      canInherit(snap.courier as Spec, spec)
    showAdvice(advisor, spec, kit, old, draft.editing != null, apply, factory)

    summary.replaceChildren()
    const repair = repairQuote(d)
    for (const [name, value] of [
      ['Масса', fmt(d.mass)],
      ['Скорость', (old ? 150 : Math.round(d.speed)) + ' ед/с'],
      ['Ускорение', fmt(old ? 300 : d.acceleration)],
      ['Энергия', fmt(d.energy) + ' /с'],
      ['Тяга', String(d.thrust)],
      ['Ядро', String(d.core)],
      ['Связи', String(d.links)],
      ['Решения', hz + ' Гц'],
      ...(access
        ? [
            ['В пустом рое', fleetSize(swarmBudget(access.ids), emptyUsage, 0, d).count + ' шт.'],
            ['Восстановление', repair.price + ' ◆'],
            ['Бесплатно', repair.seconds + ' с'],
            ['Корпус и модули', fmt(repair.hull) + ' ◆'],
            ['Питание', fmt(repair.energy) + ' ◆'],
            ['Вычисления', fmt(repair.compute) + ' ◆'],
          ]
        : []),
    ]) {
      const row = element('div', name)
      row.append(element('b', value))
      summary.append(row)
    }
    load.hidden = old
    const percent = Math.min(100, Math.round((d.load / Math.max(1, d.core)) * 100))
    load.style.setProperty('--load', percent + '%')
    load.setAttribute('aria-valuenow', String(percent))
    load.classList.toggle('over', d.load > d.core)
    warning.textContent = old
      ? 'Прежняя физика. Изменение параметров включит расчёт массы и тяги.'
      : d.maxHz < 2
        ? 'Перегрузка. В лаборатории действует минимум 2 Гц.'
        : hz < kit.hz
          ? 'Ядро ограничивает частоту до ' + hz + ' Гц.'
          : d.speed < 50
            ? 'Низкая тяга для такой массы.'
            : 'Загрузка ядра ' + fmt(d.load) + ' / ' + d.core + ' ед/с'
    const noDrive =
      !!kit.mounts?.includes('drive') && !spec.outputs.some((x) => x === 'fx' || x === 'fy')
    if (noDrive)
      warning.textContent += ' Усилитель тяги без команды движения добавляет только массу и расход.'
    warning.classList.toggle('warn', noDrive || (!old && (hz < kit.hz || d.speed < 50 || d.maxHz < 2)))
    for (const sensor of d.sensors) {
      const note = footnotes[sensor.key]
      if (note)
        note.textContent =
          'Входов ' +
          sensor.count +
          ' · масса ' +
          fmt(sensor.mass) +
          ' · ' +
          sensor.cost +
          ' ед. · ' +
          fmt(sensor.power) +
          ' эн/с'
    }
  }
  function section(label: string) {
    const box = element('details')
    box.open = opened.has(label) || (!initialized && label === 'Корпус и ядро')
    box.append(element('summary', label))
    host.append(box)
    return box
  }
  function row(
    box: HTMLElement,
    label: string,
    key: keyof typeof bounds | 'hz' | Channel,
    scan = false,
  ) {
    if (
      access &&
      (scan
        ? !access.ids.includes('scan')
        : key === 'hz'
          ? !access.ids.includes('hz')
          : !access.ranges[key])
    )
      return
    if (!scan && key in bounds) {
      const { line } = equipmentRange(
        kit,
        key as keyof typeof bounds,
        label,
        () => {
          draft.kit = kit
          update()
        },
        access?.ranges[key],
      )
      box.append(line)
      return
    }
    const line = element('label', label)
    const input = element('select')
    const n = scan ? (kit.scans[key as Channel] ?? 10) : kit.hz
    for (const v of frequencies) {
      if (v > 20 && access && !access.ids.includes(scan ? 'swift' : 'hz2')) continue
      input.add(new Option(v + ' Гц', String(v)))
    }
    input.value = String(n)
    input.dataset.parameter = scan ? 'scan-' + key : key
    input.setAttribute('aria-label', label)
    input.oninput = () => {
      const value = Number(input.value)
      if (key === 'hz') kit.hz = value
      else kit.scans[key as Channel] = value
      delete kit.classic
      draft.kit = kit
      update()
    }
    line.append(input, element('output'))
    box.append(line)
  }
  const rack = section('Модули корпуса')
  const diagram = element('div')
  diagram.className = 'rack'
  const center = element('b', '↑')
  diagram.append(center)
  const caption = element('small')
  const catalog = element('div')
  catalog.className = 'module-catalog'
  const limit = element('label', 'Аккумулятор модулей')
  const battery = element('input')
  battery.type = 'checkbox'
  battery.checked = !!kit.battery
  battery.onchange = () => {
    kit.battery = battery.checked
    draft.kit = kit
    update()
  }
  limit.append(battery)
  const wiring = element('button')
  wiring.type = 'button'
  wiring.onclick = () => refresh(switches[selected])
  rack.append(diagram, caption, catalog, wiring, limit, balance)
  let selected = Number(host.dataset.socket ?? 0)
  function showRack() {
    diagram.replaceChildren(center)
    catalog.replaceChildren()
    const active = kit.mounts?.[selected]
    limit.hidden = !kit.mounts?.some((id) => id === 'drive' || id === 'collector')
    wiring.hidden = !active || active === 'compute'
    wiring.dataset.switch = switches[selected]
    wiring.textContent = spec.outputs.includes(switches[selected])
      ? 'Сеть · клавиша ' + (selected + 1) + ' → всегда вкл.'
      : 'Всегда вкл. → подключить к сети [' + (selected + 1) + ']'
    caption.textContent = sockets[selected] + ' · ' + (active ? modules[active].label : 'Свободно')
    sockets.forEach((name, index) => {
      const id = kit.mounts?.[index]
      const b = element('button', id ? modules[id].label : '+')
      b.type = 'button'
      b.dataset.socket = String(index)
      b.setAttribute('aria-label', name + ' · ' + (id ? modules[id].label : 'Свободно'))
      b.setAttribute('aria-pressed', String(selected === index))
      if (id) b.style.color = modules[id].color
      b.onclick = () => {
        host.dataset.socket = String(index)
        selected = index
        showRack()
      }
      diagram.append(b)
    })
    for (const id of [...(Object.keys(modules) as ModuleKey[]), null]) {
      const info = id ? modules[id] : null
      const choice = element('button', info ? info.label : 'Снять модуль')
      choice.type = 'button'
      choice.dataset.module = id ?? 'empty'
      const incompatible = id === 'drive' && !spec.outputs.some((x) => x === 'fx' || x === 'fy')
      if (info) {
        choice.style.color = info.color
        choice.append(
          element(
            'small',
            incompatible
              ? 'Подключите силу X или Y'
              : info.effect + ' · масса ' + info.mass + ' · ' + info.power + ' эн/с',
          ),
        )
      }
      choice.disabled = incompatible || (active ?? null) === id
      choice.onclick = () => {
        kit.mounts ??= [null, null, null, null]
        kit.mounts[selected] = id
        if (!kit.mounts.some(Boolean)) delete kit.mounts
        delete kit.classic
        draft.kit = kit
        refresh()
      }
      catalog.append(choice)
    }
  }
  showRack()
  if (access) {
    rack.remove()
    host.append(element('small', 'Параметры открываются в ветках «Корпус» и «Восприятие».'))
  }
  const main = section('Корпус и ядро')
  if (
    access &&
    !access.ids.some((x) => ['mass1', 'heavy', 'size1', 'thrust1', 'core1', 'hz'].includes(x))
  )
    main.remove()
  row(main, 'Масса корпуса', 'hull')
  row(main, 'Радиус', 'radius')
  row(main, 'Тяга', 'thrust')
  row(main, 'Ядро, ед/с', 'core')
  row(main, 'Решения', 'hz')
  if (!access || access.ids.includes('armor')) {
    const box = section('Броня')
    const select = element('select')
    const info = element('small')
    const sector = element('div')
    sector.className = 'armorSector'
    sector.setAttribute('aria-hidden', 'true')
    select.setAttribute('aria-label', 'Комплект брони')
    for (const [id, armor] of Object.entries(armorTypes))
      if (id === 'none' || !access || access.ids.includes(id + 'Armor'))
        select.add(new Option(armor.label, id))
    select.value = kit.armor ?? 'none'
    function preview() {
      const type = kit.armor ?? 'none'
      const fixed = !spec.outputs.includes('turn')
      sector.hidden = type === 'none'
      sector.dataset.type = type
      const front = type === 'front'
      info.classList.toggle('warn', front && fixed)
      info.textContent =
        type === 'none'
          ? select.options.length > 1
            ? 'Полный урон от таранов и выстрелов.'
            : 'Исследуй круговую или лобовую броню.'
          : 'Масса +' +
            armorTypes[type].mass +
            ' · ' +
            (front
              ? fixed
                ? 'Броня защищает только сверху карты. Чтобы разворачивать её к угрозе, добавь команду «Поворот».'
                : 'Половина урона от таранов и выстрелов в секторе перед носом. Сбоку и сзади защиты нет.'
              : 'Защита от таранов и выстрелов со всех сторон.')
    }
    select.onchange = () => {
      if (select.value === 'none') delete kit.armor
      else kit.armor = select.value as Kit['armor']
      delete kit.classic
      draft.kit = kit
      preview()
      update()
    }
    preview()
    box.append(select, sector, info)
  }
  if (!access && spec.wires.some((i) => [0, 7, 14, 60, 69, 78].includes(i))) {
    const line = element('label', 'Сообщать о руде')
    const toggle = element('input')
    toggle.type = 'checkbox'
    toggle.checked = kit.broadcast
    toggle.id = 'broadcastOre'
    toggle.onchange = () => {
      kit.broadcast = toggle.checked
      delete kit.classic
      draft.kit = kit
      update()
    }
    line.append(toggle)
    main.append(line, element('small', 'Получатели увидят координаты последнего наблюдения на 5 с.'))
  }
  const heading = element('strong', 'Сенсоры')
  if (!access || access.ids.some((x) => ['point', 'r1', 'scan'].includes(x))) host.append(heading)
  for (const sensor of describe(spec, kit).sensors) {
    if (
      !sensor.count ||
      (access &&
        !access.ids.includes('scan') &&
        !(sensor.key === 'point' && access.ids.includes('point')) &&
        !(sensor.key === 'ring' && access.ids.includes('r1')))
    )
      continue
    const key = sensor.key
    const box = section(labels[key])
    if (key === 'lidar') {
      row(box, 'Дальность лучей', 'lidar')
      box.append(
        element(
          'small',
          'От центра корпуса. Чем ближе стена, тем сильнее сигнал. Ноль — путь свободен. Застревание — полсекунды тяги в стену почти без движения.',
        ),
      )
    }
    if (key === 'point') {
      const line = element('label', 'Источник')
      const select = element('select')
      select.id = 'pointSource'
      for (const [key, name] of [
        ['home', 'База'],
        ['scout', 'Разведчик · руда'],
        ['marker', 'Метка оператора'],
      ])
        if (!access || key !== 'scout') select.add(new Option(name, key))
      select.value = kit.source
      select.onchange = () => {
        kit.source = select.value as Kit['source']
        delete kit.classic
        draft.kit = kit
        update()
      }
      line.append(select)
      box.append(line)
    }
    if (key === 'ring') row(box, 'Радиус круга', 'ring')
    if (key === 'ring' && (!access || access.ids.includes('filters'))) {
      for (let i = 0; i < 3; i++) {
        if (i && access && !access.ids.includes('slot' + (i + 1))) break
        const line = element('label', 'Объект ' + (i + 1))
        const filter = element('select')
        filter.setAttribute('aria-label', 'Фильтр круга ' + (i + 1))
        for (const id of Object.keys(ringFilters) as (keyof typeof ringFilters)[])
          filter.add(new Option(filterName(id), id))
        filter.value = kit.filters?.[i] ?? 'any'
        filter.onchange = () => {
          const filters = [...(kit.filters ?? [])]
          while (filters.length <= i) filters.push('any')
          filters[i] = filter.value as RingFilter
          while (filters.at(-1) === 'any') filters.pop()
          if (filters.length) kit.filters = filters
          else delete kit.filters
          delete kit.classic
          draft.kit = kit
          update()
        }
        line.append(filter)
        box.append(line)
      }
      box.append(
        element('small', 'Дальность и направление относятся к выбранной цели в пределах обзора.'),
      )
    }
    if (key === 'dome' || (key === 'memory' && !spec.wires.some((i) => i < 21))) {
      row(box, 'Дальность', 'dome')
      row(box, 'Угол, °', 'arc')
    }
    // Scan rates and distance fields have distinct controls.
    row(box, 'Сканирование · ' + labels[key], key, true)
    const note = element('small')
    footnotes[key] = note
    box.append(note)
  }
  update()
}
Object.assign(window, { openNetworkSheet:openSheet, filteredCuts, removeNetworkLayer:removeLayer, removeNetworkNeuron:removeNeuron, editRoutes, filteredRoutes, canInherit, equipment, hullPods: pods, hullModules: modules })
