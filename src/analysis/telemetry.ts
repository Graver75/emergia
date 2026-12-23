import type { Net } from '../brain/net'
import type { Mode, Point, Tank, World } from '../engine/state'
import type { Terrain } from '../engine/terrain'
import { geometry } from '../engine/geometry'

// A sample starts just before inference. Its event counters belong to the
// subsequent physics interval, which can include a held action on later ticks.
export type DecisionSample = {
  tick: number
  decision: number
  x: number
  y: number
  vx: number
  vy: number
  angle: number
  hp: number
  material: number
  spores: number
  boostTicks: number
  gunHeat: number
  gunLocked: boolean
  gunCooldown: number
  drillHeat: number
  drillLocked: boolean
  contact: boolean
  wall: boolean
  samples?: Tank['samples']
  fx: number
  fy: number
  boost: number
  action: number[]
  inputs: number[]
  prior?: number[]
  picked: number
  delivered: number
  pickedSpores: number
  deliveredSpores: number
  healed: number
  boostStarted: boolean
  boostAt?: number
  fired: boolean
  pickup?: boolean
  endTick: number
  endX: number
  endY: number
  endHp: number
}

export type DecisionTrace = {
  current?: DecisionSample
  history: DecisionSample[]
  side: number
  mode: Mode | 'species'
  gap?: boolean
  home?: Point
  loot?: (Point & { kind: string })[]
  worldId?: World['worldId']
  arena?: string
  run?: string
  canReplay?: boolean
}

type Capture = {
  unit: Tank
  trace: DecisionTrace
  // Only lab networks can change weights while being watched.
  net?: Net
  until: number
  serial: number
  shots: number
  owner?: string
  nextStart?: number
  snapshots?: World[]
}
type Targets = Map<number, Capture>
// Never persist observers inside a world, clone them into experiments or hash
// them as part of the game state.
const observing = new WeakMap<World, Targets>()
const sessions = new WeakMap<object, World>()
const limit = 300
let generation = 0

function fresh(w: World, mode: DecisionTrace['mode']): DecisionTrace {
  return {
    side: w.side,
    worldId: w.worldId,
    mode,
    history: [],
    run: String(++generation),
  }
}
function open(w: World, unit: Tank, owner?: string) {
  const targets = observing.get(w) ?? new Map<number, Capture>()
  const c: Capture = {
    unit,
    owner,
    until: Infinity,
    serial: 0,
    shots: unit.shots,
    trace: fresh(w, owner ? 'frozen' : w.mode),
  }
  targets.set(unit.id, c)
  observing.set(w, targets)
  return c
}
export function watchLab(session: object, w: World, unit?: Tank) {
  const last = sessions.get(session)
  if (!unit && !last) return
  if (last && last !== w) observing.delete(last)
  const existing = unit && observing.get(w)?.get(unit.id)
  if (existing && existing.unit === unit) return existing
  observing.delete(w)
  sessions.delete(session)
  if (unit) {
    sessions.set(session, w)
    return open(w, unit)
  }
}
export function newLabAttempt(w: World) {
  const targets = observing.get(w)
  if (!targets) return
  for (const c of targets.values()) {
    if (c.owner) continue
    c.trace = fresh(w, w.mode)
    c.snapshots = undefined
    c.nextStart = undefined
    c.net = undefined
  }
}

// Private per-owner moving window. A disconnected client stops consuming
// resources after the lease expires, even when the close message was lost.
export function watchExpedition(w: World, unit: Tank, owner: string, since: number) {
  const active = observing.get(w)
  if (active)
    for (const [id, c] of active) {
      if (c.owner === owner && c.unit !== unit) active.delete(id)
    }
  const prior = active?.get(unit.id)
  const c = prior?.unit === unit && prior.owner === owner ? prior : open(w, unit, owner)
  c.until = w.ticks + 120
  const history = c.trace.history.filter((s) => s.tick >= since).slice(-16)
  // Include the last already seen decision so its final events replace the
  // partial sample in the browser, even on a poll with no new decision.
  return { ...c.trace, history, current: undefined }
}
export function activeTargets(w: World) {
  return observing.get(w)
}

// On large maps the static survey, routes and vein reserves dwarf the
// changing state. Keep one private copy per terrain revision between scans.
const terrainCopies = new WeakMap<Terrain, Terrain>()
function copyTerrain(terrain: Terrain) {
  let base = terrainCopies.get(terrain)
  if (!base || base.revision !== terrain.revision) {
    base = structuredClone({ ...terrain, sources: [] })
    terrainCopies.set(terrain, base)
  }
  return { ...base, sources: terrain.sources.map((source) => ({ ...source })) }
}

