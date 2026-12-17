import type { Point } from './state'
export const sizes = [1024, 1600, 2048, 3072, 4096] as const
function create(side: number) {
  const half = side / 2
  const wrap = (x: number) => ((x % side) + side) % side
  const delta = (x: number) => (x >= -half && x < half ? x : wrap(x + half) - half)
  const dist = (a: Point, b: Point) => Math.hypot(delta(a.x - b.x), delta(a.y - b.y))
  return { side, wrap, delta, dist }
}
const spaces = new Map<number, ReturnType<typeof create>>(sizes.map((n) => [n, create(n)]))
export function geometry(side: number) {
  const space = spaces.get(side)
  if (!space) throw Error('Недопустимый размер мира')
  return space
}
