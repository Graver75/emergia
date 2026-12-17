import { create, validateTuning, type Spec } from '../brain/net'
import { stats, validateKit } from '../engine/design'
import courier from '../protocol/courier.json'
export const starter = {
  version: 1,
  kind: 'model',
  spec: courier.spec as Spec,
  weights: courier.weights,
}
import { legacy, type Access } from './tree'
export { research } from './tree'
export function limits(access: Access) {
  const ids = typeof access === 'number' ? legacy(access) : access
  const has = (id: string) => ids.includes(id)
  const ranges: Record<string, number[]> = {}
  if (has('core1')) ranges.core = [1000, has('core2') ? 9000 : 2500]
  if (has('size1')) ranges.radius = [has('size2') ? 12 : 14, 16]
  if (has('mass1') || has('heavy'))
    ranges.hull = [has('mass2') ? 6 : has('mass1') ? 8 : 10, has('heavy') ? 24 : 10]
  if (has('thrust1')) ranges.thrust = [300, has('thrust2') ? 450 : 375]
  if (has('r1')) ranges.ring = [16, has('r3') ? 320 : has('r2') ? 240 : 120]
  if (has('scan')) ranges.lidar = [64, 384]
  return {
    ids,
    ranges,
    count: budget(ids).count,
    width: has('w3') ? 32 : has('w2') ? 16 : has('w1') ? 8 : 6,
    layers: has('d3') ? 4 : has('d2') ? 3 : has('d1') ? 2 : 1,
    outputs: has('turn') ? ['fx', 'fy', 'turn'] : ['fx', 'fy'],
    activations: [
      'tanh',
      ...(has('gru') ? ['gru'] : []),
      ...(has('act1') ? ['relu', 'leaky_relu'] : []),
      ...(has('act2') ? ['sigmoid', 'silu', 'linear'] : []),
    ],
    wires: Array.from({ length: 107 }, (_, i) => i).filter((i) => canRead(i, ids)),
  }
}
export function canRead(i: number, access: Access) {
  const ids = typeof access === 'number' ? legacy(access) : access
  return (
    [55, 63, 66, 67, 68, 95, 96].includes(i) ||
    (i >= 54 && i <= 59 && ids.includes('orient')) ||
    (i >= 69 && i < 87 && ids.includes(i < 78 ? 'slot2' : 'slot3')) ||
    (i >= 87 && i <= 106 && ids.includes(i < 93 ? 'receptor' : i < 97 ? 'point' : 'lidar'))
  )
}
export function validateSpecies(spec: Spec, level: Access) {
  const k = spec.kit
  if (!k || spec.removed || !spec.name.trim()) throw Error('Нужны корпус и имя')
  validateKit(k)
  validateTuning(spec)
  const l = limits(level)
  const defaults = { hull: 10, radius: 16, thrust: 300, core: 1000, ring: 64, lidar: 256 }
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const n = k[key] ?? defaults[key],
      range = l.ranges[key]
    if (range ? n < range[0] || n > range[1] : n !== defaults[key])
      throw Error('Параметр корпуса или сенсора ещё не исследован')
  }
  if (
    k.broadcast ||
    k.classic ||
    k.mounts?.some(Boolean) ||
    k.source === 'scout' ||
    (k.source === 'marker' && !l.ids.includes('point')) ||
    (!l.ids.includes('hz') && k.hz !== 10) ||
    Object.values(k.scans).some((n) => !l.ids.includes('scan') && n !== 10) ||
    (!l.ids.includes('gain') && spec.gains?.some((x) => x !== 1)) ||
    (!l.ids.includes('threshold') && spec.thresholds?.some((x) => x !== 0))
  )
    throw Error('Эти настройки ещё недоступны колонии')
  if (
    spec.outputs.some((o) => !l.outputs.includes(o)) ||
    spec.hidden.length > l.layers ||
    spec.hidden.some((h) => h > l.width) ||
    spec.activations.some((a) => !l.activations.includes(a)) ||
    spec.wires.some((i) => !canRead(i, level))
  )
    throw Error('Эти входы, команды или слои ещё недоступны колонии')
  const v = stats(spec)
  if (v.load > v.core) throw Error('Превышена мощность ядра')
  return v
}
export function unpack(m: typeof starter, level: Access) {
  if (m?.kind !== 'model' || m.version !== 1 || !m.weights || !m.spec)
    throw Error('Нужна модель версии 1')
  if (
    !Array.isArray(m.spec.inputs) ||
    m.spec.inputs.length > 8 ||
    new Set(m.spec.inputs).size !== m.spec.inputs.length ||
    !Array.isArray(m.spec.wires) ||
    m.spec.wires.length > 107 ||
    Object.values(m.weights).some((row) => !Array.isArray(row) || row.some((n) => !Number.isFinite(n)))
  )
    throw Error('Проверьте структуру сети')
  const b = create(structuredClone(m.spec), { seed: 1 }, m.weights)
  validateSpecies(b.s, level)
  if (
    Object.keys(b.p).length !== Object.keys(m.weights).length ||
    Object.values(b.p).some((a) => a.some((x) => Math.abs(x) > 100))
  )
    throw Error('Недопустимые параметры')
  return b
}
export function budget(level: Access) {
  const ids = typeof level === 'number' ? legacy(level) : level
  const base = { mass: 20.92, energy: 15.58, load: 3570 },
    count = ids.includes('pop3') ? 8 : ids.includes('pop2') ? 5 : ids.includes('pop1') ? 4 : 3
  return {
    count,
    mass: Math.ceil(base.mass * count) * (ids.includes('mass') ? 1.15 : 1),
    energy: Math.ceil(base.energy * count) * (ids.includes('energy') ? 1.15 : 1),
    compute: Math.ceil(base.load * count) * (ids.includes('compute') ? 1.15 : 1),
  }
}
