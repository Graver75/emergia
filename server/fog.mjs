import { serialize, deserialize } from 'node:v8'
import { colonySight } from '../src/beta/operator.ts'
import { coverage, fogCell } from '../src/beta/visibility.ts'
import { geometry } from '../src/engine/geometry.ts'
import { launchAngle } from '../src/engine/state.ts'

// Each map shares one index across its colonies. Rebuild only on mining or
// meteor impacts, rather than matching every known crystal against a whole vein.
const indices = new WeakMap()
function oreIndex(w) {
  const cached = indices.get(w)
  if (cached && cached.revision === w.terrain?.revision) return cached.ores
  const ores = new Map()
  for (const { id, chunks } of w.ores) {
    const points = new Map()
    for (const { x, y } of chunks) points.set(x + ',' + y, { x, y })
    ores.set(id, points)
  }
  indices.set(w, { revision: w.terrain?.revision, ores })
  return ores
}

// This record belongs to (colony, map), never to a slot or the shared replay tape.
// One permanent bit per 16x16 square costs 8 KiB for the standard arena.
export class Survey {
  constructor(a, state) {
    this.n = a.w.side / fogCell
    this.chart = state ? deserialize(state) : {
      bits: new Uint8Array(this.n * this.n / 8),
      bases: [],
      nests: new Map(),
      ores: new Map(),
      regions: new Set(),
      walls: new Set(),
    }
    this.solid = new Set(a.w.walls)
    this.pending = {}
    this.dirty = false
  }

  coverage() {
    const { bits } = this.chart
    let explored = 0
    for (let byte of bits) {
      while (byte) {
        byte &= byte - 1
        explored++
      }
    }
    return { explored, cells: this.n * this.n }
  }

  save() {
    if (!this.dirty) return
    this.dirty = false
    return serialize(this.chart)
  }

  // Saved per colony and map. Older surveys only recorded the colony's unique name.
  previousBase(player) {
    return this.chart.homeIndex ?? this.chart.bases.findIndex(base => base?.name === player.name)
  }

  reveal({x, y, r}) {
    const { n, chart, pending } = this
    const radius = r / fogCell
    const cx = x / fogCell - 0.5
    const cy = y / fogCell - 0.5
    for (let j = Math.ceil(cy - radius); j <= cy + radius; j++) {
      const row = (j + n) % n
      const half = Math.sqrt(Math.max(0, radius * radius - (j - cy) ** 2))
      for (let i = Math.ceil(cx - half); i <= cx + half; i++) {
        const col = (i + n) % n
        const k = row * n + col
        const bit = 1 << (k & 7)
        if (chart.bits[k >> 3] & bit) continue
        chart.bits[k >> 3] |= bit
        ;(pending.cells ??= []).push(k)
        const wall = (row >> 1) * (n >> 1) + (col >> 1)
        if (this.solid.has(wall) && !chart.walls.has(wall)) {
          chart.walls.add(wall)
          ;(pending.walls ??= []).push(wall)
        }
      }
    }
  }

  // A vein can cross the boundary. Remember each crystal independently, including
  // its disappearance only when the old position is actually seen again.
  minerals(w, sees) {
    const { ores } = this.chart
    const changed = (id) => (this.pending.veins ??= new Set()).add(id)
    const existing = oreIndex(w)
    for (const [id, points] of ores) {
      const actual = existing.get(id)
      for (const [key, p] of points) {
        if (actual?.has(key) || !sees(p.x, p.y)) continue
        points.delete(key)
        changed(id)
      }
      if (!points.size) ores.delete(id)
    }
    for (const [id,chunks] of existing) {
      let points = ores.get(id)
      for (const [key,point] of chunks) {
        if (points?.has(key) || !sees(point.x,point.y)) continue
        if (!points) ores.set(id, points = new Map())
        points.set(key, point)
        changed(id)
      }
    }
  }

  observe(a, p) {
    const {w, map} = a
    const sources = colonySight(a,p)
    const sees = coverage(w.side, sources)
    const {dist} = geometry(w.side)
    const {chart, pending} = this
    const moved = !this.sources || this.sources.length !== sources.length ||
      sources.some(({x,y,r}, i) => {
        const s = this.sources[i]
        return x !== s.x || y !== s.y || r !== s.r
      })
    this.sources = sources
    if (moved) {
      for (const s of sources) this.reveal(s)
      for (const [i,z] of map.regions.entries()) {
        if (chart.regions.has(i) || !sources.some(s => dist(s,z) <= s.r + 1.6*z.r)) continue
        chart.regions.add(i)
        ;(pending.regions ??= []).push(z)
      }
    }
    if (moved || this.revision !== w.terrain?.revision) {
      this.minerals(w, sees)
      this.revision = w.terrain?.revision
    }
    const home = a.players.indexOf(p)
    if (p.slots?.length && (chart.launchAngles?.length !== p.slots.length ||
        p.slots.some(({id}, i) => chart.launchAngles[i] !== launchAngle(id)))) {
      chart.launchAngles = p.slots.map(({id}) => launchAngle(id))
      this.dirty = true
    }
    if (chart.homeIndex !== home) {
      chart.homeIndex = home
      this.dirty = true
    }
    map.bases.forEach(({x,y}, i) => {
      const old = chart.bases[i]
      const visible = sees(x,y)
      // We know we left this site even through fog. Never reveal its new occupant
      // until it is in sight, and keep everyone else's last known positions.
      if (!visible && old?.name !== p.name) return
      const name = visible && a.players[i]?.key ? a.players[i].name : undefined
      if (old?.name === name && (!old || (old.x === x && old.y === y))) return
      chart.bases[i] = name ? {x,y,name} : null
      pending.bases = chart.bases
    })
    for (const {id,x,y,stock} of w.living?.nests ?? []) {
      if (!sees(x,y) || chart.nests.get(id)?.stock === stock) continue
      chart.nests.set(id,{id,x,y,stock})
      pending.nests = [...chart.nests.values()]
    }
    for (const [id,n] of chart.nests) {
      if (sees(n.x,n.y) && !w.living?.nests.some(m => m.id === id)) {
        chart.nests.delete(id)
        pending.nests = [...chart.nests.values()]
      }
    }
    if (Object.keys(pending).length) this.dirty = true
  }

