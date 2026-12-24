import {
  type Net,
  type Params,
  type Step,
  backward,
  backwardContact,
  binaryLogp,
  evaluate,
  forwardInput,
  random,
  sigmoid,
} from '../brain/net'
import { addSelfSymmetry } from './selfSymmetry'

export function selfDefaults() {
  return {
    enabled: false,
    rotate: true,
    mirror: true,
    successes: true,
    mistakes: true,
    rare: true,
    share: true,
  }
}
export type SelfSettings = ReturnType<typeof selfDefaults>
export function selfCounters() {
  return { updates: 0, successes: 0, mistakes: 0, rare: 0, shared: 0, transforms: 0 }
}
type Owner = { selfLearning: SelfSettings; selfStats: ReturnType<typeof selfCounters> }
export function configureSelf(g: Owner, settings: Partial<SelfSettings>, tech?: string[]) {
  const next = { ...g.selfLearning }
  for (const k of Object.keys(selfDefaults()) as (keyof SelfSettings)[]) {
    const value = settings?.[k]
    if ((k === 'rotate' || k === 'mirror') && tech && !tech.includes(k)) next[k] = true
    else if (typeof value === 'boolean') next[k] = value
  }
  g.selfLearning = next
  resetSelf(g)
}

type Event = { reason?: string; amount: number }
type Sample = {
  row: Step
  source: symbol
  advantage: number
  rare: boolean
  uses: number
  at: number
}
// One pool per live species in one world. No policy references, teacher actions,
// network copies or unbounded replay history enter saves, reports or snapshots.
function pool() {
  return {
    steps: new WeakMap<Step, Event>(),
    actors: new WeakMap<Net, symbol>(),
    counts: new Map<string, number>(),
    samples: [] as Sample[],
    seen: 0,
    serial: 0,
  }
}
const pools = new WeakMap<Owner, ReturnType<typeof pool>>()
export function resetSelf(g: Owner) {
  pools.delete(g)
  g.selfStats = selfCounters()
}
export function startSelfStep(g: Owner, row: Step) {
  let memory = pools.get(g)
  if (!memory) pools.set(g, (memory = pool()))
  memory.steps.set(row, { amount: 0 })
}
export function selfEvent(g: Owner, row: Step, reason: string, amount: number) {
  const event = pools.get(g)?.steps.get(row)
  if (event && Math.abs(event.amount) < Math.abs(amount)) {
    event.reason = reason
    event.amount = amount
  }
}

// Replay only the actor term. Discard stale decisions, including decisions
// from peers whose policy has drifted. Never fabricate a value target or
// pretend an old sample came from the current policy.
function reinforce(b: Net, g: Params, sample: Sample, n: number) {
  const { row: s, advantage } = sample
  const recurrent = b.s.activations[0] === 'gru'
  const f = forwardInput(b, s.obs, s.memory ?? (recurrent ? new Float32Array(b.s.hidden[0]) : undefined))
  const pickup = s.pickups ? b.bin.indexOf(12) : -1
  let { logp } = evaluate(b, f, s.pre, s.binary, pickup)
  const touches = s.pickups?.map(({ input, take }) => {
    const pass = forwardInput(b, input, recurrent ? f.layers[0].y : undefined)
    logp += binaryLogp(pass.logits[pickup], take).logp
    return { pass, take }
  })
  const ratio = Math.exp(logp - s.logp)
  if (!(ratio >= 0.5 && ratio <= 2) || (advantage > 0 ? ratio > 1.15 : ratio < 0.85)) return false
  const d = (-75 * 0.25 * advantage * ratio) / n
  const dm = f.mean.map((m, j) => d * (s.pre[j] - m) * Math.exp(-2 * b.p.log_std[j]))
  const db = f.logits.map((x, j) => (j === pickup ? 0 : d * (s.binary[j] - sigmoid(x))))
  let future: Float32Array | undefined
  if (touches)
    for (const { pass, take } of touches)
      future = backwardContact(b, g, pass, pickup, d * (+take - sigmoid(pass.logits[pickup])), future)
  backward(b, g, f, dm, db, 0, future)
  return true
}

// A local outcome is less noisy than the end of a long trip. Keep a share
// of the original advantage for delayed rewards. Do not edit PPO's GAE.
function credit(rows: Step[], gae: Float32Array, events: WeakMap<Step, Event>) {
  let total = 0,
    count = 0
  const returns = Float32Array.from(rows, (s, i) => {
    if (!events.has(s)) return 0
    let reward = 0,
      elapsed = 0
    for (let j = i; j < rows.length && elapsed < 1 - 1e-6; j++) {
      const step = rows[j]
      if (!events.has(step)) break
      reward += step.reward * 0.85 ** (elapsed / 0.1)
      if (step.done) break
      elapsed += Math.max(1 / 60, step.duration ?? 0.1)
    }
    count++
    total += reward
    return reward
  })
  const mean = total / count
  const variance =
    returns.reduce((a, x, i) => a + (events.has(rows[i]) ? (x - mean) ** 2 : 0), 0) / count
  const std = Math.sqrt(variance)
  if (std < 1e-7) return gae
  return returns.map((x, i) => 0.3 * gae[i] + (0.7 * (x - mean)) / (std + 1e-8))
}

