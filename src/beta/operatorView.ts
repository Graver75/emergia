import { geometry } from '../engine/geometry'
import type { Point } from '../engine/state'

export type Sight = Point & { r: number }

// Keep the camera and the moving bodies on the same short arc between packets.
export function interpolate(a: Point, b: Point, alpha: number, side: number) {
  const { delta, wrap } = geometry(side)
  const dx = delta(b.x - a.x)
  const dy = delta(b.y - a.y)
  if (Math.hypot(dx, dy) > 100) return b
  return { x: wrap(a.x + dx * alpha), y: wrap(a.y + dy * alpha) }
}

export function nearestSight(center: Point, x: number, y: number, r: number, side: number): Sight {
  const { delta } = geometry(side)
  return { x: center.x + delta(x - center.x), y: center.y + delta(y - center.y), r }
}

// Work in the camera's continuous coordinates. Each sight circle occurs once,
// even when zoomed far enough out to fit several copies of the world.
export function visibleTiles(
  side: number,
  sources: Sight[],
  halfWidth: number,
  halfHeight: number,
  margin: number,
) {
  const center = sources[0]
  const tiles = new Map<string, Point>()
  for (const { x, y, r } of sources) {
    const left = Math.max(x - r, center.x - halfWidth)
    const right = Math.min(x + r, center.x + halfWidth)
    const top = Math.max(y - r, center.y - halfHeight)
    const bottom = Math.min(y + r, center.y + halfHeight)
    if (left > right || top > bottom) continue
    // Include bodies and sensor rings that straddle a seam.
    for (let j = Math.floor((top - margin) / side); j <= Math.floor((bottom + margin) / side); j++)
      for (let i = Math.floor((left - margin) / side); i <= Math.floor((right + margin) / side); i++)
        tiles.set(i + ',' + j, { x: i * side, y: j * side })
  }
  return [...tiles.values()]
}
