import { resetMemory, type Params } from '../brain/net'
import { adam } from '../brain/ppo'
import { retirementChecks, tick } from '../engine/loop'
import { rates, spawn, type Tank, type World } from '../engine/state'
import { stream } from '../engine/random'
import { observeTransfers } from '../engine/physics'
import { group, life, type Group, type Sharing } from './population'

export const sharingInterval = 3600
const runs = 3
const duration = 15 * 60
type Offer = { id: number; source: Tank['l']; updates: number; weights: Params }
type Result = { score: number; delivered: number; deaths: number; deliveryIndex?: number }

// Integral of delivered cargo over the trial, normalized to its duration.
// Earlier unloads earn up to 20% extra, regardless of how many trips split the load.
export function deliveryValue(amount: number, elapsed: number, ticks: number) {
  return amount * (1 + 0.2 * (1 - Math.min(1, elapsed / ticks)))
}
type Job = {
  owner: World
  group: Group
  state: Sharing
  offers: Offer[]
  progress: number
  test: Generator<void, boolean>
  valid: () => boolean
}

// Keep pending work out of autosaves. A live policy is marked tested only after
// the whole comparison, so interrupted trials can be retried after a reload.
const retired = new WeakMap<Group, Map<Tank['l'], Tank>>()
const jobs = new WeakMap<Group, Job>()
function onRetire(w: World, t: Tank) {
  const g = w.groups[t.species]
  if (!eligible(w, g) || t.l.updates <= (t.l.tested ?? 0)) return
  const queue = retired.get(g) ?? new Map()
  queue.set(t.l, t)
  if (queue.size > 24) queue.delete(queue.keys().next().value!)
  retired.set(g, queue)
}

export function watchLaboratory(w: World) {
  retirementChecks.set(w, onRetire)
}
export function eligible(w: World, g: Group) {
  return (
    w.mode === 'train' &&
    w.rewardsEnabled &&
    !w.drill?.series &&
    w.teacher === null &&
    !w.piloting &&
    !g.b.s.removed &&
    !g.demo.practice.remaining &&
    !g.demo.pending.length
  )
}

// Copy only the scene, never the training history, optimizer or queued lessons.
// The same initial scene is used for every contender. Keep the CPU budget
// independent of the total population when validating the winner.
function scene(w: World, index: number, team: Tank[], round: number, randomStart: boolean) {
  const enemy = w.tanks.find((t) => t.species !== index)
  const actors = enemy ? [...team, enemy] : team
  const groups: Group[] = []
  const tanks = actors.map((t) => {
    const source = w.groups[t.species]
    const g = (groups[t.species] ??= group(source.b))
    g.overrides = source.overrides
    g.quota = 0
    return {
      ...t,
      l: life(g.b),
      score: 0,
      lesson: undefined,
      trail: undefined,
      decisionInput: undefined,
      samples: undefined,
      action: new Float32Array(t.action.length),
      hp: t.hp > 0 ? t.hp : 100,
    }
  })
  const copy: World = structuredClone({
    ...w,
    groups,
    tanks,
    mode: 'frozen',
    queue: [],
    drill: null,
    shots: [],
    popups: [],
    livingEvents: [],
    teacher: null,
    delivered: 0,
    deliveredSpores: 0,
  })
  if (round) copy.stream = stream((w.seed + w.ticks + Math.imul(round, 7919)) >>> 0)
  // With only one learner, sample additional valid starts from the same map.
  if (randomStart) {
    const original = copy.tanks.shift()!
    for (let i = 0; i < round; i++) {
      if (spawn(copy, index)) {
        const replacement = copy.tanks.pop()!
        original.x = replacement.x
        original.y = replacement.y
        original.angle = replacement.angle
        original.vx = original.vy = 0
      }
    }
    copy.tanks.unshift(original)
  }
  return copy
}
function* measure(scenes: World[], weights: Params, ticks = duration): Generator<void, Result> {
  const result = { score: 0, delivered: 0, deaths: 0, deliveryIndex: 0 }
  for (const scene of scenes) {
    const copy = structuredClone(scene)
    const index = copy.tanks[0].species
    const members = copy.tanks.filter((t) => t.species === index)
    copy.groups[index].b.p = weights
    for (const t of members) {
      t.l.b.p = weights
      resetMemory(t.l.b)
    }
    observeTransfers(copy, (t, kind, n) => {
      if (t.species === index && kind === 'delivered') {
        result.delivered += n
        result.deliveryIndex += deliveryValue(n, copy.ticks - scene.ticks, ticks)
      }
    })
    for (let step = 0; step < ticks; step++) {
      tick(copy)
      if (!copy.tanks.some((t) => t.species === index)) break
      if (step % 6 === 5) yield
    }
    result.score += copy.groups[index].retiredScore
    result.deaths += copy.groups[index].deaths
    for (const t of copy.tanks) if (t.species === index) result.score += t.score
    yield
  }
  return result
}

export function improves(old: Result, next: Result, delivery: boolean, timed = false) {
  if (!Number.isFinite(next.score) || next.deaths > old.deaths) return false
  if (delivery && next.delivered < old.delivered - 1e-6) return false
  if (delivery && timed) {
    const before = old.deliveryIndex ?? old.delivered
    const after = next.deliveryIndex ?? next.delivered
    if (after < before - 1e-6) return false
    if (after > before * 1.01 + 1e-6 && next.score >= old.score - 1e-6) return true
  }
  return next.score > old.score + Math.max(0.001, Math.abs(old.score) * 0.01)
}

