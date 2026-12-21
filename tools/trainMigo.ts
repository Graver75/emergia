// Offline behaviour cloning. This file is deliberately outside the runtime bundle.
// npm run train:migo regenerates the actor checkpoints with independent seeds.
import { writeFileSync } from 'node:fs'
import { backward, create, forwardInput, random, sigmoid, zeros, type RNG } from '../src/brain/net'
import { adam, apply } from '../src/brain/ppo'
import {
  migoModels,
  migoPeriod,
  turretField,
  turretRate,
  sightRange,
  huntRadius,
  type MigoKind,
} from '../src/brain/migoModels'

function example(kind: MigoKind, rng: RNG) {
  const u = () => random(rng)
  const a = u() * 2 * Math.PI
  const x = Math.cos(a),
    y = Math.sin(a)
  switch (kind) {
    case 'turret': {
      if (u() < 0.22) return { obs: [0, 0, 0], thrust: [0.94 / turretRate], active: false }
      const bearing = (2 * u() - 1) * (u() < 0.35 ? 0.25 : 1)
      const speed = u() < 0.25 ? 0 : 2 * u() - 1
      // Slight lead on a crossing target. Centre the gun before committing.
      const error = Math.asin(bearing * Math.sin(turretField)) + speed * 0.115
      const rate = error / ((turretRate * migoPeriod) / 60)
      return {
        obs: [1, bearing, speed],
        thrust: [Math.max(-0.88, Math.min(0.88, rate))],
        active: Math.abs(error) < 0.045,
      }
    }
    case 'hunter': {
      const r = u()
      if (u() < 0.5) {
        const d = u(),
          b = 2 * Math.PI * u()
        return {
          obs: [r, x, y, 1, d, Math.cos(b), Math.sin(b)],
          thrust: [0.8 * Math.cos(b), 0.8 * Math.sin(b)],
          active: d * sightRange < 265,
        }
      }
      // A vector field around the nest, with an inward component outside the patrol.
      const inward = 3 * (r - 64 / huntRadius)
      const s = 0.8 / Math.hypot(1, inward)
      return {
        obs: [r, x, y, 0, 0, 0, 0],
        thrust: [(y + x * inward) * s, (-x + y * inward) * s],
        active: false,
      }
    }
    case 'scout': {
      // Move in formation even when turning to cover a different direction.
      const enemy = u() < 0.6
      const bearing = (2 * u() - 1) * (u() < 0.45 ? 0.1 : 1)
      const turn = Math.max(
        -0.88,
        Math.min(0.88, (bearing * Math.PI) / ((turretRate * migoPeriod) / 60)),
      )
      return {
        obs: [x, y, +enemy, bearing],
        thrust: [x * 0.8, y * 0.8, turn],
        active: enemy && Math.abs(bearing * Math.PI) < 0.08,
      }
    }
    case 'repairer': {
      const d = u() < 0.4 ? 40 + 36 * u() : 44 + 246 * u()
      return { obs: [d / sightRange, x, y], thrust: [x * 0.8, y * 0.8], active: d < 56 }
    }
  }
}

function train(kind: MigoKind, seed: number) {
  const rng = { seed }
  const b = create(migoModels[kind], rng),
    opt = adam(b)
  const batch = 32,
    steps = 4500
  for (let step = 0; step < steps; step++) {
    const g = zeros(b.p)
    for (let j = 0; j < batch; j++) {
      const { obs, thrust, active } = example(kind, rng)
      const f = forwardInput(b, obs)
      const dm = f.mean.map((m, i) => (m - Math.atanh(thrust[i])) / batch)
      const db = Float32Array.of((0.4 * (sigmoid(f.logits[0]) - Number(active))) / batch)
      backward(b, g, f, dm, db, 0)
    }
    apply(b, g, opt, true, 0.0007 + 0.014 * (1 - step / steps))
  }
  const validation = { seed: seed + 100000 }
  let correct = 0,
    error = 0
  for (let i = 0; i < 8192; i++) {
    const { obs, thrust, active } = example(kind, validation)
    const f = forwardInput(b, obs)
    correct += Number(f.logits[0] >= 0 === active)
    error += thrust.reduce((sum, t, j) => sum + Math.abs(t - Math.tanh(f.mean[j])), 0) / thrust.length
  }
  console.log(kind, 'action accuracy', correct / 8192, 'mean absolute error', error / 8192)
  if (correct / 8192 < 0.97 || !(error / 8192 < 0.04)) throw new Error('Rejected checkpoint ' + kind)
  return Object.fromEntries(Object.entries(b.p).map(([k, v]) => [k, Array.from(v)]))
}

const weights = {
  turret: train('turret', 17301),
  hunter: train('hunter', 17302),
  repairer: train('repairer', 17303),
  scout: train('scout', 17304),
}
writeFileSync('src/brain/migo-v1.json', JSON.stringify(weights) + '\n')
