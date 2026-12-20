import { mapTools } from '../assistant/lessonMap'
const labels = {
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
export function lessonRadar(plan, spec, layout, tech, button, update) {
  const root = element('div')
  root.className = 'lessonRadar'
  const canvas = element('canvas'),
    bar = element('div'),
    status = element('small'),
    tools = element('div')
  canvas.width = 800
  canvas.height = 520
  canvas.setAttribute('aria-label', 'Радар учебной карты')
  const ctx = canvas.getContext('2d')
  const tanks = plan.starts.map(([x, y], id) => ({
    x,
    y,
    id,
    angle: plan.headings[id],
    r: plan.radius,
    species: 0,
  }))
  const snap = {
    arena: plan.side,
    tanks,
    home: plan.target && { x: plan.target[0], y: plan.target[1] },
    walls: plan.walls,
    loot: plan.loot.map(([x, y]) => ({ x, y, kind: 'material' })),
    ores: [{ chunks: plan.ore, color: '#ff8d43' }].filter(() => plan.ore.length),
    ring: spec.kit.ring ?? 64,
    species: [
      {
        color: '#70a9ff',
        body: {
          kit: spec.kit,
          inputs: [
            ...(spec.wires.some((i) => i >= 63 && i <= 86) ? ['ring'] : []),
            ...(spec.inputs ?? []),
          ],
        },
      },
    ],
  }
  const points = [
    ...plan.starts,
    ...plan.loot,
    ...plan.ore,
    ...plan.walls.map((k) => [
      (k % (plan.side / 32)) * 32 + 16,
      Math.floor(k / (plan.side / 32)) * 32 + 16,
    ]),
    ...(plan.target ? [plan.target] : []),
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
  function draw() {
    ctx.fillStyle = '#10161c'
    ctx.fillRect(0, 0, 800, 520)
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
    window.monitor.paintRadar(ctx, snap, [tanks[focus]], zoom / 2, ox / 2, oy / 2)
    ctx.restore()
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
        selected = -1
        selection.value = '-1'
        cx = tanks[focus].x
        cy = tanks[focus].y
        draw()
      }),
    )
  root.append(canvas, bar, status)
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
      const item = { kind: mode.value, ...world(p), size: +size.value, vertical: vertical.checked }
      return apply([...layout.filter((v) => item.kind !== 'home' || v.kind !== 'home'), item])
    }
    const tank = tanks.find((t) => {
      const [x, y] = screen(t.x, t.y)
      return Math.hypot(p.x - x, p.y - y) < 25
    })
    if (tank) {
      focus = tank.id
      draw()
    }
  }
  if (update) {
    mode.add(new Option('Выбор и перенос', ''))
    mode.setAttribute('aria-label', 'Инструмент радара')
    for (const [id, kinds] of Object.entries(mapTools))
      if (tech.includes(id)) for (const k of kinds) {
        if (k === 'home' && !plan.target) continue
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
      root.append(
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
  fit()
  return root
}