function startJob(w: World, index: number, offers: Offer[], starts: Tank[]) {
  const g = w.groups[index],
    state = g.sharing!,
    b = g.b,
    baseline = b.p
  const goal = () => JSON.stringify([w.sheet, g.overrides, b.s.kit, w.home, w.bases, w.marker.targets])
  const settings = goal()
  const protect = g.protectDelivery !== false
  const delivery = protect && !!(w.home || w.bases) && (g.overrides.delivery ?? rates(w).delivery) > 0
  const timed = delivery && g.timedDelivery !== false
  const valid = () =>
    w.groups[index] === g &&
    g.sharing === state &&
    g.b === b &&
    b.p === baseline &&
    protect === (g.protectDelivery !== false) &&
    timed === (delivery && g.timedDelivery !== false) &&
    eligible(w, g)
  function* compare() {
    const scenes = Array.from({ length: runs }, (_, i) =>
      scene(w, index, [starts[i % starts.length]], i, i >= starts.length),
    )
    const team = starts.length > 1 ? scene(w, index, starts.slice(0, 5), runs, false) : undefined
    const original = yield* measure(scenes, baseline)
    let best = original,
      winner: Offer | undefined
    for (const offer of offers) {
      const result = yield* measure(scenes, offer.weights)
      const diff = timed ? result.deliveryIndex! - best.deliveryIndex! : 0
      if (
        improves(original, result, delivery, timed) &&
        (!winner || diff > 1e-6 || (Math.abs(diff) <= 1e-6 && result.score > best.score))
      ) {
        best = result
        winner = offer
      }
      job.progress++
    }
    // A good solo run can be a poor swarm policy when units compete for cargo.
    // Validate the finalist against the original on two longer, paired runs.
    if (winner && team) {
      const second = structuredClone(team)
      second.stream = stream((team.seed + team.ticks + 104729) >>> 0)
      const trials = [team, second]
      const current = yield* measure(trials, baseline, 30 * 60)
      const challenger = yield* measure(trials, winner.weights, 30 * 60)
      if (!improves(current, challenger, delivery, timed)) {
        winner = undefined
        best = original
      }
    }
    if (!valid() || goal() !== settings) return false
    for (const { source, updates } of offers) source.tested = updates
    g.rejected += offers.length - Number(!!winner)
    state.last = {
      tested: offers.length,
      before: original.score,
      after: best.score,
      unit: winner?.id,
      ...(timed && { indexBefore: original.deliveryIndex, indexAfter: best.deliveryIndex }),
    }
    if (winner) {
      // Promote the exact tested weights, never add a cumulative lifetime delta.
      state.previous = baseline
      state.winner = winner.id
      b.p = winner.weights
      resetMemory(b)
      g.teacher = adam(b)
      g.merges++
      g.demo.trained = true
    }
    return true
  }
  const job: Job = { owner: w, group: g, state, offers, progress: 0, test: compare(), valid }
  jobs.set(g, job)
  return job
}

export function sharingProgress(g: Group) {
  const job = jobs.get(g)
  return job && job.valid() ? { done: job.progress, total: job.offers.length } : undefined
}

export function scheduleSharing(w: World, ticks: number) {
  for (const [index, g] of w.groups.entries()) {
    if (g.b.s.removed) continue
    const job = jobs.get(g)
    if (job && (job.owner !== w || !job.valid())) {
      jobs.delete(g)
      if (job.state === g.sharing) job.state.elapsed = sharingInterval
    }
    if (!eligible(w, g)) {
      retired.delete(g)
      continue
    }
    const deaths = retired.get(g)
    const members = w.tanks.filter((t) => t.species === index)
    if (!members.length && !deaths?.size) continue
    const state = (g.sharing ??= { elapsed: 0 })
    state.elapsed = Math.min(sharingInterval, state.elapsed + ticks)
    if (jobs.has(g) || (state.elapsed < sharingInterval && !deaths?.size)) continue
    const offers: Offer[] = []
    const candidates = new Map(deaths)
    if (state.elapsed >= sharingInterval) {
      for (const t of members) candidates.set(t.l, t)
      state.elapsed = 0
    }
    retired.delete(g)
    for (const [source, t] of candidates) {
      if (source.updates <= (source.tested ?? 0)) continue
      offers.push({ source, id: t.id, updates: source.updates, weights: structuredClone(source.b.p) })
    }
    if (offers.length) startJob(w, index, offers, members.length ? members : [...candidates.values()])
  }
}

// Cooperative work in the lab worker, independent of the simulation clock.
let cursor = 0
export function progressSharing(worlds: World[], deadline: number) {
  const queue: Job[] = []
  for (const w of worlds)
    for (const g of w.groups) {
      const job = jobs.get(g)
      if (job && job.owner === w) queue.push(job)
    }
  let changed = false
  while (queue.length && performance.now() < deadline) {
    const i = cursor++ % queue.length
    const job = queue[i]
    const step = job.valid() ? job.test.next() : { done: true, value: false }
    if (step.done) {
      changed ||= !!step.value
      jobs.delete(job.group)
      queue.splice(i, 1)
    }
  }
  return changed
}
