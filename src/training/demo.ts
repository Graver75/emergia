import { addExample, finishReport, closeReport } from './results'
import { geometry } from '../engine/geometry'
import { pickupInput } from '../engine/cargo'
import { type World, type Tank, angle, turn, clamp } from '../engine/state'
import { type Group, type Lesson, kl } from './population'
import {
  actionWidth,
  isContinuous,
  random,
  forward,
  backward,
  backwardContact,
  zeros,
  sigmoid,
  type Net,
  type Params,
} from '../brain/net'
import { mix, bound, frozen, replaySteps } from './method'
import { apply } from '../brain/ppo'
import { symmetry, worldPairs, coneAngles, ringPairs } from './symmetry'

export function playerAction(w: World, t: Tank, remaining = 6) {
  const { delta } = geometry(w.side)
  const c = { ...w.control, ...w.pressed }
  const x = t.l.b.cont.includes(0) ? c.fx : 0,
    y = t.l.b.cont.includes(1) ? c.fy : 0
  const n = Math.max(1, Math.hypot(x, y))
  const a = [
    x / n,
    y / n,
    c.aim
      ? clamp(
          angle(Math.atan2(delta(c.aim.y - t.y), delta(c.aim.x - t.x)) - t.angle) / (turn * remaining),
        )
      : 0,
    +!!c.fire,
    +!!c.divide,
    +!!c.bolt,
    ...(actionWidth(t.l.b) > 6 ? [+!!c.mount1, +!!c.mount2, +!!c.mount3, +!!c.mount4] : []),
    ...(actionWidth(t.l.b) > 10 ? [+!!c.drill, clamp(c.drillPower ?? 1), +!!c.pickup, +!!c.heal] : []),
    ...(actionWidth(t.l.b) > 14 ? [+!!c.boost] : []),
  ]
  const b = t.l.b
  return a.map((v, i) => (b.cont.includes(i) || b.bin.includes(i) ? v : 0))
}
// A policy period may contain many physical frames. Store a single movement
// target, plus the actual pickup choices recorded separately by accepts().
export function updateHeld(
  t: Tank,
  current: number[],
  lesson: Lesson | undefined,
  n: number,
  start = 0,
) {
  for (let i = start; i < current.length; i++) {
    if (i >= 3 && i < 10) continue
    t.action[i] = current[i]
    if (!lesson) continue
    if (isContinuous(i)) lesson.force[i] += (current[i] - lesson.force[i]) / n
    else if (i !== 12 || !lesson.pickups?.length) lesson.force[i] = Math.max(current[i], lesson.force[i])
  }
}
export function complete(w: World, t: Tank) {
  if (!t.lesson) return
  const d = w.groups[t.species].demo
  t.lesson.lessonId = d.practice.serial
  if (d.recording) addExample(d.recording, t.lesson, t.l.b.s.activations[0] === 'gru')
  d.pending.push(t.lesson)
  d.count++
  delete t.lesson
}

