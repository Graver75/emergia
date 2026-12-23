import type { Spec } from '../brain/net'
import { migoDiscovered, sampleAmount, signalInfo } from '../ui/discovery'
import { cosIcon } from '../ui/cosmos'
import { systemsReadout } from '../ui/livingView'
import { appearance, type Appearance } from './appearance'
import type { account, frame } from './arena'
import defaults from '../protocol/defaults.json'
import { repairQuote } from './economy'
import { stats } from '../engine/design'
import { capacity, usageWith } from './swarm'
import type { sensorFrame } from '../protocol/snapshot'
import { biomes } from '../engine/maps'
import { descriptions, pigments } from '../ui/landscape'

type Profile = ReturnType<typeof account> & { fleetVersions?: number[] }

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, value = '') {
  const item = document.createElement(tag)
  item.className = cls
  if (value) item.textContent = value
  return item
}
const el = (id: string) => document.getElementById(id)!
const span = (text: string, cls = '') => element('span', cls, text)
const icon = (key: string, size = 17) => {
  const node = span('')
  node.innerHTML = cosIcon(key, size)
  return node
}
const line = (label: string, value: string) => {
  const e = element('div', 'line')
  e.append(label, element('strong', '', value))
  return e
}
export const tankId = (n: number) => '№ ' + String(n).padStart(2, '0')

export function thumbnail(style?: Appearance) {
  if (!style) return icon('hex', 26)
  const canvas = element('canvas', 'map-tank')
  canvas.width = canvas.height = 144
  const ctx = canvas.getContext('2d')!
  ctx.translate(72, 72)
  const scale = (style.outputs.includes('fire') ? 26 : 43) / Math.max(1, style.kit.radius)
  ctx.scale(scale, scale)
  window.tankArt.paint(
    ctx,
    { x: 0, y: 0, angle: -Math.PI / 2 },
    style,
    style.color,
    true,
    defaults.snapshot,
  )
  return canvas
}
export function meter(n: number, segments = true) {
  const outer = span('', 'cos-meter' + (segments ? ' segmented' : ''))
  const inner = element('i', '')
  inner.style.width = Math.max(0, Math.min(100, n * 100)) + '%'
  outer.append(inner)
  return outer
}
function gauge(title: string, value: string, percent: number) {
  const group = element('div', 'map-gauge')
  group.classList.toggle('over', percent > 1)
  group.append(line(title, value), meter(percent))
  return group
}

