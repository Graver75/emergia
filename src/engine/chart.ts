import type { WorldId } from '../beta/worlds'
import { fogCell } from '../beta/visibility'
import type { Region } from './maps'
import type { ResourceSource, Terrain } from './terrain'
import { seedStock } from './terrain'
import { mote } from './physics'
import { baseLaunch, hull, type Point, type Ore, type World } from './state'
import { geometry } from './geometry'
import { contact, slide } from './walls'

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
// Older saves can have units in the uncharted area. Resolve shallow
// overlaps in place, and use the normal launch positions for the rest.
export function recoverSurveyUnits(w: World) {
  if (!w.chart || !w.terrain?.revealed) return
  const mask = { side: w.side, walls: [], terrain: w.terrain }
  const home = w.home && !contact(mask, w.home, 40) ? w.home : w.chart.home
  const outside = (c: Point & { r: number }) => (contact(mask, c, c.r)?.depth ?? 0) > 1e-6
  for (const t of w.tanks) {
    const parts = () => hull(t, w.side)
    if (!parts().some(outside)) continue
    if (!contact(mask, t, 0)) slide(w, t, parts)
    if (parts().some(outside)) {
      const { x, y } = baseLaunch(w, t.species, home)?.pos ?? home
      Object.assign(t, { x, y, vx: 0, vy: 0 })
    }
    t.samples = undefined
    t.decisionInput = undefined
    t.last.fill(0)
    t.prev.fill(0)
    t.action.fill(0)
    t.near = {}
    t.bearings = {}
  }
  if (w.operator && outside({ ...w.operator, r: 16 }))
    Object.assign(w.operator, { x: home.x, y: home.y, vx: 0, vy: 0 })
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
  w.renewingVeins = []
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
  // Keep the exact positions of surveyed particles even when their rim
  // overlaps the boundary. Apply the mask before generating any new ones.
  for (const p of chart.loot) {
    const n = w.loot.length
    mote(w, p, p.ambient, false, 0, 0, undefined, p.amount)
    if (w.loot.length > n) {
      w.loot[n].vx = p.vx ?? 0
      w.loot[n].vy = p.vy ?? 0
    }
  }
  w.terrain = terrain
  // Dormant surveys store deposits but no dynamic particles. Fill their known production sites once.
  if (!chart.live) seedStock(w, terrain)
  const { dist } = geometry(side)
  terrain.diagnostics.starter.push(w.loot.filter((p) => dist(home, p) <= 360).length)
}
