import type { Snapshot } from '../protocol/snapshot'
import type { frame } from '../beta/arena'
import type { Scene } from '../beta/exploration'
import type { RadioState } from './teamRadio'

type Point = { x: number; y: number }
type Kind = 'base' | 'ore' | 'unit' | 'mote' | 'spore' | 'mob' | 'shot'
type ObjectAt = Point & { kind: Kind; size: number; color: string }
export type Camera = Point & {
  angle: number
  side: number
  walls: number[]
  hp: number
  load: number
  spores: number
  healing: boolean
  atBase: boolean
  radio: RadioState
  objects: ObjectAt[]
}
const delta = (n: number, side: number) => n - Math.round(n / side) * side
const range = 384

// Only consume the scene already available to this viewer. No additional map requests.
export function camera(
  id: number,
  lab?: Snapshot,
  packet?: ReturnType<typeof frame>,
  scene?: Scene,
): Camera | undefined {
  const local = lab?.tanks.find((t) => t.id === id)
  const online = packet?.tanks.find((t) => t[0] === id)
  const pose =
    local ??
    (online && {
      x: online[1],
      y: online[2],
      angle: online[6],
      hp: online[8],
      material: online[4],
      spores: online[9],
      healed: online[15],
    })
  const side = lab?.arena ?? scene?.side ?? 0
  if (!pose || !side) return
  const home = lab?.home ?? (online && scene?.map.bases[online[3]])
  const crew = lab?.courseResults.find((course) => course.active)?.crewState?.members
  const owner = online && packet?.players[online[3]]
  const radio: RadioState = {
    hasBase: !!home,
    delivered: lab?.delivered ?? owner?.total,
    bank: owner?.bank,
    units: [],
  }
  const objects: ObjectAt[] = []
  function add(x: number, y: number, kind: Kind, size: number, color: string) {
    if (Math.abs(delta(x - pose!.x, side)) <= range && Math.abs(delta(y - pose!.y, side)) <= range)
      objects.push({ x, y, kind, size, color })
  }
  if (lab) {
    if (lab.home) add(lab.home.x, lab.home.y, 'base', 25, '#57efda')
    for (const t of lab.tanks) {
      if (t.id !== id) add(t.x, t.y, 'unit', t.radius, '#96c7ff')
      if (t.species === local?.species || (local && crew?.[local.species] && crew[t.species]))
        radio.units.push({ id: t.id, hp: t.hp, load: t.material + (t.spores ?? 0) })
    }
    for (const m of lab.loot)
      add(m.x, m.y, m.spores ? 'spore' : 'mote', 5, m.spores ? '#ed99ff' : '#ffce55')
    for (const o of lab.ores) for (const [x, y] of o.chunks) add(x, y, 'ore', 10, '#ee874c')
    for (const b of lab.bullets) add(b.x, b.y, 'shot', 2, '#ffb4a1')
  } else if (packet && scene && online) {
    scene.map.bases.forEach((b, i) => {
      if (b) add(b.x, b.y, 'base', 25, i === online[3] ? '#57efda' : '#de9dff')
    })
    for (const t of packet.tanks) {
      if (t[0] !== id) add(t[1], t[2], 'unit', t[5], t[3] === online[3] ? '#96c7ff' : '#de9dff')
      if (t[3] === online[3]) radio.units.push({ id: t[0], hp: t[8], load: t[4] + (t[9] ?? 0) })
    }
    for (const [x, y] of packet.loot) add(x, y, 'mote', 5, '#ffce55')
    for (const [x, y] of packet.sporeLoot ?? []) add(x, y, 'spore', 5, '#ed99ff')
    for (const o of scene.ores) for (const p of o.chunks) add(p.x, p.y, 'ore', 10, '#ee874c')
    for (const [x, y] of packet.shots ?? []) add(x, y, 'shot', 2, '#ffb4a1')
  }
  for (const m of (lab?.living ?? packet?.living)?.mobs ?? []) add(m.x, m.y, 'mob', 14, '#ff6c92')
  return {
    x: pose.x,
    y: pose.y,
    angle: pose.angle,
    side,
    walls: lab?.walls ?? scene!.walls,
    objects,
    radio,
    hp: pose.hp,
    load: pose.material + (pose.spores ?? 0),
    spores: pose.spores ?? 0,
    healing: !!pose.healed,
    atBase: !!home && Math.hypot(delta(home.x - pose.x, side), delta(home.y - pose.y, side)) <= 41,
  }
}