export function paintModel(spec: Spec, income: number | undefined, openTree: () => void) {
  const info = stats(spec),
    style = appearance(spec)
  const card = el('versionCard')
  const link = element('button', 'map-btn-sm', 'Древо')
  link.prepend(icon('tree', 15))
  link.onclick = openTree
  card.hidden = el('portrait').hidden = el('labCopy').hidden = el('repairForecast').hidden = false
  el('portrait').replaceChildren(thumbnail(style))
  card.replaceChildren(
    element('strong', '', 'Масса ' + info.mass.toFixed(1)),
    span(info.hz + ' Гц'),
    link,
  )
  el('repairForecast').querySelector('strong')!.textContent = repairQuote(info).price + ' ◆ за юнита'
  const copy = element('div', '')
  copy.append(
    element('strong', '', spec.name),
    element('small', '', income == null ? 'Выбранная версия' : 'Доставлено ' + income.toFixed(1) + ' ◆'),
  )
  el('labCopy').replaceChildren(thumbnail(style), copy)
}
function budget(target: HTMLElement, b: Profile['budget'], usage: Profile['used']) {
  const number = (num: number) => num.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
  target.replaceChildren(
    gauge('Масса', number(usage.mass) + ' / ' + number(b.mass), usage.mass / b.mass),
    gauge('Энергия', number(usage.energy) + ' / ' + number(b.energy), usage.energy / b.energy),
    gauge('Вычисления', number(usage.compute) + ' / ' + number(b.compute), usage.compute / b.compute),
  )
}
export function forecast(p: Profile, spec?: Spec) {
  const count = el('count') as HTMLInputElement
  const versions = p.fleetVersions ?? p.slots.map(s => s.version)
  const occupied = versions.length + (p.blocked?.length ?? 0)
  const seats = Math.max(0, p.budget.count - occupied)
  const fit = spec && capacity(p.budget, p.used, occupied, stats(spec))
  const free = fit?.count ?? seats
  const mixed =
    !p.tech.includes('mixed') &&
    versions.some((v) => v !== (el('version') as HTMLSelectElement).selectedIndex)
  count.max = String(free)
  const fill = el('fillFleet') as HTMLButtonElement
  el('fleetFit').hidden = !fit || mixed || !seats
  fill.textContent = 'Макс. ' + free
  fill.disabled = !free
  fill.setAttribute('aria-label', 'Выбрать максимум · ' + free)
  fill.onclick = () => {
    count.value = String(free)
    count.dispatchEvent(new Event('input'))
  }
  const limits = fit?.limits.filter(key => key !== 'места') ?? []
  el('deployText').textContent =
    seats === 0
      ? 'Все места заняты'
      : free === 0
        ? 'Не хватает ресурсов'
        : !p.slots.length && (el('version') as HTMLSelectElement).selectedIndex === 0
          ? 'Отправить первых курьеров'
          : 'Отправить на карту'
  const valid = free > 0 && count.validity.valid && Number.isInteger(count.valueAsNumber)
  el('forecast').hidden = el('nextBudget').hidden = !valid || !spec
  ;(el('less') as HTMLButtonElement).disabled = free === 0 || count.valueAsNumber <= 1
  ;(el('more') as HTMLButtonElement).disabled = free === 0 || count.valueAsNumber >= free
  count.disabled = free === 0
  let warning =
    !free && seats && fit
      ? 'Не помещается даже один юнит. Ограничение — ' + fit.limits.join(', ') + '.'
      : free && !valid
        ? 'Допустимое количество юнитов — от 1 до ' + free + '.'
        : ''
  if (spec && valid) {
    const n = count.valueAsNumber,
      b = p.budget,
      a = stats(spec),
      { used } = p
    const usage = usageWith(used, a, n)
    el('slotPreview').textContent = n + occupied + ' / ' + b.count + ' мест'
    budget(el('nextBudget'), b, usage)
  }
  if (mixed && seats) warning = 'Для запуска разных версий вместе изучи «Смешанный рой».'
  const hint = [limits.length ? 'Лимит · ' + limits.join(', ') : '', valid && count.valueAsNumber > 8 ? 'Волны по 8' : ''].filter(Boolean).join(' · ')
  el('fleetBound').textContent = hint
  el('fleetBound').hidden = !hint || el('fleetFit').hidden
  el('budgetWarning').textContent = warning
  ;(el('deploy') as HTMLButtonElement).disabled = !free || !!warning
}
export function profilePanels(p: Profile) {
  const active = p.slots.length > 0
  el('usedBudget').hidden = el('jump').hidden = !active
  el('swarm').hidden = !active && !p.blocked?.length
  el('lessonHeading').textContent = active || p.total > 0 ? 'Лаборатория' : 'Первая экспедиция'
  el('guide').textContent = active
    ? 'Груз поступает на базу при возвращении. При отзыве груз останется на карте.'
    : 'Отправь рой и выбери юнита на карте, чтобы увидеть его решения и записать эпизод.'
  el('topContact').hidden = el('identity').hidden && el('share').hidden
  el('topContact').replaceChildren(
    icon('user'),
    el('share').hidden
      ? el('identity').textContent === 'Аккаунт'
        ? 'Аккаунт'
        : 'Сохранить доступ'
      : 'Пригласить друга',
  )
  for (const id of ['versionCard', 'portrait', 'labCopy', 'repairForecast']) el(id).hidden = true
  budget(el('capacity'), p.budget, p.used)
  forecast(p)
}
export function ranking(players: ReturnType<typeof frame>['players'], owner: number, colors: string[]) {
  const rows = players
    .map((player, i) => ({ player, i }))
    .sort((a, b) => b.player.total - a.player.total)
  el('list').replaceChildren(
    ...rows.map(({ player: p, i }, n) => {
      const row = element('div', 'row')
      row.classList.toggle('mine', owner === i)
      const mark = icon('hex')
      mark.style.color = colors[i]
      row.append(
        span(String(n + 1).padStart(2, '0')),
        mark,
        element('strong', '', p.name),
        span(p.count + ' шт.'),
        span(Math.floor(p.total) + ' ◆'),
      )
      return row
    }),
  )
  el('baseCount').textContent =
    players.filter((p) => p.count > 0).length + ' / ' + colors.length + ' в игре'
}

export function initMapPanels() {
  document.querySelectorAll<HTMLElement>('[data-glyph]').forEach((node) => {
    node.insertAdjacentHTML(
      'afterbegin',
      cosIcon(node.dataset.glyph!, node.classList.contains('cos-title') ? 20 : 17),
    )
  })
  el('legend').replaceChildren(
    ...biomes.map((name, i) => {
      const item = element('div', 'line')
      const mark = icon(['col', 'box', 'map', 'hex', 'spark', 'grid'][i], 23)
      const caption = element('div', '')
      const title = element('strong', '', name)
      title.style.color = mark.style.color = pigments[i]
      caption.append(title, element('p', '', descriptions[i]))
      item.append(mark, caption)
      return item
    }),
  )
  document.querySelector('#colonyBar .colony-meta')?.prepend(el('rules'))
  const narrow = matchMedia('(max-width:800px)')
  const reposition = () => {
    if (narrow.matches) el('accountActions').before(el('mapLab'))
    else el('right').append(el('mapLab'))
  }
  reposition()
  narrow.addEventListener('change', reposition)
  el('topContact').onclick = () => el(el('share').hidden ? 'identity' : 'share').click()
  el('toLaunch').onclick = () => el('launcher').scrollIntoView({ block: 'start' })
  el('toLab').onclick = () => el('mapLab').scrollIntoView({ block: 'start' })
  const count = el('count') as HTMLInputElement
  el('less').onclick = () => {
    count.stepDown()
    count.dispatchEvent(new Event('input'))
  }
  el('more').onclick = () => {
    count.stepUp()
    count.dispatchEvent(new Event('input'))
  }
  for (const [id, target] of [
    ['hintQuick', 'quick'],
    ['hintBind', 'identity'],
    ['dismissHint', ''],
  ]) {
    el(id).onclick = () => {
      el('deliveryHint').hidden = true
      if (target) el(target).click()
    }
  }
}

