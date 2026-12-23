import {
  decisionExperiment,
  materialPosition,
  signalKind,
  type DecisionFrame,
  type Decision,
} from './decision'
import { slots, type Net, type intervention } from '../brain/net'

export type Probe = {
  kind:
    'material' | 'base' | 'both' | 'boost' | 'neuron' | 'input' | 'link' | 'memory' | 'removeMaterial'
  layer?: number
  index?: number
  from?: number
  value?: number
}
type Mask = Parameters<typeof intervention>[1]
export function isBase(b: Net) {
  return (b.s.kit?.source ?? 'home') === 'home' && b.s.wires.some((i) => i >= 93 && i <= 96)
}
export const materialWires = [3, 10, 17, 24, 31, 38, 63, 72, 81]
export function hasMaterial(b: Net) {
  return b.s.wires.some((i) => materialWires.includes(i))
}
export function alterInput(b: Net, input: Float32Array, change: Probe) {
  const v = input.slice()
  const { kind, index = 0, value } = change
  if (kind === 'base' || kind === 'both') {
    if (!isBase(b)) throw Error('Направление к базе не подключено.')
    v.fill(0, 93, 97)
  }
  if (kind === 'material' || kind === 'both') {
    if (!hasMaterial(b)) throw Error('Нет входа обнаружения материала.')
    for (const i of materialWires) {
      if (!b.s.wires.includes(i) || !v[i]) continue
      v[i] = 0
      for (const pos of materialPosition(i)) v[pos] = 0
    }
  }
  if (kind === 'boost' || kind === 'input') {
    const wire = kind === 'boost' ? 124 : index
    if (!b.s.wires.includes(wire)) throw Error('Вход недоступен.')
    const next = value ?? (kind === 'boost' ? 1 : 0)
    const type = signalKind(wire)
    if (
      !Number.isFinite(next) ||
      next > 1 ||
      next < (type === 'axis' ? -1 : 0) ||
      (type === 'switch' && next !== 0 && next !== 1)
    )
      throw Error('Недопустимое значение сигнала.')
    v[wire] = next
    if (!next) for (const pos of materialPosition(wire)) v[pos] = 0
  }
  return v
}
export function maskFor(b: Net, change: Probe): Mask {
  const { kind, layer = 0, index = 0, from = 0 } = change
  if (kind === 'neuron') return [{ kind, layer, index }]
  if (kind !== 'link') return []
  if (layer < b.s.hidden.length) return [{ kind, layer, index, from, matrix: 'hidden.' + layer }]
  const slot = slots.indexOf(b.s.outputs[index])
  const binary = b.bin.includes(slot)
  return [
    {
      kind,
      layer,
      index: (binary ? b.bin : b.cont).indexOf(slot),
      from,
      matrix: binary ? 'policy_binary' : 'policy_mean',
    },
  ]
}
export function probeName(b: Net, p: Probe) {
  const { kind, layer = 0, index = 0, from = 0 } = p
  if (kind === 'neuron') return 'Без нейрона ' + (index + 1) + ' · слой ' + (layer + 1)
  if (kind === 'link')
    return (
      'Без связи ' +
      (from + 1) +
      ' → ' +
      (index + 1) +
      (layer === b.s.hidden.length ? ' · выход' : ' · слой ' + (layer + 1))
    )
  if (kind === 'input') return 'Вход ' + index + ' = ' + (p.value ?? 0)
  return {
    material: 'Без сигнала материала',
    base: 'Без сигнала базы',
    both: 'Без обоих сигналов',
    boost: 'Готовность = ' + (p.value ?? 1),
    memory: 'Без памяти GRU',
    removeMaterial: 'Убрать материал с карты',
  }[kind]
}
export function vector(b: Net, d: Decision) {
  const n = Math.max(1, d.thrust)
  return {
    x: d.x / n,
    y: d.y / n,
    thrust: d.thrust / n,
    boost: d.outputs[b.s.outputs.indexOf('boost')]?.value,
  }
}
// One fresh forward pass for each edit, with no writes to the original network or its memory.
export function probeDecision(frame: DecisionFrame, p: Probe) {
  const b = frame.decisionCopy.net
  const label = probeName(b, p)
  if (!label || p.kind === 'removeMaterial') throw Error('Это изменение доступно только в заезде.')
  const test = decisionExperiment(frame)
  const before = vector(b, test.before)
  if (p.kind === 'memory') {
    if (b.s.activations[0] !== 'gru') throw Error('Сеть без памяти GRU.')
    const copy = {
      ...frame,
      decisionCopy: { ...frame.decisionCopy, prior: new Float32Array(b.s.hidden[0]) },
    }
    return { before, after: vector(b, decisionExperiment(copy).before), label }
  }
  test.values.set(alterInput(b, test.values, p))
  return { before, after: vector(b, test.calculate(maskFor(b, p))), label }
}
export const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y)
export const fmt = (n: number, digits = 3) =>
  Number.isFinite(n) ? Number(n.toFixed(digits)).toString().replace('.', ',') : '—'
export const signed = (n: number) => (n >= 0.0005 ? '+' : '') + fmt(n)
export type ProbeResult = ReturnType<typeof probeDecision>
