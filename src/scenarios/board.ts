import type { Point, World } from '../engine/state'
import { geometry } from '../engine/geometry'
import { type Item, type Models, type Scene, at } from './scene'

export const labels = {
  spawn: 'Юнит',
  home: 'База',
  material: 'Материал',
  ore: 'Руда',
  wall: 'Стена',
  marker: 'Метка',
  operator: 'Оператор',
  ice: 'Лёд',
  sand: 'Песок',
  moss: 'Мох',
  spore: 'Образец',
  nest: 'Гнездо',
}
const palette = {
  spawn: '#67f5df',
  home: '#56f7e1',
  material: '#ffcd65',
  ore: '#ef8d45',
  wall: '#7697b4',
  marker: '#d6afff',
  operator: '#72d9ff',
  ice: '#80c9ff',
  sand: '#dfae71',
  moss: '#7ceba6',
  spore: '#c898ff',
  nest: '#ff7f9b',
}
export function board(canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d')!
  let span = 640,
    center = { x: 800, y: 800 }
  const halves = () => ({ width: canvas.width / 2, height: canvas.height / 2 })
  const scale = () => Math.min(canvas.width, canvas.height) / span
  function pointer(e: PointerEvent) {
    const b = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - b.left) * canvas.width) / b.width,
      y: ((e.clientY - b.top) * canvas.height) / b.height,
    }
  }
  function position(e: PointerEvent) {
    const q = pointer(e),
      { width, height } = halves()
    return {
      x: Math.round((q.x - width) / scale() + center.x - 800),
      y: Math.round((q.y - height) / scale() + center.y - 800),
    }
  }
  function hit(s: Scene, e: PointerEvent) {
    const p = pointer(e)
    let best = -1,
      distance = (30 * canvas.width) / canvas.clientWidth
    s.layout.forEach((item, i) => {
      const q = {
        x: canvas.width / 2 + (at(item).x - center.x) * scale(),
        y: canvas.height / 2 + (at(item).y - center.y) * scale(),
      }
      const d = Math.hypot(p.x - q.x, p.y - q.y)
      if (d < distance) {
        distance = d
        best = i
      }
    })
    return best
  }
  function draw(s: Scene, models: Models, index: number, w?: World, id?: number) {
    const width = canvas.clientWidth,
      height = canvas.clientHeight
    if (!width || !height) return
    const k = scale(),
      side = w?.side ?? 1600
    const focused = w?.tanks.find((t) => t.id === id)
    const origin = focused ?? center
    const x = (value: number) => (value - origin.x) * k + width
    const y = (value: number) => (value - origin.y) * k + height
    const { delta } = geometry(side)
    const coords = (p: Point) => {
      if (!w) return { x: x(p.x), y: y(p.y) }
      return { x: width + k * delta(p.x - origin.x), y: height + k * delta(p.y - origin.y) }
    }
    const box = (p: Point, r: number, color: string) => {
      c.fillStyle = color
      c.fillRect(p.x - r, p.y - r, 2 * r, 2 * r)
    }
    const circle = (p: Point, r: number, color: string, fill: string, weight = 2) => {
      c.beginPath()
      c.arc(p.x, p.y, r, 0, Math.PI * 2)
      c.fillStyle = fill
      c.fill()
      c.lineWidth = weight
      c.strokeStyle = color
      c.stroke()
    }
    const text = (p: Point, v: string, color: string) => {
      c.font = '600 23px system-ui'
      c.fillStyle = color
      c.textAlign = 'center'
      c.lineWidth = 7
      c.strokeStyle = '#071420'
      c.strokeText(v, p.x, p.y)
      c.fillText(v, p.x, p.y)
    }
    c.fillStyle = '#061521'
    c.fillRect(0, 0, width * 2, height * 2)
    if (!w) {
      c.beginPath()
      c.rect(x(0), y(0), k * side, k * side)
      c.strokeStyle = '#487188'
      c.lineWidth = 2
      c.stroke()
      c.clip()
    }
    const step = k * (span > 1000 ? 64 : 32)
    for (let i = x(0) % step; i < width * 2; i += step)
      for (let j = y(0) % step; j < height * 2; j += step) box({ x: i, y: j }, 1.6, '#1c4051')
    const unit = (
      p: Point,
      n: number,
      angle: number,
      color: string,
      r: number,
      ring: number,
      focus: boolean,
    ) => {
      r = Math.max(15, r * k)
      if (focus && ring) {
        c.setLineDash([8, 10])
        circle(p, ring * k, color + 'a0', color + '09')
        c.setLineDash([])
      }
      circle(p, r + 5, color + '65', color + '22')
      circle(p, r, color, color + '80', 3)
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(p.x + Math.cos(angle) * r, p.y + Math.sin(angle) * r)
      c.lineWidth = 4
      c.strokeStyle = '#f8feff'
      c.stroke()
      circle(p, 5, '#fff', '#fff')
      text({ x: p.x, y: p.y - r - 15 }, '№' + n, color)
    }
    function symbol(item: Item) {
      const p = coords(at(item)),
        color = palette[item.kind],
        size = 'size' in item ? (item.size ?? 1) : 1
      if (item.kind === 'spore') circle(p, 8, '#eeccff', color)
      if (['ice', 'sand', 'moss'].includes(item.kind))
        circle(p, size * 32 * k, color + '88', color + '26')
      if (item.kind === 'home' || item.kind === 'marker' || item.kind === 'nest') {
        const r = Math.max(19, k * (item.kind === 'home' ? 40 : 23))
        circle(p, r, color, color + '19', 3)
        circle(p, Math.min(11, r * 0.6), color, color + '99')
        text({ x: p.x, y: p.y + r + 32 }, labels[item.kind], color)
      }
      if (item.kind === 'ore' || item.kind === 'material' || item.kind === 'wall') {
        for (let i = 0; i < size; i++) {
          const d = (i - (size - 1) / 2) * (item.kind === 'wall' ? 32 : 16)
          const point = { x: item.x + (item.vertical ? 0 : d), y: item.y + (item.vertical ? d : 0) }
          if (item.kind === 'wall') {
            const q = coords(
              at({ x: Math.floor(point.x / 32) * 32 + 16, y: Math.floor(point.y / 32) * 32 + 16 }),
            )
            box(q, 16 * k, color)
            box(q, 15 * k, '#2f4d65')
          } else if (item.kind === 'ore') {
            circle(coords(at(point)), Math.max(9, 9 * k), color, '#9b4611')
          } else {
            c.shadowBlur = 18
            c.shadowColor = color
            circle(coords(at(point)), Math.max(7, k * 4), color, color)
            c.shadowBlur = 0
          }
        }
      }
    }
    if (!w) {
      let n = 0
      for (const item of s.layout) if (item.kind !== 'spawn') symbol(item)
      for (const item of s.layout)
        if (item.kind === 'spawn') {
          const a = s.actors[n++],
            spec = models[a.version]?.spec
          const color = spec
            ? '#' + spec.color.map((v) => v.toString(16).padStart(2, '0')).join('')
            : '#ff7474'
          unit(
            coords(at(item)),
            n,
            a.initial.angle ?? -Math.PI / 2,
            color,
            spec?.kit?.radius ?? 16,
            spec?.kit?.ring ?? 64,
            n === 1,
          )
        }
      const selected = s.layout[index]
      if (selected) {
        c.setLineDash([7, 6])
        circle(
          coords(at(selected)),
          Math.max(32, (selected.kind === 'home' ? 45 : 25) * k),
          '#fff',
          '#ffffff05',
          2,
        )
        c.setLineDash([])
      }
    } else {
      const draw = (kind: Item['kind'], p: Point, size?: number) =>
        symbol({ kind, x: p.x - 800, y: p.y - 800, size } as Item)
      for (const g of w.ground) draw(g.kind, g, g.r / 32)
      if (w.home) draw('home', w.home)
      if (w.marker.active) draw('marker', w.marker)
      const n = side / 32
      for (const cell of w.walls) {
        const x = (cell % n) * 32,
          y = Math.floor(cell / n) * 32
        if (
          Math.abs(delta(x - origin.x)) * k > width + 32 * k ||
          Math.abs(delta(y - origin.y)) * k > height + 32 * k
        )
          continue
        draw('wall', { x, y })
      }
      for (const m of w.loot) {
        const p = coords(m)
        if (p.x < -20 || p.y < -20 || p.x > width * 2 + 20 || p.y > height * 2 + 20) continue
        if (m.spores) circle(p, 8, '#eeccff', '#c898ff')
        else draw('material', m)
      }
      for (const o of w.ores) for (const p of o.chunks) draw('ore', p)
      for (const t of w.tanks) {
        const spec = t.l.b.s
        const color = '#' + spec.color.map((v) => v.toString(16).padStart(2, '0')).join('')
        unit(
          coords(t),
          t.id,
          t.angle,
          color,
          spec.kit?.radius ?? 16,
          spec.kit?.ring ?? 64,
          t === focused,
        )
      }
      for (const p of w.shots) circle(coords(p), 5, '#ff9944', '#ffcb88')
      for (const p of w.living?.mobs ?? []) circle(coords(p), 18 * k, '#ec7ba2', '#562553')
      for (const p of w.living?.nests ?? []) draw('nest', p)
    }
  }
  return {
    draw: (...args: Parameters<typeof draw>) => {
      const width = canvas.clientWidth,
        height = canvas.clientHeight
      if (width * 2 !== canvas.width || height * 2 !== canvas.height) {
        canvas.width = 2 * width
        canvas.height = 2 * height
      }
      c.save()
      draw(...args)
      c.restore()
    },
    position,
    hit,
    fit: (scene: Scene) => {
      center = { x: 800, y: 800 }
      span = Math.max(600, ...scene.layout.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y)) * 2 + 210))
    },
    zoom: (factor: number) => {
      span = Math.max(240, Math.min(1800, span * factor))
    },
    all: () => {
      span = 1660
      center = { x: 800, y: 800 }
    },
    focus: (point: Point) => {
      span = 500
      center = at(point)
    },
  }
}