type Report = {
  id: number
  version: number
  versionLabel: string
  decision?: number
  contact?: boolean
  speed: number
  material: number
  spores?: number
  drillHeat?: number
  sawPower?: number
  gunHeat?: number
  drillLocked?: boolean
  gunLocked?: boolean
  healed?: number
  contactDecision?: { tick: number; take: boolean; spore: boolean }
  hp: number
  recovery?: { price: number; seconds: number }
  layers: number[][]
  inputs: [string, number][]
  sensors: ReturnType<typeof sensorFrame>
}
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2)
export function telemetry(d: Report, name: string, spec?: Spec, look?: Appearance) {
  const view = el('telemetry')
  el('focusTitle').textContent = name + ' · ' + tankId(d.id)
  const key = d.id + ':' + d.version + ':' + !!(spec || look)
  let dial = view.querySelector<HTMLElement>('.map-dial')
  if (!dial || view.dataset.tank !== key) {
    view.dataset.tank = key
    dial = element('div', 'map-dial')
    dial.append(thumbnail(spec ? appearance(spec) : look))
  }
  const first = element('div', 'line')
  const info = element('div', '')
  info.append(
    span(d.version ? 'Версия ' + d.versionLabel : 'Заводская', 'cos-label'),
    line('Скорость', d.speed.toFixed(1) + ' ед/с'),
    line('Здоровье', Math.ceil(d.hp) + ' HP'),
  )
  first.append(dial, info)
  view.replaceChildren(
    first,
    line(
      'Груз',
      d.material.toFixed(1) + ' ◆' + (d.spores ? ' + ' + sampleAmount(d.spores) : '') + ' / 12',
    ),
    meter((d.material + (d.spores ?? 0)) / 12),
    line('Ремонт', d.recovery ? d.recovery.price + ' ◆ · ' + d.recovery.seconds + ' с' : '—'),
  )
  if (!migoDiscovered && d.spores)
    view.append(element('small', '', 'В мешке неизвестный образец. Доставь его на базу для изучения.'))
  for (const [label, value] of systemsReadout(d, d.sensors.actions)) view.append(line(label, value))
  if (d.contactDecision)
    view.append(
      line(
        'Последнее касание',
        (d.contactDecision.spore ? (migoDiscovered ? 'Спора' : 'Неизвестный образец') : 'Материал') +
          (d.contactDecision.take ? ' · взять' : ' · пропустить'),
      ),
    )
  const status = element('div', 'line')
  status.append(span('Решение ' + (d.decision != null ? '№ ' + d.decision : ''), 'cos-label'))
  if (d.contact) status.append(span('Контакт', 'map-contact'))
  view.append(status)
  d.layers.forEach((layer, i) => {
    const row = element('div', 'neurons', 'Слой ' + (i + 1))
    layer.forEach((v, n) => {
      const cell = element('i', '')
      cell.style.background = v < 0 ? 'var(--cos-r)' : 'var(--cos-t)'
      cell.style.opacity = String(0.15 + 0.85 * Math.abs(v))
      cell.title = 'Нейрон ' + (n + 1) + ' · ' + v.toFixed(3)
      row.append(cell)
    })
    view.append(row)
  })
  for (const { key, label, value } of d.sensors.actions) {
    const row = element('div', 'map-thrust')
    const bar = span('', 'thrust-track')
    const mark = element('i', '')
    mark.style.left = Math.max(0, 50 + Math.min(0, value) * 50) + '%'
    mark.style.width = Math.min(50, Math.abs(value) * 50) + '%'
    bar.append(mark)
    row.classList.toggle('negative', value < 0)
    row.append(span(key === 'fx' ? 'Тяга X' : key === 'fy' ? 'Тяга Y' : label), bar, span(signed(value)))
    view.append(row)
  }
  const sensor = (k: number) => d.sensors.inputs.find(({ index }) => index === k)?.value
  const x = sensor(95),
    y = sensor(96),
    material = sensor(63)
  const card = element('div', 'sensor-summary')
  if (material != null)
    card.append(
      span('Ближний круг', 'cos-label'),
      element('div', '', material > 0 ? 'Материал обнаружен' : 'Материал не обнаружен'),
    )
  if (x != null && y != null)
    card.append(
      line(spec?.kit?.source === 'home' ? 'К базе' : 'К точке', 'X ' + signed(x) + '　Y ' + signed(y)),
    )
  if (card.childElementCount) view.append(card)
  el('signalList').replaceChildren(
    ...d.sensors.inputs.map(({ index, name, value }) => {
      const info = signalInfo(index, spec?.kit?.source)
      const row = line(info?.label ?? name, signed(value))
      row.title = info?.hint ?? ''
      return row
    }),
  )
}
