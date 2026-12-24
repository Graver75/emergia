import { shareReward } from './crew'
import { contact } from './walls'
import { widthOf, extent, pods } from './design'
import { track, protectedTank } from './rules'
import { stream, uniform, type Stream } from './random'
import defaults from '../protocol/defaults.json'
import { actionWidth, resetMemory, create, type Net, type RNG, type Step } from '../brain/net'
import { group, life, type Lesson } from '../training/population'
import { selfEvent } from '../training/selfLearning'
export const dt = 1 / 60,
  turn = (4 * Math.PI) / 180,
  half = (33.5 * Math.PI) / 180,
  tau = Math.PI * 2
export const sporeSpeed = 24
export const north = (3 * Math.PI) / 2
// Consume the usual random draw even for fixed hulls to preserve seeded world layouts.
export const initialHeading = (b: Net, sampled: number) => (b.cont.includes(2) ? sampled : north)
import { geometry } from './geometry'
export const { wrap, delta, dist } = geometry(1600)
export const angle = (x: number) => ((((x + Math.PI) % tau) + tau) % tau) - Math.PI
export const clamp = (n: number, min = -1, max = 1) => Math.max(min, Math.min(n, max))
export type Point = { x: number; y: number }
export type Mote = Point & {
  lots?: import('./provenance').Lot[]
  spores?: number
  amount?: number
  id: number
  vx: number
  vy: number
  source?: number
  seenBy: number[]
  takenBy: number[]
  ambient: boolean
  lure: boolean
  kind: string
}
export type Projectile = Point & {
  migo?: boolean
  damage?: number
  id: number
  vx: number
  vy: number
  x0: number
  y0: number
  species: number
  owner: number
  demo?: Lesson
  decision?: Step
  bolt: boolean
  ambient: boolean
  left: number
  ended: boolean
}
export type Ore = { id: number; chunks: (Point & { core?: true; hasSpore?: boolean; wear?: number; workers?: import('./provenance').Contribution[] })[] }
/** Only the mined crystals, kept out of the active ore and the render snapshot. */
export type VeinRenewal = Ore & { at: number; spore?: number; blocked?: boolean; miner?: number }
export type Mode = 'train' | 'random' | 'manual' | 'frozen'
export type Control = {
  fx: number
  fy: number
  mount1?: boolean
  mount2?: boolean
  mount3?: boolean
  mount4?: boolean
  aim?: Point
  fire?: boolean
  boost?: boolean
  drill?: boolean
  drillPower?: number
  pickup?: boolean
  bolt?: boolean
  heal?: boolean
  divide?: boolean
}
export function world(seed = 1, id = 'material', name = 'материал', nets?: Net[], side = 1600) {
  geometry(side)
  const rng = { seed }
  const sheet = structuredClone(defaults.snapshot.sheet)
  const groups = (nets ?? defaults.starter.map((s) => create(structuredClone(s), rng))).map(group)
  const w = {
    worldId: undefined as import('../beta/worlds').WorldId | undefined,
    living: undefined as import('./living').LivingState | undefined,
    sporeDeposits: undefined as number[] | undefined,
    deliveredSpores: 0,
    livingEvents: [] as import('./cargo').LivingEvent[],
    terrain: undefined as import('./terrain').Terrain | undefined,
    chart: undefined as import('./chart').Chart | undefined,
    mapRecipe: undefined as import('./maps').MapRecipe | undefined,
    walls: [] as number[],
    ground: [] as (Point & { kind: 'sand' | 'moss' | 'ice'; r: number })[],
    side,
    id,
    name,
    enabled: true,
    seed,
    stream: stream(seed),
    rng,
    sheet,
    rewardsEnabled: true,
    groups,
    mode: 'train' as Mode,
    ticks: 0,
    time: 0,
    next: 1,
    obj: 1,
    tanks: [] as Tank[],
    loot: [] as Mote[],
    ores: [] as Ore[],
    renewingVeins: [] as VeinRenewal[] | undefined,
    shots: [] as Projectile[],
    popups: [] as { id: number; x?: number; y?: number; amount: number; time: number; reason: string }[],
    queue: [] as number[],
    teacher: null as number | null,
    pressed: {} as Partial<Control>,
    lessonSettings: { interval: 2, record: true, immortal: false, penalty: 2 },
    adaptive: undefined as import('./adaptive').AdaptiveState | undefined,
    crew: undefined as import('./crew').Crew | undefined,
    crewState: undefined as import('./crew').CrewState | undefined,
    examSeed: undefined as number | undefined,
    examBefore: undefined as Net[] | undefined,
    previousReview: undefined as import('../assistant/courseReview').Review | undefined,
    objectives: undefined as import('./objectives').Objectives | undefined,
    escort: undefined as import('./escort').EscortState | undefined,
    demoGuide: undefined as { goal: string; returnHome: boolean; followMarker: boolean } | undefined,
    practiceStage: undefined as import('../assistant/courseReview').Exercise | undefined,
    curriculum: undefined as import('../assistant/courseReview').Exercise[] | undefined,
    review: undefined as import('../assistant/courseReview').Review | undefined,
    course: undefined as {
      id: string; thread: string; index: number; count: number
      goal: string; returnHome: boolean; followMarker: boolean
      picked: number; delivered: number; cuts: number; reached: boolean; demonstrations?: number; finalRetry?: boolean
    } | undefined,
    operator: null as null | (Point & { vx: number; vy: number; angle: number }),
    piloting: false,
    bases: undefined as Point[] | undefined,
    deposits: undefined as number[] | undefined,

    home: null as Point | null,
    delivered: 0,
    drill: null as null | {
      series?: boolean[]
      flash: boolean
      wait: number
      distance: number
      level: number
      wins: number
      attempts: number
      start: number
      loaded: boolean
      cargo?: number
      scatter?: boolean
      auto: boolean
      last: number
    },
    reports: [] as (Point & { from: number; at: number })[],
    marker: { active: false, x: 0, y: 0, vx: 0, vy: 0, at: -1, targets: null as number[] | null },
    miningRoute: undefined as { returnHome: boolean; followMarker: boolean } | undefined,
    nextPenalty: 0,
    control: { fx: 0, fy: 0 } as Control,
    updates: 0,
    updateMs: 0,
    lureAt: 0,
    bulletAt: 2,
    growAt: 12,
    newAt: 30,
  }
  if (id !== 'material') {
    sheet.factors.find((x) => x.key === 'matFloor')!.on = false
    sheet.factors.find((x) => x.key === 'autoOre')!.on = id === 'arena'
  }
  return w
}
export type World = ReturnType<typeof world>
export function rates(w: World) {
  const p: Record<string, number> = {}
  for (const rows of Object.values(w.sheet)) for (const x of rows) p[x.key] = x.on ? x.value : 0
  p.sense = p.sense || 1
  return p
}
export const point = (r: Stream, side = 1600) => ({ x: uniform(r) * side, y: uniform(r) * side })
function tank(id: number, species: number, pos: Point, b: Net, w: World, parent?: Tank): TankData {
  return {
    ...pos,
    ...(w.crewState?.members[species] && {colony:0}),
    id,
    species,
    vx: 0,
    vy: 0,
    angle: initialHeading(b, (uniform(w.stream) - 0.5) * tau),
    hp: parent ? 25 : 100,
    fuel: parent ? 20 : 80,
    material: 0,
    age: 0,
    hunger: 0,
    action: new Float32Array(actionWidth(b)),
    cd: [0, 0, parent ? 8 : 0, 0, 0],
    score: 0,
    origin: parent ? 'split' : 'seed',
    shots: 0,
    oreHits: 0,
    splits: 0,
    friendly: 0,
    enemy: 0,
    prev: new Float32Array(21),
    last: new Float32Array(widthOf(b.s.wires)),
    near: {},
    bearings: {},
    drip: {},
    dripTime: {},
    l: life(b),
    rng: { seed: w.seed + id },
  }
}
type TankData = Point & {
  cargoLots?: import('./provenance').Lot[]
  id: number
  species: number
  vx: number
  vy: number
  angle: number
  hp: number
  charge?: number
  cooling?: boolean
  fuel: number
  material: number
  spores?: number
  drillHeat?: number
  sawAngle?: number
  sawPower?: number
  recordedPickup?: boolean
  recordedContacts?: { spore: boolean; take: boolean }[]
  replayLesson?: Lesson
  drillLocked?: boolean
  boostTicks?: number
  gunHeat?: number
  gunLocked?: boolean
  deathCause?: string
  contactReady?: number
  colony?: number
  fullContacts?: Record<number, number>
  pickupContacts?: Record<number, { tick: number; take: boolean; live?: boolean }>
  contactDecision?: { tick: number; spore: boolean; take: boolean }
  healed?: number
  age: number
  hunger: number
  action: Float32Array
  cd: number[]
  score: number
  origin: string
  shots: number
  oreHits: number
  splits: number
  friendly: number
  enemy: number
  jamTicks?: number
  wallTicks?: number
  decisionInput?: Float32Array
  decisionNo?: number
  decisionOffset?: number
  hullContact?: boolean
  unitContacts?: number[]
  samples?: Partial<Record<import('./design').Channel, number>>
  prev: Float32Array
  last: Float32Array
  near: Record<number, number>
  bearings: Record<number, number>
  drip: Record<string, number>
  dripTime: Record<string, number>
  l: ReturnType<typeof life>
  rng: RNG
  lesson?: Lesson
  trail?: Lesson[]
}
export type Tank = TankData
export const launchAngle = (index: number) => index * 2.399963
// The lab's survey and the shared world use one launch rule, including toroidal clearance.
export function baseLaunch(
  w: World,
  i: number,
  home: Point,
  blocked?: (pos: Point, radius: number) => boolean,
) {
  const { dist, wrap } = geometry(w.side)
  const radius = extent(w.groups[i].b.s.kit)
  // The lab groups identical units together. The arena assigned a separate slot to each.
  const ordinal = w.chart ? w.tanks.length : i
  const heading = w.chart?.launchAngles?.[ordinal] ?? launchAngle(ordinal)
  for (const [r, n] of [
    [48, 8],
    [88, 15],
    [128, 22],
    [168, 29],
  ]) {
    for (let j = 0; j < n; j++) {
      const angle = heading + (j * Math.PI * 2) / n
      const pos = { x: wrap(home.x + r * Math.cos(angle)), y: wrap(home.y + r * Math.sin(angle)) }
      if (
        w.tanks.some((t) => dist(t, pos) < radius + extent(t.l.b.s.kit) + 1) ||
        blocked?.(pos, radius) ||
        w.ores.some((o) => o.chunks.some((c) => dist(c, pos) < radius + 10)) ||
        contact(w, pos, radius)
      )
        continue
      return { pos, vx: 50 * Math.cos(angle), vy: 50 * Math.sin(angle) }
    }
  }
}

