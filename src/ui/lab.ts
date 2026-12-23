import { escortTitles } from '../assistant/escort'
import { visible } from '../engine/walls'
import type { Snapshot } from '../protocol/snapshot'
import { geometry } from '../engine/geometry'
const hud = document.getElementById('hud')!
const tools = document.createElement('section')
tools.className = 'lab-tools'
tools.hidden = true
tools.innerHTML = `
<div><strong>Оператор</strong><button id="leaveLab" aria-label="Закрыть панель роя">×</button></div>
<section id="escortPanel" hidden>
<strong></strong>
<p>Маршрут оператора и расстановку задаёт урок. Чтобы показать пример, возьми управление юнитом.</p>
<p id="escortBand"></p><p id="escortSignal"></p>
</section>
<div><button id="putOp" draggable="true">Перетащить на арену</button><button id="removeOp">Удалить</button></div>
<p id="radarNote"></p>
<canvas id="radar" width="360" height="360" hidden></canvas>
<div><strong>Маркер</strong><button id="moveMark">Поставить</button><button id="offMark">Убрать</button></div>
<p>ЛКМ перемещает маркер, ПКМ убирает. Во время показа удерживайте Shift и ЛКМ.</p>
<div><strong>База</strong><button id="placeHome">Поставить</button><button id="clearHome">Убрать</button></div>
<p id="stock"></p>
<fieldset><legend>Получатели сигнала</legend><div id="recipients"></div></fieldset>
<small>Чтобы юнит реагировал на маркер, подключи его сигналы в Конструкторе и покажи маршрут.</small>`
hud.append(tools)
const escortPanel = tools.querySelector<HTMLElement>('#escortPanel')!
const menu = document.createElement('button')
menu.id = 'swarm'
menu.title = 'Оператор и маркер'
menu.innerHTML =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 0v5m0 14v5M0 12h5m14 0h5"/></svg><span>Рой</span>'
hud.querySelector('nav')!.append(menu)
const byId = (id: string) => document.getElementById(id) as HTMLButtonElement
const send = (m: Parameters<typeof window.arena.send>[0]) => window.arena.send(m)
const view = document.getElementById('view') as HTMLCanvasElement
let current: Snapshot | undefined,
  tool = '',
  drag = false,
  signature = '',
  lastRadar = 0
