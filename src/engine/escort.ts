import {
  escortLayout,
  escortPoint,
  escortSteps,
  hasSignal,
  validEscortConfig,
  type EscortConfig,
} from '../assistant/escort'
import { load } from './cargo'
import { resetMemory } from '../brain/net'
import { geometry } from './geometry'
import { paint } from './ore'
import { miningRules, escortRates } from './rules'
import { dt, reward, type Point, type Tank, type World } from './state'

export const escortKinds = [
  'escort',
  'localCut',
  'localCollect',
  'remoteCut',
  'remoteCollect',
  'regroup',
] as const
export type EscortKind = (typeof escortKinds)[number]
export type EscortState = {
  config: EscortConfig
  rates?: typeof escortRates
  startTick: number
  signalAt: number | null
  // The example can trigger the very same events but never advances the test.
  demo: { index: number; value: number }
}

export function validEscort(w: World) {
  const state = w.escort
  if (state === undefined)
    return (
      !w.objectives ||
      (Array.isArray(w.objectives.steps) &&
        !w.objectives.steps.some((step) => escortKinds.some((k) => k === step)))
    )
  if (!state || !validEscortConfig(state.config) || !w.objectives || !w.operator) return false
  const { config, startTick, signalAt, demo } = state
  const expected = escortSteps(config)
  return (
    (!state.rates ||
      [state.rates.escortRange, state.rates.escortPace].every(
        (v) => Number.isFinite(v) && v >= 0 && v <= 5,
      )) &&
    w.side === 1600 &&
    !w.worldId &&
    !w.deposits &&
    !w.piloting &&
    w.tanks.length <= (w.crewState?.members.length ?? 1) &&
    !!w.home === (config.mode === 'delivery') &&
    Number.isSafeInteger(startTick) &&
    startTick >= 0 &&
    startTick <= w.ticks &&
    (signalAt === null ||
      (['switch', 'delivery'].includes(config.mode) &&
        Number.isSafeInteger(signalAt) &&
        signalAt > w.ticks &&
        signalAt <= w.ticks + config.delay * 60)) &&
    !!demo &&
    Number.isInteger(demo.index) &&
    demo.index >= 0 &&
    demo.index <= expected.length &&
    Number.isFinite(demo.value) &&
    demo.value >= 0 &&
    (expected[demo.index] === 'escort'
      ? Number.isInteger(demo.value) && demo.value < config.hold * 60
      : expected[demo.index] === 'deliver 12'
        ? demo.value < 12
        : demo.value === 0) &&
    Array.isArray(w.objectives.steps) &&
    expected.length === w.objectives.steps.length &&
    expected.every((step, i) => w.objectives!.steps[i] === step)
  )
}

function position(w: World, x: number, y: number) {
  const p = escortPoint(w.escort!.config, x, y)
  return { x: w.side / 2 + p.x, y: w.side / 2 + p.y }
}

function signal(w: World, active: boolean) {
  w.marker = {
    ...position(w, 240, 0),
    active,
    vx: 0,
    vy: 0,
    at: -1,
    targets: w.crewState?.members.map((_, i) => i) ?? [0],
  }
  w.escort!.signalAt = null
}

export function startEscort(w: World, config: EscortConfig) {
  w.escort = { config, startTick: w.ticks, signalAt: null, demo: { index: 0, value: 0 } }
  const delivery = config.mode === 'delivery'
  w.miningRoute = { returnHome: delivery, followMarker: hasSignal(config) }
  for (const row of [...w.sheet.rewards, ...w.sheet.penalties])
    row.on = config.mode !== 'follow' && row.key === 'approachPopup'
  w.groups[0].overrides = config.mode === 'follow' ? {} : miningRules(true, hasSignal(config), delivery)
  resetEscort(w, false)
}

export function resetEscort(w: World, fresh: boolean) {
  if (w.adaptive?.config.replace) return
  const state = w.escort!
  const { config } = state
  state.startTick = w.ticks
  state.demo = { index: 0, value: 0 }
  signal(w, config.mode === 'signal')
  const velocity = escortPoint(config, 0, config.speed)
  w.operator = {
    ...position(w, -180, -80),
    vx: velocity.x,
    vy: velocity.y,
    angle: Math.atan2(velocity.y, velocity.x),
  }
  if (!fresh) return
  // A demonstration may consume the entire vein or leave a full bag on a
  // map with no base. Rebuild only this exercise, keeping the learner intact.
  w.loot = []
  w.ores = []
  w.renewingVeins = []
  w.shots = []
  for (const item of escortLayout(config)) {
    if (item.kind !== 'ore') continue
    const n = item.size!
    for (let i = 0; i < n; i++) {
      const d = (i - (n - 1) / 2) * 16
      paint(w, {
        x: w.side / 2 + item.x + (item.vertical ? 0 : d),
        y: w.side / 2 + item.y + (item.vertical ? d : 0),
      })
    }
  }
  for (const t of w.tanks) {
    const start = w.crewState?.members[t.species]?.start ?? position(w, -280, 0)
    Object.assign(t, start, {
      vx: 0,
      vy: 0,
      material: 0,
      spores: 0,
      cargoLots: undefined,
      drillHeat: 0,
      drillLocked: false,
      sawPower: 0,
    })
    t.action.fill(0)
    resetMemory(t.l.b)
    t.samples = undefined
    t.decisionInput = undefined
    t.near = {}
    t.bearings = {}
  }
}