export function paintCabin(canvas: HTMLCanvasElement, p?: Camera) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return
  const ratio = Math.min(devicePixelRatio, 2)
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
  }
  const c = canvas.getContext('2d')!
  c.setTransform(ratio, 0, 0, ratio, 0, 0)
  c.fillStyle = '#081420'
  c.fillRect(0, 0, w, h)
  c.textAlign = 'center'
  c.font = '12px system-ui'
  c.fillStyle = '#afd2dc'
  if (!p) {
    c.fillText('Ожидаю данные карты…', w / 2, h / 2)
    return
  }
  const { x, y, angle, side } = p,
    cos = Math.cos(angle),
    sin = Math.sin(angle)
  const horizon = h * 0.45,
    f = Math.min(w * 0.52, h * 0.95),
    eye = 13
  function path(points: number[], color: string, fill = false) {
    c.beginPath()
    c.moveTo(points[0], points[1])
    for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
    if (fill) {
      c.fillStyle = color
      c.fill()
    } else {
      c.strokeStyle = color
      c.stroke()
    }
  }
  const sky = c.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, '#06101f')
  sky.addColorStop(0.34, '#163155')
  sky.addColorStop(0.45, '#528695')
  sky.addColorStop(0.46, '#173644')
  sky.addColorStop(1, '#081622')
  c.fillStyle = sky
  c.fillRect(0, 0, w, h)
  for (let i = 0; i < 95; i++) {
    const a = i * 2.4 - angle
    if (Math.cos(a) <= 0) continue
    c.fillStyle = i % 4 ? '#b8e4ff88' : '#fff'
    c.fillRect(w / 2 + f * Math.tan(a), h * (0.04 + ((i * 37) % 57) / 160), 1.5, 1.5)
  }
  // Project world-space grid lines onto the floor, clipping at the near plane.
  function grid(a: number, b: number, u: number, v: number) {
    let z = a * cos + b * sin,
      t = u * cos + v * sin,
      r = b * cos - a * sin,
      s = v * cos - u * sin
    const near = (eye * f) / h
    if (z < near && t < near) return
    if (z < near) {
      r += ((s - r) * (near - z)) / (t - z)
      z = near
    }
    if (t < near) {
      s += ((r - s) * (near - t)) / (z - t)
      t = near
    }
    path(
      [w / 2 + (f * r) / z, horizon + (eye * f) / z, w / 2 + (f * s) / t, horizon + (eye * f) / t],
      '#59b4bd38',
    )
  }
  for (let i = -range; i <= range; i += 32) {
    grid(i - (x % 32), -range, i - (x % 32), range)
    grid(-range, i - (y % 32), range, i - (y % 32))
  }
  // Walk the same 32-unit tiles as the arena. Depth is measured along the camera axis.
  const walls = new Set(p.walls),
    n = side / 32,
    depth = new Float32Array(w).fill(range)
  if (walls.size)
    for (let i = 0; i < w; i++) {
      const u = (i - w / 2) / f,
        dx = cos - u * sin,
        dy = sin + u * cos
      const sx = dx < 0 ? -1 : 1,
        sy = dy < 0 ? -1 : 1
      let a = Math.floor(x / 32),
        b = Math.floor(y / 32)
      let tx = dx ? ((a + (dx > 0 ? 1 : 0)) * 32 - x) / dx : Infinity,
        ty = dy ? ((b + (dy > 0 ? 1 : 0)) * 32 - y) / dy : Infinity
      while (Math.min(tx, ty) < range) {
        const vertical = tx < ty,
          z = Math.max(0.1, Math.min(tx, ty))
        if (vertical) {
          a += sx
          tx += 32 / Math.abs(dx)
        } else {
          b += sy
          ty += 32 / Math.abs(dy)
        }
        if (!walls.has((((b % n) + n) % n) * n + (((a % n) + n) % n))) continue
        depth[i] = z
        const top = horizon - (17 * f) / z,
          height = (30 * f) / z
        const seam = Math.abs((vertical ? y + dy * z : x + dx * z) % 32) < 0.6
        c.fillStyle = seam ? '#172634' : vertical ? '#38536a' : '#253d54'
        c.fillRect(i, top, 1.2, height)
        c.fillStyle = '#7193a5'
        c.fillRect(i, top, 1.2, Math.max(1, f / z))
        c.fillStyle = '#122333'
        c.fillRect(i, top + height * 0.83, 1.2, height * 0.13)
        break
      }
    }
  const projected = p.objects
    .map((o) => {
      const a = delta(o.x - x, side),
        b = delta(o.y - y, side),
        z = a * cos + b * sin
      return { ...o, z, r: b * cos - a * sin }
    })
    .filter((o) => o.z > 2 && o.z < range)
    .sort((a, b) => b.z - a.z)
  for (const o of projected) {
    const cx = w / 2 + (o.r * f) / o.z,
      size = Math.min(h * 0.68, (o.size * f) / o.z),
      base = horizon + (eye * f) / o.z
    if (cx < -size || cx >= w + size || depth[Math.max(0, Math.min(w - 1, Math.floor(cx)))] < o.z)
      continue
    c.save()
    c.translate(cx, base)
    c.scale(size, size)
    c.fillStyle = '#06142399'
    c.beginPath()
    c.ellipse(0, 0, 1, 0.2, 0, 0, 7)
    c.fill()
    const col = o.color
    if (o.kind === 'unit' || o.kind === 'base') {
      const tower = o.kind === 'base'
      c.fillStyle = '#142337'
      c.fillRect(-1, -0.68, 2, 0.68)
      c.fillStyle = col
      c.fillRect(-0.93, -0.62, 1.86, 0.13)
      c.fillRect(-0.49, -1, 0.98, 0.3)
      c.fillStyle = '#213e50'
      c.fillRect(-0.32, -0.95, 0.64, 0.18)
      if (tower) {
        c.fillStyle = col + '44'
        c.fillRect(-0.13, -3, 0.26, 2)
        path([0, -2.65, 0.32, -2.32, 0, -2, -0.32, -2.32], col, true)
      } else {
        c.fillStyle = '#63869e'
        c.fillRect(-0.12, -0.86, 0.24, 0.46)
      }
    } else {
      c.shadowColor = col
      c.shadowBlur = o.kind === 'ore' ? 0 : 11
      path([0, -2, 1, -1, 0, 0, -1, -1], col, true)
      c.shadowBlur = 0
      path([0, -2, -1, -1, 0, -0.8], '#ffffff88', true)
      path([0, -0.8, 1, -1, 0, 0, -1, -1], '#25132c66', true)
    }
    c.restore()
  }
  // Armoured hood, sight and heading tape stay fixed to the hull.
  c.save()
  c.translate(w / 2, h)
  c.scale(Math.min(w / 600, h / 350), Math.min(w / 600, h / 350))
  path([-30, 0, -12, -94, 12, -94, 30, 0], '#101f2a', true)
  path([-18, 0, -9, -91, 9, -91, 18, 0], '#3b586e', true)
  path([-9, -92, -3, -92, -5, -25, -14, -25], '#698296', true)
  for (const z of [0, 14, 48]) {
    const r = 14 + z * 0.2
    c.fillStyle = '#132434'
    c.fillRect(-r, -94 + z, r * 2, 5 + z * 0.08)
    c.fillStyle = '#557889'
    c.fillRect(-r, -94 + z, r * 2, 1.5)
  }
  for (const mirror of [false, true]) {
    c.save()
    if (mirror) c.scale(-1, 1)
    path([0, -31, 45, -36, 128, -47, 230, 0, 0, 0], '#22394b', true)
    path([0, -31, 45, -36, 128, -47, 230, 0], '#7293a0')
    path([45, -36, 128, -47, 90, 0, 40, 0], '#152632', true)
    for (let i = 0; i < 5; i++) path([52 + i * 12, -31 - i * 1.6, 50 + i * 10, -22 - i * 1.6], '#6896a1')
    c.restore()
  }
  c.restore()
  for (const mirror of [false, true]) {
    c.save()
    if (mirror) {
      c.translate(w, 0)
      c.scale(-1, 1)
    }
    path(
      [0, 0, 0.18 * w, 0, 0.052 * w, 0.32 * h, 0.075 * w, 0.79 * h, 0.32 * w, 0.93 * h, w / 2, h, 0, h],
      '#08111b',
      true,
    )
    path(
      [0.18 * w, 0, 0.052 * w, 0.32 * h, 0.075 * w, 0.79 * h, 0.32 * w, 0.93 * h, w / 2, h],
      '#537283',
    )
    path([0, 0.84 * h, 0.26 * w, 0.96 * h, 0.32 * w, h, 0, h], '#1b3042', true)
    path([0.08 * w, 0.85 * h, 0.28 * w, 0.96 * h], '#53caba')
    path([w / 2 - 26, horizon - 6, w / 2 - 26, horizon, w / 2 - 10, horizon], '#86ffe1')
    c.restore()
  }
  c.fillStyle = '#aff9e4'
  c.font = 'bold 12px monospace'
  const deg = ((angle * 180) / Math.PI + 450) % 360
  c.fillText(String(Math.round(deg) % 360).padStart(3, '0') + '°', w / 2, 22)
  for (let j = -5; j <= 5; j++) {
    const offset = (Math.floor(deg / 5) * 5 + j * 5 - deg) * 4
    if (Math.abs(offset) > 22) c.fillRect(w / 2 + offset, 14, 1, j % 2 ? 5 : 9)
  }
  c.fillRect(w / 2 - 1, horizon - 1, 3, 3)
  c.fillStyle = '#0a1a28'
  c.fillRect(w * 0.35, h - 26, w * 0.3, 26)
  c.fillStyle = '#a1d3df'
  c.fillText('НОС КОРПУСА', w / 2, h - 9)
}
