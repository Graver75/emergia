import type { Point, World } from './state'

export type OreBreak = Point & { tick: number }
export const breakTicks = 32

// Reuse the physics log so dropped frames never replay a cut or advance the RNG.
// Only the location and time may leave the server, never the miner or the drop.
export function recentOreBreaks(w: World) {
  const events = w.livingEvents
  let cuts: OreBreak[] | undefined
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    const { type, tick, x, y } = events[i]
    if (w.ticks - tick >= breakTicks) break
    if (type !== 'drill' || typeof x !== 'number' || typeof y !== 'number') continue
    ;(cuts ??= []).push({ x, y, tick })
    if (cuts.length >= 32) break
  }
  return cuts
}