export function selfUpdate(g: Owner, b: Net, rows: Step[], gae: Float32Array, seed: number) {
  const k = g.selfLearning
  const m = pools.get(g)
  if (!k.enabled || !m || !rows.some((s) => m.steps.has(s))) return
  if (!(k.rotate || k.mirror || k.successes || k.mistakes || k.rare || k.share)) return
  const hasReward = rows.some((s) => s.reward && m.steps.has(s))
  if (!hasReward && !m.samples.length) return
  const adv = hasReward ? credit(rows, gae, m.steps) : gae
  const stats = g.selfStats
  let actor = m.actors.get(b)
  if (!actor) m.actors.set(b, (actor = Symbol()))
  // Independent of the physics, exploration and PPO shuffle streams.
  const r = { seed: (seed ^ 0x52e170a1) >>> 0 }
  const serial = ++m.serial
  const fresh: Sample[] = []
  const lidar = b.s.wires.flatMap((wire, i) => ((wire >= 97 && wire <= 106) || (wire >= 139 && wire<147) ? [i] : []))
  const blocked = new Set<number>()
  if (k.successes || k.mistakes || k.rare || k.share || lidar.length) {
    for (const s of rows) {
      const event = m.steps.get(s)
      if (!event) continue
      m.seen++
      if (event.reason) m.counts.set(event.reason, (m.counts.get(event.reason) ?? 0) + 1)
    }
    // Near a wall, getting closer to a target may just mean driving straight
    // into the obstacle. Allow time for a detour and only transfer geometry
    // when an actual event backs it up, not just a distance shaping term.
    for (let i = 0; i < rows.length; i++) {
      if (!m.steps.has(rows[i]) || !(Math.abs(adv[i]) >= 0.1)) continue
      const obstacle = lidar.some((j) => rows[i].obs[j] > 0)
      let outcome = 0,
        elapsed = 0,
        rare = false,
        eventConfirmed = false
      for (let j = i; j < rows.length && elapsed < (obstacle ? 3 : 0.5); j++) {
        const s = rows[j],
          event = m.steps.get(s)
        if (!event) break
        outcome += s.reward * (obstacle ? 0.97 : 0.9) ** (elapsed / 0.1)
        if (event.reason && event.amount * adv[i] > 0) {
          eventConfirmed = true
          if (k.rare && m.counts.get(event.reason)! <= m.seen * 0.05) rare = true
        }
        if (s.done) break
        elapsed += Math.max(1 / 60, s.duration ?? 0.1)
      }
      if (obstacle && (!eventConfirmed || outcome * adv[i] <= 0)) blocked.add(i)
      if (!(outcome * adv[i] > 0) || (!rare && !k.share && !(outcome > 0 ? k.successes : k.mistakes)))
        continue
      fresh.push({
        row: rows[i],
        source: actor,
        advantage: Math.max(-2, Math.min(2, adv[i])),
        rare,
        uses: 0,
        at: serial,
      })
    }
  }
  const candidates = m.samples.filter((x) => x.uses < 3 && serial - x.at <= 8).concat(fresh)
  // A bounded, weighted draw without replacement. Give scarce events and
  // other actors a chance even when a dense shaping reward fires every tick.
  const replay = candidates
    .filter((x) =>
      x.source !== actor ? k.share : x.rare || (x.advantage > 0 ? k.successes : k.mistakes),
    )
    .map((x) => ({
      x,
      key:
        (-Math.log(Math.max(1e-9, random(r))) * (1 + x.uses)) /
        ((x.rare ? 4 : 1) * (x.source === actor ? 1 : 2)),
    }))
    .sort((a, b) => a.key - b.key)
  m.samples = candidates.slice(-256)
  let cursor = 0
  return (gradient: Params, batch: number[]) => {
    if (hasReward && (k.rotate || k.mirror)) {
      const eligible = batch.filter(
        (i) => m.steps.has(rows[i]) && Math.abs(adv[i]) >= 0.5 && !blocked.has(i),
      )
      const used = addSelfSymmetry(b, gradient, rows, adv, eligible, r, k.rotate, k.mirror, batch.length)
      stats.transforms += used
      stats.updates += used
    }
    const limit = Math.ceil(batch.length / 4)
    for (let used = 0; cursor < replay.length && used < limit;) {
      const { x } = replay[cursor++]
      if (!reinforce(b, gradient, x, batch.length)) continue
      used++
      x.uses++
      stats.updates++
      if (x.source !== actor) stats.shared++
      if (x.rare) stats.rare++
      if (x.advantage > 0 && k.successes) stats.successes++
      if (x.advantage < 0 && k.mistakes) stats.mistakes++
    }
  }
}
