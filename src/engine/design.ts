import {layout} from '../brain/routes'
import type { Spec } from '../brain/net'
export const frequencies = [2, 3, 4, 5, 6, 10, 12, 15, 20, 30] as const
export const channels = [
  'dome',
  'ring',
  'memory',
  'touch',
  'body',
  'marker',
  'point',
  'lidar',
  'field',
  'operator',
] as const
export type Channel = (typeof channels)[number]
export const ringFilters = {
  any: 'Без фильтра',
  material: 'Материал',
  spore: 'Споры',
  ore: 'Руда',
  ally: 'Свои юниты',
  other: 'Чужие юниты',
  shot: 'Снаряды',
  migo: 'Ми-Го',
  tentacle: 'Щупальца',
}
export type RingFilter = keyof typeof ringFilters
export const armorTypes = {
  none: { label: 'Без брони', mass: 0 },
  round: { label: 'Круговая · 25%', mass: 6 },
  front: { label: 'Лобовая · 50% в секторе 120°', mass: 6 },
  heavy: { label: 'Тяжёлая круговая · 50%', mass: 14 },
}
export const modules = {
  drive: { label: 'Усилитель тяги', mass: 2, power: 1.5, effect: '+120 тяги', color: '#61ddcf' },
  compute: { label: 'Сопроцессор', mass: 3, power: 2, effect: '+2 000 ед/с', color: '#a9a2ff' },
  collector: { label: 'Сборщик', mass: 1.5, power: 1, effect: 'Подбор в радиусе 24', color: '#f9c861' },
}
export type ModuleKey = keyof typeof modules
export const sockets = ['Спереди справа', 'Сзади справа', 'Сзади слева', 'Спереди слева']
export const switches = ['mount1', 'mount2', 'mount3', 'mount4'] as const
export const recharge = 2,
  capacity = 10
// A learned escort distance must mean the same thing on maps of different sizes.
export const operatorRange = 1024,
  operatorSpeed = 240
