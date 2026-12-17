import { type Point, type World } from './state'
import { stream, uniform } from './random'
import { contact } from './walls'
import { mote } from './physics'
import { geometry } from './geometry'

import { landscape } from './terrain'
export const templates = [
  'месторождение',
  'преграда',
  'коридор',
  'развилка',
  'поиск',
  'доставка',
] as const
export type Template = (typeof templates)[number]
export const biomes = ['Рассыпь', 'Рудный массив', 'Каньоны', 'Пещеры', 'Оазис', 'Кристаллы'] as const
export type Region = { kind: number; x: number; y: number; r: number; outline?: Point[] }
export type MapRecipe = {
  version: 1 | 2
  seed: number
  template: Template
  density: number
  resources: number
  types: number[]
}
export function recipe(seed: number, template: Template = 'месторождение'): MapRecipe {
  return { version: 2, seed, template, density: 1, resources: 1, types: [0, 1, 2, 3, 4, 5] }
}
export function reachable(w: World, origin: Point, radius: number, minerals: Point[] = []) {
  const n = w.side / 32,
    seen = new Uint8Array(n * n),
    key = (p: Point) => Math.floor(p.y / 32) * n + Math.floor(p.x / 32)
  // Block cells touched by a mature vein, including clearance between adjacent centers.
  const pad = Math.ceil((radius + 32) / 32)
  for (const p of minerals) {
    const x = Math.floor(p.x / 32),
      y = Math.floor(p.y / 32)
    for (let i = x - pad; i <= x + pad; i++)
      for (let j = y - pad; j <= y + pad; j++)
        if (Math.hypot(i * 32 + 16 - p.x, j * 32 + 16 - p.y) < radius + 14)
          seen[((j + n) % n) * n + ((i + n) % n)] = 2
  }
  const queue = [key(origin)]
  for (let i = 0; i < queue.length; i++) {
    const k = queue[i]
    if (seen[k]) continue
    const x = k % n,
      y = Math.floor(k / n)
    seen[k] = contact(w, { x: x * 32 + 16, y: y * 32 + 16 }, radius - 0.001) ? 2 : 1
    if (seen[k] === 1)
      queue.push(
        y * n + ((x + 1) % n),
        y * n + ((x + n - 1) % n),
        ((y + 1) % n) * n + x,
        ((y + n - 1) % n) * n + x,
      )
  }
  return (p: Point) => seen[key(p)] === 1
}
export function generate(w: World, c: MapRecipe) {
  const n = w.side / 32,
    rng = stream(c.seed),
    rand = () => uniform(rng),
    { dist } = geometry(w.side)
  if (
    (c.version !== 1 && c.version !== 2) ||
    !Number.isSafeInteger(c.seed) ||
    !templates.includes(c.template) ||
    ![c.density, c.resources].every((x) => Number.isFinite(x) && x >= 0 && x <= 2) ||
    !c.types.length ||
    !c.types.every((i) => Number.isInteger(i) && i >= 0 && i < (c.version === 1 ? 5 : 6))
  )
    throw Error('Проверьте параметры карты')
  w.mapRecipe = structuredClone(c)
  if (c.version === 2 && c.template === 'месторождение') {
    const terrain = (w.terrain = landscape(w, c))
    return { bases: terrain.bases, regions: terrain.regions, recipe: structuredClone(c) }
  }
  const regions: Region[] = [],
    walls = new Set<number>(),
    isArena = c.template === 'месторождение'
  const bases = isArena
    ? [0.25, 0.75].flatMap((x) => [0.25, 0.75].map((y) => ({ x: x * w.side, y: y * w.side })))
    : [{ x: w.side / 2 - 160, y: w.side / 2 }]
  const wall = (x: number, y: number) => {
    if (x < 0 || x >= n || y < 0 || y >= n) return
    const p = { x: x * 32 + 16, y: y * 32 + 16 }
    if (
      isArena &&
      (bases.some((b) => dist(p, b) < Math.min(320, w.side * 0.17)) ||
        bases.some((b) => Math.abs(p.x - b.x) < 80 || Math.abs(p.y - b.y) < 80))
    )
      return
    walls.add(y * n + x)
  }
  const ore: Point[] = [],
    loot: Point[] = []
  if (isArena) {
    const count = Math.max(3, Math.floor(w.side / 512))
    const shift = Math.floor(rand() * c.types.length)
    for (let i = 0; i < count * count; i++) {
      const x = Math.floor((((i % count) + 0.35 + 0.3 * rand()) * n) / count),
        y = Math.floor(((Math.floor(i / count) + 0.35 + 0.3 * rand()) * n) / count)
      const kind = c.types[(i + shift) % c.types.length],
        r = Math.floor((n / count) * 0.34)
      regions.push({ x: x * 32 + 16, y: y * 32 + 16, r: r * 32, kind })
      if (kind === 1) ore.push({ x: x * 32 + 16, y: y * 32 + 16 })
      if (kind === 2 && rand() < c.density) {
        for (let j = -r; j <= r; j++) {
          wall(x + j, y - 1)
          wall(x + j, y + 1)
        }
        loot.push({ x: x * 32 + 16, y: y * 32 + 16 })
      }
      if (kind === 3 && rand() < c.density) {
        for (let j = -r; j <= r; j++) {
          wall(x + j, y - r)
          wall(x - r, y + j)
          if (j < r - 2) wall(x + j, y + r)
        }
      }
      if (kind === 4)
        for (let k = 0; k < 14 * c.resources; k++)
          loot.push({
            x: x * 32 + 16 + (rand() - 0.5) * r * 48,
            y: y * 32 + 16 + (rand() - 0.5) * r * 48,
          })
    }
  } else {
    const m = n / 2
    if (c.template === 'преграда') for (let j = -2; j <= 2; j++) wall(m, m + j)
    if (c.template === 'коридор' || c.template === 'развилка')
      for (let j = -10; j <= 10; j++) {
        wall(m + j, m - 5)
        wall(m + j, m + 5)
        if (c.template === 'развилка' && Math.abs(j) < 3) wall(m, j + m)
      }
    w.home = bases[0]
    if (!['поиск', 'доставка'].includes(c.template))
      Object.assign(w.marker, { x: w.side / 2 + 160, y: w.side / 2, active: true })
    if (c.template === 'доставка') loot.push({ x: w.side / 2, y: w.side / 2 })
  }
  w.walls = [...walls]
  const valid = (r: number) => {
    const path = reachable(w, bases[0], r)
    return bases.every(path)
  }
  if (!valid(16) || !valid(32)) throw Error('Базы разъединены')
  for (const q of ore)
    if (!contact(w, q, 50) && bases.every((b) => dist(b, q) > 250)) {
      w.ores.push({
        id: w.obj++,
        chunks: Array.from({ length: 9 }, (_, i) => ({
          x: q.x + ((i % 3) - 1) * 18,
          y: q.y + (Math.floor(i / 3) - 1) * 18,
        })),
      })
    }
  if (isArena || c.template === 'поиск') {
    for (const b of bases)
      for (let j = 0; j < 20 * c.resources; j++) {
        const a = j * 2.4,
          r = 90 + rand() * 110
        loot.push({ x: b.x + r * Math.cos(a), y: b.y + r * Math.sin(a) })
      }
    for (let j = 0; j < ((w.side * w.side) / 50000) * c.resources; j++)
      loot.push({ x: rand() * w.side, y: rand() * w.side })
  }
  for (const p of loot)
    if (w.ores.every((o) => o.chunks.every((q) => dist(q, p) > 16))) mote(w, p, true)
  return { bases, regions, recipe: structuredClone(c) }
}
