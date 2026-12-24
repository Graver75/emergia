import {
  decisionExperiment,
  materialPosition,
  signalKind,
  type Decision,
  type DecisionFrame,
} from '../analysis/decision'
import { cosIcon } from './cosmos'
import { alterInput } from '../analysis/probes'
import './decisionLab.css'

const number = (v: number, precision = 3) => {
  const magnitude = Math.abs(v).toFixed(precision).replace('.', ',')
  return (Number(magnitude.replace(',', '.')) === 0 ? '' : v < 0 ? '−' : '+') + magnitude
}
const level = (v: number) => v.toFixed(3).replace('.', ',')
const percent = (v: number) => Math.round(v * 100) + '%'
const tone = (v: number) => (v > 0 ? '#60ebd2' : v < 0 ? '#ff907e' : '#98b3c9')
const changed = (a: number, b: number) => Math.abs(a - b) > 0.000001
function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', label = '') {
  const result = document.createElement(tag)
  result.className = cls
  if (label) result.textContent = label
  return result
}
function pair(element: HTMLElement, old: string, value: string) {
  element.replaceChildren(node('span', '', old), node('i', '', '→'), node('b', '', value))
  element.classList.toggle('different', old !== value)
}

function compass(before: Decision, after: Decision) {
  // A single, labelled scale for both vectors, including very weak thrust.
  const extent = Math.max(before.thrust, after.thrust)
  const scale = [0.25, 0.5, 1, 1.5].find((s) => s >= extent) ?? 1.5
  const arrow = (d: Decision, ghost: boolean) => {
    const length = (d.thrust * 62) / scale
    const color = ghost ? '#97baff' : '#5ffadd'
    const angle = (Math.atan2(d.y, d.x) * 180) / Math.PI
    return `<g transform="translate(82 82) rotate(${angle})" fill="${color}">
      <path d="M0 0 H${length}" stroke="${color}" stroke-width="${ghost ? 4 : 2.6}" ${ghost ? 'stroke-dasharray="4 4"' : ''}/>
      ${
        length < 9 ? `<circle cx="${length}" r="2"/>` : `<path d="M${length} 0 l-10 -5 2 5 -2 5Z"/>`
      }</g>`
  }
  return `<svg viewBox="0 0 164 164" aria-hidden="true">
    <g fill="none" stroke="#345568">
      <circle cx="82" cy="82" r="63" fill="#091e30"/>
      <circle cx="82" cy="82" r="31.5" stroke-dasharray="2 4"/>
      <path d="M19 82H145M82 19V145"/>
    </g>
    <g fill="#a8bdce" font-size="10" text-anchor="middle">
      <text x="9" y="85">−X</text><text x="155" y="85">+X</text>
      <text x="82" y="12">−Y</text><text x="82" y="159">+Y</text>
    </g>
    ${arrow(before, true)}${arrow(after, false)}<circle cx="82" cy="82" r="2.5" fill="#fff"/>
  </svg><small>Край круга · ${String(scale).replace('.', ',')}</small>`
}

function direction(d: Decision) {
  if (d.thrust < 0.02) return 'Почти нет тяги'
  const octant = Math.round((Math.atan2(d.y, d.x) * 4) / Math.PI)
  return [
    'Вправо',
    'Вправо вниз',
    'Вниз',
    'Влево вниз',
    'Влево',
    'Влево вверх',
    'Вверх',
    'Вправо вверх',
  ][(octant + 8) % 8]
}