function imitate(g: Group, batch: Lesson[], replay = false) {
  const method = g.demo.method
  batch = mix(g, batch)
  const b = g.b,
    grad = zeros(b.p)
  const counts = b.bin.map((i) => batch.reduce((n, x) => n + Number(x.force[i] > 0), 0))
  const pickup = b.bin.indexOf(12)
  const contacts = pickup < 0 ? 0 : batch.reduce((n, x) => n + (x.pickups?.length ?? 0), 0)
  if (!b.cont.includes(2)) batch = batch.map(alignNorth)
  const recurrent = b.s.activations[0] === 'gru'
  const trace: (() => void)[] = []
  let state: Float32Array | undefined, future: Float32Array | undefined
  for (const [i, x] of batch.entries()) {
    const prev = batch[i - 1]
    const boundary =
      recurrent &&
      (i % 8 === 0 ||
        x.lessonId !== prev.lessonId ||
        x.time == null ||
        prev.time == null ||
        x.time <= prev.time ||
        x.time - prev.time > 0.51)
    if (boundary) state = x.prior?.slice() ?? new Float32Array(b.s.hidden[0])
    const f = forward(b, x.obs, state),
      scale = (x.weight ?? 1) / batch.length
    const dm = f.mean.map((m, i) => {
      const y = Math.tanh(m)
      return (scale * 2 * (y - x.force[b.cont[i]]) * (1 - y * y)) / b.cont.length
    })
    const db = f.logits.map((m, i) => {
      if (i === pickup && x.pickups) return 0
      const y = x.force[b.bin[i]],
        pos = counts[i]
      const balance = y ? Math.min(16, (batch.length - pos) / Math.max(1, pos)) : 1
      return (scale * (sigmoid(m) - y) * Math.max(1, balance)) / b.bin.length
    })
    // At a touch the engine reads just the pickup head, using the memory
    // *after* the normal decision. Its gradient branches back to that state
    // without advancing the sequence or adding targets for other outputs.
    const back = () => {
      if (contacts && x.pickups)
        for (const contact of x.pickups) {
          const c = forward(b, pickupInput(b, x.obs, contact), recurrent ? f.layers[0].y : undefined)
          const gradient =
            ((x.weight ?? 1) * (sigmoid(c.logits[pickup]) - +contact.take)) / (contacts * b.bin.length)
          future = backwardContact(b, grad, c, pickup, gradient, future)
        }
      future = backward(b, grad, f, dm, db, 0, future)
      if (boundary) future = undefined
    }
    if (recurrent) {
      state = f.layers[0].y
      trace.push(back)
    } else back()
  }
  for (const back of trace.reverse()) back()
  if (method && (method.mode !== 'retrain' || method.frozen.length || method.rate !== 0.003)) {
    apply(b, grad, g.teacher, true, replay ? method.rate : Math.min(0.001, method.rate), (k) =>
      frozen(k, method),
    )
    bound(g)
    return
  }
  if (!replay) return apply(b, grad, g.teacher, true)
  // Precondition the first layer for low-amplitude signals. Keep the original inference format.
  const key = 'hidden.0.weight'
  const weights = b.p[key],
    previous = weights.slice()
  const gains = b.s.wires.map((index) => {
    let peak = 0
    for (const x of batch) peak = Math.max(peak, Math.abs(x.obs[index]))
    return peak ? Math.min(16, 1 / peak) : 1
  })
  apply(b, grad, g.teacher, true, 0.003)
  for (let i = 0; i < weights.length; i++)
    weights[i] = previous[i] + (weights[i] - previous[i]) * gains[i % gains.length]
}

