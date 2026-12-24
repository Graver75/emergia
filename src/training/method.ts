import { catalogBase, deterministic, resetMemory, type Net } from '../brain/net'
import type { Group, Lesson } from './population'
export const methods = {
  correct: { name: 'Точечная коррекция', steps: 64, rate: 0.0003, keep: 75, cap: 0.12 },
  extend: { name: 'Дообучение', steps: 320, rate: 0.001, keep: 50, cap: 0.65 },
  retrain: { name: 'Переобучение', steps: 2400, rate: 0.003, keep: 10, cap: Infinity },
}
export type Options = {
  mode?: keyof typeof methods | 'auto'
  rate?: number
  keep?: number
  frozen?: number[]
  lessons?: number[]
  steps?: number
  mirror?: boolean
  rotate?: boolean
}
export function replayBudget(mode: keyof typeof methods, o: Options, tech: string[]) {
  const explicit = tech.includes('repeat') && Number.isFinite(o.steps)
  return {
    steps: explicit ? Math.round(Math.max(1, Math.min(5000, o.steps!))) : methods[mode].steps,
    adaptive: mode === 'correct' && (!o.mode || o.mode === 'auto') && !explicit,
  }
}
export function plan(o: Options, tech: string[], trained = true) {
  const m = o.mode
  const mode =
    m && Object.hasOwn(methods, m) && tech.includes(m)
      ? (m as keyof typeof methods)
      : trained
        ? 'correct'
        : 'retrain'
  const defaults = methods[mode],
    has = (id: string) => tech.includes(id)
  const amount = (x: number | undefined, f: number, min: number, max: number) =>
    Number.isFinite(x) ? Math.max(min, Math.min(max, x!)) : f
  return {
    mode,
    rate: has('plastic') ? amount(o.rate, defaults.rate, 0.00005, 0.005) : defaults.rate,
    ...replayBudget(mode, o, tech),
    keep:
      !has('retain') || (!trained && m !== 'retrain')
        ? 0
        : has('stability')
          ? amount(o.keep, defaults.keep, 0, 90)
          : defaults.keep,
    frozen: has('freeze') && Array.isArray(o.frozen) ? o.frozen.filter(Number.isInteger) : [],
    lessons: has('consolidate') && Array.isArray(o.lessons) ? o.lessons.filter(Number.isInteger) : [],
    mirror: has('mirror') && typeof o.mirror === 'boolean' ? o.mirror : mode !== 'correct',
    rotate: has('rotate') && typeof o.rotate === 'boolean' ? o.rotate : mode !== 'correct',
  }
}
export type Method = ReturnType<typeof plan>
// Scale only the replay budget. A long demonstration must not silently switch
// an existing network to unrestricted retraining or change its learning rate.
export function replaySteps(method: Method, examples: number) {
  if (!method.adaptive) return method.steps
  const max = methods.retrain.steps
  return Math.max(methods.correct.steps, Math.min(max, Math.round((examples * max) / 1000)))
}