// Draw only on user changes or resize. The live monitor has its own update loop.
function drawLinks(
  canvas: HTMLCanvasElement,
  columns: HTMLElement[][],
  frame: DecisionFrame,
  result: Decision,
  selected: number,
  muted: Set<number>[],
) {
  const area = canvas.getBoundingClientRect()
  if (!area.width || !area.height) return
  const scale = Math.min(2, window.devicePixelRatio, Math.sqrt(8e6 / (area.width * area.height)))
  canvas.width = area.width * scale
  canvas.height = area.height * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)
  const points = columns.map((col) =>
    col.map((el) => {
      const rect = el.getBoundingClientRect()
      return {
        start: rect.left - area.left,
        end: rect.right - area.left,
        y: rect.top - area.top + rect.height / 2,
      }
    }),
  )
  const layers = [...frame.layers.map((l) => l.weights), frame.commands.map((c) => c.weights)]
  layers.forEach((rows, layer) => {
    const last = layer === frame.layers.length
    const x = last ? result.pass.h : result.pass.layers[layer].x
    rows.forEach((weights, i) => {
      const dest = points[layer + 1][i]
      const focus = last && i === selected
      weights.forEach((weight, j) => {
        const input = frame.taps?.[layer]?.[j-(frame.layers[layer-1]?.units.length ?? 0)]
        if (frame.cuts?.some(([l, from, off]) => l === (last ? -1 : layer) &&
          from === (input == null ? j : ~frame.inputs[input].index) &&
          off.includes(last ? frame.commands[i].key : i))) return
        const src = input == null ? points[layer][j] : points[0][input]
        const v = muted[layer]?.has(i) ? 0 : x[j] * weight
        const power = Math.min(1, Math.sqrt(Math.abs(v) / 3))
        if (weights.length * rows.length > 300 && !focus && power < 0.15) return
        const mid = (src.end + dest.start) / 2
        ctx.beginPath()
        ctx.moveTo(src.end, src.y)
        ctx.bezierCurveTo(mid, src.y, mid, dest.y, dest.start, dest.y)
        ctx.strokeStyle = tone(v)
        ctx.globalAlpha = (focus ? 1 : last ? 0.22 : 0.54) * (v ? 0.24 + 0.76 * power : 0.17)
        ctx.lineWidth = 0.8 + power * (focus ? 2.3 : 1.55)
        ctx.stroke()
      })
    })
  })
}

