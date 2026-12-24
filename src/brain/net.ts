import { validateCuts, linkPlan, type Cut } from './links'
import { layout, validateRoutes, type Route } from './routes'
import { switches, compatible, validateKit, type Kit } from '../engine/design'
import { signals } from './signals'
import defaults from '../protocol/defaults.json'
export type Spec = {
  kit?: Kit
  routes?: Route[]
  cuts?: Cut[]
  gains?: number[]
  thresholds?: number[]
  name: string
  color: number[]
  inputs: string[]
  hidden: number[]
  activations: string[]
  outputs: string[]
  wires: number[]
  population: number
  seeded?: number | null
  removed?: boolean
}
export type Params = Record<string, Float32Array>
export type RNG = { seed: number }
export function random(r: RNG) {
  let t = (r.seed = (r.seed + 0x6d2b79f5) | 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
export function normal(r: RNG) {
  return Math.sqrt(-2 * Math.log(1 - random(r))) * Math.cos(2 * Math.PI * random(r))
}
const wireGroups = [
  ...defaults.snapshot.catalog.inputs,
  { key: 'lidar', label: 'Лидар', count: 10, start: 97 },
  { key: 'field', label: 'Среда и системы', count: 18, start: 107 },
  { key: 'operator', label: 'Оператор', count: 6, start: 125 },
]
export const catalogBase = {
  ...defaults.snapshot.catalog,
  activations: [...defaults.snapshot.catalog.activations, { key: 'gru', label: 'GRU · память' }],
  // Ore beams are appended to preserve existing network indices.
  inputs: wireGroups.map((g) =>
    g.key === 'lidar' ? { ...g, count: 26 } : g.key === 'body' ? { ...g, count: g.count + 2 } : g,
  ),
  wires: [
    ...wireGroups,
    { key: 'lidar', start: 131, count: 16 },
    { key: 'body', start: 147, count: 2 },
  ].flatMap(({ key, start, count }) =>
    Array.from({ length: count }, (_, i) => ({
      index: start + i,
      group: key,
      label: signals[start + i].label,
    })),
  ),
}
export const outputs = [
  ...defaults.snapshot.catalog.outputs,
  ...switches.map((key, i) => ({ key, label: 'Модуль ' + (i + 1), kind: 'binary' })),
  { key: 'drill', label: 'Пила', kind: 'binary' },
  { key: 'drillPower', label: 'Мощность пилы', kind: 'continuous' },
  { key: 'pickup', label: 'Подбор', kind: 'binary' },
  { key: 'heal', label: 'Лечение', kind: 'binary' },
  { key: 'boost', label: 'Ускоритель', kind: 'binary' },
]
export const slots = outputs.map((x) => x.key)
export const isContinuous = (index: number) => outputs[index]?.kind === 'continuous'
export function actionWidth(b: Net) {
  if (b.bin.includes(14)) return 15
  if (b.bin.some((i) => i >= 10) || b.cont.some((i) => i >= 10)) return 14
  return b.bin.some((i) => i >= 6) ? 10 : 6
}
export function validateTuning(s: Spec) {
  const valid = (a: number[] | undefined, length: number, min: number, max: number) =>
    a === undefined ||
    (Array.isArray(a) &&
      a.length === length &&
      Array.from(a).every((x) => Number.isFinite(x) && x >= min && x <= max))
  if (
    !valid(s.gains, s.wires.length, 0.25, 4) ||
    !valid(s.thresholds, s.hidden.length, -1, 1) ||
    s.activations.some((a, i) => a === 'gru' && s.thresholds?.[i])
  )
    throw Error('Проверь усиление и пороги')
}
export function validate(s: Spec) {
  if (s?.kit !== undefined) validateKit(s.kit)
  if (s?.gains !== undefined || s?.thresholds !== undefined) validateTuning(s)
  const c = catalogBase
  if (
    !s ||
    typeof s.name !== 'string' ||
    s.name.length > 32 ||
    !Array.isArray(s.inputs) ||
    s.inputs.some((x) => !c.inputs.some((a) => a.key === x)) ||
    !Array.isArray(s.hidden) ||
    !Array.isArray(s.outputs) ||
    !Array.isArray(s.wires) ||
    !Array.isArray(s.activations) ||
    !Array.isArray(s.color) ||
    s.color.length !== 3 ||
    s.color.some((x) => !Number.isInteger(x) || x < 0 || x > 255) ||
    !Number.isInteger(s.population) ||
    s.population < 1 ||
    s.population > 24 ||
    !s.hidden.length ||
    s.hidden.length > 6 ||
    s.hidden.some((x) => !Number.isInteger(x) || x < 1 || x > 32) ||
    s.activations.length !== s.hidden.length ||
    s.activations.slice(1).includes('gru') ||
    s.activations.some((x) => !c.activations.some((a) => a.key === x)) ||
    !s.outputs.length ||
    !compatible(s.outputs, s.kit) ||
    s.outputs.some((x) => !slots.includes(x)) ||
    new Set(s.outputs).size !== s.outputs.length ||
    !s.wires.length ||
    s.wires.some((i) => !Number.isInteger(i) || !c.wires[i] || !s.inputs.includes(c.wires[i].group)) ||
    new Set(s.wires).size !== s.wires.length
  )
    throw Error('Несовместимая архитектура модели')
  validateRoutes(s)
  validateCuts(s)
}
export function zeros(p: Params): Params {
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, new Float32Array(v.length)]))
}
export function connected(s: Spec) {
  return linkPlan(s, key => !isContinuous(slots.indexOf(key)))
}

