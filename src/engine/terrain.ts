import type { World, Point } from './state'
import type { MapRecipe, Region } from './maps'
import { stream, uniform } from './random'
import { geometry } from './geometry'
import { contact } from './walls'
import { mote } from './physics'
import { fogCell } from '../beta/visibility'

export type ResourceSource = Point & {
  origin?: 'base' | 'oasis' | 'field'
  r: number
  capacity: number
  period: number
  next: number
  local: boolean
}
export type OreVein = { id: number; reserve: Point[]; kind: number }
export type MapDiagnostics = {
  rock: number
  large: number
  minor: number
  micro: number
  starter: number[]
}
export type Terrain = {
  /** Lab copies can only seed resources in the part seen by their colony. */
  revealed?: Uint8Array
  /** Protected cells carved for starter routes. Absent in older saves. */
  routes?: number[]
  bases: Point[]
  regions: Region[]
  sources: ResourceSource[]
  veins: OreVein[]
  /** Initial deposits, retained even after mining the last chunk. */
  largeVeins?: number[]
  diagnostics: MapDiagnostics
  revision: number
}
const tau = 2 * Math.PI
const along = (p: Point, a: number, r: number) => ({
  x: p.x + Math.cos(a) * r,
  y: p.y + Math.sin(a) * r,
})
function noise(random: () => number, n: number) {
  const field = Float32Array.from({ length: n * n }, () => random() * 2 - 1)
  const f = (i: number, j: number) => field[((j + n) % n) * n + ((i + n) % n)]
  const smooth = (t: number) => t * t * (3 - 2 * t)
  return (x: number, y: number) => {
    x *= n
    y *= n
    const i = Math.floor(x),
      j = Math.floor(y),
      u = smooth(x - i),
      v = smooth(y - j)
    return (
      (f(i, j) * (1 - u) + f(i + 1, j) * u) * (1 - v) + (f(i, j + 1) * (1 - u) + f(i + 1, j + 1) * u) * v
    )
  }
}
export function landscape(w: World, c: MapRecipe): Terrain {
  const rng = stream(c.seed),
    rand = () => uniform(rng),
    s = w.side,
    n = s / 32,
    { dist, delta } = geometry(s)
  const scale = Math.min(1, s / 3072),
    safe = Math.min(470, s * 0.19)
  const bases = [0.25, 0.75].flatMap((x) =>
    [0.25, 0.75].map((y) => ({
      x: Math.round((x * s + (rand() - 0.5) * s * 0.045) / 32) * 32,
      y: Math.round((y * s + (rand() - 0.5) * s * 0.045) / 32) * 32,
    })),
  )
  const near = (p: Point) => Math.min(...bases.map((b) => dist(p, b)))
  const point = (k: number) => ({ x: ((k % n) + 0.5) * 32, y: (Math.floor(k / n) + 0.5) * 32 })
  const key = (x: number, y: number) => ((x + n) % n) + ((y + n) % n) * n
  const regions: Region[] = [],
    sources: ResourceSource[] = [],
    veins: OreVein[] = []
  const relief = noise(rand, 7),
    detail = noise(rand, 24),
    mineral = noise(rand, 12),
    rich = noise(rand, 9)
  const rock = new Uint8Array(n * n),
    safePath = new Uint8Array(n * n)
  const inside = (p: Point, r = 20) => Math.min(p.x, p.y, s - p.x, s - p.y) > r
  const candidate = () => ({ x: rand() * s, y: rand() * s })
  const kinds = [3, 2, 1, 3, 2, 5, 4, 0, 1, 4, 5, 3, 2, 0].filter((k) => c.types.includes(k))
  const large = Math.max(4, Math.floor((10 + rand() * 5) * Math.min(1, s / 3200)))
  const minor = Math.max(5, Math.floor((24 + rand() * 17) * scale ** 2))
  for (let i = 0; i < large + minor; i++) {
    const big = i < large,
      kind = big ? kinds[i % kinds.length] : c.types[Math.floor(rand() * c.types.length)]
    let best = -Infinity,
      center = candidate()
    for (let j = 0; j < 90; j++) {
      const q = candidate(),
        d = near(q)
      const gap = Math.min(s * 0.27, ...regions.map((t) => dist(t, q) - t.r * 0.4))
      const field = (kind === 1 ? mineral : rich)(q.x / s, q.y / s)
      const score =
        gap +
        field * 70 * scale -
        Math.max(0, safe + scale * (big ? 260 : 80) - d) * 2 -
        Math.max(0, (big ? 340 : 120) * scale - Math.min(q.x, q.y, s - q.x, s - q.y)) * 1.6
      if (score > best) {
        best = score
        center = q
      }
    }
    const r = (big ? 380 + rand() * 205 : 90 + rand() * 135) * scale
    const outline = Array.from({ length: 48 }, (_, j) => {
      const a = (tau * j) / 48,
        q = along(center, a, r)
      return along(
        center,
        a,
        r * (0.96 + 0.29 * relief(q.x / s, q.y / s) + 0.14 * detail(q.x / s, q.y / s)),
      )
    })
    regions.push({ ...center, r, kind, outline })
  }
  // Build continuous rock, then smooth the cells before cutting galleries.
  for (let k = 0; k < rock.length; k++) {
    const p = point(k),
      x = p.x / s,
      y = p.y / s
    let value = relief(x, y) * 0.84 + detail(x, y) * 0.45 + rand() * 0.32
    for (const z of regions)
      if (z.kind === 3 || z.kind === 2 || z.kind === 5) {
        const d = dist(z, p) / z.r
        if (d < 1.15) value += Math.max(0, 1.18 - d) * (z.kind === 3 ? 2.3 : 1.55)
      }
    rock[k] = Number(c.density > 0 && value > 1.15 - 0.42 * c.density)
  }
  for (let pass = 0; pass < 2; pass++) {
    const prev = rock.slice()
    for (let k = 0; k < rock.length; k++) {
      let count = 0
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) count += prev[key((k % n) + x, Math.floor(k / n) + y)]
      rock[k] = Number(count >= 5)
    }
  }
  function carve(q: Point, r: number, protect = true) {
    const d = Math.ceil(r / 32)
    for (let j = -d; j <= d; j++)
      for (let i = -d; i <= d; i++) {
        const k = key(Math.floor(q.x / 32) + i, Math.floor(q.y / 32) + j)
        if (dist(point(k), q) <= r) {
          rock[k] = 0
          if (protect) safePath[k] = 1
        }
      }
  }
  function tunnel(a: Point, b: Point, width: number, bend: number) {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.max(1, Math.hypot(dx, dy)),
      steps = Math.ceil((len + Math.abs(bend) * 5) / 14)
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        u = bend * Math.sin(t * Math.PI) * (1 + 0.25 * Math.sin(t * tau))
      carve({ x: a.x + dx * t - (dy * u) / len, y: a.y + dy * t + (dx * u) / len }, width)
    }
  }
  for (const z of regions.slice(0, large)) {
    if (z.kind !== 3 && z.kind !== 2) continue
    const a = rand() * tau
    if (z.kind === 3) {
      const halls = Array.from({ length: 4 + Math.floor(rand() * 4) }, (_, j) =>
        along(z, a + j * 2.4, z.r * (0.14 + 0.53 * rand())),
      )
      halls.forEach((q, i) => {
        carve(q, Math.max(40, (0.12 + rand() * 0.16) * z.r))
        tunnel(q, halls[(i + 1) % halls.length], 34 + rand() * 24, z.r * (rand() - 0.5) * 0.24)
        if (i < 3) tunnel(q, along(z, a + i * 2.1, z.r * 1.3), 49 + rand() * 26, z.r * 0.18)
      })
    } else tunnel(along(z, a, z.r * 1.3), along(z, a + Math.PI, z.r * 1.3), 47 + rand() * 32, z.r * 0.35)
  }
  for (const b of bases) carve(b, safe + 16)
  // Fixed clearance along a bent ring joining all bases, including at maximum ore growth.
  for (const [i, j] of [
    [0, 1],
    [1, 3],
    [3, 2],
    [2, 0],
  ])
    tunnel(bases[i], bases[j], 83, (rand() - 0.5) * s * 0.17)
  let micro = 0
  if (c.density > 0 && s >= 2048 && c.types.includes(2)) {
    for (const z of regions.filter((z) => z.kind === 2)) {
      for (let j = 0; j < 120; j++) {
        const q = along(z, tau * rand(), z.r * (0.3 + 0.85 * rand())),
          x = Math.floor(q.x / 32),
          y = Math.floor(q.y / 32)
        if (!inside(q, 210) || near(q) < safe + 185) continue
        const vertical = rand() < 0.5
        const id = (i: number, j: number) => key(x + (vertical ? j : i), y + (vertical ? i : j))
        let ok = true
        for (let a = -4; a <= 4; a++) for (let h = -2; h <= 2; h++) if (safePath[id(a, h)]) ok = false
        if (!ok) continue
        for (let a = -4; a <= 4; a++)
          for (let h = -2; h <= 2; h++) {
            const k = id(a, h)
            rock[k] = Number(Math.abs(a) <= 2 && h !== 0)
            safePath[k] = 1
          }
        micro++
        break
      }
      if (micro >= 4) break
    }
  }
  // Keep rare terrain seeds within a playable coverage band. Move only existing edges.
  if (s === 4096 && c.density === 1 && c.types.length === 6) {
    let count = rock.reduce((x, y) => x + y, 0)
    const goal = Math.round(Math.max(0.135, Math.min(0.213, count / rock.length)) * rock.length)
    for (let pass = 0; pass < 12 && count !== goal; pass++) {
      const prev = rock.slice(),
        want = Number(count < goal)
      for (let j = 0; j < rock.length && count !== goal; j++) {
        const k = (j * 7919 + (c.seed % rock.length) + rock.length) % rock.length
        if (safePath[k] || prev[k] === want) continue
        const x = k % n,
          y = Math.floor(k / n)
        const adj = [
          prev[key(x - 1, y)],
          prev[key(x + 1, y)],
          prev[key(x, y - 1)],
          prev[key(x, y + 1)],
        ].filter((v) => v === want).length
        if (adj >= 1 && (adj >= 2 || detail(x / n, y / n) > -0.25 || pass > 2)) {
          rock[k] = want
          count += want ? 1 : -1
        }
      }
    }
  }
  w.walls = Array.from(rock.keys()).filter((k) => rock[k])
  // Reserve the entire mineral footprint before placement of any resources.
  const reserved: Point[] = []
  const free = (q: Point, r: number) =>
    inside(q, r) &&
    near(q) > safe + 16 &&
    !safePath[key(Math.floor(q.x / 32), Math.floor(q.y / 32))] &&
    !contact(w, q, r)
  for (const z of regions.filter((z) => z.kind === 1 || z.kind === 5)) {
    const crystal = z.kind === 5
    for (let i = 0; i < (z.r > 240 ? 3 : 1); i++) {
      let p: Point = z
      for (let j = 0; j < 60; j++) {
        p = along(z, rand() * tau, rand() * z.r)
        if (free(p, 22)) break
      }
      if (!free(p, 15)) continue
      const reserve: Point[] = []
      function walk(start: Point, a: number, len: number, branch: boolean) {
        let q = start
        for (let j = 0; j < len; j++) {
          a += (rand() - 0.5) * 0.66
          if (j === Math.floor(len / 2) && branch) walk(q, a + 1.1, Math.ceil(len * 0.48), false)
          for (let h = 0; h < (crystal ? 1 : 1 + Math.floor(rand() * 3)); h++) {
            const v = h ? along(q, a + ((h === 1 ? 1 : -1) * Math.PI) / 2, 17) : q
            if (free(v, 13) && !reserved.some((p) => dist(p, v) < 14)) {
              reserve.push(v)
              reserved.push(v)
            }
          }
          q = along(q, a, 17 + rand() * 4 + (rand() < 0.09 ? 22 : 0))
        }
      }
      walk(p, rand() * tau, crystal ? 3 + Math.floor(rand() * 5) : 5 + Math.floor(rand() * 14), !crystal)
      if (!reserve.length) continue
      const id = w.obj++
      veins.push({ id, reserve, kind: z.kind })
      w.ores.push({ id, chunks: reserve.slice(0, Math.ceil(reserve.length * 0.74)) })
    }
  }
  // Keep the old random draws (in particular starter caches) while connecting
  // the active section of each new vein, without exposing its extra reserve.
  if (w.worldId) {
    reserved.length = 0
    for (const vein of veins) {
      const ore = w.ores.find((o) => o.id === vein.id)!
      const chunks: Point[] = []
      for (const goal of ore.chunks) {
        const accept = (p: Point) => free(p, 13) && reserved.every((q) => dist(p, q) >= 14)
        const nearest = chunks.slice().sort((a, b) => dist(a, goal) - dist(b, goal))
        let next: Point | undefined
        if ((!nearest.length || dist(nearest[0], goal) < 19.8) && accept(goal)) next = goal
        for (const anchor of nearest) {
          if (next) break
          const a = Math.atan2(delta(goal.y - anchor.y), delta(goal.x - anchor.x))
          for (const offset of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.5, -2.5, 3]) {
            const p = along(anchor, a + offset, 18)
            if (accept(p)) {
              next = p
              break
            }
          }
        }
        if (next) {
          chunks.push(next)
          reserved.push(next)
        }
      }
      vein.reserve = chunks.slice()
      ore.chunks = chunks
    }
    w.ores = w.ores.filter((o) => o.chunks.length)
  }
  const add = (
    q: Point,
    r: number,
    capacity: number,
    seconds: number,
    local = false,
    origin: ResourceSource['origin'] = 'base',
  ) => {
    const period = Math.round(seconds * 60)
    if (c.resources > 0)
      sources.push({
        ...q,
        ...(w.worldId ? { origin } : {}),
        r,
        capacity: local
          ? 2
          : w.worldId && origin === 'base'
            ? capacity
            : Math.ceil(capacity * c.resources),
        local,
        period,
        next: period,
      })
  }
  for (const b of bases) {
    add(b, Math.min(180, safe - 10), 2, 30, true)
    const a = rand() * tau
    for (let j = 0; j < 7; j++)
      add(
        along(b, a + ((j + rand() * 0.47) * tau) / 7, ((290 + rand() * 108) * safe) / 470),
        Math.min(40, safe * 0.1),
        6,
        9,
      )
  }
  for (const z of regions) {
    const deep = near(z) > 900 && z.kind === 4
    for (let k = 0; k < (z.r > 240 ? 4 : 1); k++) {
      const q = along(z, rand() * tau, z.r * rand() * 0.84)
      if (near(q) > safe + 70)
        add(
          q,
          Math.min(128, z.r * 0.55),
          deep ? 15 : z.kind === 0 ? 4 : 7,
          deep ? 3 : 7 + rand() * 12,
          false,
          z.kind === 4 ? 'oasis' : 'field',
        )
    }
  }
  const diagnostics = {
    rock: w.walls.length / (n * n),
    large,
    minor,
    micro,
    starter: bases.map(() => 0),
  }
  const terrain: Terrain = { regions, bases, veins, sources, diagnostics, revision: 0 }
  const donors: { src: ResourceSource; p: Point }[] = []
  for (const source of sources) {
    for (let i = 0; i < (source.local ? 1 : source.capacity); i++)
      if (!seedMote(w, terrain, source, rand)) break
      else if (source.origin === 'field' && near(w.loot.at(-1)!) > safe)
        donors.push({ src: source, p: w.loot.at(-1)! })
  }
  if (w.worldId) {
    terrain.routes = Array.from(safePath.keys()).filter((k) => safePath[k])
    enrich(w, terrain, donors, rand)
  }
  diagnostics.starter = bases.map((b) => w.loot.filter((q) => dist(q, b) <= safe).length)
  return terrain
}
function enrich(
  w: World,
  terrain: Terrain,
  donors: { src: ResourceSource; p: Point }[],
  rand: () => number,
) {
  const targets = terrain.sources.filter((s) => s.origin === 'oasis')
  if (!targets.length) return
  // Transfer rate as well as storage, leaving the original mote in place if
  // every destination is full. Only replace XY so object identities stay put.
  const freq = new Map(terrain.sources.map((s) => [s, 1 / s.period]))
  const unitRate = new Map(terrain.sources.map((s) => [s, 1 / s.period / s.capacity]))
  let turn = 0
  for (let i = 2; i < donors.length; i += 5) {
    const { src, p } = donors[i]
    if (src.capacity < 2) continue
    for (let n = 0; n < targets.length; n++) {
      const to = targets[turn++ % targets.length]
      if (!seedMote(w, terrain, to, rand, true)) continue
      const dest = w.loot.pop()!
      p.x = dest.x
      p.y = dest.y
      src.capacity--
      to.capacity++
      const rate = unitRate.get(src)!
      freq.set(src, freq.get(src)! - rate)
      freq.set(to, freq.get(to)! + rate)
      break
    }
  }
  for (const [s, f] of freq) s.next = s.period = Math.max(1, Math.round(1 / f))
}
export function seedStock(w: World, r: Terrain) {
  for (const src of r.sources)
    for (let i = 0; i < (src.local ? 1 : src.capacity); i++)
      if (!seedMote(w, r, src, () => uniform(w.stream))) break
}
function seedMote(w: World, r: Terrain, src: ResourceSource, rand: () => number, transfer = false) {
  const { dist } = geometry(w.side)
  for (let j = 0; j < 24; j++) {
    const p = along(src, rand() * tau, src.r * Math.sqrt(rand()))
    if (r.revealed) {
      const k = Math.floor(p.y / fogCell) * (w.side / fogCell) + Math.floor(p.x / fogCell)
      if (!(r.revealed[k >> 3] & (1 << (k & 7)))) continue
    }
    if (Math.min(p.x, p.y, w.side - p.x, w.side - p.y) < 10 || contact(w, p, 7)) continue
    const d = Math.min(...r.bases.map((b) => dist(b, p)))
    if (
      transfer &&
      (d <= Math.min(470, w.side * 0.19) ||
        !r.regions.some((z) => z.kind === 4 && dist(z, p) < 0.9 * z.r))
    )
      continue
    if (src.local ? d < 55 : d < Math.min(250, w.side * 0.12)) continue
    if (
      r.veins.some((v) => v.reserve.some((q) => dist(q, p) < 20)) ||
      w.loot.some((q) => dist(p, q) < 12)
    )
      continue
    mote(w, p, true)
    return true
  }
  return false
}
export function replenish(w: World, r: Terrain, idle = false) {
  const { dist } = geometry(w.side)
  for (const src of r.sources) {
    if (w.ticks < src.next) continue
    const turns = idle ? 1 + Math.floor((w.ticks - src.next) / src.period) : 1
    src.next += turns * src.period
    const count = w.loot.filter((p) => p.ambient && dist(src, p) <= (src.local ? 230 : src.r)).length
    for (let i = 0; i < Math.min(turns, src.capacity - count); i++)
      if (!seedMote(w, r, src, () => uniform(w.stream))) break
  }
  if (w.worldId) return
  if (w.ticks % 900 === 0)
    for (const v of r.veins) {
      if (w.renewingVeins?.some((pending) => pending.id === v.id)) continue
      let o = w.ores.find((o) => o.id === v.id)
      if (o && o.chunks.length >= v.reserve.length) continue
      const p = v.reserve.find(
        (q) =>
          !o?.chunks.some((m) => dist(m, q) < 1) &&
          !contact(w, q, 12) &&
          !w.tanks.some((t) => dist(t, q) < 66) &&
          !w.loot.some((m) => dist(q, m) < 18),
      )
      if (!p) continue
      if (!o) {
        o = { id: v.id, chunks: [] }
        w.ores.push(o)
      }
      o.chunks.push({ x: p.x, y: p.y })
      r.revision++
    }
}
