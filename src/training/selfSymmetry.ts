import {
  type Net,
  type Params,
  type RNG,
  type Step,
  backward,
  backwardContact,
  catalogBase,
  forward,
  forwardInput,
  random,
  sigmoid,
} from '../brain/net'
import { symmetry, transform, transformFixed, transformForce } from './symmetry'

// Draw a non-identity transform from the subgroup allowed by the installed
// sensors, chassis and controls. A mirror-only request always gets a mirror.
function sample(rotation: ReturnType<typeof symmetry>['rotation'], mirror: boolean, r: RNG) {
  if (rotation === 'none') return { angle: 0, reflect: true }
  if (rotation === 'free') return { angle: random(r) * 2 * Math.PI, reflect: mirror && random(r) < 0.5 }
  const turns = rotation === 'half' ? 2 : 4
  const index = 1 + Math.floor(random(r) * (turns * (mirror ? 2 : 1) - 1))
  return { angle: ((index % turns) * 2 * Math.PI) / turns, reflect: index >= turns }
}

function limitThrust(force: number[]) {
  const n = Math.max(1, Math.hypot(force[0], force[1]))
  force[0] /= n
  force[1] /= n
}

// Step.pre is Gaussian noise plus the mean, before tanh and the shared
// propulsion limit. Work in the same coordinates as the physics engine.
function command(b: Net, pre: ArrayLike<number>) {
  const force = [0, 0, 0]
  b.cont.forEach((slot, j) => (force[slot] = Math.tanh(pre[j])))
  limitThrust(force)
  return force
}

// Auxiliary policy loss only. The detached policy on the real observation
// supplies a reference, nudged towards a good sample or away from a bad one.
// The transformed view has no PPO likelihood, critic target or entropy term.
export function addSelfSymmetry(
  b: Net,
  g: Params,
  rows: readonly Step[],
  adv: ArrayLike<number>,
  batch: readonly number[],
  r: RNG,
  rotate: boolean,
  mirror: boolean,
  batchSize = batch.length,
): number {
  if ((!rotate && !mirror) || !batch.length) return 0
  const rules = symmetry(b.s)
  const rotation = rotate ? rules.rotation : 'none'
  const reflect = mirror && !rules.mirrorBlock
  if (rotation === 'none' && !reflect) return 0
  const convert = rules.fixed ? transformFixed : transform
  const { wires } = b.s
  const obs = new Float32Array(catalogBase.wires.length)
  // Fixed tanks always face north, even when only one heading wire is read.
  if (rules.fixed) obs[57] = -1
  function expand(input: ArrayLike<number>) {
    for (let j = 0; j < wires.length; j++) obs[wires[j]] = input[j]
    return obs
  }

  const pickup = b.bin.indexOf(12)
  const recurrent = b.s.activations[0] === 'gru'
  const zero = new Float32Array(b.s.hidden[0])
  // A transformed GRU state cannot be recovered from the original hidden
  // vector. Replay its actual prefix from reset, even for shuffled batches.
  // Earlier states are detached, and only selected decisions receive a loss.
  const chosen = recurrent ? new Set(batch) : undefined
  const end = recurrent ? Math.max(...batch) + 1 : batch.length
  let state: Float32Array | undefined
  let view: ReturnType<typeof sample> | undefined
  let changed = false
  let used = 0
  for (let pos = 0; pos < end; pos++) {
    const i = recurrent ? pos : batch[pos]
    const s = rows[i]
    if (recurrent) {
      const prev = rows[i - 1]
      if (prev?.done || (prev?.duration && s.time - prev.time > prev.duration + 1e-6)) state = undefined
      if (!s.memory || (!state && s.memory.every((v) => !v))) state = zero
      if (!state) continue
    }
    if (!recurrent || state === zero) {
      view = sample(rotation, reflect, r)
      changed = false
    }
    const { angle, reflect: flip } = view!
    const selected = (!chosen || chosen.has(i)) && Number.isFinite(adv[i]) && adv[i] !== 0
    if (!recurrent && !selected) continue
    const source = selected ? forwardInput(b, s.obs, s.memory ?? zero) : undefined
    const force = source ? command(b, source.mean) : [0, 0, 0]
    // Success can be copied directly. For a failure a smaller step away
    // avoids prescribing the opposite action as if it were a success.
    const step = adv[i] > 0 ? 1 : -0.5
    let failed: number[] | undefined
    if (source) {
      const taken = command(b, s.pre)
      if (step < 0) failed = transformForce(taken, angle, flip, rules.fixed)
      for (const slot of b.cont) force[slot] += step * (taken[slot] - force[slot])
      limitThrust(force)
    }
    const target = convert({ obs: expand(s.obs), force }, angle, flip)
    // An unchanged sensor history cannot disambiguate two different commands.
    changed ||= wires.some((wire, j) => Math.abs(target.obs[wire] - s.obs[j]) > 1e-6)
    if (!recurrent && !changed) continue
    const pass = forward(b, target.obs, state)
    if (recurrent) state = pass.layers[0].y
    if (!source || !changed) continue

    // One auxiliary pass over high-signal rows, capped at one unit of credit.
    const weight = (150 * Math.min(1, Math.abs(adv[i]))) / batchSize
    // The policy in this view may already avoid the failed action better
    // than the reference. Never pull it back towards that action.
    const applied = failed && command(b, pass.mean)
    const dm = pass.mean.map((m, j) => {
      const y = Math.tanh(m)
      const slot = b.cont[j]
      const error = y - target.force[slot]
      if (failed && applied && (applied[slot] - failed[slot]) * error > 0) return 0
      return weight * error * (1 - y * y)
    })
    const binary = (logit: number, ref: number, taken: number) => {
      const p = sigmoid(ref)
      const goal = Math.max(0, Math.min(1, p + step * (taken - p)))
      const y = sigmoid(logit)
      if (step < 0 && (y - taken) * (y - goal) > 0) return 0
      return weight * (y - goal)
    }
    const db = pass.logits.map((m, j) => (j === pickup ? 0 : binary(m, source.logits[j], s.binary[j])))
    // Pickup is a separate read after the decision. It does not advance time
    // and its recorded zero placeholder is never trained as a refusal.
    let active = dm.some(Boolean) || db.some(Boolean)
    let future: Float32Array | undefined
    if (pickup >= 0 && s.pickups?.length)
      for (const { input, take } of s.pickups) {
        const ref = forwardInput(b, input, source.layers[0].y)
        const contact = convert({ obs: expand(input), force }, angle, flip)
        const out = forward(b, contact.obs, state)
        const d = binary(out.logits[pickup], ref.logits[pickup], +take) / s.pickups.length
        if (!d) continue
        active = true
        future = backwardContact(b, g, out, pickup, d, future)
      }
    if (!active) continue
    backward(b, g, pass, dm, db, 0, future)
    used++
  }
  return used
}
