import type { networkDetails } from '../protocol/snapshot'
import './signalTips.css'

type Details = ReturnType<typeof networkDetails>
export type SignalTip = { title: string; value: number; why: string; detail: string }
const fmt = (n: number) => {
  const magnitude = +Math.abs(n).toFixed(3)
  return magnitude ? (n < 0 ? '−' : '+') + String(magnitude).replace('.', ',') : '0'
}

export function linkTip(from: string, to: string, input: number, weight: number): SignalTip {
  const value = input * weight
  const why =
    Math.abs(input) < 1e-6
      ? 'Сигнал равен нулю. Эта связь сейчас ничего не добавляет.'
      : !weight
        ? 'У этой связи нулевой вес. Сигнал не проходит.'
        : (weight < 0
            ? 'Отрицательный вес меняет знак сигнала.'
            : 'Положительный вес сохраняет знак сигнала.') +
          (value > 0 ? ' Вклад увеличивает сумму.' : ' Вклад уменьшает сумму.')
  return {
    title: from + ' → ' + to,
    value,
    why,
    detail: 'Сигнал ' + fmt(input) + ' × вес ' + fmt(weight) + ' ≈ ' + fmt(value),
  }
}

// Explain the current forward pass. The largest term alone does not determine the result.
export function nodeTip(
  unit: Details['layers'][number]['units'][number] | Details['commands'][number],
  title: string,
  inputs: string[],
  names: Details['inputs'],
): SignalTip {
  const output = 'raw' in unit
  const value = output ? unit.value : unit.out
  const sum = output ? unit.raw : unit.sum
  const top = unit.top[0]
  const name = output
    ? top.name.replace(/^слой 1 · /, 'Нейрон № ')
    : inputs[names.findIndex((input) => input.name === top.name)]
  let why =
    Math.abs(top.product) >= 1e-6
      ? 'Самый большой вклад даёт «' +
        name +
        '» (' +
        fmt(top.product) +
        '). Остальные связи и смещение вместе дают ' +
        fmt(sum - top.product) +
        '.'
      : 'Вклады по связям равны нулю. Остаётся смещение ' + fmt(unit.bias) + '.'
  if (output) {
    const dir = unit.key === 'fx' ? (value < 0 ? 'влево' : 'вправо') : value < 0 ? 'вверх' : 'вниз'
    why = (Math.abs(value) < 1e-6 ? 'По этой оси тяги нет. ' : 'Тяга направлена ' + dir + '. ') + why
  }
  return { title, value, why, detail: 'Сумма ' + fmt(sum) + ' → tanh → ' + fmt(value) }
}

export function bindSignalTips(
  host: HTMLElement,
  resolve: (target: Element) => SignalTip | undefined,
  signal: AbortSignal,
) {
  const box = document.createElement('div')
  box.className = 'net-tip'
  box.id = 'lessonSignalTip'
  box.setAttribute('role', 'tooltip')
  box.hidden = true
  box.innerHTML =
    '<div class="net-tip-title"><strong></strong><b></b></div><div class="net-tip-why"></div><div class="net-tip-detail"></div>'
  host.append(box)
  let current: Element | null = null
  let pointer: { x: number; y: number } | undefined
  function hide() {
    current?.removeAttribute('aria-describedby')
    current = null
    box.hidden = true
  }
  function refresh() {
    if (!current) return
    const tip = current.isConnected && resolve(current)
    if (!tip) return hide()
    box.querySelector('strong')!.textContent = tip.title
    box.querySelector('b')!.textContent = fmt(tip.value)
    box.querySelector('.net-tip-why')!.textContent = tip.why
    box.querySelector('.net-tip-detail')!.textContent = tip.detail
    box.style.setProperty(
      '--tip-color',
      Math.abs(tip.value) < 1e-6 ? '#b7c8da' : tip.value < 0 ? '#ff9788' : '#66f4d2',
    )
    box.hidden = false
    const anchor = current.getBoundingClientRect()
    const cx = pointer?.x ?? anchor.left + anchor.width / 2
    const top = pointer?.y ?? anchor.top
    const bottom = pointer?.y ?? anchor.bottom
    box.style.left =
      Math.max(8, Math.min(innerWidth - box.offsetWidth - 8, cx - box.offsetWidth / 2)) + 'px'
    const y = top > box.offsetHeight + 20 ? top - box.offsetHeight - 13 : bottom + 13
    box.style.top = Math.max(8, Math.min(innerHeight - box.offsetHeight - 8, y)) + 'px'
  }
  function show(e: PointerEvent | FocusEvent) {
    const target = (e.target as Element).closest('[data-tip-id]')
    if (!target || target === current) return
    hide()
    current = target
    pointer = target instanceof SVGElement && 'clientX' in e ? { x: e.clientX, y: e.clientY } : undefined
    target.setAttribute('aria-describedby', box.id)
    refresh()
  }
  host.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType !== 'touch') show(e)
    },
    { signal },
  )
  host.addEventListener(
    'pointerout',
    (e) => {
      if (e.pointerType !== 'touch' && !current?.contains(e.relatedTarget as Node | null)) hide()
    },
    { signal },
  )
  host.addEventListener('focusin', show, { signal })
  host.addEventListener('focusout', hide, { signal })
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!host.contains(e.target as Node) || !(e.target as Element).closest('[data-tip-id]')) hide()
      else show(e)
    },
    { signal },
  )
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && current) {
        hide()
        e.stopPropagation()
      }
    },
    { capture: true, signal },
  )
  document.addEventListener('scroll', hide, { capture: true, signal })
  window.addEventListener('resize', hide, { signal })
  return { hide }
}