export function selectedExamples(practice: Group['demo']['practice']) {
  return practice.selected < 0
    ? Object.values(practice.samples).reduce((sum, count) => sum + count, 0)
    : (practice.samples[practice.selected] ?? 0)
}
export function frozen(key: string, m?: Method) {
  if (!key.startsWith('hidden.') || !m?.frozen.length) return false
  const i = Number(key.split('.')[1])
  return m.frozen.includes(Number.isInteger(i) ? i : 0)
}
// Reproduce the original policy on held-out bearings, loads and sensor histories.
export function references(net: Net, history: Lesson[]) {
  const b = structuredClone(net),
    out: Lesson[] = []
  function sample(obs: Float32Array) {
    const i = out.length
    if (i % 8 === 0) resetMemory(b)
    out.push({
      obs,
      force: Array.from(deterministic(b, obs)),
      reward: 0,
      time: i / 10,
      lessonId: -1 - Math.floor(i / 8),
    })
  }
  for (let i = 0; i < 32; i++)
    for (let j = 0; j < 8; j++) {
      const o = new Float32Array(catalogBase.wires.length),
        angle = ((i % 8) * Math.PI) / 4 + j * 0.015
      o[54] = 1
      o[55] = [0, 1, 0.08, 0.5][i >> 3]
      o[107] = o[55]
      o[147] = Number(o[55] >= 1)
      o[57] = -1
      o[93] = 1
      o[94] = 0.1
      o[95] = Math.cos(angle)
      o[96] = Math.sin(angle)
      if (j % 4 >= 2) {
        o[125] = 1
        o[126] = j % 4 === 2 ? 0.1 : 0.35
        o[127] = -o[96]
        o[128] = o[95]
        o[129] = 0.5 * o[95]
        o[130] = 0.5 * o[96]
      }
      if (j >= 4) {
        o[63] = 1
        o[66] = 0.6
        o[67] = Math.sin(angle)
        o[68] = Math.cos(angle)
      }
      if (j >= 6) {
        o[87] = 1
        o[88] = 0.4
        o[89] = -o[95]
        o[90] = -o[96]
      }
      sample(o)
    }
  for (const x of history.slice(-256)) sample(x.obs)
  return out
}
export function begin(g: Group, o: Options, tech: string[], trained: boolean, base = g.b) {
  const d = g.demo
  d.method = plan(o, tech, trained)
  d.guard = structuredClone(base)
  d.anchors = d.method.keep ? references(base, d.replay) : []
  d.practice.augment = d.method.rotate
  d.practice.mirror = d.method.mirror
}
export function mix(g: Group, batch: Lesson[]) {
  const { method, anchors } = g.demo
  if (!method?.keep || !anchors?.length) return batch
  const n = Math.round((batch.length * method.keep) / 100)
  const start = (g.teacher.t * 8) % anchors.length
  return [
    ...batch.slice(0, batch.length - n),
    ...Array.from({ length: n }, (_, i) => anchors[(start + i) % anchors.length]),
  ]
}
export function bound(g: Group) {
  const { guard, method } = g.demo
  if (!guard || !method || method.mode === 'retrain') return
  let sum = 0
  const params = g.b.p,
    keys = Object.keys(params).filter((k) => /^(hidden|policy)/.test(k) && !frozen(k, method))
  for (const k of keys)
    for (let i = 0; i < params[k].length; i++) sum += (params[k][i] - guard.p[k][i]) ** 2
  const factor = methods[method.mode].cap / Math.sqrt(sum)
  if (factor < 1)
    for (const k of keys)
      for (let i = 0; i < params[k].length; i++)
        params[k][i] = guard.p[k][i] + factor * (params[k][i] - guard.p[k][i])
}
export function diagnose(b: Net, items: Lesson[]) {
  const warnings: string[] = [],
    w = b.s.wires
  if (!w.some((i) => i === 58 || i === 59 || i >= 97 || (i >= 42 && i < 54)))
    warnings.push(
      'Сеть не видит скорость и контакт. Затор может выглядеть как свободный путь. Проверь «Ориентацию» и «Лидар».',
    )
  if (!w.includes(55) && !w.includes(147)) warnings.push('Сеть не знает, заполнен ли мешок.')
  if (!w.includes(95) || !w.includes(96)) warnings.push('Нет полного направления к точке.')
  else if (!w.includes(94)) warnings.push('Сеть знает направление, но не расстояние до точки.')
  const rows = items.slice(-128)
  for (let i = 0; i < rows.length; i++)
    for (let j = 0; j < i; j++) {
      const a = rows[i],
        c = rows[j]
      if (
        Math.hypot(a.force[0] - c.force[0], a.force[1] - c.force[1]) > 1.3 &&
        w.every((k) => Math.abs(a.obs[k] - c.obs[k]) < 0.05)
      )
        return [...warnings, 'Почти одинаковым сигналам соответствуют противоположные команды.']
    }
  return warnings
}