function moveWeights(b: Net, diff: Params, obs: Float32Array[], base?: Params) {
  const next = { ...b, p: zeros(b.p) }
  for (let factor = 1; factor >= 1 / 1024; factor *= 0.5) {
    for (const [k, v] of Object.entries(b.p))
      for (let j = 0; j < v.length; j++) next.p[k][j] = v[j] + factor * diff[k][j]
    const change = kl(b, next, obs)
    if (!(change <= 0.01)) continue
    if (base)
      for (const [k, v] of Object.entries(b.p))
        for (let j = 0; j < v.length; j++) base[k][j] += next.p[k][j] - v[j]
    b.p = next.p
    return change
  }
  return Infinity
}
export const timings = new WeakMap<Group, { learn: number; sync: number }>()
export function finishShowing(w: World, t: Tank) {
  complete(w, t)
  processLessons(w, t, true)
  const d = w.groups[t.species].demo
  // Only a recorded demonstration may start a new round of replay.
  const examples = d.practice.samples[d.practice.serial]
  if (d.practice.auto && examples) {
    // Only the current live recording determines the automatic budget. Old
    // lessons must not turn a short correction into a full replay.
    if (d.method && d.recording) d.method.steps = replaySteps(d.method, examples)
    d.practice.remaining = d.method?.steps ?? 2400
  }
  finishReport(w, w.groups[t.species])
}
export function processLessons(w: World, source: Tank | Group, finish = false) {
  const g = 'species' in source ? w.groups[source.species] : source
  const d = g.demo
  if (!d.pending.length || (!finish && w.time - d.at + 1e-8 < w.lessonSettings.interval)) return
  const fresh: Lesson[] = []
  while (d.pending.length) {
    const x = d.pending[0]
    if (!finish && w.time - (x.time ?? 0) < 3 - 1e-8) break
    if (w.shots.some((s) => !s.ended && s.demo === x)) break
    let result = 0
    for (const y of d.pending) {
      const delay = (y.time ?? 0) - (x.time ?? 0)
      if (delay >= 3) break
      result += y.reward * Math.exp(-delay / 2)
    }
    x.weight = Math.max(0.1, 1 + Math.tanh(result))
    fresh.push(d.pending.shift()!)
  }
  if (!fresh.length) return
  d.at = w.time
  remember(g, fresh)
  const started = performance.now()
  const original = structuredClone(g.b)
  // Each step sees new examples and a deterministic sample of older decisions.
  const iterations = Math.min(10, Math.max(3, Math.ceil(fresh.length / 16)))
  for (let i = 0; i < iterations; i++) {
    const batch = Array.from({ length: 32 }, (_, j) =>
      j < 16
        ? fresh[(i * 16 + j) % fresh.length]
        : d.replay[((d.version * 137 + i * 37 + j * 101) >>> 0) % d.replay.length],
    )
    imitate(g, batch)
  }
  distribute(w, g, original, fresh, started)
}
function distribute(w: World, g: Group, original: Net, fresh: Lesson[], started: number) {
  const d = g.demo
  const learned = performance.now()
  const diff = zeros(g.b.p)
  for (const [k, v] of Object.entries(g.b.p))
    for (let j = 0; j < v.length; j++) diff[k][j] = v[j] - original.p[k][j]
  g.b = original
  const probe = [...fresh.slice(-8).map((x) => x.obs), ...g.obs.slice(-8)]
  if (!Number.isFinite(moveWeights(g.b, diff, probe))) return
  d.trained = true
  d.version++
  d.sent = 0
  const sync = (l: Tank['l']) => {
    const change = moveWeights(l.b, diff, probe, l.base)
    if (!Number.isFinite(change)) return false
    // PPO retains its original action log probabilities for small policy changes.
    if (change > 0.005) l.rows = []
    return true
  }
  for (const t of w.tanks)
    if (w.groups[t.species] === g && sync(t.l)) {
      if (!t.l.rows.length) w.queue = w.queue.filter((id) => id !== t.id)
      if (t.id !== w.teacher) d.sent++
    }
  for (const h of g.held) sync(h.l)
  timings.set(g, { learn: learned - started, sync: performance.now() - learned })
}

export function remember(g: Group, items: Lesson[]) {
  const d = g.demo,
    k = d.practice
  for (const x of items) {
    const id = x.lessonId ?? 0
    k.samples[id] = (k.samples[id] ?? 0) + 1
    d.replay.push(x)
  }
  if (d.replay.length > k.limit) {
    for (const x of d.replay.splice(0, d.replay.length - k.limit)) {
      const id = x.lessonId ?? 0
      if (!--k.samples[id]) {
        delete k.samples[id]
        if (k.selected === id) {
          k.selected = -1
          k.remaining = 0
        }
      }
    }
  }
}

// Local angles and lateral offsets only change under reflection. World vectors rotate as pairs.
export function transform(x: Lesson, angle: number, mirror: boolean): Lesson {
  const obs = x.obs.slice(),
    force = x.force.slice(),
    c = Math.cos(angle),
    s = Math.sin(angle)
  function pair(a: Float32Array | number[], i: number) {
    if (i + 1 >= a.length) return
    const u = a[i],
      v = mirror ? -a[i + 1] : a[i + 1]
    a[i] = c * u - s * v
    a[i + 1] = s * u + c * v
  }
  for (const i of worldPairs) pair(obs, i)
  pair(force, 0)
  if (mirror) {
    if (obs.length >= 106)
      for (const i of [1, 2, 3]) {
        const a = 97 + i,
          b = 105 - i
        ;[obs[a], obs[b]] = [obs[b], obs[a]]
      }
    for (const i of coneAngles) obs[i] *= -1
    for (const i of ringPairs) obs[i] *= -1
    force[2] *= -1
  }
  return { ...x, obs, force }
}
// Old recordings include the original heading even when the network did not read it.
// Rotate the world and action together, leaving body-relative observations intact.
export function alignNorth(x: Lesson): Lesson {
  const u = x.obs[56],
    v = x.obs[57]
  if ((!u && !v) || (Math.abs(u) < 1e-6 && v === -1)) return x
  const aligned = transform(x, -Math.PI / 2 - Math.atan2(v, u), false)
  aligned.obs[56] = 0
  aligned.obs[57] = -1
  return aligned
}