export function spawn(w: World, i: number, pos?: Point, parent?: Tank) {
  const { wrap, dist } = geometry(w.side)
  const g = w.groups[i]
  if (!g || g.b.s.removed || w.tanks.filter((t) => t.species === i).length >= g.cap) return
  const r = extent(g.b.s.kit)
  const brush = !!pos
  const launch = w.chart && w.home && !pos && !parent
  const exit = launch ? baseLaunch(w, i, w.home!) : undefined
  if (launch && !exit) return
  if (exit) pos = exit.pos
  else if (pos && contact(w, pos, r)) return
  const start = parent ? uniform(w.stream) * tau : 0
  if (!pos)
    for (let k = 0; k < (parent ? 12 : 300); k++) {
      const a = start + (k * tau) / 12,
        q = parent
          ? {
              x: wrap(parent.x + (2 * r + 2) * Math.cos(a)),
              y: wrap(parent.y + (2 * r + 2) * Math.sin(a)),
            }
          : { x: r + uniform(w.stream) * (w.side - 2 * r), y: r + uniform(w.stream) * (w.side - 2 * r) }
      if (
        !contact(w, q, r) &&
        w.tanks.every((t) => dist(t, q) >= r + extent(t.l.b.s.kit) + (parent ? 0 : 4)) &&
        w.ores.every((o) => o.chunks.every((c) => dist(c, q) >= r + (parent ? 10 : 13)))
      ) {
        pos = q
        break
      }
    }
  if (!pos) return
  const t = tank(w.next++, i, { x: pos.x, y: pos.y }, parent?.l.b ?? g.b, w, parent)
  if (exit) {
    t.vx = exit.vx
    t.vy = exit.vy
  }
  if (!brush && !parent && g.held.length && w.mode === 'train') {
    const previous = g.held.shift()!
    t.l = previous.l
    resetMemory(t.l.b)
    t.rng = previous.rng
  }
  g.born++
  if (g.respawn) t.origin = 'seedling'
  w.tanks.push(t)
  return t
}
export function reward(
  w: World,
  t: Tank,
  amount: number,
  reason: string,
  record: { reward: number } | undefined = t.lesson ?? t.l.rows.at(-1),
  small = false,
) {
  if (!amount || w.rewardsEnabled === false) return
  const a = w.adaptive
  if (a?.config.guard && amount>0 && small && ['подход_материал','подход_руда','к_материалу','к_центру','markerToward','markerAway','подсказка','pointProgress'].includes(reason)){
    if (reason==='markerAway' && (w.groups[t.species].overrides.markerToward??0)>0)return
    amount=Math.min(amount,a.config.cap-(a.paid[t.id]??0))
    if(amount<=0)return
    a.paid[t.id]=(a.paid[t.id]??0)+amount
  }
  if (w.crewState) amount = shareReward(w,t,amount,reason,small)
  t.score += amount
  track(w.groups[t.species], w.ticks, reason, amount)
  // Keep evaluation scores, without training credit or floating reward labels.
  if (w.mode === 'frozen') return
  if (record) record.reward += amount
  if (!small && record && 'logp' in record && w.groups[t.species].selfLearning.enabled)
    selfEvent(w.groups[t.species], record as Step, reason, amount)
  if (small) {
    amount = t.drip[reason] = (t.drip[reason] ?? 0) + amount
    if (reason.startsWith('подход_')) {
      const k = w.sheet.rewards.find((x) => x.key === 'approachPopup')!
      if (!k.on || amount < k.value) return
    } else if (w.time - (t.dripTime[reason] ?? 0) < 0.45 || Math.abs(amount) < 1e-4) return
    t.dripTime[reason] = w.time
    t.drip[reason] = 0
  }
  w.popups.push({ id: t.id, x: t.x, y: t.y, amount, time: w.time, reason })
}

export function damage(w: World, t: Tank, loss: number, continuous = false) {
  t.hp -= loss
  if (t.hp > 0 || !protectedTank(w, t)) return
  t.hp = 0
  if (!continuous || w.ticks >= w.nextPenalty) {
    if (continuous) w.nextPenalty = w.ticks + 60
    reward(w, t, -w.lessonSettings.penalty, 'условная_смерть')
  }
}

export function hull(t: Tank, side = 1600) {
  const { wrap } = geometry(side)
  const kit = t.l.b.s.kit
  const parts: { x: number; y: number; r: number; index?: number; id?: string }[] = [
    { x: t.x, y: t.y, r: kit?.radius ?? 16 },
  ]
  if (kit?.mounts)
    for (const part of pods(kit, t.angle))
      parts.push({ ...part, x: wrap(t.x + part.x), y: wrap(t.y + part.y) })
  return parts
}