export function clearDisconnected(s: Spec, p: Params) {
  const plan = connected(s)
  if (!plan) return
  for (const [key, rows] of Object.entries(plan)) {
    const w = p[key + '.weight']
    const stride = w.length / p[key + '.bias'].length
    rows.forEach((cols, row) => {
      if (!cols) return
      const keep = new Set(cols)
      for (let j = 0; j < stride; j++) if (!keep.has(j)) w[row * stride + j] = 0
    })
  }
}
export function create(s: Spec, r: RNG, source?: Record<string, ArrayLike<number>>) {
  validate(s)
  const p: Params = {}
  function add(k: string, x: Float32Array) {
    if (source) {
      const a = source[k]
      if (!a || a.length !== x.length || Array.from(a).some((n) => !Number.isFinite(n)))
        throw Error('Некорректный тензор ' + k)
      x.set(a)
      if (!x.every(Number.isFinite)) throw Error(k)
    }
    p[k] = x
  }
  function layer(k: string, n: number, m: number, gain: number) {
    if (!m) return
    const w = new Float32Array(n * m)
    if (!source) {
      // Orthonormalise the shorter axis, matching orthogonal_ gain.
      const rows = Math.min(n, m),
        cols = Math.max(n, m),
        u: Float64Array[] = []
      for (let i = 0; i < rows; i++) {
        const a = Float64Array.from({ length: cols }, () => normal(r))
        for (const b of u) {
          const dot = a.reduce((s, x, j) => s + x * b[j], 0)
          for (let j = 0; j < cols; j++) a[j] -= dot * b[j]
        }
        const norm = Math.hypot(...a)
        for (let j = 0; j < cols; j++) w[m <= n ? i * n + j : j * n + i] = (a[j] /= norm) * gain
        u.push(a)
      }
    }
    add(k + '.weight', w)
    add(k + '.bias', new Float32Array(m))
  }
  const routed = s.routes?.length ? layout(s) : undefined
  let n = routed?.taps[0].length ?? s.wires.length
  s.hidden.forEach((m, i) => {
    layer('hidden.' + i, n, m, Math.SQRT2)
    if (s.activations[i] === 'gru') {
      layer('hidden.keep', n + m, m, 1)
      layer('hidden.reset', n + m, m, 1)
      layer('hidden.memory', m, m, 1)
    }
    n = m + (routed?.taps[i + 1].length ?? 0)
  })
  const indices = s.outputs.map((x) => slots.indexOf(x))
  const cont = indices.filter(isContinuous),
    bin = indices.filter((i) => !isContinuous(i))
  layer('policy_mean', n, cont.length, 0.01)
  layer('policy_binary', n, bin.length, 0.01)
  layer('value_head', n, 1, 1)
  if (cont.length) add('log_std', new Float32Array(cont.length).fill(-0.3))
  clearDisconnected(s, p)
  if (source && Object.keys(p).length !== Object.keys(source).length) throw Error('Лишние тензоры')
  return {
    s,
    p,
    cont,
    bin,
    lastMemory: undefined as Float32Array | undefined,
    memory: undefined as Float32Array | undefined,
    gates: undefined as Float32Array | undefined,
    history: undefined as number[] | undefined,
  }
}
export type Net = ReturnType<typeof create>
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
export function activate(a: string, x: number) {
  switch (a) {
    case 'tanh':
      return Math.tanh(x)
    case 'relu':
      return Math.max(x, 0)
    case 'leaky_relu':
      return x > 0 ? x : 0.01 * x
    case 'sigmoid':
      return sigmoid(x)
    case 'silu':
      return x * sigmoid(x)
    default:
      return x
  }
}
function derivative(a: string, x: number, y: number) {
  switch (a) {
    case 'tanh':
      return 1 - y * y
    case 'relu':
      return +(x > 0)
    case 'leaky_relu':
      return x > 0 ? 1 : 0.01
    case 'sigmoid':
      return y * (1 - y)
    case 'silu':
      return sigmoid(x) * (1 + x * (1 - sigmoid(x)))
    default:
      return 1
  }
}
type Ablation =
  | { kind?: 'neuron'; layer: number; index: number }
  | { kind: 'link'; matrix: string; layer: number; from: number; index: number }
