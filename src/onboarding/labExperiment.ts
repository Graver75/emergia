import { limits, unpack } from '../beta/policy'
import { commands, forward, type Pass } from '../brain/net'
import { describe, invalidate } from '../engine/design'
import { mote } from '../engine/physics'
import { observe } from '../engine/senses'
import { spawn, world } from '../engine/state'
import { equipmentRange } from '../ui/equipmentRange'
import type { LabView } from './lab'
import {
  circle,
  direction,
  gold,
  ink,
  muted,
  number,
  paintRadar,
  start,
  text,
  tone,
  watchSize,
} from './labVisual'

const inputs = ['Мешок', 'Материал', 'Дальность', 'Вправо', 'Вперёд', 'База X', 'База Y']
const neuron = 4

// One fixed scene. Re-sample it on every edit without advancing time or training the model.
function preview(model: LabView['state']['model']) {
  const map = world(518, 'lesson', 'Ближний круг', [unpack(model, ['r1'])])
  map.home = { x: 700, y: 800 }
  const unit = spawn(map, 0, { x: 800, y: 800 })!
  const net = unit.l.b
  mote(map, { x: 890, y: 800 })
  function sense(cargo: number) {
    unit.material = cargo
    invalidate(net.s)
    const f = forward(net, observe(map, unit, 1, false))
    const [fx, fy] = commands(net, f)
    return { f, fx, fy, seen: f.input[1] > 0 }
  }
  return { net, kit: unit.l.b.s.kit!, sense }
}