// A learner can mine too soon, or fill the bag at the wrong vein. A
// scripted exercise without a depot cannot recover from the latter. Retry
// only if a future step has actually become impossible.
export function retryEscort(w: World) {
  const o = w.objectives
  const t = o?.showing
    ? (w.tanks.find((t) => t.id === w.teacher) ?? w.tanks[0])
    : w.tanks.reduce<Tank | undefined>(
        (best, unit) =>
          !best || (o?.units[unit.id]?.index ?? 0) > (o?.units[best.id]?.index ?? 0) ? unit : best,
        undefined,
      )
  if (!o || o.passed || !t || w.adaptive?.config.replace || (w.adaptive && w.mode === 'frozen')) return
  const cursor = o.showing ? w.escort!.demo : o.units[t.id]
  const index = cursor?.index ?? 0
  const full = !w.home && load(t) >= 12
  const { dist } = geometry(w.side)
  for (let i = index; i < o.steps.length; i++) {
    const step = o.steps[i]
    if (step === 'localCut' || step === 'remoteCut') {
      const center = position(w, step === 'localCut' ? -90 : 240, 0)
      if (w.ores.some((ore) => ore.chunks.some((c) => dist(c, center) <= 110))) continue
    } else if (!full || !step.endsWith('Collect')) continue
    o.units = {}
    resetEscort(w, true)
    return
  }
}

// Reflect at the ends of the lane in simulation time, independent of UI speed.
// The operator still participates in collisions just like a manual lab pilot.
export function escortMotion(w: World) {
  const { config, startTick, signalAt } = w.escort!
  if (!w.adaptive?.config.replace && signalAt !== null && signalAt <= w.ticks) signal(w, true)
  const op = w.operator!
  const phase = ((w.ticks - startTick) * config.speed * dt) % 320
  const next = position(w, -180, 80 - Math.abs(phase - 160))
  const dx = next.x - op.x,
    dy = next.y - op.y
  const scale = Math.min(1 / dt, config.speed / (Math.hypot(dx, dy) || 1))
  op.vx = dx * scale
  op.vy = dy * scale
}

export function escortTransition(w: World, completed: string) {
  const state = w.escort!
  const { mode, delay } = state.config
  if (completed === 'localCollect' && (mode === 'switch' || mode === 'delivery')) {
    if (delay) state.signalAt = w.ticks + delay * 60
    else signal(w, true)
  }
  if (
    (completed === 'remoteCollect' && mode === 'switch') ||
    (completed === 'deliver' && mode === 'delivery')
  )
    signal(w, false)
}

export function escortBand(w: World, t: Tank) {
  const { min, max } = w.escort!.config
  const distance = geometry(w.side).dist(t, w.operator!)
  return distance >= min && distance <= max
}

export function escortZone(w: World, where: Point) {
  const { config } = w.escort!
  const { dist } = geometry(w.side)
  if (w.marker.active) return dist(where, w.marker) <= 110
  return config.mode !== 'follow' && dist(where, w.operator!) <= config.max
}

export function escortTarget(w: World, t: Tank, where: Point) {
  if (!w.escort || w.adaptive?.config.replace || (t.species !== 0 && !w.crewState?.members[t.species]))
    return true
  return load(t) < 12 && escortZone(w, where)
}

// Off-route material can still be unloaded, but it does not earn the large
// delivery bonus before the miner has worked at both required locations.
export function escortDelivery(w: World, t: Tank) {
  const o = w.objectives
  if (!w.escort || !o || w.adaptive?.config.replace) return true
  const current = o.showing ? w.escort.demo : o.units[t.id]
  return o.steps[current?.index ?? 0] === 'deliver 12'
}

// The pilot moving toward an idle miner must not generate reward. Evaluate
// the two hull positions against one fixed pilot pose, before collision pushes.
export function escortReward(w: World, t: Tank, before: number, after: number) {
  if (
    !w.rewardsEnabled ||
    (t.species !== 0 && !w.crewState?.members[t.species]) ||
    w.marker.active ||
    (w.home && load(t) >= 12)
  )
    return
  const { min, max, speed } = w.escort!.config
  const rates = w.escort!.rates ?? escortRates
  const error = (d: number) => Math.max(0, d - max, min - d)
  const progress = (error(before) - error(after)) / 150
  if (progress)
    reward(
      w,
      t,
      Math.max(-dt, Math.min(dt, progress)) * rates.escortRange,
      'дистанция_оператора',
      undefined,
      true,
    )
  if (error(after) > 0) return
  // Encourage matching velocity during escort. Once mining begins, staying
  // safely near the moving pilot is enough, so stopping at the ore is valid.
  const o = w.objectives
  const current = o?.showing ? w.escort!.demo : o?.units[t.id]
  if (o?.steps[current?.index ?? 0] !== 'escort') return
  const op = w.operator!
  const alignment = Math.max(-1, Math.min(1, (op.vx * t.vx + op.vy * t.vy) / (speed * speed)))
  reward(w, t, alignment * dt * rates.escortPace, 'сопровождение', undefined, true)
}