type Intervention = { neurons: number[][]; weights: Params }
type Mask = Intervention | Ablation | Ablation[]

// Compile once per experiment. Only copy the affected matrices. In particular,
// never patch a shared model while a worker is suspended between two decisions.
export function intervention(b: Net, targets: Ablation[]): Intervention | undefined {
  if (!targets.length) return
  const neurons: number[][] = b.s.hidden.map(() => [])
  const weights: Params = {}
  const inRange = (x: number, size: number) => Number.isSafeInteger(x) && x >= 0 && x < size
  for (const t of targets) {
    const { layer, index } = t
    if (t.kind === 'link') {
      const { matrix, from } = t
      const key = matrix + '.weight'
      const rows = b.p[matrix + '.bias']?.length
      const output = matrix === 'policy_mean' || matrix === 'policy_binary'
      const recurrent = ['hidden.keep', 'hidden.reset', 'hidden.memory'].includes(matrix)
      const expectedLayer = output ? b.s.hidden.length : recurrent ? 0 : layer
      if (
        !rows ||
        !inRange(index, rows) ||
        !inRange(from, b.p[key].length / rows) ||
        (!output && !recurrent && matrix !== 'hidden.' + layer) ||
        !inRange(layer, b.s.hidden.length + Number(output)) ||
        layer !== expectedLayer
      )
        throw Error('Нет такой связи сети')
      const w = (weights[key] ??= b.p[key].slice())
      w[index * (w.length / rows) + from] = 0
    } else {
      if (
        (t.kind !== undefined && t.kind !== 'neuron') ||
        !inRange(layer, neurons.length) ||
        !inRange(index, b.s.hidden[layer])
      )
        throw Error('Нет такого нейрона')
      neurons[layer].push(index)
    }
  }
  return { neurons, weights }
}

export function forward(b: Net, obs: ArrayLike<number>, state = b.memory, mask?: Mask) {
  // A full sensor vector may use every channel in a different order.
  const compact = obs.length < 87 && obs.length === b.s.wires.length
  const disabled =
    mask && 'neurons' in mask ? mask : mask && intervention(b, Array.isArray(mask) ? mask : [mask])
  return passFromInputs(b, compact ? obs : b.s.wires.map((i) => obs[i]), state, undefined, disabled)
}
// Rollout observations are already gathered in the network's input order.
export function forwardInput(b: Net, ordered: ArrayLike<number>, state = b.memory) {
  return passFromInputs(b, ordered, state)
}