function openDecisionLab(
  source: DecisionFrame,
  name: string,
  output: number,
  initialProbe?: import('../analysis/probes').Probe,
) {
  if (document.querySelector('dialog.decision-lab[open]')) return
  const frame = structuredClone(source)
  const start =
    frame.decisionCopy.source === 'lab'
      ? (window as any).readDiagnosticWorld?.(frame.decisionCopy)?.catch(() => undefined)
      : undefined
  const { net, tick, decision, training } = frame.decisionCopy
  const experiment = decisionExperiment(frame)
  const { before, muted, values } = experiment
  let selected = frame.commands[output] ? output : 0
  let current = before
  const dialog = node('dialog', 'decision-lab')
  dialog.setAttribute('aria-labelledby', 'dl-title')
  dialog.innerHTML = `
    <div class="dl-top">
      <div class="dl-title">${cosIcon('adjust', 22)}<h2 id="dl-title">Что, если?</h2></div>
      <div class="dl-context"><strong></strong><span></span></div>
      <button class="dl-reset">${cosIcon('history', 16)}Сбросить</button>
      <button class="dl-expand"></button>
      <button class="dl-return" autofocus>${cosIcon('back', 16)}К монитору</button>
    </div>
    <div class="dl-body">
      <section class="dl-main">
        <div class="dl-guide">${cosIcon('net', 19)}<div><strong>Измени вход или нажми на нейрон, чтобы отключить его.</strong>
        <span>Сравни команды на одном снимке. Эксперимент не влияет на игру и обучение.</span></div>
        <button class="dl-diagnose">Найти причину ↗</button></div>
        <nav class="dl-jump" aria-label="Перейти по схеме" hidden><button>Входы</button><button>Команды</button><button>Разбор ↓</button></nav>
        <div class="dl-scroll"><div class="dl-graph"><canvas aria-hidden="true"></canvas></div></div>
        <div class="dl-foot"><span class="dl-count"></span><span class="dl-pos">+ вклад</span><span class="dl-neg">− вклад</span>Толще линия — сильнее вклад</div>
      </section>
      <aside class="dl-results">
        <section class="dl-thrust">
          <h3>${cosIcon('pulse')}Тяга юнита</h3>
          <div class="dl-radar"><div class="dl-plot"></div><div class="dl-strength" aria-live="polite"></div></div>
          <p class="dl-boost"></p>
        </section>
        <section class="dl-detail">
          <h3></h3>
          <div class="dl-table"></div>
          <p class="dl-explain"></p>
        </section>
      </aside>
    </div>`
  const q = <T extends HTMLElement = HTMLElement>(key: string) => dialog.querySelector<T>(key)!
  q('.dl-context strong').textContent = name
  q('.dl-context span').textContent =
    'Снимок · ' + (decision ? 'решение №' + decision : 'такт ' + (tick ?? 0))
  const reset = q<HTMLButtonElement>('.dl-reset')
  reset.onclick = () => {
    experiment.reset()
    // Disabling the focused reset button would send the next Escape to the monitor.
    if (document.activeElement === reset) q('.dl-return').focus({ preventScroll: true })
    update()
  }
  q('.dl-return').onclick = () => dialog.close()
  const expand = q<HTMLButtonElement>('.dl-expand')
  function setExpanded(full: boolean) {
    dialog.classList.toggle('dl-full', full)
    expand.title = full ? 'Свернуть до обычного размера' : 'Развернуть на весь экран'
    expand.setAttribute('aria-label', expand.title)
    expand.innerHTML = cosIcon(full ? 'collapse' : 'expand', 18)
  }
  setExpanded(false)
  expand.onclick = () => setExpanded(!dialog.classList.contains('dl-full'))
  q('.dl-diagnose').onclick = async () => {
    const { openDiagnostics } = await import('./diagnosticPanel')
    if (!dialog.open) return
    openDiagnostics(frame, name, await start, (p, at) => {
      if (at !== frame) {
        dialog.addEventListener('close', () => openDecisionLab(at, name, selected, p), { once: true })
        dialog.close()
        return
      }
      experiment.reset()
      values.set(alterInput(net, before.obs, p))
      if (p.kind === 'neuron') muted[p.layer ?? 0].add(p.index ?? 0)
      update()
    })
  }
  const graph = q('.dl-graph')
  const canvas = q<HTMLCanvasElement>('canvas')
  const columns: HTMLElement[][] = []
  const renders: (() => void)[] = []
  const column = (title: string, hint: string, cls: string) => {
    const col = node('div', 'dl-column ' + cls)
    const head = node('div', 'dl-head')
    head.append(node('b', '', title), node('small', '', hint))
    const stack = node('div', 'dl-stack')
    col.append(head, stack)
    graph.append(col)
    columns.push([])
    return stack
  }
  const inputs = column('Входы · ' + frame.inputs.length, 'Сигналы сенсоров', 'dl-inputs')
  frame.inputs.forEach(({ index, name }) => {
    const item = node('label', 'dl-input')
    item.dataset.wire = String(index)
    const row = node('span', 'dl-line')
    const caption = node('span', '', name)
    const readout = node('span', 'dl-reading')
    const control = node('input')
    control.setAttribute('aria-label', name)
    const kind = signalKind(index)
    const toggle = kind === 'switch'
    const original = before.obs[index]
    const position = materialPosition(index)
    if (toggle) {
      control.type = 'checkbox'
      control.setAttribute('role', 'switch')
      if (original && position.some((i) => net.s.wires.includes(i)))
        item.title = 'Вместе с материалом исчезнут расстояние и направление к нему в этом слоте.'
    } else {
      control.type = 'range'
      control.min = String(Math.min(kind === 'axis' ? -1 : 0, original))
      control.max = String(Math.max(1, original))
      control.step = '0.001'
    }
    const format = (v: number) =>
      toggle ? (v ? '1' : '0') : [54, 55, 107, 108].includes(index) ? percent(v) : number(v, 2)
    control.oninput = () => {
      values[index] = toggle ? Number(control.checked) : control.valueAsNumber
      if (index === 55) values[147] = Number(values[index] >= 1)
      if (index === 147 && frame.inputs.some(x=>x.index===55))
        values[55] = values[index] ? 1 : Math.min(values[55],11/12)
      update()
    }
    row.append(caption, readout)
    item.append(row, control)
    inputs.append(item)
    columns[0].push(item)
    renders.push(() => {
      const v = current.obs[index]
      const edited = changed(original, v)
      item.classList.toggle('edited', edited)
      item.classList.toggle('suppressed', current.hidden.has(index))
      control.disabled = current.hidden.has(index)
      if (toggle) control.checked = !!v
      else {
        control.value = String(v)
        const ratio = (v - Number(control.min)) / (Number(control.max) - Number(control.min))
        control.style.setProperty('--level', ratio * 100 + '%')
      }
      readout.textContent = (edited ? format(original) + ' → ' : '') + format(v)
    })
  })
  frame.layers.forEach(({ units, activation }, l) => {
    const hidden = column('Слой ' + (l + 1), activation + ' · ' + units.length, 'dl-hidden')
    units.forEach((_, i) => {
      const item = node('button', 'dl-neuron')
      const disc = node('span', 'dl-disc')
      const reading = node('span', 'dl-pair')
      const label = 'Слой ' + (l + 1) + ', нейрон №' + (i + 1)
      item.onclick = () => {
        if (muted[l].has(i)) muted[l].delete(i)
        else muted[l].add(i)
        update()
      }
      item.append(disc, reading)
      hidden.append(item)
      columns[l + 1].push(disc)
      renders.push(() => {
        const was = before.pass.layers[l].y[i],
          now = current.pass.layers[l].y[i]
        const off = muted[l].has(i)
        disc.textContent = off ? '×' : String(i + 1)
        disc.style.setProperty('--signal', tone(now))
        disc.style.setProperty('--angle', Math.min(1, Math.abs(now)) * 360 + 'deg')
        item.setAttribute('aria-pressed', String(off))
        item.setAttribute('aria-label', label + ' · ' + (off ? 'отключён' : number(now)))
        item.title =
          label + ' · ' + (off ? 'Включить' : 'Отключить') + ' · ' + number(was) + ' → ' + number(now)
        pair(reading, number(was, 2), off ? 'выкл.' : number(now, 2))
      })
    })
  })
  const commands = column('Команды · ' + frame.commands.length, 'Выбери для разбора', 'dl-commands')
  frame.commands.forEach(({ name, kind, key }, i) => {
    const item = node('button', 'dl-output')
    item.dataset.output = key
    const reading = node('span', 'dl-pair')
    item.append(node('strong', '', name), reading)
    commands.append(item)
    columns[columns.length - 1].push(item)
    item.onclick = () => {
      selected = i
      update()
    }
    const format = kind === 'binary' ? percent : number
    renders.push(() => {
      item.setAttribute('aria-pressed', String(selected === i))
      pair(reading, format(before.outputs[i].value), format(current.outputs[i].value))
    })
  })

  const hasThrust = net.s.outputs.some((k) => k === 'fx' || k === 'fy')
  const boost = net.s.outputs.indexOf('boost')
  const hasReady = net.s.wires.includes(124)
  function showThrust() {
    q('.dl-thrust').hidden = !hasThrust && boost < 0
    q('.dl-radar').hidden = !hasThrust
    if (!hasThrust) q('.dl-thrust h3').textContent = 'Ускоритель'
    if (hasThrust) {
      q('.dl-plot').innerHTML = compass(before, current)
      q('.dl-strength').replaceChildren(
        ...[before, current].map((state, i) => {
          const block = node('div')
          block.append(
            node('span', '', i ? 'Стало' : 'Было'),
            node('b', '', level(state.thrust)),
            node('small', '', direction(state)),
          )
          return block
        }),
      )
    }
    const status = q('.dl-boost')
    status.hidden = boost < 0
    if (boost >= 0) {
      const request = current.outputs[boost].value
      const ready = !!current.obs[124]
      status.replaceChildren(node('strong', '', 'Запрос ускорителя · ' + percent(request)))
      status.append(
        document.createTextNode(
          training
            ? 'При обучении команда может выбираться случайно.'
            : request < 0.5
              ? 'Ниже порога включения 50%.'
              : !hasReady
                ? 'Сеть запрашивает рывок. Датчик готовности не подключён.'
                : ready
                  ? 'Сеть запрашивает рывок. По сигналу ускоритель готов.'
                  : 'Датчик не показывает готовность. Возможны рывок или перезарядка.',
        ),
      )
      if (request >= 0.5 && current.thrust < 0.1)
        status.append(' Для старта нужна тяга от 0,1. Сейчас ' + level(current.thrust) + '.')
    }
  }

  function detail() {
    const cmd = frame.commands[selected]
    const was = before.outputs[selected],
      now = current.outputs[selected]
    const table = q('.dl-table')
    q('.dl-detail h3').textContent = 'Вклады в команду «' + cmd.name + '»'
    const header = node('div', 'dl-row dl-labels')
    header.append(node('span', '', 'Вклад'), node('span', '', 'Было'), node('span', '', 'Стало'))
    table.replaceChildren(header)
    const parts = cmd.weights.map((weight, i) => ({
      label: frame.inputs[frame.taps?.[frame.layers.length]?.[i-frame.layers.at(-1)!.units.length] ?? -1]?.name ?? 'Нейрон ' + (i + 1),
      a: before.pass.h[i] * weight,
      b: current.pass.h[i] * weight,
    }))
    parts.push({ label: 'Смещение', a: cmd.bias, b: cmd.bias })
    const max = Math.max(0.001, ...parts.flatMap(({ a, b }) => [Math.abs(a), Math.abs(b)]))
    const row = (label: string, a: number, b: number, total = false) => {
      const line = node('div', 'dl-row' + (total ? ' dl-total' : ''))
      const desc = node('span', '', label)
      if (!total) {
        const bar = node('i')
        bar.style.width = (Math.abs(b) / max) * 50 + '%'
        bar.style[b < 0 ? 'right' : 'left'] = '50%'
        bar.style.backgroundColor = tone(b)
        desc.append(bar)
      }
      const result = node('b', '', number(b))
      result.style.color = tone(b)
      line.append(desc, node('span', '', number(a)), result)
      table.append(line)
    }
    parts.forEach(({ label, a, b }) => row(label, a, b))
    row('Сумма', was.raw, now.raw, true)
    const sum = parts.reduce((s, p) => s + Math.abs(p.b), 0)
    const cancels = sum > 0.1 && Math.abs(now.raw) < Math.min(0.1, sum * 0.1)
    const biggest = parts.reduce((p, q) => (Math.abs(q.b - q.a) > Math.abs(p.b - p.a) ? q : p))
    const delta = biggest.b - biggest.a
    const summary =
      Math.abs(delta) >= 0.0005
        ? 'Больше всего изменился вклад нейрона №' +
          (parts.indexOf(biggest) + 1) +
          ' (' +
          number(delta) +
          ').'
        : cancels
          ? 'Вклады почти гасят друг друга.'
          : 'Вклад — это сигнал нейрона, умноженный на вес связи.'
    const action =
      cmd.kind === 'binary'
        ? 'После преобразования суммы вероятность команды ' + percent(now.value) + '.'
        : 'Сеть сжимает сумму до диапазона от −1 до +1. Итог ' + number(now.value) + '.'
    q('.dl-explain').textContent = summary + ' ' + action
  }
  function draw() {
    drawLinks(canvas, columns, frame, current, selected, muted)
  }
  function update() {
    current = experiment.calculate()
    for (const render of renders) render()
    reset.disabled = !current.changes
    q('.dl-count').textContent = current.changes ? 'Изменений · ' + current.changes : 'Исходное решение'
    showThrust()
    detail()
    draw()
  }
  const jump = q('.dl-jump')
  const scroll = q('.dl-scroll')
  const [left, right, results] = Array.from(jump.querySelectorAll('button'))
  left.onclick = () => {
    scroll.scrollLeft = 0
  }
  right.onclick = () => {
    scroll.scrollLeft = scroll.scrollWidth
  }
  results.onclick = () => {
    q('.dl-detail').scrollIntoView({ block: 'nearest' })
  }
  const resize = new ResizeObserver(() => {
    jump.hidden = scroll.scrollWidth <= scroll.clientWidth + 1
    results.hidden = window.innerWidth > 1000
    draw()
  })
  function onKey(e: KeyboardEvent) {
    if (!dialog.open || !(e.target instanceof Node)) return
    if (e.target === document.body) {
      // Re-rendering a nested modal can clear focus. Keep game hotkeys out and
      // let the browser dismiss only its topmost modal on Escape.
      e.stopPropagation()
      return
    }
    if (!dialog.contains(e.target)) return
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (dialog.classList.contains('dl-full') && expand.offsetWidth) setExpanded(false)
      else dialog.close()
    }
  }
  const host = window as Window & { onDecisionLab?: (open: boolean) => void }
  dialog.onclose = () => {
    resize.disconnect()
    window.removeEventListener('keydown', onKey, true)
    host.onDecisionLab?.(false)
    dialog.remove()
  }
  document.body.append(dialog)
  dialog.showModal()
  host.onDecisionLab?.(true)
  window.addEventListener('keydown', onKey, true)
  if (initialProbe) {
    values.set(alterInput(net, before.obs, initialProbe))
    if (initialProbe.kind === 'neuron') muted[initialProbe.layer ?? 0].add(initialProbe.index ?? 0)
  }
  update()
  resize.observe(graph)
  resize.observe(scroll)
}
Object.assign(window, { openDecisionLab })
