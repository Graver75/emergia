import { forward, random, type Net } from '../brain/net'
import { pickupInput } from '../engine/cargo'
import type { World } from '../engine/state'
import type { Group, Lesson } from './population'

export const sampleLimit = 512
type Example = Pick<Lesson, 'obs' | 'force' | 'pickups' | 'time' | 'lessonId'>
export function recording() {
  return { ticks: 0, count: 0, seed: 4371, items: [] as Example[] }
}
// Reservoir sampling uses a private stream and never advances the simulation RNG.
export function addExample(set: ReturnType<typeof recording>, x: Example, sequence = false) {
  const sample = { obs: x.obs, force: x.force, time: x.time, ...(x.pickups && { pickups: x.pickups }) }
  if (sequence) {
    set.count++
    if (set.items.length === sampleLimit) set.items.shift()
    set.items.push({ ...sample, lessonId: x.lessonId })
    return
  }
  const i = set.count++ < sampleLimit ? set.items.length : Math.floor(random(set) * set.count)
  if (i < sampleLimit) set.items[i] = sample
}
export function agreement(b: Net, items: Example[]) {
  let drive = 0,
    moves = 0,
    turn = 0,
    turns = 0,
    power = 0,
    drilling = 0,
    contacts = 0,
    matched = 0
  const buttons = b.bin.map(() => ({ hits: 0, pressed: 0, predicted: 0 }))
  const ix = b.cont.indexOf(0),
    iy = b.cont.indexOf(1),
    it = b.cont.indexOf(2),
    ip = b.cont.indexOf(11),
    pickup = b.bin.indexOf(12)
  let last: Example | undefined, state: Float32Array | undefined
  for (const x0 of items) {
    const { obs, force } = x0
    if (!last || last.lessonId !== x0.lessonId || (x0.time ?? 0) - (last.time ?? 0) > 0.51)
      state = undefined
    const f = forward(b, obs, state)
    if (b.s.activations[0] === 'gru') state = f.layers[0].y
    last = x0
    const x = ix < 0 ? 0 : Math.tanh(f.mean[ix]),
      y = iy < 0 ? 0 : Math.tanh(f.mean[iy])
    const n = Math.max(1, Math.hypot(x, y))
    if (Math.hypot(force[0], force[1]) >= 0.1) {
      drive += Math.max(0, 1 - Math.hypot(force[0] - x / n, force[1] - y / n))
      moves++
    }
    if (it >= 0 && Math.abs(force[2]) >= 0.1) {
      turn += Math.max(0, 1 - Math.abs(force[2] - Math.tanh(f.mean[it])))
      turns++
    }
    if (ip >= 0 && force[10] >= 0.5) {
      power += 1 - Math.abs(force[11] - Math.tanh(f.mean[ip])) / 2
      drilling++
    }
    if (pickup >= 0 && x0.pickups)
      for (const contact of x0.pickups) {
        const c = forward(b, pickupInput(b, obs, contact), state)
        if (c.logits[pickup] >= 0 === contact.take) matched++
        contacts++
      }
    b.bin.forEach((slot, i) => {
      if (i === pickup && x0.pickups) return
      const pressed = force[slot] >= 0.5,
        predicted = f.logits[i] >= 0
      if (pressed) buttons[i].pressed++
      if (predicted) buttons[i].predicted++
      if (pressed && predicted) buttons[i].hits++
    })
  }
  const parts: { name: string; value: number; count: number }[] = []
  if (moves) parts.push({ name: 'Движение', value: drive / moves, count: moves })
  if (turns) parts.push({ name: 'Поворот', value: turn / turns, count: turns })
  if (drilling) parts.push({ name: 'Мощность бура', value: power / drilling, count: drilling })
  if (contacts) parts.push({ name: 'Подбор при касании', value: matched / contacts, count: contacts })
  const used = buttons.filter((v) => v.pressed)
  if (used.length)
    parts.push({
      name: 'Кнопки',
      value: used.reduce((a, v) => a + (2 * v.hits) / (v.pressed + v.predicted), 0) / used.length,
      count: used.reduce((a, v) => a + v.pressed, 0),
    })
  return { parts, score: parts.length ? parts.reduce((a, v) => a + v.value, 0) / parts.length : null }
}
type Score = ReturnType<typeof agreement>
function uniform(items: Example[]) {
  const frequency = new Map<string, number>()
  for (const x of items) {
    const key = x.force.map((v) => Math.round(4 * v)).join(',')
    const count = (frequency.get(key) ?? 0) + 1
    if (count >= 0.9 * items.length) return true
    frequency.set(key, count)
  }
  return false
}
// A bounded diagnostic on the same reservoir as agreement. Never changes training weights.
export function directionPairs(b: Net, items: Example[]) {
  if (!b.cont.includes(0) || !b.cont.includes(1)) return
  const actions = items.filter((x) => Math.hypot(x.force[0], x.force[1]) > 0.2)
  let pairs = 0,
    opposite = 0
  for (let i = 1; i < actions.length; i++) {
    const a = actions[i]
    let best = 0.1,
      match: Example | undefined
    for (let j = 0; j < i; j++) {
      const z = actions[j]
      if (a.time != null && z.time != null && Math.abs(a.time - z.time) < 2) continue
      let d = 0
      for (const k of b.s.wires) {
        d = Math.max(d, Math.abs(a.obs[k] - z.obs[k]))
        if (d >= best) break
      }
      if (d < best) {
        best = d
        match = z
      }
    }
    if (!match) continue
    pairs++
    const [x, y] = a.force,
      [u, v] = match.force
    if (x * u + y * v < -0.5 * Math.hypot(x, y) * Math.hypot(u, v)) opposite++
  }
  return { pairs, opposite }
}
export type Report = {
  directions?: { pairs: number; opposite: number }
  uniform: boolean
  lesson: number
  examples: number
  checked: number
  ticks: number | null
  sent: number
  peers: number
  before: Score
  shown?: Score
  after?: Score
  steps: number
  state: 'shown' | 'running' | 'done' | 'stopped'
}
function audience(w: World, g: Group) {
  return {
    sent: g.demo.sent,
    peers: w.tanks.filter((t) => w.groups[t.species] === g && t.id !== w.teacher).length,
  }
}
export function finishReport(w: World, g: Group) {
  const d = g.demo,
    set = d.recording
  if (!set?.count || !d.backup) return
  d.probe = set.items
  d.report = {
    directions: directionPairs(g.b, set.items),
    lesson: d.practice.serial,
    examples: set.count,
    checked: set.items.length,
    uniform: uniform(set.items),
    ticks: set.ticks,
    ...audience(w, g),
    before: agreement(d.backup, set.items),
    shown: agreement(g.b, set.items),
    steps: 0,
    state: d.practice.remaining ? 'running' : 'shown',
  }
  if (!d.practice.remaining) d.probe = undefined
  d.recording = undefined
}
export function manualReport(g: Group) {
  const d = g.demo,
    k = d.practice
  const set = recording()
  for (const x of d.replay)
    if (k.selected < 0 || x.lessonId === k.selected) addExample(set, x, g.b.s.activations[0] === 'gru')
  if (!set.count) return
  d.probe = set.items
  d.report = {
    directions: directionPairs(g.b, set.items),
    lesson: k.selected,
    examples: set.count,
    checked: set.items.length,
    uniform: uniform(set.items),
    ticks: null,
    sent: 0,
    peers: 0,
    before: agreement(g.b, set.items),
    steps: 0,
    state: 'running',
  }
}
export function closeReport(w: World, g: Group, stopped = false) {
  const d = g.demo,
    r = d.report
  if (!r || r.state !== 'running' || !d.probe) return
  r.state = stopped ? 'stopped' : 'done'
  r.after = agreement(g.b, d.probe)
  if (r.steps) Object.assign(r, audience(w, g))
  d.probe = undefined
}
