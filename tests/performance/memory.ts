import { create, deterministic, resetMemory } from '../../src/brain/net'
import { world } from '../../src/engine/state'
import { remember, review } from '../../src/training/demo'
import { starter } from '../../src/beta/policy'
// Left/right cue for one decision. Speed gives a transient clue, previous scan lasts one step.
for (const type of ['dense', 'speed', 'previous', 'gru']) {
  const scores = [0, 0, 0, 0]
  for (const seed of [17, 42, 81]) {
    const s = structuredClone(starter.spec)
    s.wires = [67, ...(type === 'speed' ? [58] : type === 'previous' ? [27] : [])]
    s.inputs = ['body', 'ring', 'memory']
    s.hidden = [8]
    s.activations = [type === 'gru' ? 'gru' : 'tanh']
    const w = world(1, 'material', 'trial', [create(s, { seed })]),
      g = w.groups[0]
    const sample = (sign: number, t: number) => {
      const obs = new Float32Array(107)
      if (t === 0) obs[67] = sign
      if (t === 1) obs[27] = sign
      if (t === 1 || t === 2) obs[58] = sign * 0.6
      return obs
    }
    for (let episode = 1; episode <= 32; episode++) {
      const sign = episode % 2 ? 1 : -1
      remember(
        g,
        Array.from({ length: 8 }, (_, j) => ({
          obs: sample(sign, j),
          force: [sign, 0, 0, 0, 0, 0],
          time: j * 0.1,
          lessonId: episode,
          reward: 0,
        })),
      )
    }
    Object.assign(g.demo.practice, { remaining: 600, augment: false, mirror: false })
    while (g.demo.practice.remaining) review(w, g)
    for (const sign of [-1, 1]) {
      const b = structuredClone(g.b)
      for (let j = 0; j < 8; j++) {
        const out = deterministic(b, sample(sign, j))[0]
        if ([1, 2, 7].includes(j)) scores[[1, 2, 7].indexOf(j)] += Number(out * sign > 0.2)
      }
      resetMemory(b)
      scores[3] += Number(deterministic(b, sample(sign, 7))[0] * sign > 0.2)
    }
  }
  console.log(type, scores, '/ 6')
}
