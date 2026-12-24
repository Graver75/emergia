import { operatorRange, operatorSpeed, type RingFilter } from '../engine/design'
import { filterName, migoDiscovered, signalInfo } from './discovery'
import { signalLink } from './signalLinks'

export interface Reading {
  index: number
  filter?: RingFilter
  group: string
  name: string
  value: number
}
export const instruments: Record<string, string> = {
  ring: 'Ближний круг',
  dome: 'Купол',
  memory: 'Память купола',
  lidar: 'Лидар',
  touch: 'Касания',
  point: 'Точка',
  marker: 'Маркер',
  operator: 'Оператор',
  body: 'Тело',
  field: 'Среда и системы',
}
export const axis = (key: string) =>
  ['body', 'point', 'marker', 'operator'].includes(key)
    ? 'по карте'
    : key === 'touch' || key === 'field'
      ? ''
      : 'нос ↑'
const tau = 2 * Math.PI
const fmt = (n: number) => String(+n.toFixed(3))
const colors = ['#ffc761', '#61e4cf', '#ff7a91', '#bf9cff']
const kinds = ['руда', 'свой', 'чужой', 'материал', 'пуля', 'юнит']
export function project(key: string, items: Reading[], arc = 67) {
  const v = new Map(items.map((i) => [i.index, i.value]))
  const ring = key === 'ring',
    beacon = key === 'point' || key === 'marker' || key === 'operator'
  const stride = ring ? 9 : 7
  const results = []
  for (let i = 0; i < (beacon ? 1 : 3); i++) {
    const start = beacon
      ? key === 'point'
        ? 93
        : key === 'operator'
          ? 125
          : 87
      : (ring ? 60 : key === 'memory' ? 21 : 0) + i * stride
    const types = beacon ? 1 : ring ? 6 : 5
    const hits = Array.from({ length: types }, (_, j) => j).filter((j) => v.has(start + j))
    const hit = hits.find((j) => v.get(start + j)! > 0)
    const d = v.get(start + types)
    const angle = !ring && !beacon ? v.get(start + 6) : undefined
    const x = ring || beacon ? v.get(start + types + 1) : undefined
    const y = ring || beacon ? v.get(start + types + 2) : undefined
    if (!hits.length && [d, x, y, angle].every((n) => n == null)) continue
    if (hits.length && hit == null) continue
    if (!hits.length && !d && !x && !y && !angle && !(key === 'marker' && (v.get(91) || v.get(92))))
      continue
    const dirs: number[] = []
    if (angle != null) dirs.push((angle * arc * Math.PI) / 360 - Math.PI / 2)
    else if (x != null && y != null) {
      if (x || y) dirs.push(Math.atan2(beacon ? y : -y, x))
    } else if (x != null) {
      const a = Math.acos(Math.max(-1, Math.min(x, 1)))
      dirs.push(a)
      if (Math.abs(x) < 1) dirs.push(-a)
    } else if (y != null) {
      const a = Math.asin(Math.max(-1, Math.min(beacon ? y : -y, 1)))
      dirs.push(a)
      if (Math.abs(y) < 1) dirs.push(Math.PI - a)
    }
    const filter = ring
      ? items.find((item) => item.index >= start && item.index < start + stride)?.filter
      : undefined
    const name =
      filter && filter !== 'any'
        ? filterName(filter)
        : hit == null
          ? 'объект'
          : beacon
            ? key === 'operator'
              ? 'на связи'
              : 'активна'
            : !ring && hit === 4
              ? 'юнит'
              : kinds[hit]
    results.push({
      slot: i,
      d,
      dirs,
      name,
      color:
        filter === 'spore'
          ? '#d3acff'
          : hit === 3
            ? '#ffc761'
            : hit === 0
              ? '#bf9cff'
              : colors[(i + 1) % 4],
    })
  }
  return results
}
export function paintSensor(
  canvas: HTMLCanvasElement,
  key: string,
  items: Reading[],
  arc = 67,
  lidar = 256,
) {
  const w = canvas.clientWidth || 120,
    h = canvas.clientHeight || 120
  const ratio = Math.min(2, window.devicePixelRatio || 1)
  const signature = [
    migoDiscovered,
    key,
    arc,
    lidar,
    w,
    h,
    ratio,
    ...items.map((x) => x.index + '=' + x.value + (x.filter ?? '')),
  ].join('/')
  if (canvas.dataset.signal === signature) return canvas.dataset.caption!
  canvas.dataset.signal = signature
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
  }
  const c = canvas.getContext('2d')!
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  c.clearRect(0, 0, w, h)
  c.translate(w / 2, h / 2)
  const fan = key === 'dome' || key === 'memory',
    half = (arc * Math.PI) / 360
  const large = !!canvas.dataset.sensor
  const r = !large
      ? Math.min(w, h) * 0.429
      : fan
        ? Math.min(h * 0.89, (w * 0.46) / Math.sin(half))
        : Math.min(w, h) * 0.47,
    stroke = '#39526a',
    mint = '#55e2c6',
    amber = '#ffc562'
  const dot = (x: number, y: number, n: number, color: string) => {
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, n, 0, tau)
    c.fill()
  }
  const line = (x: number, y: number, color: string, weight = 1, sx = 0, sy = 0) => {
    c.beginPath()
    c.moveTo(sx, sy)
    c.lineTo(x, y)
    c.strokeStyle = color
    c.lineWidth = weight
    c.stroke()
  }
  const offset = fan ? r * (large ? 0.5 : 0.58) : 0
  canvas.dataset.originY = String(h / 2 + offset)
  function circle(radius: number, color: string, weight = 1) {
    c.strokeStyle = color
    c.lineWidth = weight
    c.beginPath()
    c.arc(0, 0, radius, fan ? -Math.PI / 2 - half : 0, fan ? -Math.PI / 2 + half : tau)
    c.stroke()
  }
  const parts: string[] = []

  const values = new Map(items.map((i) => [i.index, i.value]))
  if (key === 'field') {
    const row = Math.min(35, h / (items.length + 1))
    c.font = Math.max(8, Math.min(13, row * 0.62, w / 20)) + 'px system-ui'
    c.textBaseline = 'middle'
    items.forEach((v, i) => {
      const y = (i - (items.length - 1) / 2) * row
      const color = v.index === 108 || v.index === 110 ? '#d3acff' : v.value < 0 ? amber : mint
      c.fillStyle = '#d9ecf8'
      c.textAlign = 'left'
      c.fillText(signalInfo(v.index).label, -w * 0.46, y, w * 0.51)
      line(w * 0.3, y, stroke, 3, w * 0.08, y)
      if (v.value) {
        line(w * (0.08 + 0.22 * Math.min(1, Math.abs(v.value))), y, color, 3, w * 0.08, y)
        parts.push(signalInfo(v.index).label + ' ' + fmt(v.value))
      }
      c.fillStyle = color
      c.textAlign = 'right'
      c.fillText(fmt(v.value), w * 0.47, y, w * 0.15)
    })
  } else if (key === 'touch') {
    const cols = items.length > 4 ? 4 : Math.min(items.length, 3),
      rows = Math.ceil(items.length / cols)
    items.forEach((v, i) => {
      const x = (((i % cols) + 0.5) * w) / cols - w / 2,
        y = ((Math.floor(i / cols) + 0.5) * h) / rows - h / 2
      dot(
        x,
        y,
        Math.min(large ? 24 : 11, (h / rows) * 0.28, (w / cols) * 0.24),
        v.value ? amber : stroke,
      )
      if (v.value) parts.push(v.name)
    })
  } else {
    if (fan) c.translate(0, offset)
    for (const f of [0.25, 0.5, 0.75, 1]) circle(r * f, f === 1 ? stroke : '#243a4b')
    if (fan) {
      for (const a of [-half, half]) line(r * Math.sin(a), -r * Math.cos(a), stroke)
    } else {
      line(r, 0, stroke, 1, -r, 0)
      line(0, r, stroke, 1, 0, -r)
    }
    dot(0, 0, Math.min(4, r * 0.08), '#edfaff')
    if (key === 'lidar') {
      for (const v of items) {
        if (v.index === 105 || v.index === 106) {
          if (v.value) parts.push(v.name)
          continue
        }
        const start = v.index >= 139 ? 139 : v.index >= 131 ? 131 : 97,
          color = start === 139 ? '#ceafff' : start === 131 ? '#ff9d46' : mint,
          a = ((v.index - start) * Math.PI) / 4,
          d = r * (1 - v.value),
          x = Math.sin(a) * d,
          y = -Math.cos(a) * d
        line(x, y, v.value ? color : '#57748c66', 2)
        if (v.value) {
          dot(x, y, start === 139 ? 3 : 4, color)
          parts.push(v.name + ' ' + Math.round(lidar * (1 - v.value)))
        }
      }
      if (!parts.length && items.some((v) => v.index < 105 || v.index >= 131)) parts.push((items.some(v => v.index >= 139) ? 'Свободно до ' : items.some(v => v.index >= 131) ? 'Нет отражений до ' : 'Нет стен до ') + lidar + ' ед.')
    } else {
      if (key !== 'body')
        for (const s of project(key, items, arc)) {
          const radius = r * Math.max(0, Math.min(1, s.d ?? 1))
          if (!s.dirs.length && s.d != null) circle(radius, s.color, 2.4)
          if (!s.dirs.length && s.d == null) {
            c.save()
            c.resetTransform()
            c.scale(ratio, ratio)
            c.font = '600 ' + Math.max(10, Math.min(18, Math.floor(w / 11))) + 'px system-ui'
            c.textBaseline = 'middle'
            c.textAlign = 'center'
            const name = '● ' + s.name
            const tw = c.measureText(name).width,
              y = h * (0.22 + 0.25 * s.slot)
            c.fillStyle = '#122333'
            c.fillRect((w - tw) / 2 - 4, y - 10, tw + 8, 20)
            c.fillStyle = s.color
            c.fillText(name, w / 2, y)
            c.restore()
          }
          for (const a of s.dirs) {
            const x = Math.cos(a) * radius,
              y = Math.sin(a) * radius
            if (s.dirs.length > 1) c.setLineDash([4, 4])
            line(x, y, s.color, s.d == null ? 2 : 1.25)
            c.setLineDash([])
            if (s.d != null) {
              dot(x, y, Math.max(3, Math.min(8, r * 0.065)), s.color)
              if (s.dirs.length > 1) dot(x, y, 2, '#0c1825')
            }
          }
          parts.push(
            (['point', 'marker', 'operator'].includes(key) ? '' : s.slot + 1 + ' · ') +
              s.name +
              (s.d == null
                ? ''
                : key === 'operator'
                  ? ' · ' + (s.d >= 1 ? '≥' : '') + Math.round(s.d * operatorRange) + ' ед.'
                  : ' · ' + fmt(s.d * 100) + '%') +
              (s.dirs.length > 1
                ? ' · два направления'
                : s.dirs.length === 1
                  ? ' · ' +
                    Math.round(
                      ((s.dirs[0] + (axis(key) === 'нос ↑' ? Math.PI / 2 : 0)) * 180) / Math.PI,
                    ) +
                    '°'
                  : ''),
          )
        }
      const vector = (i: number, color: string) => {
        const x = values.get(i),
          y = values.get(i + 1)
        if (x != null && y != null) {
          const scale = r / Math.max(1, Math.hypot(x, y))
          line(scale * x, scale * y, color, 2)
          dot(scale * x, scale * y, 3, color)
        }
      }
      if (key === 'body') {
        vector(56, '#ecf7ff')
        vector(58, mint)
        parts.push(
          ...items.map((v) =>
            v.index === 54
              ? 'Здоровье ' + Math.round(v.value * 100) + '%'
              : v.index === 55
                ? 'Груз ' + fmt(v.value * 12)
                : v.name + ' ' + fmt(v.value),
          ),
        )
      }
      if (key === 'marker') {
        vector(91, amber)
        parts.push(...items.filter((i) => i.index >= 91).map((i) => i.name + ' ' + fmt(i.value)))
      }
      if (key === 'operator' && values.get(125) !== 0) {
        vector(129, amber)
        const speed = items.filter((i) => i.index >= 129)
        if (speed.length)
          parts.push(
            'Скорость ' +
              speed
                .map((i) => (i.index === 129 ? 'X ' : 'Y ') + Math.round(i.value * operatorSpeed))
                .join(' · ') +
              ' ед/с',
          )
      }
    }
  }
  const caption = parts.join(' · ') || (key === 'touch' ? 'Нет касаний' : 'Нет сигнала')
  canvas.dataset.caption = caption
  return caption
}
if (typeof window !== 'undefined') Object.assign(window, { paintSensor, signalInfo, signalLink })
