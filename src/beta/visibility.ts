import { geometry } from '../engine/geometry'
import type { Point } from '../engine/state'
import type { Sight } from './operatorView'

export const baseSight = 360
export const fogCell = 16

// Map vision never adds signals to the unit's neural network.
export function unitSight(spec: { inputs: readonly string[]; kit?: { ring?: number } }) {
  return spec.inputs.includes('ring') ? (spec.kit?.ring ?? 64) : 64
}

export function coverage(side: number, sources: Sight[]) {
  const { delta } = geometry(side)
  return (x: number, y: number) => {
    for (const s of sources) {
      const dx = delta(x - s.x)
      if (Math.abs(dx) > s.r) continue
      const dy = delta(y - s.y)
      if (dx * dx + dy * dy <= s.r * s.r) return true
    }
    return false
  }
}