function show(open: boolean) {
  tools.hidden = !open
  if (open && current) {
    lastRadar = 0
    updateLab(current)
  }
  menu.setAttribute('aria-expanded', String(open))
}
function choose(next: string) {
  tool = next
  if (next) {
    if (document.body.classList.contains('brush-mode')) byId('brush').click()
    window.arena.clearBrush()
  }
  view.style.cursor = tool ? 'crosshair' : ''
  byId('placeHome').setAttribute('aria-pressed', String(tool === 'home'))
  byId('moveMark').setAttribute('aria-pressed', String(tool === 'marker'))
  byId('putOp').setAttribute('aria-pressed', String(tool === 'operator' || !!current?.piloting))
}
menu.onclick = () => {
  show(tools.hidden)
  if (tools.hidden) choose('')
}
byId('leaveLab').onclick = () => {
  show(false)
  choose('')
}
byId('placeHome').onclick = () => choose(tool === 'home' ? '' : 'home')
byId('clearHome').onclick = () => {
  choose('')
  send({ op: 'home', place: null })
}
byId('moveMark').onclick = () => choose(tool === 'marker' ? '' : 'marker')
function removeMarker() {
  drag = false
  choose('')
  send({ op: 'marker', active: false })
}
byId('offMark').onclick = removeMarker
byId('putOp').onclick = () => {
  if (!current?.operator) {
    choose(tool === 'operator' ? '' : 'operator')
    return
  }
  if (!current.piloting) window.arena.showWholeWorld()
  send({ op: 'operator', action: current.piloting ? 'leave' : 'pilot' })
}
byId('removeOp').onclick = () => {
  choose('')
  send({ op: 'operator', action: 'remove' })
}
function pos(e: MouseEvent) {
  const [x, y] = window.arena.cssToWorld(e.clientX, e.clientY)
  const max = (current?.arena ?? 1600) - 0.001
  return { x: Math.min(max, Math.max(0, x)), y: Math.min(max, Math.max(0, y)) }
}
function place(e: MouseEvent) {
  const point = pos(e)
  window.arena.showWholeWorld()
  send({ op: 'operator', action: 'place', ...point })
  choose('')
}
byId('putOp').ondragend = () => choose('')
byId('putOp').ondragstart = (e) => {
  e.dataTransfer?.setData('application/x-operator', '1')
  choose('operator')
}
view.addEventListener(
  'dragover',
  (e) => {
    if (tool === 'operator') e.preventDefault()
  },
  true,
)
view.addEventListener(
  'drop',
  (e) => {
    if (tool !== 'operator') return
    e.preventDefault()
    e.stopImmediatePropagation()
    place(e)
  },
  true,
)
function stop(e: Event) {
  e.preventDefault()
  e.stopImmediatePropagation()
}
view.addEventListener(
  'pointerdown',
  (e) => {
    if (current?.escort) return
    if (window.arena.overChrome(e.offsetX, e.offsetY)) return
    if (e.button === 2 && current?.marker.active) {
      stop(e)
      removeMarker()
      return
    }
    if (e.button !== 0) return
    if (tool === 'home') {
      stop(e)
      send({ op: 'home', place: pos(e) })
      choose('')
      return
    }
    if (tool === 'operator') {
      stop(e)
      place(e)
      return
    }
    if (current?.piloting || tool === 'marker' || e.shiftKey) {
      stop(e)
      drag = true
      view.setPointerCapture(e.pointerId)
      send({ op: 'marker', ...pos(e) })
    }
  },
  true,
)
view.addEventListener(
  'pointermove',
  (e) => {
    if (!drag) return
    stop(e)
    send({ op: 'marker', ...pos(e) })
  },
  true,
)
function drop() {
  drag = false
}
window.addEventListener('pointerup', drop)
window.addEventListener('pointercancel', drop)
window.addEventListener('blur', drop)
view.addEventListener('contextmenu', (e) => e.preventDefault())
view.addEventListener(
  'click',
  (e) => {
    if (tool || current?.piloting || current?.teacher != null || e.shiftKey) stop(e)
  },
  true,
)
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (current?.piloting) send({ op: 'operator', action: 'leave' })
    choose('')
    show(false)
  }
})
document.addEventListener('click', (e) => {
  const target = e.target as Element
  if (!tools.hidden && !tools.contains(target) && !menu.contains(target) && target !== view) {
    choose('')
    show(false)
  }
})
function escortPanelState(s: Snapshot) {
  const c = s.escort
  if (escortPanel.hidden === !!c) {
    escortPanel.hidden = !c
    for (const control of tools.querySelectorAll<HTMLElement>(':scope > :not(:first-child, #escortPanel)'))
      control.hidden = !!c
  }
  if (!c || !s.operator) return
  escortPanel.querySelector('strong')!.textContent = escortTitles[c.mode]
  const unit = s.tanks[0]
  const band = byId('escortBand')
  const distance = unit ? geometry(s.arena).dist(s.operator, unit) : Infinity
  band.textContent = unit
    ? 'До оператора ' + Math.round(distance) + ' ед. · держись в пределах ' + c.min + '–' + c.max
    : 'Юнит вне карты'
  band.hidden = c.mode === 'signal' || s.marker.active
  band.classList.toggle('inside', distance >= c.min && distance <= c.max)
  const signal = byId('escortSignal')
  const seconds = s.lessonProgress?.escort?.remaining
  signal.hidden = c.mode === 'follow' || c.mode === 'local'
  signal.textContent = s.marker.active
    ? c.mode === 'delivery' ? 'Метка активна. Наполни мешок и отвези груз на базу.' : 'Метка активна. Добывай у отмеченной жилы.'
    : seconds ? 'Метка появится через ' + Math.ceil(seconds) + ' с.' : 'Метка выключена.'
}
function radar(s: Snapshot) {
  const canvas = document.getElementById('radar') as HTMLCanvasElement
  canvas.hidden = !s.piloting
  if (!s.piloting || !s.operator || tools.hidden) return
  const ctx = canvas.getContext('2d')!,
    o = s.operator
  ctx.setTransform(2, 0, 0, 2, 180, 180)
  ctx.clearRect(-90, -90, 180, 180)
  for (const r of [28, 56, 84]) {
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.strokeStyle = '#40566b'
    ctx.stroke()
  }
  const { delta } = geometry(s.arena)
  function dot(x: number, y: number, color: string, size: number, beacon = false) {
    const dx = delta(x - o.x),
      dy = delta(y - o.y)
    if (
      Math.hypot(dx, dy) > 576 ||
      (!beacon && !visible({ walls: s.walls, side: s.arena }, o, { x, y }))
    )
      return
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc((dx * 84) / 576, (dy * 84) / 576, size, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const t of s.tanks) dot(t.x, t.y, s.colors[t.species], 3.2)
  for (const m of s.loot) dot(m.x, m.y, m.spores ? '#ed96ff' : '#ffcb65', m.spores ? 3 : 1.8)
  for (const m of s.ores) for (const [x, y] of m.chunks) dot(x, y, '#eda05e', 1.8)
  for (const m of s.living?.mobs ?? []) if (m.hp > 0) dot(m.x, m.y, '#ff577b', 3.2)
  for (const m of s.living?.meteors ?? []) dot(m.x, m.y, '#ffb766', 6, true)
  if (s.marker.active) dot(s.marker.x, s.marker.y, '#55dfc8', 5, true)
  dot(o.x, o.y, 'white', 4)
}
export function updateLab(s: Snapshot) {
  if (
    current &&
    (current.env.id !== s.env.id || current.piloting !== s.piloting || current.teacher !== s.teacher)
  )
    choose('')
  if (s.escort) drag = false
  current = s
  menu.setAttribute('aria-pressed', String(s.piloting || s.marker.active))
  if (tools.hidden) return
  if (s.escort) {
    if (escortPanel.hidden || performance.now() - lastRadar > 100) {
      escortPanelState(s)
      lastRadar = performance.now()
    }
    return
  }
  if (!escortPanel.hidden) {
    escortPanelState(s)
    lastRadar = 0
  }
  byId('putOp').textContent = s.piloting
    ? 'Отпустить'
    : s.operator
      ? 'Взять управление'
      : tool === 'operator'
        ? 'Укажите точку'
        : 'Перетащить на арену'
  byId('putOp').setAttribute('aria-pressed', String(tool === 'operator' || s.piloting))
  byId('putOp').disabled = s.mode === 'manual'
  byId('removeOp').disabled = !s.operator
  byId('offMark').disabled = !s.marker.active
  byId('radarNote').textContent = s.piloting
    ? 'WASD · обзор 360° · радиус 576'
    : s.mode === 'manual'
      ? 'Завершите ручной режим для управления Оператором.'
      : 'Нажмите и укажите точку на поле или перетащите кнопку.'
  byId('clearHome').disabled = !s.home
  byId('stock').textContent =
    'Доставлено ' +
    +s.delivered.toFixed(2) +
    ' · ' +
    (s.home ? 'Разгрузка в радиусе 40 ед.' : 'Поставьте базу на поле.') +
    (s.report ? ' · Получен сигнал о руде' : '')
  const eligible = s.species.filter(
    (x) =>
      !x.gone &&
      x.body.wires.some((i) => i >= 87 && (i < 93 || (i < 97 && x.body.kit?.source === 'marker'))),
  )
  const sig = JSON.stringify([s.marker.targets, eligible.map((x) => [x.name, x.index])])
  if (sig !== signature) {
    signature = sig
    const list = byId('recipients')
    list.replaceChildren()
    function check(text: string, checked: boolean, onchange: (on: boolean) => void) {
      const label = document.createElement('label'),
        input = document.createElement('input')
      input.type = 'checkbox'
      input.checked = checked
      input.onchange = () => onchange(input.checked)
      label.append(input, text)
      list.append(label)
    }
    check('Все с сенсором', !s.marker.targets, (on) => send({ op: 'marker', targets: on ? null : [] }))
    for (const row of eligible) {
      const ids = s.marker.targets ?? eligible.map((x) => x.index)
      check(row.name, ids.includes(row.index), (on) =>
        send({ op: 'marker', targets: on ? [...ids, row.index] : ids.filter((i) => i !== row.index) }),
      )
    }
    if (!eligible.length) list.append('Пока нет видов с сенсором')
  }
  if (performance.now() - lastRadar > 70 || s.paused) {
    radar(s)
    lastRadar = performance.now()
  }
}
