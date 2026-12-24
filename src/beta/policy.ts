import { swarmBudget } from './swarm'
import { validateCuts } from '../brain/links'
import {validateRoutes} from '../brain/routes'
import { create, validateTuning, catalogBase, type Spec } from '../brain/net'
import { stats, validateKit } from '../engine/design'
import courier from '../protocol/courier.json'
export const starter = {
  version: 1,
  kind: 'model',
  spec: courier.spec as Spec,
  weights: courier.weights,
}
import { legacy, sizeRadii, type Access } from './tree'
export { research } from './tree'
export function limits(access: Access) {
  const ids = typeof access === 'number' ? legacy(access) : access
  const has = (id: string) => ids.includes(id)
  const ranges: Record<string, number[]> = {}
  if (has('core1')) ranges.core = [1000, has('core2') ? 9000 : 2500]
  for (const [id, radius] of Object.entries(sizeRadii))
    if (has(id)) ranges.radius = [radius, 16]
  if (has('mass1') || has('heavy'))
    ranges.hull = [has('bio') ? 5 : has('mass2') ? 6 : has('mass1') ? 8 : 10, has('heavy') ? 24 : 10]
  if (has('thrust1')) ranges.thrust = [300, has('thrust2') ? 450 : 375]
  if (has('r1')) ranges.ring = [16, has('r4') ? 400 : has('r3') ? 320 : has('r2') ? 240 : 120]
  if (has('scan')) ranges.lidar = [64, has('far') ? 512 : 384]
  return {
    ids,
    ranges,
    count: labCapacity(ids),
    width: has('w3') ? 32 : has('w2') ? 16 : has('w1') ? 8 : 6,
    layers: has('d3') ? 4 : has('d2') ? 3 : has('d1') ? 2 : 1,
    outputs: [
      'fx',
      'fy',
      ...['turn', 'fire', 'drill', 'drillPower', 'pickup', 'heal', 'boost'].filter((k) =>
        has(k === 'fire' ? 'gun' : k),
      ),
    ],
    activations: [
      'tanh',
      ...(has('gru') ? ['gru'] : []),
      ...(has('act1') ? ['relu', 'leaky_relu'] : []),
      ...(has('act2') ? ['sigmoid', 'silu', 'linear'] : []),
    ],
    wires: catalogBase.wires.map((w) => w.index).filter((i) => canRead(i, ids)),
  }
}
export function canRead(i: number, access: Access) {
  const ids = typeof access === 'number' ? legacy(access) : access
  if (i===147) return true
  if (i===148) return ids.includes('lidar')
  if (i >= 131) return i < catalogBase.wires.length && ids.includes('lidar')
  if (i >= 125 && i < catalogBase.wires.length) return ids.includes('operator')
  if (i === 124) return ids.includes('boost')
  if (i >= 107 && i < catalogBase.wires.length)
    return ids.includes(
      i < 111 ? 'pickup' : i < 114 ? 'drill' : i < 117 ? 'gun' : i < 122 ? 'risk' : 'filters',
    )
  return (
    [55, 63, 66, 67, 68, 95, 96].includes(i) ||
    (i >= 42 && i < 54 && ids.includes('pickup')) ||
    (i >= 60 && i <= 68 && ids.includes('filters')) ||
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
  validateRoutes(spec)
  validateCuts(spec)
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
    (k.armor && k.armor !== 'none' && !l.ids.includes(k.armor + 'Armor')) ||
    k.filters?.some(
      (f, index) =>
        f !== 'any' &&
        (!l.ids.includes('filters') || (index > 0 && !l.ids.includes('slot' + (index + 1)))),
    ) ||
    k.source === 'scout' ||
    (k.source === 'marker' && !l.ids.includes('point')) ||
    (!l.ids.includes('hz') && k.hz !== 10) ||
    (k.hz > 20 && !l.ids.includes('hz2')) ||
    Object.values(k.scans).some(
      (n) => (!l.ids.includes('scan') && n !== 10) || (n > 20 && !l.ids.includes('swift')),
    ) ||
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
    m.spec.inputs.length > catalogBase.inputs.length ||
    new Set(m.spec.inputs).size !== m.spec.inputs.length ||
    !Array.isArray(m.spec.wires) ||
    m.spec.wires.length > catalogBase.wires.length ||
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
// Teaching maps have their own population and save format.
export function labCapacity(ids: Access) {
  return Math.min(8, budget(ids).count)
}
export function budget(level: Access) {
  return swarmBudget(typeof level === 'number' ? legacy(level) : level)
}
