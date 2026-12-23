import {
  type Net,
  type Params,
  type RNG,
  type Step,
  forward,
  forwardInput,
  backward,
  backwardContact,
  binaryLogp,
  evaluate,
  sigmoid,
  zeros,
  random,
} from './net'
export type Adam = { m: Params; v: Params; t: number }
export function adam(b: Net): Adam {
  return { m: zeros(b.p), v: zeros(b.p), t: 0 }
}
export function apply(
  b: Net,
  g: Params,
  a: Adam,
  teach = false,
  teachingRate = 0.001,
  skip?: (key: string) => boolean,
) {
  let norm = 0
  for (const x of Object.values(g)) for (const d of x) norm += d * d
  if (!Number.isFinite(norm)) throw Error('Некорректный градиент')
  const scale = Math.min(1, (teach ? 1 : 0.5) / (Math.sqrt(norm) + 1e-6))
  a.t++
  // Both PPO Adam groups always step together, with disjoint moment arrays.
  const c1 = 1 - 0.9 ** a.t,
    c2 = 1 - 0.999 ** a.t
  for (const [k, p] of Object.entries(b.p)) {
    if (
      teach &&
      !k.startsWith('hidden') &&
      !k.startsWith('policy_mean') &&
      !k.startsWith('policy_binary')
    )
      continue
    if (skip?.(k)) continue
    const lr = teach ? teachingRate : k.startsWith('policy') || k === 'log_std' ? 0.003 : 0.0003
    const m = a.m[k],
      v = a.v[k]
    for (let j = 0; j < p.length; j++) {
      const d = (g[k][j] *= scale)
      m[j] = 0.9 * m[j] + 0.1 * d
      v[j] = 0.999 * v[j] + 0.001 * d * d
      p[j] -= (lr * m[j]) / c1 / (Math.sqrt(v[j] / c2) + 1e-8)
    }
  }
}
export function teach(
  b: Net,
  a: Adam,
  obs: ArrayLike<number>,
  force: ArrayLike<number>,
  reward: number,
) {
  if (!b.cont.length || Math.abs(reward) < 0.001) return
  const f = forward(b, obs),
    g = zeros(b.p)
  const dm = f.mean.map((m, i) => {
    const y = Math.tanh(m)
    return (
      (Math.max(-1, Math.min(1, reward)) * 2 * (y - (force[b.cont[i]] ?? 0)) * (1 - y * y)) /
      b.cont.length
    )
  })
  backward(b, g, f, dm, new Float32Array(0), 0)
  apply(b, g, a, true)
}
export function advantages(rows: Step[], next: number) {
  let gae = 0
  const adv = new Float32Array(rows.length),
    target = new Float32Array(rows.length)
  for (let i = rows.length - 1; i >= 0; i--) {
    const s = rows[i],
      elapsed = (s.duration ?? 0.1) / 0.1,
      delta = s.reward + (s.done ? 0 : 0.995 ** elapsed * next) - s.value
    const gap = s.done && rows[i + 1] ? Math.max(1, (rows[i + 1].time - s.time) / 0.1) : elapsed
    gae = delta + (s.done && !rows[i + 1] ? 0 : (0.995 * 0.99) ** gap * gae)
    adv[i] = gae
    target[i] = adv[i] + s.value
    next = s.value
  }
  const mean = adv.reduce((a, x) => a + x, 0) / adv.length,
    std = Math.sqrt(adv.reduce((a, x) => a + (x - mean) ** 2, 0) / adv.length)
  return { adv: adv.map((x) => (x - mean) / (std + 1e-8)), target }
}
export function update(
  b: Net,
  a: Adam,
  rows: Step[],
  next: number,
  r: RNG,
  orders?: number[][],
  inspect?: (g: Params) => void,
  supplement?: (adv: Float32Array) => ((g: Params, batch: number[]) => void) | undefined,
) {
  const { adv, target } = advantages(rows, next)
  const extra = supplement?.(adv)
  let ids = rows.map((_, i) => i),
    loss = 0,
    batches = 0
  for (let epoch = 0; epoch < 3; epoch++) {
    const recurrent = b.s.activations[0] === 'gru'
    if (recurrent) {
      // Shuffle entire blocks. Restore state at truncation boundaries.
      const blocks: number[][] = []
      for (let j = 0; j < rows.length; j++) {
        if (j === 0 || rows[j - 1].done || blocks.at(-1)!.length === 8) blocks.push([])
        blocks.at(-1)!.push(j)
      }
      for (let i = blocks.length - 1; i > 0; i--) {
        const j = Math.floor(random(r) * (i + 1))
        ;[blocks[i], blocks[j]] = [blocks[j], blocks[i]]
      }
      ids = blocks.flat()
    } else if (orders) ids = orders[epoch]
    else
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(random(r) * (i + 1))
        ;[ids[i], ids[j]] = [ids[j], ids[i]]
      }
    for (let start = 0; start < ids.length; start += 32) {
      const g = zeros(b.p),
        batch = ids.slice(start, start + 32),
        n = batch.length
      let state: Float32Array | undefined
      const trace: (() => void)[] = []
      let future: Float32Array | undefined
      for (const [pos, i] of batch.entries()) {
        const boundary = recurrent && (pos % 8 === 0 || batch[pos - 1] !== i - 1 || rows[i - 1]?.done)
        if (boundary) state = rows[i].memory ?? new Float32Array(b.s.hidden[0])
        const s = rows[i],
          f = forwardInput(b, s.obs, state),
          pickup = s.pickups ? b.bin.indexOf(12) : -1
        let { logp, entropy } = evaluate(b, f, s.pre, s.binary, pickup)
        const touches = s.pickups?.map(({ input, take }) => {
          const pass = forwardInput(b, input, recurrent ? f.layers[0].y : undefined)
          const likelihood = binaryLogp(pass.logits[pickup], take)
          logp += likelihood.logp
          entropy += likelihood.entropy
          return { pass, take }
        })
        const ratio = Math.exp(logp - s.logp),
          clipped = Math.max(0.85, Math.min(1.15, ratio)),
          diff = f.value - target[i]
        const raw = ratio * adv[i],
          bound = clipped * adv[i]
        loss += (-75 * Math.min(raw, bound) + 0.25 * diff ** 2 - 0.005 * entropy) / n
        const d = raw > bound ? 0 : (-75 * raw) / n
        const dm = f.mean.map((m, j) => {
          const err = s.pre[j] - m,
            inv = Math.exp(-2 * b.p.log_std[j])
          g.log_std[j] += d * (err * err * inv - 1) - 0.005 / n
          return d * err * inv
        })
        const binaryGrad = (x: number, pressed: number) => {
          const p = sigmoid(x)
          return d * (pressed - p) + (0.005 * x * p * (1 - p)) / n
        }
        const db = f.logits.map((x, j) => (j === pickup ? 0 : binaryGrad(x, s.binary[j])))
        const back = () => {
          if (touches)
            for (const { pass, take } of touches) {
              const gradient = binaryGrad(pass.logits[pickup], +take)
              future = backwardContact(b, g, pass, pickup, gradient, future)
            }
          future = backward(b, g, f, dm, db, (0.5 * diff) / n, future)
          if (boundary) future = undefined
        }
        if (recurrent) {
          state = f.layers[0].y
          trace.push(back)
        } else back()
      }
      for (const back of trace.reverse()) back()
      if (epoch === 0) extra?.(g, batch)
      apply(b, g, a)
      inspect?.(g)
      batches++
    }
  }
  return loss / batches
}
