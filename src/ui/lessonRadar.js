import { availableObjects } from '../assistant/lessonMap'
import { checkLabel } from '../assistant/checks'
import { escortPoint } from '../assistant/escort'
import { demoPlayer } from './demoPlayer'
import { cosIcon } from './cosmos'
const labels = {
  operator: 'Оператор',
  marker: 'Метка',
  home: 'База',
  spawn: 'Старт',
  ore: 'Руда',
  material: 'Материал',
  wall: 'Стена',
  sand: 'Песок',
  ice: 'Лёд',
  moss: 'Мох',
}
function element(tag, text = '') {
  const e = document.createElement(tag)
  e.textContent = text
  return e
}
const targets = {
  via: ['aim', '#79cdff', 'Войди в зону. Координаты от центра карты.'],
  beacon: ['flag', '#c4a4ff', 'Подойди к метке на 40 ед. Она исчезнет, и откроется следующий шаг.'],
  marker: ['flag', '#c4a4ff', 'Подойди к метке на расстояние до 40 ед.'],
  home: ['hex', '#68ead1', 'Вернись к базе на расстояние до 40 ед. Груз не требуется.'],
  cut: ['drill', '#ffb061', 'Подведи пилу к руде. Считаются только полностью распиленные фрагменты.'],
  collect: ['box', '#ffda7c', 'Подбери материал. Стартовый груз в зачёт сбора не входит.'],
  deliver: ['hex', '#68ead1', 'Привези нужное количество на базу за один рейс. Несколько разгрузок не складываются.'],
}
function escortTargets({ min, max, hold, delay, mode }) {
  const local = '#72d9ff', remote = '#d1acff'
  const band = min + '–' + max + ' ед.'
  const signal = mode === 'local' ? '' : delay ? ' Через ' + delay + ' с появится метка.' : ' Затем появится метка.'
  const after = mode === 'delivery' ? ' Заполни мешок для рейса на базу.' : mode === 'switch' ? ' Метка погаснет.' : ''
  return {
    escort: ['pilot', local, 'Двигайся рядом с оператором ' + hold + ' с подряд. Дистанция ' + band + '. Если выйдешь из кольца, отсчёт начнётся заново.'],
    localCut: ['drill', local, 'Распили фрагмент ближней жилы. Оператор должен быть рядом.'],
    localCollect: ['box', local, 'Подбери материал рядом с оператором.' + signal],
    marker: ['flag', remote, (mode === 'signal' ? 'Сигнал активен со старта.' : 'Как только придёт сигнал, оставь ближнюю жилу.') + ' Подойди к метке на 60 ед.'],
    remoteCut: ['drill', remote, 'Распили фрагмент отмеченной жилы. Добыча рядом с оператором сейчас не засчитывается.'],
    remoteCollect: ['box', remote, 'Подбери материал у метки.' + after],
    regroup: ['pilot', local, 'Сигнал исчез. Вернись к оператору на дистанцию ' + band + '.'],
  }
}
export function lessonChecks(checks, escort) {
  const root = element('div')
  root.className = 'lessonChecks'
  const rail = element('div')
  rail.setAttribute('role', 'group')
  rail.setAttribute('aria-label', 'Цели урока по порядку')
  const header = element('div')
  const count = element('small')
  const heading = element('strong')
  const hint = element('p')
  hint.setAttribute('aria-live', 'polite')
  header.append(element('b', 'Маршрут урока'), count)
  root.append(header, rail, heading, hint)
  const descriptions = escort ? { ...targets, ...escortTargets(escort) } : targets
  if (escort) root.classList.add('escortChecks')
  if (checks.length > 4) rail.classList.add('longRoute')
  const steps = checks.map((step) => {
    const [kind, ...args] = step.split(' ')
    const [icon, color, detail] = descriptions[kind] ?? ['aim', '#79cdff', '']
    return { kind, args: args.map(Number), icon, color, detail, name: checkLabel(step) }
  })
  let selected = 0, visible = -1, highlight
  function show(index) {
    if (visible === index) return
    visible = index
    const step = steps[index]
    root.style.setProperty('--target', step.color)
    count.textContent = 'Цель ' + (index + 1) + ' из ' + steps.length
    heading.textContent = step.name
    const [x, y, radius] = step.args
    const coordinate = step.kind === 'via' || step.kind === 'beacon'
    hint.textContent = step.detail + (coordinate ? ' X ' + x + ' · Y ' + y + (radius ? ' · радиус ' + radius : '') : '')
    for (const [i, button] of buttons.entries()) button.setAttribute('aria-pressed', String(i === index))
    highlight?.(step)
  }
  const buttons = steps.map(({ name, icon, color }, i) => {
    const b = element('button')
    b.type = 'button'
    b.style.setProperty('--signal', color)
    b.setAttribute('aria-label', 'Цель ' + (i + 1) + '. ' + name)
    b.innerHTML = cosIcon(icon, 19)
    b.append(element('span', i + 1))
    b.onpointerenter = e => { if (e.pointerType === 'mouse') show(i) }
    b.onfocus = () => show(i)
    b.onclick = () => { selected = i; show(i) }
    rail.append(b)
    return b
  })
  rail.onpointerleave = () => show(selected)
  rail.onfocusout = e => { if (!rail.contains(e.relatedTarget)) show(selected) }
  show(0)
  return {
    root, steps, escort,
    select(i) { selected = i; show(i) },
    connect(fn) {
      highlight = fn
      fn(steps[visible])
    },
  }
}
export function lessonRadar(plan, spec, layout, tech, button, update, chain, lesson) {
  const root = element('div')
  root.className = 'lessonRadar'
  const canvas = element('canvas'),
    bar = element('div'),
    status = element('small'),
    tools = element('div')
  canvas.width = 800
  canvas.height = 520
  // Older previews had just one target. A marker is never a substitute for home.
  const home = 'home' in plan ? plan.home : plan.marker ? null : plan.target
  const escort = chain?.escort
  const at = (x, y) => {
    const p = escortPoint(escort, x, y)
    return [plan.side / 2 + p.x, plan.side / 2 + p.y]
  }
  const path = escort ? [at(-180, -80), at(-180, 80)] : null
  const pilot = escort || plan.operator ? {
    point: path?.[0] ?? plan.operator, label: 'Оператор', color: '#72d9ff',
    icon: new Path2D('M0 -16L13 13L0 7L-13 13Z'),
  } : null
  const beacon = plan.marker ?? (escort && chain.steps.some(s => s.kind === 'marker') ? at(240, 0) : null)
  const pins = [
    { point: home, label: 'База', color: '#62f0d7', icon: new Path2D('M0 -14L12 -7V7L0 14L-12 7V-7Z') },
    {
      point: beacon,
      label: 'Метка',
      color: '#cfadff',
      icon: new Path2D('M-4 9V-10M-4 -10L10 -5L-4 1Z'),
    },
    ...(pilot ? [pilot] : []),
  ].filter((p) => p.point)
  canvas.setAttribute('aria-label', ['Радар учебной карты', ...pins.map((p) => p.label)].join(' · '))
  const ctx = canvas.getContext('2d')
  const tanks = plan.starts.map(([x, y], id) => ({
    x,
    y,
    id,
    angle: plan.headings[id],
    r: plan.pilots?.[id]?.radius ?? plan.radius,
    species: id,
  }))
  const snap = {
    arena: plan.side,
    tanks,
    walls: plan.walls,
    loot: plan.loot.map(([x, y]) => ({ x, y, kind: 'material' })),
    ores: [{ chunks: plan.ore, color: '#ff8d43' }].filter(() => plan.ore.length),
    ring: spec.kit.ring ?? 64,
    species: tanks.map((t) => ({
      color: '#70a9ff',
      body: plan.pilots?.[t.id]?.sight ?? { kit: spec.kit, inputs: spec.inputs ?? [] },
    })),
  }
  const waypoint = ({ args: [x, y] }) => [plan.side / 2 + x, plan.side / 2 + y]
  const points = [
    ...(chain?.steps ?? []).flatMap(step => {
      if (!['via', 'beacon'].includes(step.kind)) return []
      const [x, y] = waypoint(step)
      const r = step.args[2] ?? 40
      return [[x - r, y - r], [x + r, y + r]]
    }),
    ...(path?.flatMap(([x,y]) => [[x - escort.max,y - escort.max],[x + escort.max,y + escort.max]]) ?? []),
    ...plan.starts,
    ...plan.loot,
    ...plan.ore,
    ...plan.walls.map((k) => [
      (k % (plan.side / 32)) * 32 + 16,
      Math.floor(k / (plan.side / 32)) * 32 + 16,
    ]),
    ...pins.map((p) => p.point),
    ...plan.ground.flatMap((p) => [
      [p.x - p.r, p.y - p.r],
      [p.x + p.r, p.y + p.r],
    ]),
  ]
  const bounds = [0, 1].map((i) => {
    const a = points.map((p) => p[i])
    return [Math.min(...a), Math.max(...a)]
  })
  let zoom,
    cx,
    cy,
    selected = -1,
    focus = 0,
    drag,
    dirty = false
  const full = 476 / plan.side
  const mode = element('select'),
    size = element('input'),
    vertical = element('input'),
    selection = element('select')
  const screen = (x, y) => [400 + (x - cx) * zoom, 260 + (y - cy) * zoom]
  function drawPins() {
    if (!pins.length) return
    const occupied = pins.map(({ point }) => [...screen(...point), 18, 18, 100])
    for (const p of plan.starts) {
      const r = Math.max(12, plan.radius * zoom)
      occupied.push([...screen(...p), r, r, 100])
    }
    for (const p of [...plan.ore, ...plan.loot]) {
      const r = Math.max(5, 8 * zoom)
      occupied.push([...screen(...p), r, r, 1])
    }
    ctx.save()
    ctx.font = escort ? 'bold 26px system-ui' : 'bold 23px system-ui'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const pin of pins) {
      const { point, label, color, icon } = pin
      const [x, y] = screen(...point)
      if (x < 0 || y < 0 || x > canvas.width || y > canvas.height) continue
      ctx.save()
      ctx.translate(x, y)
      if (pin === pilot && path) {
        ctx.rotate(Math.atan2(path[1][1] - path[0][1], path[1][0] - path[0][0]) + (backward ? -1 : 1) * Math.PI / 2)
        ctx.fillStyle = '#091b29'
        ctx.strokeStyle = '#091b29'
        ctx.lineWidth = 9
        ctx.stroke(icon)
        ctx.strokeStyle = color
        ctx.lineWidth = 3
        ctx.fill(icon)
        ctx.stroke(icon)
      } else if (point === home) {
        ctx.fillStyle = '#091b29'
        ctx.fill(icon)
        ctx.strokeStyle = color
        ctx.lineWidth = 3
        ctx.stroke(icon)
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.arc(0, 0, 5, 0, Math.PI * 2)
        ctx.fill()
      } else {
        ctx.strokeStyle = '#091b29'
        ctx.lineWidth = 9
        ctx.stroke(icon)
        ctx.fillStyle = color
        ctx.fill(icon)
        ctx.strokeStyle = color
        ctx.lineWidth = 3
        ctx.stroke(icon)
      }
      ctx.restore()
      // Keep labels clear of one another, the unit, and nearby veins when zooming or panning.
      const w = Math.ceil(ctx.measureText(label).width / 2) + 10
      const h = escort ? 20 : 18
      const candidates = [
        [0, -1],
        [0, 1],
        [1, 0],
        [-1, 0],
        [1, 1],
        [-1, -1],
        [1, -1],
        [-1, 1],
      ]
      let best = Infinity,
        px,
        py
      for (const [dx, dy] of candidates) {
        const a = x + dx * (w + 24),
          b = y + dy * (h + 24)
        if (a < w || a > canvas.width - w || b < h || b > canvas.height - h) continue
        const cost = occupied.reduce(
          (n, [u, v, r, s, weight]) =>
            n + (Math.abs(u - a) < w + r + 4 && Math.abs(v - b) < h + s + 4 ? weight : 0),
          0,
        )
        if (cost >= best) continue
        best = cost
        px = a
        py = b
        if (!cost) break
      }
      if (px === undefined) continue
      occupied.push([px, py, w, h, 1000])
      ctx.fillStyle = '#091b29f2'
      ctx.beginPath()
      ctx.roundRect(px - w, py - h, w * 2, h * 2, 8)
      ctx.fill()
      ctx.fillStyle = color
      ctx.fillText(label, px, py)
    }
    ctx.restore()
  }
  let target, backward = false
  function drawEscort() {
    const { kind } = target
    const here = kind === 'escort' || kind === 'regroup'
    const remote = kind === 'marker' || kind.startsWith('remote')
    const [x,y] = screen(...pilot.point)
    const [a,b] = path.map(p => screen(...p))
    ctx.save()
    ctx.strokeStyle = here ? '#75d9ffaa' : '#75d9ff4d'
    ctx.lineWidth = 2
    ctx.setLineDash([6,7])
    const ring = (radius) => {
      ctx.moveTo(x + radius * zoom, y)
      ctx.arc(x, y, radius * zoom, 0, Math.PI * 2)
    }
    ctx.beginPath()
    ring(escort.max)
    ring(escort.min)
    ctx.fillStyle = here ? '#68cbff1c' : '#68cbff09'
    ctx.fill('evenodd')
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(...a)
    ctx.lineTo(...b)
    ctx.lineWidth = 3
    ctx.strokeStyle = '#72d9ff'
    ctx.stroke()
    ctx.setLineDash([])
    for (const p of [a,b]) {
      ctx.beginPath()
      ctx.arc(...p,5,0,Math.PI*2)
      ctx.stroke()
    }
    ctx.restore()
    if (beacon) {
      const flag = pins.find(p => p.point === beacon)
      const off = kind === 'regroup'
      flag.color = remote || kind === 'deliver' ? '#d1acff' : '#957fad'
      flag.label = off ? 'Метка снята' : remote || kind === 'deliver' ? 'Метка' : 'Будущая метка'
    }
  }
  function drawTarget() {
    if (!target) return
    const { kind, color, args } = target
    if (escort && (kind === 'escort' || kind === 'regroup')) return
    const ore = kind === 'cut' || (kind === 'collect' && !plan.loot.length)
    let objects = ore ? plan.ore : kind === 'collect' ? plan.loot : null
    if (escort && (kind.startsWith('local') || kind.startsWith('remote'))) {
      const [x,y] = kind.startsWith('remote') ? beacon : at(-90,0)
      objects = plan.ore.filter(([u,v]) => Math.hypot(u-x,v-y) < 160)
    }
    const point = ['via', 'beacon'].includes(kind) ? waypoint(target) : kind === 'marker' ? beacon : home
    if (!objects && !point) return
    ctx.save()
    ctx.strokeStyle = color
    ctx.fillStyle = color + '1a'
    ctx.lineWidth = 3
    ctx.shadowColor = color
    ctx.shadowBlur = 7
    if (objects) {
      for (const p of objects) {
        ctx.beginPath()
        ctx.arc(...screen(...p), Math.max(12, 9 * zoom), 0, 2 * Math.PI)
        ctx.stroke()
      }
    } else {
      const [x, y] = screen(...point)
      const r = (kind === 'via' ? args[2] : escort && kind === 'marker' ? 60 : 40) * zoom
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
      ctx.setLineDash([9, 6])
      ctx.stroke()
      ctx.setLineDash([])
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2
        ctx.beginPath()
        ctx.arc(x, y, Math.max(r + 7, 26), a - 0.21, a + 0.21)
        ctx.stroke()
      }
    }
    ctx.restore()
  }
  function draw() {
    const wash=ctx.createRadialGradient(400,280,32,400,280,535)
    wash.addColorStop(0,'#0e2939')
    wash.addColorStop(1,'#05101d')
    ctx.fillStyle=wash
    ctx.fillRect(0,0,800,520)
    ctx.fillStyle='#57cbe047'
    for (let x=12; x<800; x+=24) for (let y=12; y<520; y+=24) ctx.fillRect(x,y,1.5,1.5)
    ctx.fillStyle='#bbe8ff77'
    for (let i=1;i<=86;i++) ctx.fillRect((i*i*113+8)%800,(i*197+19)%520,i%7?1:2,i%7?1:2)
    const [ox, oy] = screen(0, 0)
    ctx.strokeStyle = '#39586b'
    ctx.strokeRect(ox, oy, plan.side * zoom, plan.side * zoom)
    for (const p of plan.ground) {
      const [x, y] = screen(p.x, p.y),
        r = p.r * zoom
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r)
      grad.addColorStop(0, { sand: '#ecaf5488', ice: '#62aeff99', moss: '#40d49988' }[p.kind])
      grad.addColorStop(1, 'transparent')
      ctx.fillStyle = grad
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
    }
    ctx.save()
    ctx.scale(2, 2)
    const pos = player.position()
    const unit = pos ? { ...tanks[focus], ...pos } : tanks[focus]
    const view = pos ? { ...snap, tanks: tanks.map(t => t.id === focus ? unit : t) } : snap
    window.monitor.paintRadar(ctx, view, [unit], zoom / 2, ox / 2, oy / 2)
    ctx.restore()
    if (escort) drawEscort()
    if (!player.showing()) drawTarget()
    player.paint(ctx,screen)
    drawPins()
    const item = layout[selected]
    if (item) {
      const [x, y] = screen(800 + item.x, 800 + item.y)
      ctx.strokeStyle = '#62ffde'
      ctx.lineWidth = 2
      ctx.strokeRect(x - 16, y - 16, 32, 32)
    }
    if (drag?.move) {
      ctx.strokeStyle = '#62ffde'
      ctx.beginPath()
      ctx.arc(drag.x, drag.y, 18, 0, 2 * Math.PI)
      ctx.stroke()
    }
    status.textContent =
      (item
        ? labels[item.kind] + ' · ' + item.x + ' / ' + item.y
        : 'Старт ' + (focus + 1) + ' из ' + tanks.length) +
      '　·　' +
      Math.round((zoom / full) * 100) +
      '%'
  }
  function fit() {
    cx = (bounds[0][0] + bounds[0][1]) / 2
    cy = (bounds[1][0] + bounds[1][1]) / 2
    zoom = Math.min(2, ...bounds.map(([a, b], i) => (i ? 480 : 760) / (b - a + 128)))
    draw()
  }
  function scale(n) {
    zoom = Math.max(full, Math.min(4, zoom * n))
    draw()
  }
  bar.append(
    button('−', () => scale(0.72)),
    button('Вся карта', () => {
      cx = cy = plan.side / 2
      zoom = full
      draw()
    }),
    button('К объектам', fit),
    button('+', () => scale(1 / 0.72)),
  )
  if (tanks.length > 1)
    bar.append(
      button('Следующий старт', () => {
        focus = (focus + 1) % tanks.length
        player.focus(focus)
        selected = -1
        selection.value = '-1'
        cx = tanks[focus].x
        cy = tanks[focus].y
        draw()
      }),
    )
  let syncPilot, stopPilot
  const player = demoPlayer({plan, lesson, chain, canvas, draw,
    syncPilot: t => syncPilot?.(t), stopPilot: () => stopPilot?.()})
  root.append(canvas, player.panel)
  if (escort) {
    const controls = element('div')
    controls.className = 'pilotTrack'
    const slider = element('input')
    slider.type = 'range'
    slider.setAttribute('aria-label', 'Положение оператора на маршруте')
    slider.min = '0'
    slider.max = '160'
    slider.value = '0'
    const move = n => {
      slider.value = n
      pilot.point = at(-180, -80 + n)
      draw()
    }
    let frame = 0
    const play = button('▶ Маршрут', () => {
      player.stop()
      if (frame) return stop()
      play.textContent = 'Ⅱ Пауза'
      play.setAttribute('aria-pressed','true')
      const start = performance.now()
      const origin = backward ? 320 - +slider.value : +slider.value
      let last = 0
      function animate(now) {
        if (!root.isConnected || !root.closest('dialog[open]') || canvas.checkVisibility?.() === false) return stop()
        if (now - last >= 1000 / 30) {
          const n = (origin + (now - start) * escort.speed / 1000) % 320
          backward = n > 160
          move(backward ? 320 - n : n)
          last = now
        }
        frame = requestAnimationFrame(animate)
      }
      frame = requestAnimationFrame(animate)
    })
    play.title = 'Движение оператора в предпросмотре'
    play.setAttribute('aria-pressed','false')
    function stop() {
      cancelAnimationFrame(frame)
      frame = 0
      play.textContent = '▶ Маршрут'
      play.setAttribute('aria-pressed','false')
    }
    stopPilot = stop
    syncPilot = t => {
      const phase = t * escort.speed % 320
      backward = phase > 160
      const d = backward ? 320 - phase : phase
      slider.value = d
      pilot.point = at(-180,-80 + d)
    }
    slider.oninput = () => {
      player.stop()
      stop()
      backward = false
      move(+slider.value)
    }
    controls.append(element('b','Оператор'), play, slider, element('span', escort.speed + ' ед/с'))
    root.append(controls)
    bar.append(status)
    root.append(bar, element('small', 'Синий круг — юнит. Голубое кольцо показывает дистанцию сопровождения.'))
  } else root.append(bar, status)
  const pos = (e) => {
    const b = canvas.getBoundingClientRect()
    return { x: ((e.clientX - b.left) * 800) / b.width, y: ((e.clientY - b.top) * 520) / b.height }
  }
  const world = (p) => ({
    x: Math.round((p.x - 400) / zoom + cx - 800),
    y: Math.round((p.y - 260) / zoom + cy - 800),
  })
  function select(i) {
    selected = i
    selection.value = String(i)
    if (i >= 0) {
      size.value = layout[i].size ?? 1
      vertical.checked = !!layout[i].vertical
    }
    draw()
  }
  function hit(p) {
    let best = -1,
      dist = 23
    layout.forEach((v, i) => {
      const [x, y] = screen(800 + v.x, 800 + v.y)
      const d = Math.hypot(p.x - x, p.y - y)
      if (d < dist) {
        best = i
        dist = d
      }
    })
    return best
  }
  async function apply(items) {
    if (dirty) return
    dirty = true
    try {
      await update(items)
    } catch (error) {
      status.textContent = error.message
    } finally {
      dirty = false
    }
  }
  canvas.onpointerdown = (e) => {
    if (drag || e.button !== 0) return
    const p = pos(e),
      id = update && !mode.value ? hit(p) : -1
    canvas.setPointerCapture(e.pointerId)
    if (id >= 0) select(id)
    drag = { ...p, id: e.pointerId, start: p, cx, cy, move: id >= 0 }
  }
  canvas.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const p = pos(e)
    drag.x = p.x
    drag.y = p.y
    if (!drag.move) {
      cx = Math.max(0, Math.min(plan.side, drag.cx - (p.x - drag.start.x) / zoom))
      cy = Math.max(0, Math.min(plan.side, drag.cy - (p.y - drag.start.y) / zoom))
    }
    draw()
  }
  canvas.onpointercancel = () => {
    drag = null
    draw()
  }
  canvas.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const d = drag,
      p = pos(e),
      moved = Math.hypot(p.x - d.start.x, p.y - d.start.y) > 6
    drag = null
    draw()
    if (moved && d.move) return apply(layout.map((v, i) => (i === selected ? { ...v, ...world(p) } : v)))
    if (moved) return
    if (update && mode.value && size.reportValidity()) {
      const item = { kind: mode.value, ...world(p), size: ['operator','marker'].includes(mode.value) ? 1 : +size.value, vertical: vertical.checked }
      return apply([...layout.filter((v) => !['home','operator','marker'].includes(item.kind) || v.kind !== item.kind), item])
    }
    const tank = tanks.find((t) => {
      const [x, y] = screen(t.x, t.y)
      return Math.hypot(p.x - x, p.y - y) < 25
    })
    if (tank) {
      focus = tank.id
      player.focus(focus)
      draw()
    }
  }
  if (update) {
    mode.add(new Option('Выбор и перенос', ''))
    mode.setAttribute('aria-label', 'Инструмент радара')
    for (const k of availableObjects(tech)) {
      if (k === 'home' && !home) continue
      mode.add(new Option('+ ' + labels[k], k))
    }
    if (mode.length > 1) {
      size.type = 'number'
      size.min = 1
      size.max = 12
      size.value = 1
      size.setAttribute('aria-label', 'Размер объекта')
      vertical.type = 'checkbox'
      const l = element('label', 'Вертикально ')
      l.append(vertical)
      mode.onchange = () => {
        canvas.style.cursor = mode.value ? 'crosshair' : 'grab'
        select(-1)
      }
      tools.append(mode, 'Размер', size, l)
      if (layout.length) {
        selection.add(new Option('Объект…', '-1'))
        layout.forEach((v, i) => selection.add(new Option(i + 1 + ' · ' + labels[v.kind], String(i))))
        selection.onchange = () => {
          mode.value = ''
          select(+selection.value)
        }
        tools.append(
          selection,
          button('Изменить', () => {
            if (selected >= 0 && size.reportValidity())
              return apply(
                layout.map((p, i) =>
                  i === selected ? { ...p, size: +size.value, vertical: vertical.checked } : p,
                ),
              )
          }),
          button(
            'Убрать со схемы',
            () => selected >= 0 && apply(layout.filter((_, i) => i !== selected)),
          ),
        )
      }
      const controls = chain ? element('details') : root
      if (chain) {
        controls.className='lessonArrange'
        controls.append(element('summary','Изменить расстановку'))
        root.append(controls)
      }
      controls.append(
        tools,
        element(
          'small',
          layout.length
            ? 'Тяни объект за центр. За пустое место можно двигать карту.'
            : 'Выбери объект и нажми на карту. При первой расстановке случайная россыпь и автосброс отключатся.',
        ),
      )
    }
  }
  chain?.connect(step => { target = step; player.select(step); if (zoom) draw() })
  fit()
  return root
}