// For fixed hulls rotate the scene around the tank. Ring pairs are (right, forward).
export function transformFixed(x: Lesson, rotation: number, mirror: boolean): Lesson {
  const result = transform(alignNorth(x), rotation + (mirror ? Math.PI : 0), mirror)
  const o = result.obs
  o[56] = 0
  o[57] = -1
  const c = Math.cos(rotation),
    s = Math.sin(rotation)
  for (const i of ringPairs) {
    const right = o[i],
      forward = o[i + 1]
    o[i] = c * right + s * forward
    o[i + 1] = c * forward - s * right
  }
  if (o.length >= 105 && rotation) {
    const quarters = Math.round(rotation / (Math.PI / 2))
    if (Math.abs(rotation - (quarters * Math.PI) / 2) < 1e-8) {
      const rays = o.slice(97, 105)
      for (let i = 0; i < 8; i++) o[97 + ((i + 2 * quarters) & 7)] = rays[i]
    }
  }
  return result
}
export function review(w: World, g: Group, batches = 2) {
  const d = g.demo,
    k = d.practice
  if (!d.replay.length) {
    k.remaining = 0
    return
  }
  if (!k.remaining) return
  const chosen = d.method?.lessons
  const pool = chosen?.length
    ? d.replay.filter((x) => chosen.includes(x.lessonId ?? 0) || x.lessonId === k.serial)
    : k.selected < 0
      ? d.replay
      : d.replay.filter((x) => (x.lessonId ?? 0) === k.selected)
  if (!pool.length) {
    k.remaining = 0
    return
  }
  const { fixed, rotation, mirrorBlock } = symmetry(g.b.s)
  const rotate = k.augment && rotation !== 'none'
  const reflect = k.mirror && !mirrorBlock
  const nextAngle = () => {
    if (!rotate) return 0
    const r = random(k)
    if (rotation === 'quarter') return (Math.floor(r * 4) * Math.PI) / 2
    if (rotation === 'half') return r < 0.5 ? 0 : Math.PI
    return r * Math.PI * 2
  }
  const started = performance.now(),
    original = structuredClone(g.b)
  let batch: Lesson[] = []
  for (let i = 0; i < batches && k.remaining > 0; i++) {
    if (g.b.s.activations[0] === 'gru') {
      batch = []
      for (let j = 0; j < 4; j++) {
        const start = Math.floor(random(k) * Math.max(1, pool.length - 7))
        const angle = nextAngle(),
          mirror = reflect && random(k) < 0.5
        for (const x of pool.slice(start, start + 8))
          batch.push((fixed ? transformFixed : transform)(x, angle, mirror))
      }
    } else
      batch = Array.from({ length: 32 }, () => {
        const x = pool[Math.floor(random(k) * pool.length)]
        if (!rotate && !reflect) return x
        const augment = fixed ? transformFixed : transform
        return augment(x, nextAngle(), reflect && random(k) < 0.5)
      })
    imitate(g, batch, true)
    k.remaining--
    k.steps++
    if (d.report?.state === 'running') d.report.steps++
  }
  distribute(w, g, original, batch, started)
  if (!k.remaining) closeReport(w, g)
}
export function collectSuccess(w: World, t: Tank) {
  const g = w.groups[t.species]
  if (!g.demo.practice.success || !t.trail?.length || w.teacher === t.id) return
  // A successful delivery is evidence, not a prescribed action. Keep the last three seconds only.
  remember(
    g,
    t.trail.filter((x) => (x.time ?? 0) >= w.time - 3),
  )
  t.trail = []
  // Background practice must not extend or restart a running lesson.
  const k = g.demo.practice
  if (k.auto && k.selected <= 0 && !k.remaining) k.remaining = 64
}