// Rebuild the inspection data from recorded outputs, including recurrent layers.
// No state is advanced and no recorded activation is replaced by a prediction.
export function inspectRecorded(b: Net, ordered: ArrayLike<number>, recorded: number[][]) {
  return passFromInputs(b, ordered, undefined, recorded)
}
function passFromInputs(
  b: Net,
  ordered: ArrayLike<number>,
  state?: Float32Array,
  recorded?: number[][],
  mask?: Intervention,
) {
  const input = Float32Array.from(ordered)
  const plan = connected(b.s)
  function linear(k: string, x: Float32Array) {
    const w = mask?.weights[k + '.weight'] ?? b.p[k + '.weight'],
      y = new Float32Array(b.p[k + '.bias'] ?? [])
    for (let i = 0; i < y.length; i++) {
      let sum = y[i]
      const cols = plan?.[k]?.[i]
      if (cols) {
        for (const j of cols) sum += w[i * x.length + j] * x[j]
      } else for (let j = 0; j < x.length; j++) sum += w[i * x.length + j] * x[j]
      y[i] = sum
    }
    return y
  }
  const routed = b.s.routes?.length ? layout(b.s) : undefined
  const effective = b.s.gains
    ? input.map((v, i) => v * b.s.gains![i])
    : routed?.gates.length
      ? input.slice()
      : input
  if (routed)
    for (const { index, control, invert } of routed.gates)
      if (input[control] > 0.5 === invert) effective[index] = 0
  function join(layer: number, prior?: Float32Array) {
    const taps = routed?.taps[layer]
    if (!taps?.length) return prior ?? effective
    const base = prior?.length ?? 0
    const result = new Float32Array(base + taps.length)
    if (prior) result.set(prior)
    for (let j = 0; j < taps.length; j++) result[base + j] = effective[taps[j]]
    return result
  }
  let h = join(0)
  const layers = b.s.activations.map((a, i) => {
    const x = i ? join(i, h) : h,
      k = 'hidden.' + i,
      z = linear(k, x)
    if (recorded) {
      if (recorded[i]?.length !== z.length) throw Error('Размер слоя не совпадает с версией')
      const threshold = a === 'gru' ? 0 : (b.s.thresholds?.[i] ?? 0)
      if (threshold) for (let j = 0; j < z.length; j++) z[j] -= threshold
      h = Float32Array.from(recorded[i])
      return { k, x, z, y: h, a }
    }
    if (a === 'gru') {
      const prev = state ?? new Float32Array(z.length)
      const both = Float32Array.from([...x, ...prev])
      const keep = linear('hidden.keep', both).map(sigmoid),
        reset = linear('hidden.reset', both).map(sigmoid)
      const gated = prev.map((v, j) => v * reset[j])
      const rec = linear('hidden.memory', gated)
      const candidate = z.map((v, j) => Math.tanh(v + rec[j]))
      h = candidate.map((v, j) => v * (1 - keep[j]) + prev[j] * keep[j])
      if (mask) for (const j of mask.neurons[i]) h[j] = 0
      return { k, x, z, y: h, a, cell: { both, prev, keep, reset, gated, candidate } }
    }
    const threshold = b.s.thresholds?.[i] ?? 0
    if (threshold) for (let j = 0; j < z.length; j++) z[j] -= threshold
    h = z.map((v) => activate(a, v))
    if (mask) for (const j of mask.neurons[i]) h[j] = 0
    return { k, x, z, y: h, a }
  })
  h = join(layers.length, h)
  return {
    input,
    effective,
    layers,
    h,
    mean: linear('policy_mean', h),
    logits: linear('policy_binary', h),
    value: linear('value_head', h)[0],
  }
}
export type Pass = ReturnType<typeof forward>
export function backward(
  b: Net,
  g: Params,
  f: Pass,
  dm: Float32Array,
  db: Float32Array,
  dv: number,
  future?: Float32Array,
) {
  const plan = connected(b.s)
  function back(k: string, x: Float32Array, d: Float32Array, dx: Float32Array) {
    const w = b.p[k + '.weight'],
      gw = g[k + '.weight'],
      gb = g[k + '.bias']
    for (let i = 0; i < d.length; i++) {
      gb[i] += d[i]
      const cols = plan?.[k]?.[i]
      for (let c = 0; c < (cols?.length ?? x.length); c++) {
        const j = cols ? cols[c] : c
        const q = i * x.length + j
        gw[q] += d[i] * x[j]
        dx[j] += d[i] * w[q]
      }
    }
  }
  let d = new Float32Array(f.h.length)
  back('policy_mean', f.h, dm, d)
  back('policy_binary', f.h, db, d)
  back('value_head', f.h, Float32Array.of(dv), d)
  for (let i = f.layers.length - 1; i >= 0; i--) {
    const { a, x, k, z, y } = f.layers[i]
    // Routed sensor columns contribute to weight gradients only.
    if (d.length !== y.length) d = d.subarray(0, y.length)
    const cell = f.layers[i].cell
    if (cell) {
      const { both, prev, keep, reset, gated, candidate } = cell
      const total = d.map((v, j) => v + (future?.[j] ?? 0))
      const dn = total.map((v, j) => v * (1 - keep[j]) * (1 - candidate[j] ** 2))
      const dk = total.map((v, j) => v * (prev[j] - candidate[j]) * keep[j] * (1 - keep[j]))
      const dg = new Float32Array(prev.length),
        du = new Float32Array(both.length)
      back(k, x, dn, new Float32Array(x.length))
      back('hidden.memory', gated, dn, dg)
      const dr = dg.map((v, j) => v * prev[j] * reset[j] * (1 - reset[j]))
      back('hidden.keep', both, dk, du)
      back('hidden.reset', both, dr, du)
      return total.map((v, j) => v * keep[j] + dg[j] * reset[j] + du[x.length + j])
    }
    for (let j = 0; j < d.length; j++) d[j] *= derivative(a, z[j], y[j])
    const dx = new Float32Array(x.length)
    back(k, x, d, dx)
    d = dx
  }
}
// A contact reads a single binary output from the current recurrent state.
// Accumulate the gradient into that state without stepping the recurrent clock.
export function backwardContact(
  b: Net,
  g: Params,
  f: Pass,
  index: number,
  gradient: number,
  future?: Float32Array,
) {
  const db = new Float32Array(b.bin.length)
  db[index] = gradient
  const d = backward(b, g, f, new Float32Array(b.cont.length), db, 0)
  if (d && future) for (let j = 0; j < d.length; j++) d[j] += future[j]
  return d
}
export type Step = {
  memory?: Float32Array
  pickups?: { input: Float32Array; take: boolean }[]
  obs: ArrayLike<number>
  pre: ArrayLike<number>
  binary: ArrayLike<number>
  logp: number
  value: number
  reward: number
  duration?: number
  done: boolean
  time: number
}
export function binaryLogp(logit: number, pressed: boolean) {
  const z = Math.max(logit, 0) + Math.log1p(Math.exp(-Math.abs(logit)))
  return { logp: +pressed * logit - z, entropy: z - logit * sigmoid(logit) }
}
export function evaluate(
  b: Net,
  f: Pass,
  pre: ArrayLike<number>,
  binary: ArrayLike<number>,
  deferred = -1,
) {
  let logp = 0,
    entropy = 0
  f.mean.forEach((m, i) => {
    const s = b.p.log_std[i],
      x = pre[i]
    logp +=
      -0.5 * ((x - m) / Math.exp(s)) ** 2 -
      s -
      0.5 * Math.log(2 * Math.PI) -
      Math.log(1 - Math.tanh(x) ** 2 + 1e-6)
    entropy += s + 0.5 * Math.log(2 * Math.PI * Math.E)
  })
  f.logits.forEach((v, i) => {
    if (i === deferred) return
    const z = Math.max(v, 0) + Math.log1p(Math.exp(-Math.abs(v)))
    logp += binary[i] * v - z
    entropy += z - v * sigmoid(v)
  })
  return { logp, entropy }
}
export function resetMemory(b: Net) {
  b.lastMemory = undefined
  b.memory = undefined
  b.gates = undefined
  b.history = undefined
}
export function advanceMemory(b: Net, f: Pass) {
  const layer = f.layers[0]
  if (!layer?.cell) return
  b.lastMemory = layer.cell.prev
  b.memory = layer.y
  b.gates = layer.cell.keep
  const h = (b.history ??= [])
  h.push(layer.y.reduce((a, v) => a + Math.abs(v), 0) / layer.y.length)
  if (h.length > 48) h.shift()
}
export function commands(b: Net, f: Pass) {
  const a = new Float32Array(actionWidth(b))
  b.cont.forEach((j, i) => (a[j] = Math.tanh(f.mean[i])))
  b.bin.forEach((j, i) => (a[j] = Number(f.logits[i] >= 0)))
  return a
}
export function deterministic(b: Net, obs: Float32Array, mask?: Mask) {
  const f = forward(b, obs, b.memory, mask)
  advanceMemory(b, f)
  return commands(b, f)
}
export function act(
  b: Net,
  obs: Float32Array,
  r: RNG,
  time: number,
  fixed?: { noise: number[]; samples: number[] },
) {
  const pickup = b.bin.indexOf(12)
  const f = forward(b, obs),
    pre = f.mean.map((m, i) => m + (fixed?.noise[i] ?? normal(r)) * Math.exp(b.p.log_std[i])), // The Python batched path thresholds logits for a binary-only recipe.
    binary = f.logits.map((v, i) =>
      i === pickup ? 0 : b.cont.length ? +((fixed?.samples[i] ?? random(r)) < sigmoid(v)) : +(v >= 0),
    )
  const action = new Float32Array(actionWidth(b))
  b.cont.forEach((j, i) => (action[j] = Math.tanh(pre[i])))
  b.bin.forEach((j, i) => (action[j] = binary[i]))
  const step: Step = {
    memory: b.memory,
    obs: f.input,
    pre,
    binary,
    logp: evaluate(b, f, pre, binary, pickup).logp,
    value: f.value,
    reward: 0,
    time,
    done: false,
  }
  if (pickup >= 0) step.pickups = []
  advanceMemory(b, f)
  return { step, action }
}
