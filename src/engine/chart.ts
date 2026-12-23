import type { WorldId } from '../beta/worlds'
import { fogCell } from '../beta/visibility'
import type { Region } from './maps'
import type { ResourceSource, Terrain } from './terrain'
import { seedStock } from './terrain'
import { mote } from './physics'
import type { Point, Ore, World } from './state'
import { geometry } from './geometry'

export type ChartInfo = { id: string; name: string; worldId: WorldId }
export type Chart = ChartInfo & {
  side: number
  live: boolean
  home: Point
  launchAngles?: number[]
  mask: string
  walls: number[]
  regions: Region[]
  ores: Ore[]
  sources: ResourceSource[]
  loot: (Point & { amount?: number; ambient: boolean; vx?: number; vy?: number })[]
}
export function exploredMask(mask: string, side: number) {
  const n = side / fogCell
  const raw = atob(mask)
  if (raw.length * 8 !== n * n) throw Error('Размер разведанной области не совпал с картой.')
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}
// Build a lab-only copy. The initial data never include the shared world seed, players or hidden loot.
export function applyChart(w: World, initial: Chart) {
  const chart = structuredClone(initial)
  const { side, home, regions, ores, sources } = chart
  if (
    side !== w.side ||
    !home ||
    !sources.every(
      (s) =>
        Number.isSafeInteger(s.period) &&
        s.period > 0 &&
        Number.isFinite(s.capacity) &&
        s.capacity >= 0 &&
        s.capacity <= 1000,
    )
  )
    throw Error('Карта разведки повреждена.')
  const revealed = exploredMask(chart.mask, side)
  w.chart = initial
  w.worldId = chart.worldId
  w.home = home
  w.walls = chart.walls
  w.ores = ores
  for (const vein of ores) w.obj = Math.max(w.obj, vein.id + 1)
  for (const src of sources) src.next += w.ticks
  const terrain: Terrain = {
    bases: [home],
    regions,
    sources,
    veins: ores.map((o) => ({ id: o.id, kind: 1, reserve: o.chunks.slice() })),
    diagnostics: { rock: w.walls.length / (side / 32) ** 2, large: 0, minor: 0, micro: 0, starter: [] },
    revision: 0,
    revealed,
  }
  w.terrain = terrain
  for (const p of chart.loot) {
    const n = w.loot.length
    mote(w, p, p.ambient, false, 0, 0, undefined, p.amount)
    if (w.loot.length > n) {
      w.loot[n].vx = p.vx ?? 0
      w.loot[n].vy = p.vy ?? 0
    }
  }
  // Dormant surveys store deposits but no dynamic particles. Fill their known production sites once.
  if (!chart.live) seedStock(w, terrain)
  const { dist } = geometry(side)
  terrain.diagnostics.starter.push(w.loot.filter((p) => dist(home, p) <= 360).length)
}
