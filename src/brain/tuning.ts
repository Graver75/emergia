import { create, forwardInput, type Spec, type Net } from './net'
import { release, type Session } from '../protocol/session'
import { validateSpecies } from '../beta/policy'
export type Tune = {
  op: 'tuning'
  index: number
  gains: number[]
  thresholds: number[]
  input: number
  signal: number
  copy: boolean
  env: string
  signature: string
}
export function signature(s: Spec) {
  return JSON.stringify([s.wires, s.hidden, s.activations, s.outputs, s.name, s.routes])
}
export function tune(session: Session, m: Tune, access?: string[]) {
  const w = session.runs[session.active],
    g = w.groups[m.index]
  if (!g || g.b.s.removed || w.id !== m.env || signature(g.b.s) !== m.signature)
    throw Error('Вид изменился, откройте настройки заново')
  const spec = {
    ...structuredClone(g.b.s),
    gains: m.gains,
    thresholds: m.thresholds,
    population: 1,
    seeded: 1,
    name: g.b.s.name.slice(0, 16) + ' · опыт',
  }
  if (access) validateSpecies(spec, access)
  const net = create(spec, { seed: 1 }, g.b.p)
  if (m.copy) {
    release(w, net)
    w.groups.at(-1)!.lineage = g.lineage
    w.groups.at(-1)!.overrides = { ...g.overrides }
    return { created: spec.name }
  }
  if (
    !Number.isFinite(m.signal) ||
    Math.abs(m.signal) > 1 ||
    !Number.isInteger(m.input) ||
    m.input < 0 ||
    m.input >= spec.wires.length
  )
    throw Error('Проверьте сигнал')
  const t = w.tanks.find((t) => t.species === m.index)
  const obs = t?.decisionInput ?? t?.last
  const raw = spec.wires.map((i) => obs?.[i] ?? 0)
  raw[m.input] = m.signal
  const answer = (b: Net) => {
    const f = forwardInput(b, raw, t?.l.b.lastMemory)
    return [
      ...Array.from(f.mean, (x) => Math.tanh(x)),
      ...Array.from(f.logits, (x) => 1 / (1 + Math.exp(-x))),
    ]
  }
  return { before: answer(g.b), after: answer(net), live: !!obs }
}