  // An idle client always resumes from a fresh scene.
  discardDelta() {
    this.pending = {}
  }

  veins(ids) {
    return Array.from(ids, id => ({id, chunks: Array.from(this.chart.ores.get(id)?.values() ?? [])}))
  }

  scene(a) {
    const {bits,bases,walls,regions,ores,nests} = this.chart
    return {
      protocol: 2, side: a.w.side,
      map: {bases, regions: Array.from(regions, i => a.map.regions[i])},
      walls: [...walls], ores: this.veins(ores.keys()),
      fog: {sources: this.sources, mask: Buffer.from(bits).toString('base64'), nests:[...nests.values()]},
    }
  }

  // A lesson is a copy of the owner's discoveries. Never hand a browser the
  // generating recipe, unobserved deposits, player list or dormant world state.
  lesson(a, player, live = false) {
    const {w, map} = a
    const {bits, walls, regions, ores} = this.chart
    const {side} = w
    if (bits.length * 8 !== this.n * this.n || !bits.some(Boolean)) return null
    const {wrap} = geometry(side)
    const explored = ({x,y}) => {
      const k = Math.floor(wrap(y) / fogCell) * this.n + Math.floor(wrap(x) / fogCell)
      return !!(bits[k >> 3] & (1 << (k & 7)))
    }
    const index = live ? a.players.indexOf(player) : this.previousBase(player)
    const base = live ? map.bases[index] : this.chart.bases[index] ?? map.bases[index]
    if (!base || !explored(base)) return null
    const point = ({x,y}) => ({x,y})
    // The survey already shares these outlines with the map. A visible edge
    // still belongs to the biome even when its centre is beyond the mask.
    const remembered = Array.from(regions, i => map.regions[i]).filter(Boolean)
    const sees = live ? coverage(side, colonySight(a, player)) : () => false
    return {
      side, live, home: point(base), mask: Buffer.from(bits).toString('base64'),
      launchAngles: this.chart.launchAngles ?? [],
      walls: [...walls],
      ores: this.veins(ores.keys()).map(({id, chunks}) => ({
        id, chunks: chunks.filter(explored).map(point),
      })).filter(v => v.chunks.length),
      regions: remembered.map(({x, y, kind, r, outline}) => ({
        x, y, kind, r, ...(outline ? {outline: outline.map(point)} : {}),
      })),
      sources: (w.terrain?.sources ?? []).filter(explored).map(({x,y,r,origin,period,capacity,local,next}) => ({
        x, y, r, origin, period, capacity, local, next: Math.max(0, next - w.ticks),
      })),
      loot: live ? w.loot.filter(m => !m.spores && !m.lure && explored(m) && sees(m.x,m.y))
        .map(({x, y, ambient, amount, vx, vy}) => ({x, y, ambient, amount,
          ...(vx || vy ? {vx, vy} : {})})) : [],
    }
  }

  delta() {
    const updates = this.pending
    this.discardDelta()
    if (updates.veins) updates.veins = this.veins(updates.veins)
    return { sources: this.sources, ...updates }
  }
}

// The room retains the public scoreboard. Only the owner's operational data
// and objects in current sight may enter the player's live stream.
export function project(state, fog, owner, side) {
  const sees = coverage(side, fog.sources)
  const point = q => sees(q.x, q.y)
  const pair = ([x,y]) => sees(x,y)
  const {living} = state
  const oreBreaks = state.oreBreaks?.filter(point)
  return {
    ...state,
    oreBreaks: oreBreaks?.length ? oreBreaks : undefined,
    ...(state.loot && { loot: state.loot.filter(pair) }),
    fog,
    players: state.players.map((p,i) => i === owner ? p : {
      name:p.name, total:p.total, count:p.count,
      pilot: p.pilot && point(p.pilot) ? p.pilot : undefined,
    }),
    tanks: state.tanks.filter(t => t[3] === owner || sees(t[1],t[2])),
    shots: state.shots.filter(pair),
    sporeLoot: state.sporeLoot.filter(pair),
    living: living && {
      nests: living.nests.filter(point),
      mobs: living.mobs.filter(point).map(({target,work, ...m}) => m),
      meteors: living.meteors.filter(point),
    },
  }
}

export function visibleLoot(all, last, side, sources) {
  const sees = coverage(side, sources)
  const visible = new Map(), diff = [], gone = []
  for (const [id, row] of all) {
    if (!sees(row[1],row[2])) continue
    visible.set(id,row)
    if (last?.get(id) !== row) diff.push(row)
  }
  if (last) for (const id of last.keys()) if (!visible.has(id)) gone.push(id)
  return {visible,diff,gone}
}