// Keep a small number of private, pre-scan starts. A replay uses frozen
// policies. Training tapes, optimisation rows and accumulated UI statistics
// are neither needed nor safe to copy into every start.
export function saveStart(w: World, c: Capture) {
  const now = performance.now()
  if (c.nextStart && now < c.nextStart) return
  const worlds = (c.snapshots ??= [])
  // Keep the immutable import blueprint once. Reports, in contrast, are
  // mutable radio messages and an actual input on the next scan.
  const snapshot: World = structuredClone({
    ...w,
    chart: undefined,
    terrain: undefined,
    loot: [],
    walls: [],
    ores: [],
    queue: [],
    popups: [],
    groups: w.groups.map((g) => ({
      ...g,
      obs: [],
      held: [],
      history: {},
      stats: {},
      sharing: undefined,
      demo: {
        ...g.demo,
        recording: undefined,
        replay: [],
        pending: [],
        guard: undefined,
        report: undefined,
        backup: null,
        practice: { ...g.demo.practice, remaining: 0 },
      },
    })),
    tanks: w.tanks.map((t) => ({
      ...t,
      l: { ...t.l, rows: [] },
      lesson: undefined,
      trail: undefined,
    })),
  })
  snapshot.chart = w.chart
  if (w.terrain) snapshot.terrain = copyTerrain(w.terrain)
  snapshot.walls = w.walls.slice()
  snapshot.ores = w.ores.map((ore) => ({ ...ore, chunks: ore.chunks.map((c) => ({ ...c })) }))
  snapshot.loot = w.loot.map((m) => ({ ...m, seenBy: m.seenBy.slice(), takenBy: m.takenBy.slice() }))
  worlds.push(snapshot)
  if (worlds.length > 5) worlds.shift()
  // Keep the five starts for about 150 ms on small maps. On heavy maps
  // prefer a missing start to spending the worker budget copying scenes.
  c.nextStart = now + Math.max(30, 10 * (performance.now() - now))
}

export function recordedStart(w: World, run: string, id: number, tick: number) {
  const c = observing.get(w)?.get(id)
  if (!c || c.trace.run !== run) return
  return c.snapshots?.find((start) => start.ticks === tick)
}

function samePolicy(a: Net, b: Net) {
  if (JSON.stringify(a.s) !== JSON.stringify(b.s)) return false
  for (const key in a.p) {
    const x = a.p[key],
      y = b.p[key]
    if (!y || x.length !== y.length) return false
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  }
  return true
}

export function beforeDecision(c: Capture, w: World, t: Tank, obs: Float32Array) {
  if (c.unit !== t) return
  const mode = c.owner ? 'frozen' : t.id === w.teacher ? 'manual' : w.mode
  const net = t.l.b
  const changed = !c.owner && (!c.net || !samePolicy(c.net, net))
  if (changed || c.trace.mode !== mode || w.ticks <= (c.trace.current?.tick ?? -1)) {
    c.trace = fresh(w, mode)
    if (changed) c.net = structuredClone(net)
  }
  if (c.net && !changed && net.s.activations[0] === 'gru')
    c.net = {
      ...c.net,
      memory: net.memory?.slice(),
      lastMemory: net.lastMemory?.slice(),
      gates: net.gates?.slice(),
      history: net.history?.slice(),
    }
  const sample: DecisionSample = {
    tick: w.ticks,
    decision: c.owner ? t.decisionNo! : ++c.serial,
    x: t.x,
    y: t.y,
    vx: t.vx,
    vy: t.vy,
    angle: t.angle,
    hp: t.hp,
    material: t.material,
    spores: t.spores ?? 0,
    boostTicks: t.boostTicks ?? 0,
    gunHeat: t.gunHeat ?? 0,
    gunLocked: !!t.gunLocked,
    gunCooldown: t.cd[0],
    drillHeat: t.drillHeat ?? 0,
    drillLocked: !!t.drillLocked,
    contact: !!t.hullContact,
    wall: !!t.wallTicks,
    samples: t.samples && { ...t.samples },
    fx: 0,
    fy: 0,
    boost: 0,
    action: [],
    inputs: net.s.wires.map((i) => obs[i]),
    prior:
      net.s.activations[0] === 'gru'
        ? Array.from(net.memory ?? new Float32Array(net.s.hidden[0]))
        : undefined,
    picked: 0,
    delivered: 0,
    pickedSpores: 0,
    deliveredSpores: 0,
    healed: 0,
    boostStarted: false,
    fired: false,
    endTick: w.ticks,
    endX: t.x,
    endY: t.y,
    endHp: t.hp,
  }
  c.shots = t.shots
  c.trace.current = sample
  c.trace.canReplay = c.snapshots?.at(-1)?.ticks === w.ticks
  const h = c.trace.history
  h.push(sample)
  while (h.length > (c.owner ? 16 : limit) || h[0].tick < w.ticks - 1800) h.shift()
}

