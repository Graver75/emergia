import { baseSight, coverage, fogCell, unitSight } from '../beta/visibility'

// Keep the physical tape intact for replays. Only the recorded colony supplies
// vision, including when a training copy follows a different route.
function units(c, poses) {
  const owner = c.actors[c.tank].owner
  const sources = [{ ...c.bases[owner], r: baseSight }]
  for (const [id, x, y] of poses) {
    const actor = c.actors[id]
    if (actor.owner === owner && actor.version != null)
      sources.push({ x, y, r: unitSight(c.models[actor.version].spec) })
  }
  return sources
}

function withPilot(sources, pilot, optics) {
  // Old tapes recorded movement speed but not the optics upgrade.
  return pilot ? [...sources, { x: pilot.x, y: pilot.y, r: optics ?? 560 }] : sources
}

function chart(first, n, k, { x, y, r }) {
  const radius = r / fogCell
  const cx = x / fogCell - 0.5
  const cy = y / fogCell - 0.5
  for (let j = Math.ceil(cy - radius); j <= cy + radius; j++) {
    const row = ((j + n) % n) * n
    const half = Math.sqrt(Math.max(0, radius ** 2 - (cy - j) ** 2))
    for (let i = Math.ceil(cx - half); i <= cx + half; i++) {
      const cell = row + ((i + n) % n)
      if (first[cell] > k) first[cell] = k
    }
  }
}

const histories = new WeakMap()
function history(c) {
  if (histories.has(c)) return histories.get(c)
  // A single first-seen timestamp per cell supports random seeks, including
  // backwards, without leaking terrain through a frame from the future.
  const n = c.world.side / fogCell
  const first = new Float64Array(n * n).fill(Infinity)
  const frames = new Map()
  const owner = c.actors[c.tank].owner
  let team = units(c, [])
  for (const f of c.frames) {
    if (f.poses.length) team = units(c, f.poses)
    const sources = withPilot(team, f.pilots[owner], f.optics)
    if (f.poses.length) for (const source of sources) chart(first, n, f.k, source)
    frames.set(f.k, { sources, optics: f.optics, sees: coverage(c.world.side, sources) })
  }
  const result = { frames, first, n }
  histories.set(c, result)
  return result
}

export function visibleEvent(c, k, event) {
  const unit = event.unit ?? event.tank
  if (event.operator || (unit != null && unit !== c.tank && event.type !== 'drill')) return false
  if (unit === c.tank) return true
  const { x, y } = event.type === 'meteor-warning' ? event.meteor : event
  return history(c).frames.get(k).sees(x, y)
}

export function observedScene(c, state) {
  const { frames, first, n } = history(c)
  const recorded = frames.get(state.k)
  const owner = c.actors[c.tank].owner
  const sources = withPilot(units(c, state.poses), state.pilots[owner], recorded.optics)
  const sees = coverage(c.world.side, sources)
  const visible = (x, y) => recorded.sees(x, y) && sees(x, y)
  const point = ({ x, y }) => visible(x, y)
  const pair = ([x, y]) => visible(x, y)
  const living = state.living
  return {
    ...state,
    sight: { first, n, sources, recorded: recorded.sources },
    poses: state.poses.filter(([id, x, y]) => c.actors[id].owner === owner || visible(x, y)),
    pilots: state.pilots.map((p, i) => (p && (i === owner || point(p)) ? p : null)),
    loot: state.loot.filter(pair),
    oreBreaks: state.oreBreaks?.filter(point),
    shots: state.shots?.filter(pair),
    living: living && {
      nests: living.nests.filter(point),
      mobs: living.mobs.filter(point).map((m) => ({ ...m, limbs: m.limbs.filter(point) })),
      meteors: living.meteors.filter(point),
    },
    ores: (state.ores ?? c.world.ores)
      .map((o) => ({ chunks: o.chunks.filter(point) }))
      .filter((o) => o.chunks.length),
  }
}
