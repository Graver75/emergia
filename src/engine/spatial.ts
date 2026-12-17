import type { World, Point, Ore } from './state'

// Immutable during a single sensing phase. Cell links use source indices so
// equal distances keep the original simulation order, including across seams.
export class Grid<T extends Point> {
  private readonly cells: number
  private readonly width: number
  private readonly heads: Int32Array
  private readonly next: Int32Array
  private readonly matches: Uint32Array
  constructor(
    readonly items: T[],
    side: number,
  ) {
    this.cells = Math.ceil(side / 160)
    this.width = side / this.cells
    this.heads = new Int32Array(this.cells ** 2).fill(-1)
    this.next = new Int32Array(items.length)
    this.matches = new Uint32Array(Math.ceil(items.length / 32))
    for (let i = 0; i < items.length; i++) {
      const p = items[i]
      const cell = this.cell(Math.floor(p.x / this.width), Math.floor(p.y / this.width))
      this.next[i] = this.heads[cell]
      this.heads[cell] = i
    }
  }
  private cell(x: number, y: number) {
    const n = this.cells
    return (((x % n) + n) % n) + n * (((y % n) + n) % n)
  }
  candidates(p: Point, r: number) {
    const n = this.cells,
      w = this.width
    const x0 = Math.floor((p.x - r) / w),
      y0 = Math.floor((p.y - r) / w)
    const x1 = Math.min(x0 + n - 1, Math.floor((p.x + r) / w)),
      y1 = Math.min(y0 + n - 1, Math.floor((p.y + r) / w))
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * 2 >= n * n) return this.items
    const matches = this.matches
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++)
        for (let i = this.heads[this.cell(x, y)]; i >= 0; i = this.next[i])
          matches[i >>> 5] |= 1 << (i & 31)
    // Enumerate low bits first instead of sorting or allocating one entry per match.
    const result: T[] = []
    for (let word = 0; word < matches.length; word++) {
      let bits = matches[word]
      if (!bits) continue
      matches[word] = 0
      while (bits) {
        result.push(this.items[word * 32 + 31 - Math.clz32(bits & -bits)])
        bits &= bits - 1
      }
    }
    return result
  }
}
const cachedVeins = new WeakMap<World, { revision: number; grid: Grid<Point & { o: Ore; c: Point }> }>()
function mineralIndex(w: World) {
  const revision = w.terrain?.revision
  const cached = cachedVeins.get(w)
  if (w.deposits && cached && cached.revision === revision) return cached.grid
  const grid = new Grid(
    w.ores.flatMap((o) => o.chunks.map((c) => ({ x: c.x, y: c.y, o, c }))),
    w.side,
  )
  if (w.deposits && revision !== undefined) cachedVeins.set(w, { revision, grid })
  return grid
}
export function sensingIndex(w: World, minimum = 128) {
  if (w.tanks.length < 4 && minimum) return
  // On compact maps with few observers building the grid can cost more than scanning.
  if (minimum && w.side <= 1600 && w.tanks.length <= 12) minimum = 512
  const grid = <T extends Point>(items: T[]) =>
    items.length >= minimum ? new Grid(items, w.side) : undefined
  const ore = w.ores.reduce((n, o) => n + o.chunks.length, 0) >= minimum ? mineralIndex(w) : undefined
  const loot = grid(w.loot),
    tanks = grid(w.tanks),
    shots = grid(w.shots)
  if (!ore && !loot && !tanks && !shots) return
  return {
    loot,
    tanks,
    shots,
    veins(p: Point, r: number) {
      if (!ore) return w.ores
      const list: Ore[] = []
      let previous: Ore | undefined
      for (const { o, c } of ore.candidates(p, r)) {
        if (o !== previous) {
          list.push({ id: o.id, chunks: [] })
          previous = o
        }
        list[list.length - 1].chunks.push(c)
      }
      return list
    },
  }
}
export type SensingIndex = ReturnType<typeof sensingIndex>