export function afterPhysics(w: World) {
  const targets = observing.get(w)
  if (!targets) return
  for (const [id, c] of targets) {
    if (w.ticks > c.until || !w.tanks.includes(c.unit)) {
      targets.delete(id)
      continue
    }
    const t = c.unit,
      s = c.trace.current
    if (!s) continue
    if (s.tick === w.ticks - 1) {
      s.fx = t.action[0]
      s.fy = t.action[1]
      s.boost = t.action[14] ?? 0
      s.action = Array.from(t.action)
    }
    s.fired ||= t.shots > c.shots
    s.wall ||= !!t.wallTicks
    s.contact ||= !!t.hullContact
    if (t.contactDecision?.tick === w.ticks) s.pickup = t.contactDecision.take
    s.healed += t.healed ?? 0
    s.endTick = w.ticks
    s.endX = t.x
    s.endY = t.y
    s.endHp = t.hp
  }
  if (!targets.size) observing.delete(w)
}

export function transferEvent(
  w: World,
  t: Tank,
  key: 'picked' | 'pickedSpores' | 'delivered' | 'deliveredSpores' | 'healed',
  amount: number,
) {
  const s = observing.get(w)?.get(t.id)?.trace.current
  if (s) s[key] += amount
}
export function boostEvent(w: World, t: Tank) {
  const s = observing.get(w)?.get(t.id)?.trace.current
  if (s) {
    s.boostStarted = true
    s.boostAt = w.ticks
  }
}

export function nearby(trace: DecisionTrace, home?: Point | null, loot?: (Point & { kind: string })[]) {
  const from = trace.current
  if (!from) return trace
  const { delta } = geometry(trace.side)
  const range = (p: Point) => delta(p.x - from.x) ** 2 + delta(p.y - from.y) ** 2
  const local = loot?.filter((p) => range(p) <= 600 * 600).sort((a, b) => range(a) - range(b))
  return {
    ...trace,
    home: home ? { x: home.x, y: home.y } : undefined,
    loot: local?.slice(0, 30).map(({ x, y, kind }) => ({ x, y, kind })),
  }
}

// Called only on the owning client. Never send live world objects or another
// colony's unit details with an observation.
export function mergeTrace(previous: DecisionTrace | undefined, delta: DecisionTrace): DecisionTrace {
  const h =
    previous?.run === delta.run && previous?.arena === delta.arena
      ? (previous?.history.slice() ?? [])
      : []
  let gap = !!(h.length && previous?.gap)
  for (const sample of delta.history) {
    const old = h.at(-1)
    if (old && sample.tick < old.tick) continue
    if (old?.tick === sample.tick) h.pop()
    else if (old && sample.decision !== old.decision + 1) {
      gap = true
      h.length = 0
    }
    h.push(sample)
  }
  const current = h.at(-1)
  while (current && (h.length > limit || h[0].tick < current.tick - 1800)) h.shift()
  return { ...delta, current, history: h, gap }
}

// Explicit user action. Saving is the existing archive operation and uses the
// same quotas, ownership checks and confirmation as a normal episode.
type ExpeditionCopy = import('./decision').DecisionFrame['decisionCopy']
const pendingClips = new WeakMap<
  object,
  Promise<{ clip: any; id: string; start: number; end: number }>
>()
export function readDiagnosticClip(copy: ExpeditionCopy) {
  // Selecting a previous moment creates a new frame around the same row.
  // Running another probe there must not add another archive entry.
  const key = copy.telemetry?.current ?? copy
  const pending = pendingClips.get(key)
  if (pending) return pending
  const task = captureClip(copy)
  pendingClips.set(key, task)
  task.catch(() => pendingClips.delete(key))
  return task
}

async function captureClip(copy: ExpeditionCopy) {
  const sample = copy.telemetry?.current
  if (copy.source !== 'expedition' || !copy.uid || !sample || copy.tick !== sample.tick)
    throw Error('Для записи дождись решения юнита в экспедиции.')
  const now = await fetch('/api/me').then((r) => r.json())
  if (now.uid !== copy.uid || (copy.telemetry?.arena && now.arena !== copy.telemetry.arena))
    throw Error('Открыта другая экспедиция.')
  const id = crypto.randomUUID()
  const tick = sample.tick
  async function episode(action: string) {
    const res = await fetch('/api/episodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        id,
        tank: copy.unit,
        decisionTick: tick,
        arena: copy.telemetry?.arena,
        version: copy.version,
      }),
    })
    const data = await res.json()
    if (!res.ok || data.error) throw Error(data.error || 'Запись недоступна.')
    return data
  }
  await episode('save')
  const { data } = await episode('read')
  const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const clip = await new Response(
    new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip')),
  ).json()
  const row = clip.frames.find((f: any) => f.k === tick)?.commands.find((r: any) => r[0] === copy.unit)
  if (
    clip.tank !== copy.unit ||
    clip.actors[clip.tank].version !== copy.version ||
    tick < clip.start ||
    tick > clip.end ||
    !row?.[2] ||
    copy.net.s.wires.some((wire, i) => row[2][wire] !== sample.inputs[i])
  )
    throw Error('Эпизод сохранён, но в нём нет выбранного решения. Выбери новый момент.')
  const end = Math.min(clip.end, tick + 299)
  return { clip, id, start: Math.max(clip.start, end - 299), end }
}
