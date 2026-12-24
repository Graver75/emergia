import { filteredCuts } from '../brain/links'
import { filteredRoutes } from '../brain/routes'
import type { Spec } from '../brain/net'
import { describe, type Kit } from '../engine/design'
import './networkAdvice.css'

// Starting sizes only. A second layer lets larger sets of signals combine
// before reaching the commands. Prefer a single layer over a narrow bottleneck.
function startingSizes(inputs: number, outputs: number) {
  const size = inputs + 2 * outputs
  const width = size <= 6 ? 4 : size <= 12 ? 8 : size <= 20 ? 12 : size <= 32 ? 16 : size <= 48 ? 24 : 32
  return size < 16 ? [width] : [width, Math.max(8, Math.ceil(width / 8) * 4, outputs)]
}

export function showAdvice(
  host: HTMLElement,
  spec: Spec,
  kit: Kit,
  classic: boolean,
  editing: boolean,
  apply: (layers: number[]) => void,
  factory = false,
) {
  const n = spec.wires.length,
    m = spec.outputs.length
  host.replaceChildren()
  host.removeAttribute('title')
  const scale = document.createElement('div')
  scale.className = 'net-scale'
  scale.setAttribute('aria-hidden', 'true')
  const copy = document.createElement('div')
  const title = document.createElement('strong')
  const detail = document.createElement('div')
  copy.append(title, detail)
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Автоподбор'
  button.disabled = true
  host.append(scale, copy, button)
  host.classList.add('caution')
  if (!n || !m) {
    title.textContent = 'Нужны входы и команды'
    detail.textContent = 'Включите хотя бы один сигнал сенсора и одну команду.'
    scale.hidden = true
    return
  }
  const access = window.colonyLimits
  const target = startingSizes(n, m)
    .slice(0, access?.layers ?? 6)
    .map((w) => Math.min(w, access?.width ?? 32))
  const current = describe(spec, kit)
  const assess = (hidden: number[]) => {
    const candidate = { ...spec, hidden }
    candidate.routes = filteredRoutes(candidate)
    return describe({ ...candidate, cuts: filteredCuts(candidate) }, kit)
  }
  const fits = (hidden: number[]) => classic || assess(hidden).maxHz >= kit.hz
  let recommended = target
  if (!fits(target)) {
    // Reduce both layers together, then search single-layer widths down to 1.
    const candidates: number[][] = []
    if (target.length === 2)
      for (let w = target[0] - 1; w >= 8; w--) {
        const last = Math.round((w * target[1]) / target[0])
        if (last >= Math.max(4, m)) candidates.push([w, last])
      }
    for (let w = target[0]; w >= 1; w--) candidates.push([w])
    const match = candidates.find(fits)
    if (!match) {
      title.textContent = 'Ядру не хватает мощности даже для одного нейрона'
      detail.textContent =
        'Чтобы сохранить ' + kit.hz + ' Гц, увеличьте мощность ядра или снизьте частоту сканирования.'
      scale.hidden = true
      return
    }
    recommended = match
  }
  const ratio = current.links / assess(recommended).links
  const overload = !classic && current.maxHz < kit.hz
  const narrow = spec.hidden.some((w) => w < Math.min(m, 4))
  const same = spec.hidden.join() === recommended.join()
  button.textContent = same ? 'Подобрано' : 'Автоподбор'
  button.disabled = same
  button.onclick = () => apply(recommended)
  if (factory && !overload) {
    host.classList.remove('caution')
    scale.hidden = true
    title.textContent = 'Курьер · заводская сеть с обученными весами'
    detail.textContent =
      'Сеть уже умеет собирать материал и возвращаться. Изменение числа нейронов сбросит веса.'
    return
  }
  const compact = target !== recommended
  const deep = spec.hidden.length > recommended.length + 1
  const good = !overload && !compact && !narrow && !deep && ratio >= 0.75 && ratio <= 1.3
  const status = overload
    ? 'Ядро перегружено'
    : same && compact
      ? 'Сеть уменьшена под мощность ядра'
      : same
        ? 'Стартовая схема подобрана'
        : narrow
          ? 'Узкий скрытый слой'
          : ratio < 0.75
            ? 'Мало связей для старта'
            : ratio > 1.3
              ? 'Можно сократить сеть'
              : deep
                ? 'Можно убрать лишние слои'
                : compact
                  ? 'Размер ограничен ядром'
                  : 'Схема подходит для старта'
  host.classList.toggle('caution', !good)
  const label = (w: number[]) => w.join(' → ')
  title.textContent = status + '  ·  ' + label(spec.hidden)
  const load = classic
    ? ''
    : ' · ядро ' + Math.ceil((100 * current.load) / current.core) + '% при ' + current.hz + ' Гц'
  detail.textContent =
    (compact ? 'Ориентир ' + label(target) + ' · при ' + kit.hz + ' Гц доступно' : 'Ориентир') +
    ' ' +
    label(recommended) +
    ' нейр.' +
    load +
    (editing
      ? ' · Для смены схемы выпустите новый вид.'
      : !same
        ? ' · Изменение скрытых слоёв сбрасывает веса.'
        : '')
  const position = Math.max(2, Math.min(98, 50 + Math.log2(Math.max(0.01, ratio)) * 40))
  scale.style.setProperty('--pos', position + '%')
  host.title =
    'Шкала сравнивает число связей с ориентиром для ' +
    n +
    ' входов и ' +
    m +
    ' команд. Центр — близко к ориентиру. Качество обучения проверяется в игре.'
}
