import type { DecisionFrame } from './decision'
import type { Goal, Metrics } from './goals'
export { outcome } from './goals'
import { alterInput, maskFor, type Probe } from './probes'
import { create, deterministic, forward, intervention } from '../brain/net'
import { appliedAction, mote } from '../engine/physics'
import { setPickupRead } from '../engine/cargo'
import { spawn, world, type World } from '../engine/state'
import { wallScene } from '../engine/wallScene'
import { running } from '../scenarios/trials'

export type PairSource = { clip: any; start: number; end: number }
export type Plan = {
  frame: DecisionFrame
  goal: Goal
  probe: Probe
  seconds: number
  count: number
  world?: World
  source?: PairSource
}
type Reading = Metrics & { idle?: number }
export type Trial = { before: Reading; after: Reading }
export type PairRow = { index: number; pair?: Trial; error?: string }
export function standardStart({ frame, goal }: Plan, index: number) {
  const net = frame.decisionCopy.net
  const seed = 420 + index
  const b = create({ ...structuredClone(net.s), population: 1, seeded: 1 }, { seed }, net.p)
  const detour = goal.rules.some((r) => r.kind === 'detour')
  const w = detour
    ? wallScene(b, seed, ((index % 7) - 3) * 20)
    : world(seed, 'check', 'Стандартный старт', [b])
  w.home = detour ? { x: w.marker.x, y: w.marker.y } : { x: 800, y: 800 }
  w.worldId = frame.decisionCopy.telemetry?.worldId ?? 'cradle'
  const angle = seed * 2.399963,
    range = 180 + 13 * (index % 5)
  const point = (r: number, a = angle) => ({ x: 800 + r * Math.cos(a), y: 800 + r * Math.sin(a) })
  if (!detour) spawn(w, 0, point(range))
  const t = w.tanks[0]
  const threshold = goal.rules.find((r) => r.kind === 'return')?.target
  t.material =
    threshold != null
      ? Math.min(12, Math.max(0, threshold + [0, -1, 1][index % 3]))
      : (frame.decisionCopy.telemetry?.current?.material ?? 0)
  if (!detour && goal.rules.some((r) => r.kind === 'marker'))
    Object.assign(w.marker, point(-60), { active: true })
  const near = detour ? { x: t.x + 48, y: t.y } : point(range + 48, angle + ((index % 3) - 1) * 0.07)
  if (goal.rules.some((r) => r.kind === 'drill')) {
    w.ores.push({ id: w.obj++, chunks: [near] })
  } else mote(w, near, true)
  if (index % 2) mote(w, point(range + 70, angle + 0.18), true)
  return w
}
function simulate(plan: Plan, initial: World, edit?: Probe) {
  const w = structuredClone(initial)
  w.mode = 'frozen'
  w.teacher = null
  w.drill = null
  if (!plan.world) for (const f of w.sheet.factors) f.on = false
  const { frame, goal, seconds } = plan
  const { tick, unit, net } = frame.decisionCopy
  const id = plan.world ? unit : w.tanks[0]?.id
  if (id == null || (plan.world && tick !== w.ticks))
    throw Error('Не удалось восстановить такт решения.')
  const test = running(w, id, goal, seconds)
  const b = test.t.l.b
  if (plan.world) {
    for (const [key, weights] of Object.entries(net.p))
      if (b.p[key]?.length !== weights.length || weights.some((x, i) => x !== b.p[key][i]))
        throw Error('Веса юнита уже изменились.')
  }
  if (edit?.kind === 'removeMaterial') w.loot = w.loot.filter((p) => p.kind !== 'material')
  if (edit?.kind === 'memory') b.memory?.fill(0)
  const mask = edit && intervention(b, maskFor(b, edit))
  if (edit) setPickupRead(test.t, (input) => forward(b, alterInput(b, input, edit), b.memory, mask))
  let checked = false
  while (
    test.step(undefined, (actor, obs) => {
      if (actor.id !== id) return
      if (!checked && plan.world && !edit) {
        if (frame.inputs.some((x) => Math.abs(x.value - obs[x.index]) > 1e-5))
          throw Error('Входы на первом шаге расходятся с записью.')
        if (
          frame.decisionCopy.prior &&
          Array.from(frame.decisionCopy.prior).some((x, i) => x !== (b.memory?.[i] ?? 0))
        )
          throw Error('Память на старте отличается.')
      }
      const action = deterministic(b, edit ? alterInput(b, obs, edit) : obs, mask)
      const trace = frame.decisionCopy.telemetry
      if (!checked && plan.world && !edit && trace?.mode === 'frozen' && trace.current?.action.length) {
        const applied = appliedAction(b, action)
        if (trace.current.action.some((v, i) => Math.abs(v - (applied[i] ?? 0)) > 1e-5))
          throw Error('Команды на первом шаге расходятся с записью.')
      }
      checked = true
      return action
    })
  ) {
    /* fixed physics steps */
  }
  if (!checked) throw Error('За отведённое время юнит не принял решение.')
  return test.result
}
export function runPair(plan: Plan, index: number): Trial {
  const w = plan.world ?? standardStart(plan, index)
  const before = simulate(plan, w)
  const neutral = simulate(plan, w)
  if (JSON.stringify(before) !== JSON.stringify(neutral)) throw Error('Контрольный повтор не совпал.')
  return { before, after: simulate(plan, w, plan.probe) }
}
