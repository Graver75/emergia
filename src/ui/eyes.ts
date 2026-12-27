import type { Snapshot } from '../protocol/snapshot'
import { axis, instruments, paintSensor } from './perception'
import { migoDiscovered, sampleAmount, signalInfo } from './discovery'
import './eyes.css'
import { camera, paintCabin, type Camera } from './cockpit'
import { decisionLog } from './decisionLog'
import { cargoEffects } from './cargoEffects'
import { teamRadio } from './teamRadio'

type Frame = Pick<
  NonNullable<Snapshot['telemetry']>,
  'id' | 'hz' | 'memory' | 'inputs' | 'arc' | 'lidar'
> & {
  cargo?: NonNullable<Snapshot['telemetry']>['cargo']
  actions: { key?: string; label: string; value: number; predicted?: number }[]
}
interface Controls {
  clear: () => void
  point: (angle: number | undefined, pressed?: boolean, absolute?: boolean) => void
  teach: () => void
  pause: () => void
}
export function eyes(controls?: Controls, onlineCamera?: (id: number) => Camera | undefined) {
  const root = document.createElement('dialog')
  root.id = 'eyes'
  root.setAttribute('aria-label', 'Глазами юнита')
  root.innerHTML = `<div class="eye-bar"><button id="leaveEyes">← Вернуться</button><strong></strong>
 <nav><button id="perceive" aria-pressed="true">Восприятие</button><button id="diagnose" aria-pressed="false">Диагностика</button></nav>
 <div><button id="eyeTeach" hidden></button><button id="eyePause" aria-keyshortcuts="Space" title="Старт / пауза · Пробел" hidden></button></div></div>
 <div class="eye-content">
 <div class="eye-view"><div class="eye-heading">Из кабины <small>Камера видит и за пределами датчиков</small></div>
 <div class="eye-windshield"><canvas aria-label="Вид вперёд по направлению корпуса"></canvas>
 <canvas class="eye-transfer" aria-hidden="true"></canvas>
 <div class="eye-stats">
 <div class="eye-health"><span>♥ Здоровье</span><b></b></div>
 <div class="eye-cargo"><span>◆ Груз</span><b></b></div>
 <div title="Горизонтальная тяга по карте"><span>↔ Тяга X</span><b></b></div>
 <div title="Вертикальная тяга по карте"><span>↕ Тяга Y</span><b></b></div>
 </div></div></div>
 <div class="eye-radars"><div class="eye-heading">Радары <small>Сигналы юнита</small></div><div class="eye-grid"></div></div>
 <div class="eye-chat"><div class="eye-heading">Ход мыслей <small></small></div>
 <div class="eye-log" role="log" tabindex="0" aria-label="Журнал решений юнита"></div></div>
 <div class="eye-readouts"><div class="eye-heading"><span>Чат команды и базы</span><small class="eye-radio-count"></small></div>
 <div class="eye-radio"><div class="eye-log eye-radio-log" role="log" tabindex="0" aria-label="Радиообмен команды и базы"></div>
 <div class="eye-requests" role="group" aria-label="Быстрые запросы"><small>Запросить</small></div></div>
 <div class="eye-info" hidden></div></div></div>
 <div class="eye-footer"><span></span><button id="allEyes" hidden>Все приборы</button><small>Esc · вернуться</small></div>`
  document.body.append(root)
  const get = (q: string) => root.querySelector<HTMLElement>(q)!
  const grid = get('.eye-grid'),
    info = get('.eye-info')
  const cabin = root.querySelector('canvas')!
  const cargo = cargoEffects(root.querySelector<HTMLCanvasElement>('.eye-transfer')!, get('.eye-cargo'))
  const log = decisionLog(get('.eye-log'))
  const radio = teamRadio(get('.eye-readouts'))
  const health = get('.eye-health')
  const stats = root.querySelectorAll('.eye-stats b')
  function renderCamera() {
    if (!open() || !frame) return
    const view = onlineCamera ? onlineCamera(frame.id) : camera(frame.id, lab)
    paintCabin(cabin, view)
    radio.update(view?.radio)
    return view
  }
  let frame: Frame | undefined,
    lab: Snapshot | undefined,
    source = '',
    selected = '',
    signature = '',
    pilot = false,
    watch = 0
  const open = () => root.open
  const close = () => {
    if (open()) {
      controls?.clear()
      root.close()
      watch = 0
      selected = ''
      pilot = false
      log.reset()
      radio.reset()
      cargo.reset()
    }
  }
  const diagnosis = (on: boolean) => {
    info.hidden = !on
    get('.eye-radio').hidden = on
    get('.eye-radio-count').hidden = on
    get('.eye-readouts .eye-heading span').textContent = on ? 'Диагностика' : 'Чат команды и базы'
    if (!on) get('.eye-radio-log').scrollTop = get('.eye-radio-log').scrollHeight

    get('#perceive').setAttribute('aria-pressed', String(!on))
    get('#diagnose').setAttribute('aria-pressed', String(on))
    requestAnimationFrame(draw)
  }
  get('#perceive').onclick = () => diagnosis(false)
  get('#diagnose').onclick = () => diagnosis(true)
  get('#leaveEyes').onclick = close
  get('#eyeTeach').onclick = () => {
    controls?.clear()
    controls?.teach()
  }
  get('#eyePause').onclick = () => {
    controls?.clear()
    controls?.pause()
  }
  get('#allEyes').onclick = () => {
    selected = ''
    draw()
  }
  root.oncancel = (e) => {
    e.preventDefault()
    close()
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (!open() || document.querySelector('#liveNet[open]')) return
      if (controls && e.code === 'Space') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (!e.repeat) get('#eyePause').click()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        close()
      } else if (!pilot || !/^(Key[WASDFREBG]|Digit[1-4]|ShiftLeft|ShiftRight)$/.test(e.code))
        e.stopImmediatePropagation()
    },
    true,
  )
  const pointer = (e: PointerEvent, pressed?: boolean) => {
    if (!pilot || !(e.target instanceof HTMLCanvasElement)) return
    const c = e.target,
      rect = c.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2
    const y = e.clientY - rect.top - Number(c.dataset.originY ?? rect.height / 2)
    controls?.point(
      Math.hypot(x, y) < 5
        ? undefined
        : Math.atan2(y, x) + (axis(c.dataset.sensor!) === 'нос ↑' ? Math.PI / 2 : 0),
      pressed,
      axis(c.dataset.sensor!) !== 'нос ↑',
    )
  }
  grid.onpointermove = (e) => pointer(e)
  grid.onpointerdown = (e) => {
    if (e.button === 0) pointer(e, true)
  }
  grid.onpointercancel = () => controls?.clear()
  grid.onpointerleave = () => {
    if (pilot) controls?.point(undefined, false)
  }
  function draw() {
    if (!frame || !open()) return
    const data = frame
    const cam = renderCamera()
    cargo.update(data.cargo, cam)
    const { x, y } = log.update(data, cam, pilot)
    const hp = cam ? Math.max(0, Math.ceil(cam.hp)) : 0
    health.style.setProperty('--health', hp + '%')
    health.classList.toggle('low', !!cam && hp < 40)
    const thrust = (v: number, negative: string, positive: string) => {
      const percent = Math.round(Math.abs(v) * 100)
      return percent ? (v < 0 ? negative : positive) + ' ' + percent + '%' : '0%'
    }
    const values = [
      cam ? hp + ' / 100' : '—',
      cam ? Number(cam.load.toFixed(1)) + ' / 12' : '—',
      thrust(x, '←', '→'),
      thrust(y, '↑', '↓'),
    ]
    stats.forEach((b, i) => {
      if (b.textContent !== values[i]) b.textContent = values[i]
    })
    get('.eye-chat small').textContent = 'По датчикам и командам · ' + data.hz + ' Гц'
    const groups = Object.keys(instruments).filter((key) => data.inputs.some((i) => i.group === key))
    if (!groups.includes(selected)) selected = ''
    const sig = data.inputs.map((i) => i.index).join('/') + ':' + selected + ':' + migoDiscovered
    if (signature !== sig) {
      signature = sig
      grid.replaceChildren()
      if (!groups.length) grid.textContent = 'Нет подключённых датчиков'
      const shown = groups.filter((k) => !selected || selected === k)
      grid.classList.toggle('many', shown.length > 1)
      grid.dataset.count = String(shown.length)
      grid.scrollTop = 0
      get('#allEyes').hidden = !selected
      for (const k of shown) {
        const card = document.createElement('article')
        card.innerHTML =
          '<button>' +
          instruments[k] +
          ' <small>' +
          axis(k) +
          '</small><b>' +
          (groups.length === 1 ? '' : selected ? '↙' : '↗') +
          '</b></button><canvas></canvas><output></output>'
        const c = card.querySelector('canvas')!
        c.dataset.sensor = k
        if (shown.length === 1) {
          const list = document.createElement('div')
          list.className = 'signal-table'
          const items = data.inputs.filter((i) => i.group === k)
          const fields = new Map<string, Map<string, number>>()
          const columns = new Set<string>()
          for (const [i, input] of items.entries()) {
            const info = signalInfo(input.index)
            const label = info.slot ? info.row : input.group === 'field' ? info.label : input.name
            const col = info.slot ? String(info.slot) : ''
            columns.add(col)
            if (!fields.has(label)) fields.set(label, new Map())
            fields.get(label)!.set(col, i)
          }
          const cols = [...columns].sort()
          list.style.gridTemplateColumns = 'minmax(0,1fr) repeat(' + cols.length + ',max-content)'
          function cell(text: string, idx?: number) {
            const entry = document.createElement('span')
            entry.textContent = text
            if (idx != null) entry.dataset.input = String(idx)
            list.append(entry)
          }
          cell('Вход сети')
          list.lastElementChild!.className = 'label'
          cols.forEach((col) => cell(col ? '№ ' + col : 'Значение'))
          for (const [label, row] of fields) {
            cell(label[0].toUpperCase() + label.slice(1))
            list.lastElementChild!.className = 'label'
            const first = row.values().next().value!
            ;(list.lastElementChild as HTMLElement).title = signalInfo(items[first].index).hint
            for (const col of cols) cell('—', row.get(col))
          }
          card.append(list)
        }
        card.querySelector('button')!.onclick = () => {
          if (groups.length > 1) {
            selected = selected ? '' : k
            draw()
          }
        }
        grid.append(card)
      }
    }
    for (const canvas of grid.querySelectorAll('canvas')) {
      const key = canvas.dataset.sensor!,
        items = data.inputs.filter((i) => i.group === key)
      const caption = paintSensor(canvas, key, items, data.arc, data.lidar)
      const out = canvas.nextElementSibling!
      const list = out.nextElementSibling
      let summary = caption
      if (!list) {
        if (key === 'body') {
          const labels = ['Здоровье', 'Груз', 'Корпус X', 'Y', 'Скорость X', 'Y']
          summary = items
            .map((i) => {
              const n = i.index - 54
              const label =
                (n === 3 || n === 5) && !items.some((j) => j.index === i.index - 1) ? i.name : labels[n]
              return (
                label +
                ' ' +
                (n === 0
                  ? Math.round(i.value * 100) + '%'
                  : Number((i.value * (n === 1 ? 12 : 1)).toFixed(2)))
              )
            })
            .join(' · ')
            .replace(/ /g, '\u00a0')
            .replaceAll('\u00a0·\u00a0', ' · ')
        } else if (key === 'field') {
          // Keep the overview short. Exact normalized input values are in the expanded table.
          const parts = items.flatMap(({ index, value, name }) => {
            if (index === 107) return [Number((value * 12).toFixed(2)) + ' ◆']
            if (index === 108) return [sampleAmount(Math.round(value * 12))]
            if (index === 110 && value) return [signalInfo(index).label]
            if (index === 111 || index === 114) return [name + ' ' + Math.round(value * 100) + '%']
            if (value && [109, 110, 112, 113, 115, 117].includes(index)) return [name]
            return []
          })
          summary = parts.join(' · ') || caption
        } else if (key === 'marker') summary = caption.replaceAll('маркер скорость ', 'V')
        else if (key === 'touch' && items.some((i) => i.value))
          summary = 'Касания · ' + items.filter((i) => i.value).length
        else if (
          key === 'lidar' &&
          !items.some((i) => i.index >= 131 && i.value) &&
          items.filter((i) => i.index < 105 && i.value).length > 1
        ) {
          const near = Math.max(...items.filter((i) => i.index < 105).map((i) => i.value))
          summary =
            'Ближайшая стена · ' +
            Math.round((1 - near) * data.lidar) +
            ' ед.' +
            items
              .filter((i) => i.index >= 105 && i.value)
              .map((i) => ' · ' + i.name)
              .join('')
        }
      }
      if (out.textContent !== summary) out.textContent = summary
      out.setAttribute('title', caption)
      if (list)
        list.querySelectorAll<HTMLElement>('[data-input]').forEach((el) => {
          const value = items[Number(el.dataset.input)].value.toFixed(3)
          if (el.textContent !== value) el.textContent = value
        })
    }
    if (!info.hidden) {
      const fixed = (n: number) => n.toFixed(2)
      const heading = document.createElement('strong')
      heading.textContent = 'Решения · ' + data.hz + ' Гц'
      info.replaceChildren(heading)
      const label = document.createElement('p')
      label.textContent = data.actions.some((a) => a.predicted != null)
        ? 'Выход сети без шума / действие / разница'
        : 'Действия на сервере'
      info.append(label)
      for (const a of data.actions) {
        const row = document.createElement('div')
        row.textContent = a.label
        const numbers = document.createElement('b')
        numbers.textContent =
          a.predicted == null
            ? fixed(a.value)
            : [a.predicted, a.value, Math.abs(a.predicted - a.value)].map(fixed).join('   /   ')
        row.append(numbers)
        info.append(row)
      }
      if (data.memory) {
        const title = document.createElement('strong')
        title.textContent = 'Память GRU'
        const cells = document.createElement('div')
        data.memory.values.forEach((v, i) => {
          const cell = document.createElement('i')
          cell.style.background = v < 0 ? '#b490fb' : '#57e0c6'
          cell.style.opacity = String(0.2 + 0.8 * Math.abs(v))
          cell.title = 'Ячейка ' + (i + 1) + ' · ' + fixed(v)
          cells.append(cell)
        })
        info.append(title, cells)
      }
      if (lab) {
        const title = document.createElement('strong')
        title.textContent = 'Последние награды и штрафы'
        info.append(title)
        for (const event of lab.popups
          .filter((x) => x.id === data.id)
          .slice(-6)
          .reverse()) {
          const item = document.createElement('p')
          item.textContent =
            event.reason.replaceAll('_', ' ') +
            ' ' +
            (event.amount > 0 ? '+' : '') +
            Number(event.amount.toFixed(4))
          item.style.color = event.amount > 0 ? '#68e4a9' : '#ff8293'
          info.append(item)
        }
      }
    }
  }
  function update(data: Frame | null, origin: string, s?: Snapshot) {
    if (!data || (open() && watch !== data.id)) {
      close()
      frame = undefined
      return
    }
    frame = data
    lab = s
    source = origin
    if (!open()) return
    const teaching = s?.teacher === data.id
    pilot = !!controls && (teaching || s?.mode === 'manual')
    get('strong').textContent = source + ' · № ' + data.id
    get('#eyePause').hidden = !controls
    get('#eyePause').textContent = s?.paused ? 'Старт' : 'Пауза'
    get('#eyeTeach').hidden = s?.mode !== 'train'
    get('#eyeTeach').textContent = teaching ? 'Завершить показ' : 'Взять управление'
    get('.eye-footer span').textContent = pilot
      ? (teaching
          ? s?.lessonSettings.record
            ? '● Запись показа'
            : 'Запись выключена'
          : 'Ручной режим') + ' · WASD по карте · мышь над прибором · ЛКМ'
      : (s ? 'Наблюдение' : 'Сервер · только просмотр') + ' · Нажми заголовок прибора для увеличения'
    draw()
  }
  new ResizeObserver(draw).observe(grid)
  return {
    open,
    close,
    update,
    renderCamera,
    show: () => {
      if (!frame || open()) return
      controls?.clear()
      watch = frame.id
      root.showModal()
      diagnosis(false)
      update(frame, source, lab)
    },
  }
}