function graph(
  canvas: HTMLCanvasElement,
  f: Pass,
  fx: number,
  fy: number,
  bag: boolean,
  contribution: number,
) {
  const { c, w, h } = start(canvas)
  if (!w || !h) return
  const compact = w < 446
  const size = compact ? 11 : 13,
    d = h - 69
  const left = compact ? 107 : 138,
    right = w - (compact ? 70 : 96),
    mid = (left + right) / 2 - (compact ? 6 : 23)
  const yi = (i: number) => 43 + (i * d) / 6,
    yn = (i: number) => 43 + (i * d) / 5,
    yo = (i: number) => 43 + d * (i ? 0.69 : 0.31)
  text(c, 12, 16, '7 входов', muted, size, 'left')
  text(c, mid, 16, '6 нейронов', muted, size)
  text(c, w - 12, 16, '2 команды', muted, size, 'right')
  function wire(x1: number, y1: number, x2: number, y2: number, color: string, width = 1) {
    const m = (x1 + x2) / 2
    c.beginPath()
    c.moveTo(x1, y1)
    c.bezierCurveTo(m, y1, m, y2, x2, y2)
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  const highlight = bag ? 0 : 1
  f.h.forEach((v, i) => {
    const color = i === neuron ? '#5597bb88' : '#5487ac44'
    f.input.forEach((_, j) => wire(left, yi(j), mid, yn(i), color))
    for (let j = 0; j < 2; j++) wire(mid, yn(i), right, yo(j), color)
  })
  wire(left, yi(highlight), mid, yn(neuron), tone(contribution), 2.3)
  wire(mid, yn(neuron), right, yo(0), tone(f.h[neuron]), 2.3)
  f.input.forEach((v, i) => {
    const active = i === highlight
    text(
      c,
      compact ? 6 : 12,
      yi(i),
      inputs[i],
      active ? gold : Math.abs(v) > 0.001 ? ink : muted,
      size,
      'left',
    )
    text(c, left - 12, yi(i), number(v, i === 0 ? 3 : 2), tone(v), size, 'right', true)
    circle(c, left, yi(i), 5, tone(v), active ? gold : '#183951', active ? 2 : 1)
  })
  f.h.forEach((v, i) => {
    const y = yn(i),
      r = Math.min(14, d / 12),
      color = tone(v)
    if (i === neuron) circle(c, mid, y, r + 3, '#0b192c', ink, 1.3)
    circle(c, mid, y, r, '#0b192c', '#354e64', 1.8)
    c.beginPath()
    c.arc(mid, y, r, -Math.PI / 2, Math.abs(v) * Math.PI * 2 - Math.PI / 2)
    c.strokeStyle = color
    c.lineWidth = 2.5
    c.stroke()
    text(c, mid, y + 1, String(i + 1), color, size)
    if (!compact) {
      c.fillStyle = '#0b192cf2'
      c.fillRect(mid + r + 6, y - 9, 53, 18)
      text(c, mid + r + 9, y + 1, number(v, 3), color, 12, 'left', true)
    }
  })
  ;[fx, fy].forEach((v, i) => {
    const y = yo(i),
      axis = i ? 'Y' : 'X'
    circle(c, right, y, 5, tone(v))
    text(c, right + 10, y - 9, axis + ' ' + number(v), tone(v), size + 1, 'left', true)
    text(c, right + 10, y + 9, direction(v, i ? 'y' : 'x'), ink, size, 'left')
  })
  canvas.setAttribute(
    'aria-label',
    [
      ...inputs.map((name, i) => name + ' ' + number(f.input[i], 3)),
      ...Array.from(f.h, (v, i) => 'Нейрон ' + (i + 1) + ' ' + number(v, 3)),
      'Тяга X ' + number(fx) + ' ' + direction(fx, 'x'),
      'Тяга Y ' + number(fy) + ' ' + direction(fy, 'y'),
    ].join('. '),
  )
}

export function experiment({ root, find, signal, state, submit }: LabView) {
  const { net, kit, sense } = preview(state.model)
  const second = state.step === 'cargo'
  const range = limits(['r1']).ranges.ring
  const max = range[1]
  kit.ring = second ? max : 64
  let cargo = 0
  root.innerHTML = `
    <div class="clab-head">
      <div class="clab-kicker">Конструктор · Личная копия Курьера</div>
      <h2 tabindex="-1">${second ? 'Куда потянет Курьера?' : 'Расширь поле зрения'}</h2>
      <p>${second ? 'Предскажи направление тяги с грузом. Положи 1 ◆ в мешок и проверь догадку.' : 'Материал в 90 единицах справа. Увеличь радиус ближнего круга с 64 до 120.'}</p>
      <div class="clab-step">Опыт ${second ? '2' : '1'} / 2</div>
    </div>
    <div class="clab-tabs clab-switch" role="group" aria-label="Вид опыта">
      <button data-tab="radar">Поле</button><button data-tab="graph">Сеть</button>
    </div>
    <div class="clab-glass clab-boards">
      <div class="clab-board clab-radar">
        <div class="clab-bar"><strong>Поле</strong><span data-seen></span></div>
        <canvas role="img"></canvas>
        <div class="clab-legend"><span>↗ Тяга сети</span><span>Снимок без движения</span></div>
      </div>
      <div class="clab-board clab-graph">
        <div class="clab-bar"><strong>Сеть</strong><span data-path></span></div>
        <canvas role="img"></canvas>
        <div class="clab-legend"><span>Кольцо — ответ нейрона</span><span class="clab-plus">+ Плюс</span><span class="clab-minus">− Минус</span></div>
      </div>
    </div>
    <div class="clab-glass clab-console">
      <div class="clab-edit">
        <details class="clab-sensor" ${second ? '' : 'open'}>
          <summary>Ближний круг <span>Круг I</span></summary>
          <div class="clab-range"></div>
          <div class="clab-presets">
            <button data-range="64">64</button>
            <span data-core></span>
            <button data-range="120">120</button>
          </div>
        </details>
        ${
          second
            ? `<div class="clab-bag"><strong>Мешок</strong>
          <div class="clab-switch" role="group" aria-label="Мешок">
            <button data-cargo="0">Пусто</button><button data-cargo="1">1 ◆</button>
          </div></div>`
            : ''
        }
      </div>
      <div class="clab-feedback" aria-live="polite">
        <strong data-reading></strong>
        <p data-why></p>
      </div>
      <button class="clab-main">${second ? 'К показу' : 'Второй опыт'} →</button>
    </div>
    <details class="clab-explain"><summary>Как работает нейрон № 5?</summary><div data-math></div></details>`
  const field = find<HTMLCanvasElement>('.clab-radar canvas'),
    network = find<HTMLCanvasElement>('.clab-graph canvas')
  const go = find<HTMLButtonElement>('.clab-main')
  const slider = equipmentRange(kit, 'ring', 'Радиус круга', draw, range)
  find('.clab-range').append(slider.line)
  function draw() {
    const { f, fx, fy, seen } = sense(cargo)
    const full = kit.ring === max
    const { load, core } = describe(net.s, kit)
    const params = net.p,
      x = second ? 0 : 1
    const weight = params['hidden.0.weight'][neuron * f.input.length + x],
      contribution = weight * f.input[x]
    const outputWeight = params['policy_mean.weight'][neuron]
    const selected = f.h[neuron]
    paintRadar(field, kit.ring, cargo, seen, fx, fy)
    field.setAttribute(
      'aria-label',
      `База слева, Курьер в центре, материал в 90 единицах справа. Обзор ${kit.ring}. Кусочек ${seen ? 'виден' : 'вне обзора'}. Тяга X ${number(fx)} ${direction(fx, 'x')}, Y ${number(fy)} ${direction(fy, 'y')}`,
    )
    graph(network, f, fx, fy, second, contribution)
    find('[data-seen]').textContent =
      (seen ? 'Материал виден' : 'Вне обзора') + ' · ' + kit.ring + ' ед.'
    find('[data-path]').textContent = inputs[x] + ' → № 5 → тяга X'
    find('[data-core]').textContent = `Ядро ${load} / ${core}`
    find('[data-reading]').innerHTML =
      `№ 5 <span style="color:${tone(selected)}">${number(selected, 3)}</span> <span class="clab-sep">→</span> Тяга X <span style="color:${tone(fx)}">${number(fx)} ${direction(fx, 'x')}</span>`
    find('[data-why]').textContent = !seen
      ? 'Сенсоры передают сигналы на входы сети. Кусочек вне круга, поэтому сигнал «Материал» равен нулю.'
      : !full
        ? 'Сенсор заметил материал. Доведи радиус до 120, чтобы закончить настройку.'
        : !second
          ? 'Сигнал «Материал» стал +1. Те же семь входов и веса связей, но теперь сеть видит кусочек.'
          : !cargo
            ? 'Каждый нейрон складывает сигналы с учётом силы и знака связей. Вместе нейроны задают тягу.'
            : 'Изменились ответы нейронов. Курьера потянуло к базе уже с одним кусочком. Покажи, как забрать второй.'
    find('[data-math]').innerHTML = `
      <p>Семь входов сообщают, сколько в мешке, виден ли материал и где он находится, в какой стороне база. Каждый из шести нейронов получает все семь сигналов. Вес связи задаёт силу и знак вклада.</p>
      <p><strong>${inputs[x]} → нейрон № 5</strong> · Сигнал ${number(f.input[x], 5)} × вес (${number(weight, 4)}) ≈ ${number(contribution, 4)}.</p>
      <p>К сумме семи вкладов добавляем смещение ${number(params['hidden.0.bias'][neuron], 4)}. Получаем ${number(f.layers[0].z[neuron], 4)}. Функция tanh сжимает сумму до ответа между −1 и +1. Сейчас ответ ${number(selected, 4)}.</p>
      <p><strong>Нейрон № 5 → тяга X</strong> · Ответ ${number(selected, 4)} × вес ${number(outputWeight, 4)} ≈ ${number(selected * outputWeight, 4)}. Обе команды зависят от всех шести нейронов. Сеть учитывает их вклады, добавляет смещение и снова применяет tanh.</p>
      <p><strong>X ${number(fx)} ${direction(fx, 'x')} · Y ${number(fy)} ${direction(fy, 'y')}</strong>. Плюс по X ведёт вправо, минус влево. Плюс по Y ведёт вниз, минус вверх. Стрелка показывает тягу. Из-за инерции Курьер может двигаться в другую сторону.</p>
      <p>Во время показа ты задаёшь примеры для изменения весов. На самостоятельной проверке веса фиксированы.</p>`
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-range]'))
      button.setAttribute('aria-pressed', String(kit.ring === Number(button.dataset.range)))
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-cargo]'))
      button.setAttribute('aria-pressed', String(cargo === Number(button.dataset.cargo)))
    go.disabled = !full || load > core || (second && !cargo)
  }
  const tabs = root.querySelectorAll<HTMLButtonElement>('[data-tab]')
  for (const button of tabs)
    button.onclick = () => {
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab === button))
      root.dataset.tab = button.dataset.tab
    }
  tabs[second ? 1 : 0].click()
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-range]'))
    button.onclick = () => {
      slider.input.value = button.dataset.range!
      slider.input.dispatchEvent(new Event('input'))
    }
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-cargo]'))
    button.onclick = () => {
      cargo = Number(button.dataset.cargo)
      draw()
    }
  go.onclick = () => submit({ op: second ? 'cargo' : 'radius' })
  const explain = find<HTMLDetailsElement>('.clab-explain')
  explain.ontoggle = () => {
    if (explain.open) explain.scrollIntoView({ block: 'nearest' })
  }
  watchSize(signal, draw, field, network)
}
