import { filteredCuts } from '../brain/links'
import { gateSignals, validateRoutes, type Route } from '../brain/routes'
import type { Spec } from '../brain/net'
import { describe } from '../engine/design'
import { cosIcon } from './cosmos'
import { signalInfo } from './discovery'
import './routeEditor.css'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const node = document.createElement(tag)
  node.className = cls
  node.textContent = text
  return node
}
function button(cls: string, text: string, icon: string, click: () => void) {
  const node = el('button', cls, text)
  node.type = 'button'
  node.insertAdjacentHTML('afterbegin', cosIcon(icon, 16))
  node.onclick = click
  return node
}
export function editRoutes(spec: Spec, first: number, apply: (routes: Route[]) => void) {
  if (!spec.wires.length) return
  const routes = new Map(structuredClone(spec.routes ?? []).map((r) => [r.wire, r]))
  const name = (i: number) => signalInfo(i, spec.kit?.source).label
  const route = (wire: number): Route => routes.get(wire) ?? { wire, to: [0] }
  const tag = (i: number) => (i === -1 ? 'Вых' : 'С' + (i + 1))
  const base = describe(spec)
  const dialog = el('dialog', 'wire-routes')
  dialog.setAttribute('aria-label', 'Маршруты сигналов')
  const header = el('header')
  header.insertAdjacentHTML('afterbegin', cosIcon('tree', 24))
  header.append(
    el('strong', '', 'Маршруты сигналов'),
    el('span', 'wr-model', spec.name),
    button('', 'Закрыть', 'cross', () => dialog.close()),
  )
  const body = el('div', 'wr-body'),
    nav = el('div', 'wr-nav'),
    list = el('div', 'wr-list')
  const search = el('input')
  search.type = 'search'
  search.placeholder = 'Найти вход · ' + spec.wires.length
  search.setAttribute('aria-label', 'Найти вход')
  nav.append(search, list)
  const panel = el('section')
  const foot = el('footer'),
    meter = el('div', 'wr-stats'),
    note = el('div', 'wr-note')
  meter.setAttribute('aria-live', 'polite')
  const save = button('wr-save', 'Применить', 'check', () => {
    apply([...routes.values()])
    dialog.close()
  })
  foot.append(
    meter,
    button('', 'Отмена', '', () => dialog.close()),
    save,
  )
  body.append(nav, panel)
  dialog.append(header, body, foot)
  document.body.append(dialog)
  dialog.onkeydown = (e) => e.stopPropagation()
  dialog.onclose = () => dialog.remove()
  let selected = spec.wires.includes(first) ? first : spec.wires[0]
  const buttons = new Map<number, HTMLButtonElement>()
  for (const i of spec.wires) {
    const row = button('', '', '', () => {
      selected = i
      render()
    })
    row.dataset.wire = String(i)
    row.append(el('span', '', name(i)), el('small'))
    buttons.set(i, row)
    list.append(row)
  }
  search.oninput = () => {
    for (const [i, row] of buttons)
      row.hidden = !name(i).toLowerCase().includes(search.value.trim().toLowerCase())
  }
  function render() {
    const wire = selected,
      current = route(wire)
    function update(r: Route, focus: string) {
      if (r.to.length === 1 && r.to[0] === 0 && r.gate === undefined) routes.delete(wire)
      else routes.set(wire, r)
      render()
      panel.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
    }
    const title = el('div', 'wr-head')
    title.append(
      el('h3', '', name(wire)),
      button('wr-reset', 'Сбросить', 'history', () => update({ wire, to: [0] }, '.wr-reset')),
    )
    panel.replaceChildren(title, el('div', 'wr-hint', 'Выбери один или несколько получателей сигнала.'))
    for (const [i, row] of buttons) {
      const r = route(i)
      row.setAttribute('aria-pressed', String(i === wire))
      row.classList.toggle('custom', routes.has(i))
      row.lastElementChild!.textContent = (r.gate != null ? '◇ ' : '') + r.to.map(tag).join(' · ')
    }
    const scene = el('div', 'wr-scene')
    const targets = el('div', 'wr-targets')
    const nodes = [...spec.hidden, spec.outputs.length]
    const arc = el('div', 'wr-arc')
    const orbit = el('div', 'wr-orbit')
    orbit.innerHTML = cosIcon('pulse', 29)
    arc.append(orbit)
    const paths: string[] = []
    nodes.forEach((width, index) => {
      const output = index === spec.hidden.length,
        dest = output ? -1 : index
      const on = current.to.includes(dest)
      const row = button('', '', output ? 'pilot' : 'layer', () => {
        const to = on
          ? current.to.filter((i) => i !== dest)
          : [...current.to, dest].sort((a, b) => (a < 0 ? 10 : a) - (b < 0 ? 10 : b))
        update({ ...current, to }, '[data-to="' + dest + '"]')
      })
      row.dataset.to = String(dest)
      row.setAttribute('aria-pressed', String(on))
      row.disabled = on && current.to.length === 1
      const cost = width * (dest === 0 && spec.activations[0] === 'gru' ? 3 : 1)
      row.append(
        el('b', '', output ? 'К командам' : 'Слой ' + (index + 1)),
        el('small', '', cost + ' св.'),
        el('i'),
      )
      row.title = output
        ? 'Напрямую ко всем командам, включая переключатели'
        : 'Ко всем нейронам этого слоя'
      targets.append(row)
      const y = ((index + 0.5) * 100) / nodes.length
      paths.push(
        '<path class="' +
          (on ? (output ? 'out' : 'active') : '') +
          '" d="M 0 50 C 55 50 42 ' +
          y +
          ' 100 ' +
          y +
          '"/>',
      )
    })
    arc.insertAdjacentHTML(
      'beforeend',
      '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">' +
        paths.join('') +
        '</svg>',
    )
    scene.append(arc, targets)
    const controls = el('div', 'wr-controls')
    const control = el('select', 'wr-gate')
    control.setAttribute('aria-label', 'Условие передачи')
    control.add(new Option('Всегда', ''))
    for (const id of gateSignals)
      if (id !== wire && spec.wires.includes(id)) control.add(new Option(name(id), String(id)))
    control.value = current.gate?.toString() ?? ''
    control.onchange = () =>
      update(
        control.value ? { wire, to: current.to, gate: +control.value } : { wire, to: current.to },
        '.wr-gate',
      )
    controls.append(el('label', '', 'Передавать'), control)
    if (current.gate != null) {
      const when = el('select', 'wr-when')
      when.setAttribute('aria-label', 'Значение условия')
      when.add(new Option('1 · да', '1'))
      when.add(new Option('0 · нет', '0'))
      when.value = current.invert ? '0' : '1'
      when.onchange = () => update({ ...current, invert: when.value === '0' }, '.wr-when')
      controls.append(when)
    }
    const next = { ...spec, routes: [...routes.values()] }
    if (next.cuts) next.cuts = filteredCuts(next)
    const stats = describe(next)
    const delta = stats.links - base.links
    const classic = !spec.kit || spec.kit.classic
    const percent = Math.ceil((stats.load * 100) / stats.core)
    meter.replaceChildren()
    const stat = (label: string, value: string, warn = false) => {
      const col = el('div', warn ? 'warn' : '')
      col.append(el('small', '', label), el('b', '', value))
      meter.append(col)
    }
    stat('Связи', stats.links + (delta ? ' (' + (delta > 0 ? '+' : '') + delta + ')' : ''))
    if (!classic) stat('Ядро', percent + '%', percent > 100)
    stat('Решения', (classic ? 10 : stats.hz) + ' Гц', !classic && stats.hz < base.hz)
    const msg =
      current.gate != null
        ? 'Если условие не выполнено, сигнал равен нулю на всех его путях. Условие читается прямо с датчика.'
        : control.options.length === 1
          ? 'Для условия добавь переключатель, например «Тело → Мешок полон».'
          : 'Условие позволяет включать сигнал, например только при полном мешке.'
    note.classList.remove('warn')
    note.textContent =
      'При переносе сохраняются общие связи. Новые связи в копии стартуют с нулевым весом.'
    save.disabled = false
    try {
      validateRoutes(next)
    } catch (e) {
      save.disabled = true
      note.textContent = (e as Error).message
      note.classList.add('warn')
    }
    panel.append(scene, controls, el('div', 'wr-hint', msg), note)
  }
  render()
  dialog.showModal()
  buttons.get(selected)?.scrollIntoView({ block: 'nearest' })
}