export function compatible(outputs: string[], kit?: Kit) {
  return (
    (!outputs.includes('drillPower') || outputs.includes('drill')) &&
    switches.every(
      (key, i) =>
        !outputs.includes(key) || kit?.mounts?.[i] === 'collector' || kit?.mounts?.[i] === 'drive',
    )
  )
}
export function commandTypes(outputs: string[], kit?: Kit) {
  return switches.map((key, i) => (outputs.includes(key) ? kit?.mounts?.[i] : null))
}
export function lessonSignature(s: Pick<Spec, 'outputs' | 'wires' | 'kit'>) {
  const filters = s.kit?.filters
  return JSON.stringify([
    s.wires,
    s.outputs,
    commandTypes(s.outputs, s.kit),
    ...(filters?.some((f) => f !== 'any') ? [filters] : []),
  ])
}
export type Kit = {
  armor?: keyof typeof armorTypes
  filters?: RingFilter[]
  battery?: boolean
  mounts?: (ModuleKey | null)[]
  classic?: boolean
  source: 'home' | 'scout' | 'marker'
  broadcast: boolean
  hull: number
  radius: number
  thrust: number
  core: number
  hz: number
  ring: number
  lidar?: number
  dome: number
  arc: number
  scans: Record<Exclude<Channel, 'field' | 'operator'>, number> & { field?: number; operator?: number }
}
export function standard(scale = 1): Kit {
  return {
    source: 'home',
    broadcast: false,
    hull: 10,
    radius: 16,
    thrust: 300,
    core: 1000,
    hz: 10,
    ring: 64 * scale,
    lidar: 256,
    dome: 288 * scale,
    arc: 67,
    scans: { ring: 10, dome: 10, memory: 10, touch: 10, marker: 10, point: 10, body: 10, lidar: 10 },
  }
}
export const bounds = {
  hull: [2, 100],
  radius: [4, 32],
  thrust: [30, 900],
  core: [100, 100000],
  ring: [16, 512],
  lidar: [64, 512],
  dome: [72, 1152],
  arc: [15, 180],
} as const
export function validateKit(k: Kit) {
  const freq = (v?: number) => frequencies.some((f) => f === v)
  if (
    !k ||
    (k.armor !== undefined &&
      (k.classic || typeof k.armor !== 'string' || !Object.hasOwn(armorTypes, k.armor))) ||
    (k.filters !== undefined &&
      (k.classic ||
        !Array.isArray(k.filters) ||
        k.filters.length > 3 ||
        Array.from(k.filters).some((f) => typeof f !== 'string' || !Object.hasOwn(ringFilters, f)))) ||
    (k.battery !== undefined && typeof k.battery !== 'boolean') ||
    (k.mounts !== undefined &&
      (!Array.isArray(k.mounts) ||
        k.mounts.length !== 4 ||
        k.mounts.some(
          (x) => x !== null && (typeof x !== 'string' || !Object.hasOwn(modules, x) || k.classic),
        ))) ||
    (k.classic != null && typeof k.classic !== 'boolean') ||
    !['home', 'scout', 'marker'].includes(k.source) ||
    typeof k.broadcast !== 'boolean' ||
    !freq(k.hz) ||
    channels.some(
      (x) =>
        !((x === 'lidar' || x === 'field' || x === 'operator') && k.scans?.[x] === undefined) &&
        !freq(k.scans?.[x]),
    ) ||
    Object.entries(bounds).some(([key, [lo, hi]]) => {
      if (key === 'lidar' && k.lidar === undefined) return false
      const n = k[key as keyof typeof bounds]
      return typeof n !== 'number' || !Number.isFinite(n) || n < lo || n > hi
    })
  )
    throw Error('Проверьте параметры корпуса, вычислений и сенсоров')
}
export const spans: Record<Channel, [number, number]> = {
  dome: [0, 21],
  memory: [21, 42],
  touch: [42, 54],
  body: [54, 60],
  ring: [60, 87],
  marker: [87, 93],
  point: [93, 97],
  lidar: [97, 107],
  field: [107, 125],
  operator: [125, 131],
}
export function channelHas(key: Channel, i: number) {
  const [lo, hi] = spans[key]
  return (key==='body' && (i===147||i===148)) || (i >= lo && i < hi) || (key === 'lidar' && i >= 131 && i < 147)
}
// Miniaturisation saves propulsion power. Sensors, modules and the network
// still consume the same amount at a given configuration.
export function drivePowerFactor(radius: number) {
  return Math.min(1, radius / 12)
}
export function describe(
  s: Pick<Spec, 'hidden' | 'outputs' | 'wires' | 'kit' | 'routes' | 'cuts'>,
  kit = s.kit ?? standard(),
) {
  const taps = s.routes?.length ? layout(s).taps : undefined
  const sizes = [taps?.[0].length ?? s.wires.length, ...s.hidden, s.outputs.length]
  const m = 'activations' in s && (s as Spec).activations[0] === 'gru' ? s.hidden[0] : 0
  const excluded = s.cuts?.reduce((sum, [layer,,off]) => sum + off.length * (m && layer === 0 ? 3 : 1), 0) ?? 0
  const links =
    2 * m * (sizes[0] + m) + m * m + sizes.slice(1).reduce((a, v, i) => a + v * (sizes[i] + (i ? taps?.[i].length ?? 0 : 0)), 0) - excluded
  const sensors = channels.map((key) => {
    const count = s.wires.filter((i) => channelHas(key, i)).length
    const range =
      key === 'lidar'
        ? (kit.lidar ?? 256) / 256
        : key === 'ring'
          ? kit.ring / 64
          : key === 'dome' || key === 'memory'
            ? ((kit.dome / 288) * kit.arc) / 67
            : 1
    const cost = count ? Math.ceil(2 * count + 4 * range) : 0
    return { key, count, cost, mass: cost / 20, power: (cost * (kit.scans[key] ?? 10)) / 100 }
  })
  const sensorCost = sensors.reduce((n, x) => n + x.cost, 0)
  const cost = links + 2 * s.hidden.reduce((n, x) => n + x, 0) + sensorCost
  const scanCost = sensors.reduce((n, x) => n + x.cost * (kit.scans[x.key] ?? 10), 0)
  let core = kit.core,
    thrust = kit.thrust,
    massAdded = armorTypes[kit.armor ?? 'none'].mass + (s.outputs.includes('boost') ? 1.5 : 0),
    powerAdded = s.outputs.includes('boost') ? 2 : 0
  for (const id of kit.mounts ?? [])
    if (id) {
      if (id === 'drive' && s.outputs.some((x) => x === 'fx' || x === 'fy')) thrust += 120
      if (id === 'compute') core += 2000
      massAdded += modules[id].mass
      powerAdded += modules[id].power
    }
  const maxHz = (core - scanCost) / Math.max(1, cost - sensorCost)
  const hz = frequencies.filter((f) => f <= Math.min(maxHz, kit.hz)).at(-1) ?? 2
  const mass =
    kit.hull * (kit.radius / 16) ** 2 +
    kit.thrust / 100 +
    Math.sqrt(kit.core / 1000) * 2 +
    sensorCost / 20 +
    s.outputs.length * 0.5 +
    massAdded
  const acceleration = (thrust * 16) / mass
  const speed = Math.min(300, acceleration / 2)
  const energy =
    powerAdded +
    (kit.thrust / 100) * drivePowerFactor(kit.radius) +
    kit.core / 1000 +
    (hz * links) / 1000 +
    sensors.reduce((n, x) => n + x.power, 0)
  let controlled = 0,
    peak = 0
  kit.mounts?.forEach((id, i) => {
    if (id && id !== 'compute') {
      if (s.outputs.includes(switches[i])) controlled |= 1 << i
      peak += modules[id].power
    }
  })
  return {
    controlled,
    peak,
    core,
    thrust,
    mass,
    speed,
    acceleration,
    energy,
    links,
    cost,
    load: scanCost + (cost - sensorCost) * hz,
    maxHz,
    hz,
    period: 60 / hz,
    sensors,
  }
}
const cache = new WeakMap<Spec, ReturnType<typeof describe>>()
export function stats(s: Spec) {
  let d = cache.get(s)
  if (!d) {
    d = describe(s)
    if (!s.kit || s.kit.classic) Object.assign(d, { speed: 150, acceleration: 300, hz: 10, period: 6 })
    cache.set(s, d)
  }
  return d
}
export function invalidate(s: Spec) {
  cache.delete(s)
}
export function widthOf(wires: number[]) {
  if (wires.some(i=>i>=147)) return 149
  if (wires.some(i => i >= 131)) return 147
  if (wires.some((i) => i >= spans.operator[0])) return spans.operator[1]
  if (wires.includes(124)) return spans.field[1]
  if (wires.some((i) => i >= 107)) return 124
  return wires.some((i) => i >= 97)
    ? 107
    : wires.some((i) => i >= 93)
      ? 97
      : wires.some((i) => i >= 87)
        ? 93
        : 87
}
export function pointSignal(dx: number, dy: number, maxDistance: number) {
  const distance = Math.hypot(dx, dy)
  return [1, Math.min(1, distance / maxDistance), dx / (distance || 1), dy / (distance || 1)]
}

export function extent(kit?: Kit) {
  return (kit?.radius ?? 16) * (kit?.mounts?.some(Boolean) ? 1.75 : 1)
}
export function pods(kit: Kit | undefined, angle: number) {
  const r = kit?.radius ?? 16
  const parts: { x: number; y: number; r: number; index: number; id: ModuleKey }[] = []
  kit?.mounts?.forEach((id, index) => {
    if (!id) return
    const a = angle + Math.PI * (0.25 + index * 0.5)
    parts.push({ index, x: 1.25 * r * Math.cos(a), y: 1.25 * r * Math.sin(a), r: r * 0.5, id })
  })
  return parts
}
