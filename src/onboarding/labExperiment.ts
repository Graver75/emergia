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

// Saved onboarding sessions can still have the first Courier with a range sensor.
const labels: Record<number, string> = {
  55: 'Груз в мешке',
  63: 'Видит материал',
  66: 'Расстояние',
  67: 'Слева / справа',
  68: 'Сзади / впереди',
  95: 'К базе по X',
  96: 'К базе по Y',
}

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
  highlight: number,
  contribution: number,
  showAll: boolean,
  inputs: string[],
  neuron: number,
) {
  const { c, w, h } = start(canvas)
  if (!w || !h) return
  const compact = w < 446
  const size = compact ? 11 : 13,
    d = h - 42
  const left = showAll ? (compact ? 137 : 181) : compact ? 104 : 137,
    right = w - (compact ? 70 : 98),
    mid = showAll ? (left + right) / 2 - (compact ? 0 : 20) : (left + right) / 2
  const yi = (i: number) => 21 + (i * d) / (inputs.length - 1),
    yn = (i: number) => 21 + (i * d) / (f.h.length - 1),
    yo = (i: number) => 21 + d * (i ? 0.7 : 0.3)
  function wire(x1: number, y1: number, x2: number, y2: number, color: string, width = 1) {
    const m = (x1 + x2) / 2
    c.beginPath()
    c.moveTo(x1, y1)
    c.bezierCurveTo(m, y1, m, y2, x2, y2)
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  f.h.forEach((v, i) => {
    const color = i === neuron ? '#5597bb88' : '#5487ac44'
    f.input.forEach((_, j) => wire(left, yi(j), mid, yn(i), color))
    for (let j = 0; j < 2; j++) wire(mid, yn(i), right, yo(j), color)
  })
  wire(left, yi(highlight), mid, yn(neuron), tone(contribution), 2.3)
  wire(mid, yn(neuron), right, yo(0), tone(f.h[neuron]), 2.8)
  f.input.forEach((v, i) => {
    const active = i === highlight
    text(
      c,
      showAll ? (compact ? 6 : 12) : left - 12,
      yi(i),
      inputs[i],
      active ? gold : Math.abs(v) > 0.001 ? ink : muted,
      size,
      showAll ? 'left' : 'right',
    )
    if (showAll)
      text(c, left - 10, yi(i), number(v, i === 0 ? 3 : 2), tone(v), compact ? 10 : size, 'right', true)
    circle(c, left, yi(i), 5, v ? tone(v) : '#0a1c2b', active ? gold : '#698ea3', active ? 2 : 1)
  })
  f.h.forEach((v, i) => {
    const y = yn(i),
      r = Math.min(16, d / (2.5 * (f.h.length - 1))),
      color = tone(v)
    if (i === neuron) circle(c, mid, y, r + 3, '#0b192c', ink, 1.3)
    circle(c, mid, y, r, '#0b192c', '#354e64', 1.8)
    c.beginPath()
    c.arc(mid, y, r, -Math.PI / 2, Math.abs(v) * Math.PI * 2 - Math.PI / 2)
    c.strokeStyle = color
    c.lineWidth = 2.5
    c.stroke()
    text(c, mid, y + 1, String(i + 1), color, size)
    if (showAll && !compact) {
      c.fillStyle = '#0b192cf2'
      c.fillRect(mid + r + 6, y - 9, 53, 18)
      text(c, mid + r + 9, y + 1, number(v, 3), color, 12, 'left', true)
    }
  })
  ;[fx, fy].forEach((v, i) => {
    const y = yo(i),
      axis = i ? 'Y' : 'X'
    circle(c, right, y, 8, '#0b192c', i ? muted : ink, 1.5)
    circle(c, right, y, 4, tone(v))
    text(c, right + 14, y - 16, 'Тяга ' + axis, i ? '#c9aeff' : '#8ed3ff', size, 'left')
    text(c, right + 14, y, number(v, Math.abs(v) < 0.01 ? 3 : 2), tone(v), size + 1, 'left', true)
    text(c, right + 14, y + 16, direction(v, i ? 'y' : 'x'), ink, size, 'left')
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
  let compared = state.step === 'cargo'
  const inputs = net.s.wires.map((id) => labels[id])
  const range = limits(['r1']).ranges.ring
  const max = range[1]
  // Trace the largest drop in a neuron's contribution to horizontal thrust.
  kit.ring = max
  const empty = sense(0).f.h
  const loaded = sense(1).f.h
  const drop = empty.map((v, i) => (v - loaded[i]) * net.p['policy_mean.weight'][i])
  const neuron = drop.indexOf(Math.max(...drop))
  const id = neuron + 1
  kit.ring = compared ? max : 64
  let cargo = 0
  root.classList.add('clab-experiment')
  root.innerHTML = `
    <div class="clab-head">
      <div class="clab-kicker">Конструктор · Курьер</div>
      <h2 tabindex="-1">Куда поедет Курьер?</h2>
      <p>Меняй обзор и груз. Белая стрелка показывает решение сети. Пока ты наблюдаешь, Курьер не учится.</p>
    </div>
    <div class="clab-glass clab-thought">
      <div class="clab-controls">
        <div role="group" aria-label="Радиус обзора">
          <span>Обзор</span>
          <button data-range="64">64</button>
          <button data-range="${max}">${max}</button>
        </div>
        <div role="group" aria-label="Груз в мешке">
          <span>Мешок</span>
          <button data-cargo="0">Пусто</button>
          <button data-cargo="1">1 ◆</button>
        </div>
        <button data-part="training" aria-controls="courierHelp">Как Курьер учится?</button>
      </div>
      <div class="clab-boards">
        <div class="clab-board clab-radar">
          <canvas role="img"></canvas>
          <div class="clab-legend"><span data-seen></span></div>
        </div>
        <div class="clab-board clab-graph">
          <div class="clab-parts" role="group" aria-label="Разобрать схему">
            <button data-part="inputs" aria-controls="courierHelp"><b>${inputs.length} входов</b>Сенсоры</button>
            <button data-part="neurons" aria-controls="courierHelp"><b>${empty.length} нейронов</b>Обработка</button>
            <button data-part="outputs" aria-controls="courierHelp"><b>2 выхода</b>Команды</button>
          </div>
          <canvas role="img"></canvas>
          <div class="clab-legend"><span class="clab-plus">+ Плюс</span><span class="clab-minus">− Минус</span><span>○ Ноль</span></div>
        </div>
      </div>
      <div id="courierHelp" hidden class="clab-help">
        <div aria-live="polite"><strong></strong><p></p></div>
        <button aria-label="Закрыть подсказку">×</button>
      </div>
      <div class="clab-console">
        <div class="clab-feedback" aria-live="polite" aria-atomic="true">
          <strong data-reading></strong>
          <p data-why></p>
        </div>
        <button class="clab-main"></button>
      </div>
    </div>
    <details class="clab-explain">
      <summary>Как работает нейрон № ${id}?</summary>
      <div data-math></div>
      <details class="clab-numbers">
        <summary>Все сигналы и точная настройка обзора</summary>
        <div class="clab-range"></div><span data-core></span><div data-calc></div>
      </details>
    </details>`
  const field = find<HTMLCanvasElement>('.clab-radar canvas'),
    network = find<HTMLCanvasElement>('.clab-graph canvas')
  const go = find<HTMLButtonElement>('.clab-main')
  const slider = equipmentRange(kit, 'ring', 'Радиус круга', draw, range)
  find('.clab-range').append(slider.line)
  const numbers = find<HTMLDetailsElement>('.clab-numbers')
  const explain = find<HTMLDetailsElement>('.clab-explain')
  const help = find('#courierHelp')
  const parts = root.querySelectorAll<HTMLButtonElement>('[data-part]')
  let part = ''
  function showPart(name: string) {
    part = name === part ? '' : name
    draw()
    if (part) help.scrollIntoView({ block: 'nearest' })
  }
  for (const button of parts) button.onclick = () => showPart(button.dataset.part!)
  find('#courierHelp button').onclick = () => {
    find(`[data-part="${part}"]`).focus({ preventScroll: true })
    showPart('')
  }
  function draw() {
    const { f, fx, fy, seen } = sense(cargo)
    const full = kit.ring === max
    const { load, core } = describe(net.s, kit)
    const params = net.p
    // Keep the focus on the same connection while toggling the bag.
    const x = seen || cargo ? 0 : 1
    const weight = params['hidden.0.weight'][neuron * f.input.length + x],
      contribution = weight * f.input[x]
    const outputWeight = params['policy_mean.weight'][neuron]
    const selected = f.h[neuron]
    help.hidden = !part
    for (const button of parts)
      button.setAttribute('aria-expanded', String(button.dataset.part === part))
    if (part) {
      const hints: Record<string, string[]> = {
        inputs: [
          'Входы передают то, что чувствует Курьер',
          `Каждый вход — одно число от сенсора. В мешке ${cargo} из 12 ◆. «Видит материал» равен ${seen ? '1, кусочек в круге' : '0, кусочек вне круга'}. ${seen ? 'Кусочек строго справа (+1), на уровне Курьера (0).' : 'Без цели оба направления к материалу равны 0.'} База слева (X = −1), на той же высоте (Y = 0).`,
        ],
        neurons: [
          'Как нейрон получает свой ответ',
          `Нейрон складывает сигналы с учётом веса каждой связи. Вес задаёт силу и знак вклада. ${seen ? (cargo ? `У № ${id} ответ сменился с плюса на минус, когда в мешке появился груз.` : `У № ${id} в белом кольце сейчас плюс. Добавь 1 ◆ и проследи за цветом кольца.`) : 'Поставь обзор 120, чтобы Курьер заметил материал.'}`,
        ],
        outputs: [
          'Выходы управляют тягой',
          `Сеть объединяет ответы всех нейронов в две команды. X тянет по горизонтали, Y по вертикали. Сейчас X ${number(fx)} тянет ${direction(fx, 'x')}, а Y ${number(fy, 3)} — ${direction(fy, 'y')}. Вместе они дают белую стрелку на поле.`,
        ],
        training: [
          'Как научить Курьера забирать второй кусочек',
          'Сначала ты ведёшь Курьера. Игра записывает, что видели сенсоры и какую тягу ты выбрал. После успешного показа сеть повторяет эти примеры и меняет веса связей, чтобы её команды стали ближе к твоим. Затем Курьер едет сам. Проверим, привезёт ли он 2 ◆ за один рейс.',
        ],
      }
      const [title, body] = hints[part]
      if (find('#courierHelp p').textContent !== body) {
        find('#courierHelp strong').textContent = title
        find('#courierHelp p').textContent = body
      }
    }
    paintRadar(field, kit.ring, cargo, seen, fx, fy)
    field.setAttribute(
      'aria-label',
      `База слева, Курьер в центре, материал в 90 единицах справа. Обзор ${kit.ring}. Кусочек ${seen ? 'виден' : 'вне обзора'}. Тяга X ${number(fx)} ${direction(fx, 'x')}, Y ${number(fy)} ${direction(fy, 'y')}`,
    )
    graph(network, f, fx, fy, x, contribution, numbers.open && explain.open, inputs, neuron)
    find('[data-seen]').textContent = seen ? 'Материал в поле зрения' : 'Материал за пределами обзора'
    find('[data-core]').textContent = `Нагрузка на ядро · ${load} из ${core}`
    find('[data-reading]').textContent =
      Math.abs(fy) > Math.abs(fx)
        ? 'Курьер ищет материал'
        : fx < 0
          ? '← Тяга влево, к базе'
          : 'Тяга вправо, к материалу →'
    find('[data-why]').textContent = !full
      ? cargo
        ? seen
          ? 'С грузом Курьер выбирает базу. Верни обзор 120 и сравни с пустым мешком.'
          : 'Материал вне круга. Направление на базу Курьер получает отдельно, поэтому даже сейчас везёт груз домой.'
        : seen
          ? 'Кусочек попал в круг. Увеличь обзор до 120 и проверь, что изменит груз.'
          : `До кусочка 90 единиц, а Курьер видит только на ${kit.ring}. Увеличь обзор до 120.`
      : !compared && cargo
        ? 'Курьер везёт груз домой. Опустоши мешок и посмотри, куда повернётся стрелка.'
        : !cargo
          ? `Теперь Курьер видит кусочек. Добавь в мешок 1 ◆ и следи за стрелкой и нейроном № ${id} в белом кольце.`
          : 'Кусочек всё ещё виден. Изменился только сигнал мешка. Курьера учили возвращаться уже с 1 ◆. Покажи, как забрать второй.'
    go.textContent = !full
      ? 'Обзор 120 →'
      : !compared && cargo
        ? 'Опустошить мешок'
        : !cargo
          ? 'Добавить 1 ◆'
          : 'Показать маршрут →'
    go.disabled = load > core
    find('[data-math]').innerHTML = `
      <div class="clab-chain">
        <div><span>${inputs[x]}</span><strong>${number(f.input[x], 3)}</strong>
          <p>${x ? (seen ? 'Сенсор заметил кусочек.' : 'Сенсор пока ничего не видит.') : cargo ? 'В мешке 1 из 12 ◆.' : 'Мешок пуст.'}</p></div>
        <div><span>Нейрон № ${id}</span><strong style="color:${tone(selected)}">${number(selected, 3)}</strong>
          <p>${selected * outputWeight < 0 ? 'Вклад влево.' : 'Вклад вправо.'} Чем полнее кольцо, тем сильнее ответ.</p></div>
        <div><span>Тяга X</span><strong style="color:${tone(fx)}">${number(fx)} ${direction(fx, 'x')}</strong>
          <p>Итог по горизонтали зависит от всех нейронов.</p></div>
      </div>
      <p>Все нейроны получают одни и те же входы, но веса связей у них разные. В этом примере при обзоре 120 груз меняет ответ нейрона № ${id} с ${number(empty[neuron], 3)} на ${number(loaded[neuron], 3)}. Это самый большой сдвиг в сторону базы среди вкладов в тягу X.</p>`
    find('[data-calc]').innerHTML = `
      <p><strong>${inputs[x]} → № ${id}</strong> · Сигнал ${number(f.input[x], 5)} × вес (${number(weight, 4)}) ≈ ${number(contribution, 4)}.</p>
      <p>Сумма вкладов со смещением ${number(params['hidden.0.bias'][neuron], 4)} равна ${number(f.layers[0].z[neuron], 4)}. Функция tanh сжимает её до числа от −1 до +1. Ответ нейрона равен ${number(selected, 4)}.</p>
      <p><strong>№ ${id} → тяга X</strong> · Ответ ${number(selected, 4)} × вес ${number(outputWeight, 4)} ≈ ${number(selected * outputWeight, 4)}. Сеть складывает вклады всех нейронов, добавляет смещение и снова применяет tanh.</p>
      <p><strong>X ${number(fx)} ${direction(fx, 'x')} · Y ${number(fy, 3)} ${direction(fy, 'y')}</strong>. Плюс по X ведёт вправо, по Y вниз. Стрелка показывает тягу. Из-за инерции Курьер может двигаться в другую сторону.</p>`
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-range]'))
      button.setAttribute('aria-pressed', String(kit.ring === Number(button.dataset.range)))
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-cargo]'))
      button.setAttribute('aria-pressed', String(cargo === Number(button.dataset.cargo)))
  }
  function checkRadius() {
    if (!compared && !cargo && kit.ring === max)
      submit({ op: 'radius' }, () => {
        compared = true
        draw()
      })
  }
  function setRange(value: number) {
    slider.input.value = String(value)
    slider.input.dispatchEvent(new Event('input'))
    checkRadius()
  }
  function setCargo(value: number) {
    cargo = value
    draw()
    checkRadius()
  }
  slider.input.onchange = checkRadius
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-range]'))
    button.onclick = () => setRange(Number(button.dataset.range))
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-cargo]'))
    button.onclick = () => setCargo(Number(button.dataset.cargo))
  go.onclick = () => {
    if (kit.ring !== max) setRange(max)
    else if (!compared) setCargo(0)
    else if (!cargo) setCargo(1)
    else submit({ op: 'cargo' })
  }
  explain.ontoggle = numbers.ontoggle = draw
  watchSize(signal, draw, field, network)
}
