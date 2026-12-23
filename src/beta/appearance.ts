import type { Spec } from '../brain/net'

// Public drawing data only. Keep weights, wire order and training state private.
export function appearance(s: Spec) {
  return {
    color: '#' + s.color.map((x) => x.toString(16).padStart(2, '0')).join(''),
    inputs: s.inputs.filter((k) => ['dome', 'memory', 'touch', 'ring', 'body', 'marker'].includes(k)),
    outputs: s.outputs.filter((k) =>
      ['fx', 'fy', 'turn', 'fire', 'bolt', 'divide', 'boost', 'drill'].includes(k),
    ),
    hidden: s.hidden,
    activations: s.activations,
    kit: {
      radius: s.kit?.radius ?? 16,
      ring: s.kit?.ring ?? 64,
      ...(s.kit?.armor ? { armor: s.kit.armor } : {}),
    },
  }
}
export type Appearance = ReturnType<typeof appearance> & { hull?: 'operator' }
