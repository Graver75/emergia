import type { recording, Report } from './results'
import {
  type Net,
  type Params,
  type RNG,
  type Step,
  forward,
  sigmoid,
  act,
  resetMemory,
} from '../brain/net'
import { adam, teach, update } from '../brain/ppo'
import { selfCounters, selfDefaults, selfUpdate, startSelfStep } from './selfLearning'
export function life(net: Net) {
  const b = structuredClone(net)
  resetMemory(b)
  return {
    b,
    base: structuredClone(b.p),
    opt: adam(b),
    rows: [] as Step[],
    updates: 0,
    loss: 0,
    tested: 0,
  }
}
export function counters() {
  return {
    born: 0,
    deaths: 0,
    merges: 0,
    rejected: 0,
    seen: 0,
    taken: 0,
    collected: 0,
    own: 0,
    retiredScore: 0,
    retiredAge: 0,
    shots: 0,
    oreHits: 0,
    friendly: 0,
    enemy: 0,
    splits: 0,
    heals: 0,
    lastDeath: '',
  }
}
export type Sharing = {
  elapsed: number
  previous?: Params
  winner?: number
  last?: {
    tested: number
    before: number
    after: number
    unit?: number
    indexBefore?: number
    indexAfter?: number
  }
}
export function group(b: Net) {
  return {
    b,
    lineage: undefined as string | undefined,
    teacher: adam(b),
    overrides: {} as Record<string, number>,
    stats: {} as Record<string, { second: number; sum: number; count: number }[]>,
    demo: demoState(),
    selfLearning: selfDefaults(),
    selfStats: selfCounters(),
    protectDelivery: true,
    timedDelivery: true,
    sharing: undefined as Sharing | undefined,
    history: {} as Record<string, number[]>,
    obs: [] as Float32Array[],
    held: [] as { l: ReturnType<typeof life>; rng: RNG }[],
    quota: b.s.seeded ?? b.s.population,
    cap: b.s.population,
    respawn: 0,
    ...counters(),
  }
}
export type Group = ReturnType<typeof group>
type Life = ReturnType<typeof life>
export function train(l: Life, r: RNG, cut = l.rows.length, g?: Group) {
  if (cut <= 0) return
  const batch = l.rows.splice(0, cut)
  const supplement = g?.selfLearning.enabled
    ? (adv: Float32Array) => selfUpdate(g, l.b, batch, adv, r.seed)
    : undefined
  l.loss = update(l.b, l.opt, batch, l.rows[0]?.value ?? 0, r, undefined, undefined, supplement)
  l.updates++
}
export function kl(a: Net, b: Net, obs: Float32Array[]) {
  let sum = 0
  for (const x of obs) {
    const u = forward(a, x),
      v = forward(b, x)
    u.mean.forEach((m, i) => {
      const s = a.p.log_std[i],
        t = b.p.log_std[i]
      sum += t - s + (Math.exp(2 * s) + (m - v.mean[i]) ** 2) / (2 * Math.exp(2 * t)) - 0.5
    })
    u.logits.forEach((m, i) => {
      const p = sigmoid(m),
        q = sigmoid(v.logits[i])
      sum += p * Math.log((p + 1e-8) / (q + 1e-8)) + (1 - p) * Math.log((1 - p + 1e-8) / (1 - q + 1e-8))
    })
  }
  return sum / Math.max(1, obs.length)
}
export function finish(
  g: Group,
  l: Life,
  origin: string,
  score: number,
  last: boolean,
  r: RNG,
  propose?: () => void,
  rewardsEnabled = true,
) {
  if (l.rows.length) {
    l.rows.at(-1)!.done = true
    if (last) g.held.push({ l, rng: r })
    else train(l, r, l.rows.length, rewardsEnabled ? g : undefined)
  }
  // Interactive laboratories evaluate complete policies off the physics path.
  // Standalone simulations without a scheduler retain their synchronous learner.
  if (propose) return propose()
  const h = (g.history[origin] ??= []),
    sorted = h.slice().sort((a, b) => a - b),
    mid = h.length >> 1
  const before = g.merges
  if (l.updates && (h.length < 8 || score > (sorted[mid] + sorted[(h.length - 1) >> 1]) / 2)) {
    const c = structuredClone(g.b)
    for (let alpha = 0.1; alpha >= 0.001; alpha *= 0.5) {
      for (const [k, v] of Object.entries(c.p))
        for (let i = 0; i < v.length; i++) v[i] = g.b.p[k][i] + alpha * (l.b.p[k][i] - l.base[k][i])
      if (kl(g.b, c, g.obs) <= 0.01) {
        g.b.p = c.p
        g.merges++
        break
      }
    }
  }
  if (before === g.merges) g.rejected++
  h.push(score)
  if (h.length > 32) h.shift()
}
export type PickupLabel = { material: number; spores: number; spore: boolean; take: boolean }
export type Lesson = {
  obs: Float32Array
  // Initial GRU state for a bounded scenario sequence starting mid-episode.
  prior?: Float32Array
  force: number[]
  // Contact decisions branch off a policy step. They never add a time step.
  pickups?: PickupLabel[]
  reward: number
  time?: number
  weight?: number
  lessonId?: number
}
export function demoState() {
  return {
    practice: practiceState(),
    options: undefined as import('./method').Options | undefined,
    method: undefined as import('./method').Method | undefined,
    guard: undefined as Net | undefined,
    trained: false,
    audit: undefined as string | undefined,
    training: undefined as { risk: boolean; summary: string } | undefined,
    anchors: undefined as Lesson[] | undefined,
    recording: undefined as ReturnType<typeof recording> | undefined,
    probe: undefined as Pick<Lesson, 'obs' | 'force' | 'pickups'>[] | undefined,
    report: undefined as Report | undefined,
    pending: [] as Lesson[],
    replay: [] as Lesson[],
    version: 0,
    sent: 0,
    count: 0,
    at: 0,
    backup: null as Net | null,
  }
}
export function lesson(g: Group, x?: Lesson) {
  if (x) teach(g.b, g.teacher, x.obs, x.force, x.reward)
}
export function decide(g: Group, l: Life, obs: Float32Array, r: RNG, time: number) {
  const result = act(l.b, obs, r, time)
  if (g.selfLearning.enabled) startSelfStep(g, result.step)
  l.rows.push(result.step)
  return result.action
}

export function practiceState() {
  return {
    augment: true,
    mirror: true,
    auto: true,
    success: false,
    limit: 4096,
    serial: 0,
    selected: -1,
    remaining: 0,
    steps: 0,
    seed: 9173,
    samples: {} as Record<number, number>,
  }
}
