import type { DecisionFrame } from './decision'
import type { Goal } from './goals'
import type { PairSource, Trial } from './paired'
import { alterInput, maskFor, probeName, type Probe } from './probes'
import { forward, intervention, type Net } from '../brain/net'
import { setPickupRead } from '../engine/cargo'
import type { Point, Tank, World } from '../engine/state'
import { measurements } from '../scenarios/metrics'
import { toModel } from '../scenarios/scene'
// @ts-expect-error The replay generator is shared with the JS network monitor.
import { experiment } from './experiments'

export function clipPair(frame: DecisionFrame, goal: Goal, probe: Probe, source: PairSource): Trial {
  const { net, unit, tick, version, prior } = frame.decisionCopy
  const { clip, start, end } = source
  const actor = clip?.actors?.[clip?.tank]
  if (!actor || unit !== clip.tank || actor.version !== version)
    throw Error('Эпизод другого юнита или версии.')
  if (tick == null || tick < start || tick > end || ![tick, start, end].every(Number.isSafeInteger))
    throw Error('Момент решения не входит в отрезок записи.')
  const record = clip.frames?.find((f: { k: number }) => f.k === tick)
  const row = record?.commands?.find((r: unknown[]) => r[0] === unit)
  const input = row?.[2]
  const compact = input?.length < 87 && input.length === net.s.wires.length
  if (
    !input ||
    net.s.wires.some((index, i) => {
      const value = frame.inputs.find((v) => v.index === index)?.value
      return value == null || !(Math.abs(input[compact ? i : index] - value) <= 1e-5)
    })
  )
    throw Error('Сигналы на снимке не совпадают с решением в эпизоде.')
  const recurrent = net.s.activations[0] === 'gru'
  if (
    recurrent &&
    (!prior ||
      prior.length !== net.s.hidden[0] ||
      row[3]?.length !== prior.length ||
      Array.from(prior).some((value, i) => !(Math.abs(value - row[3][i]) <= 1e-5)))
  )
    throw Error('Память на снимке не совпадает с записью решения.')
  if (!probeName(net, probe)) throw Error('Эта проверка недоступна на записи.')
  if (probe.kind === 'memory' && !recurrent) throw Error('У этой сети нет памяти GRU.')

  // The recorder can return frames preceding the selected decision. Replay
  // those neutrally to reconstruct GRU, contacts and other actors. Only fork
  // and start counting transfers at the tick actually seen in the monitor.
  const scene = { clip, start: tick, end, goal: 'home', only: true }
  const model = toModel(net)
  function run(edited: boolean) {
    let stats: ReturnType<typeof measurements> | undefined
    const observe = {
      before(w: World, t: Tank, k: number) {
        if (k !== tick) return
        if (edited && probe.kind === 'memory') t.l.b.memory?.fill(0)
        if (edited && probe.kind === 'removeMaterial')
          w.loot = w.loot.filter((m) => m.kind !== 'material')
        if (edited && t.l.b.bin.includes(12)) {
          const b = t.l.b,
            mask = intervention(b, maskFor(b, probe))
          setPickupRead(t, (input) => forward(b, alterInput(b, input, probe), b.memory, mask))
        }
        stats = measurements(
          w,
          t,
          goal,
          record.marks?.[actor.owner] ?? undefined,
          (tank) => clip.actors[tank.id]?.owner === actor.owner,
        )
      },
      transfer(t: Tank, k: 'picked' | 'delivered', v: number) {
        stats?.transfer(t, k, v)
      },
      after(_w: World, state: { marker?: Point }) {
        stats?.after(state.marker)
      },
    }
    const transform = edited ? (b: Net, input: Float32Array) => alterInput(b, input, probe) : undefined
    const task = experiment(model, scene, edited ? maskFor(net, probe) : [], { observe, transform })
    let step = task.next()
    while (!step.done) step = task.next()
    if (!step.value?.valid || !stats)
      throw Error(step.value?.reason || 'Не удалось воспроизвести выбранное решение.')
    return stats.finish()
  }
  return { before: run(false), after: run(true) }
}
