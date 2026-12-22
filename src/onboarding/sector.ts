import { starter, unpack } from '../beta/policy'
import { deterministic } from '../brain/net'
import { stats } from '../engine/design'
import { geometry } from '../engine/geometry'
import { physics } from '../engine/loop'
import { execute, mote, observeTransfers } from '../engine/physics'
import type { Stream } from '../engine/random'
import { observe } from '../engine/senses'
import { north, rates, spawn, tau, world, type Point } from '../engine/state'

const side = 1024
const base = { x: side / 2, y: side / 2 }
const factory = unpack(starter, [])
const directions = [0, tau / 3, (2 * tau) / 3]
const { wrap } = geometry(side)
function radial(radius: number, angle: number) {
  return { x: base.x + radius * Math.cos(angle), y: base.y + radius * Math.sin(angle) }
}

// Each lane has one isolated first pickup, then 11 + 12 pieces. Put the
// remaining 28 on the outside arc. IDs are permanent, even across a recall.
const layout = directions.flatMap((angle, lane) => {
  function arc(radius: number, count: number) {
    return Array.from({ length: count }, (_, i) => {
      const offset = count === 1 ? 0 : (i / (count - 1) - 0.5) * 1.7
      const { x, y } = radial(radius, angle + offset)
      // Stationary objects use the engine's wrapped coordinates on every tick.
      return { x: wrap(x), y: wrap(y), lane, offset }
    })
  }
  return [...arc(74, 1), ...arc(86, 11), ...arc(98, 12), ...arc(110, lane ? 9 : 10)]
})

type Courier = Point & { vx: number; vy: number; fx: number; fy: number; bag: number[] }
export type Sector = {
  tick: number
  launched: number
  delivered: number
  deliveries: number
  units: Courier[]
  items: number[]
  random: Stream | null
}

function launch(point: Point): Courier {
  return { ...point, vx: 0, vy: 0, fx: 0, fy: 0, bag: [] }
}

export function createSector(): Sector {
  return {
    tick: 0,
    launched: 0,
    delivered: 0,
    deliveries: 0,
    units: directions.map((angle) => launch(radial(42, angle))),
    items: layout.map((_, i) => i + 1),
    random: null,
  }
}

// The server owns the selected publication. Recreate only the active scene,
// never storing the weights, optimizers or a second balance in its checkpoint.
export function advanceSector(state: Sector, ticks: number, model?: typeof starter) {
  if (!Number.isSafeInteger(ticks) || ticks < 0) throw Error('Неверное число шагов сектора')
  if (!ticks || state.delivered === layout.length) return state
  const net = model ? unpack(model, ['r1']) : factory
  const w = world(75, 'onboarding', 'Учебный сектор', [net], side)
  w.home = base
  w.deposits = [0]
  w.mode = 'frozen'
  w.rewardsEnabled = false
  // Cruise damage lives in the rewards sheet. Hunger, material attraction
  // and replenishment live in the factors sheet.
  for (const rows of Object.values(w.sheet)) for (const row of rows) row.on = false
  const p = rates(w)
  w.ticks = state.tick
  w.time = w.ticks / 60
  w.delivered = state.delivered
  w.groups[0].cap = directions.length
  for (const unit of state.units) {
    const t = spawn(w, 0, unit)!
    t.vx = unit.vx
    t.vy = unit.vy
    t.action[0] = unit.fx
    t.action[1] = unit.fy
    t.material = unit.bag.length
  }
  // Unless exact overlaps consume randomness, the seed and three spawn
  // draws reconstruct the entire MT19937 state, saving 624 words per write.
  const initialIndex = w.stream.index
  if (state.random) w.stream = state.random
  for (const id of state.items) {
    w.obj = id
    mote(w, layout[id - 1])
  }
  observeTransfers(w, (t, kind, amount, item) => {
    const bag = state.units[t.id - 1].bag
    if (kind === 'picked') {
      if (item === undefined || amount !== 1) throw Error('Неверный груз учебного сектора')
      bag.push(item)
    } else {
      if (bag.length !== amount) throw Error('Неверная разгрузка учебного сектора')
      bag.length = 0
      state.deliveries++
    }
  })
  // Both approved Couriers have a fixed heading and synchronous 10 Hz
  // sensors. Between decisions only the applied thrust needs to be restored.
  const period = stats(net.s).period
  for (let i = 0; i < ticks && w.delivered < layout.length; i++) {
    if ((w.ticks - state.launched) % period === 0)
      for (const t of w.tanks)
        execute(w, t, deterministic(t.l.b, observe(w, t, 1, true, undefined, true)), p)
    physics(w, p)
  }
  if (w.stream.index !== initialIndex) state.random = w.stream
  state.tick = w.ticks
  state.delivered = w.delivered
  state.items = w.loot.map((m) => m.id)
  for (const t of w.tanks) {
    const unit = state.units[t.id - 1]
    if (t.hp !== 100 || unit.bag.length !== t.material) throw Error('Неверное состояние Курьера')
    Object.assign(unit, { x: t.x, y: t.y, vx: t.vx, vy: t.vy, fx: t.action[0], fy: t.action[1] })
  }
  return state
}

export function switchSector(state: Sector, model?: typeof starter) {
  if (state.delivered === layout.length) return state
  if (model) unpack(model, ['r1'])
  for (const unit of state.units) state.items.push(...unit.bag)
  state.items.sort((a, b) => a - b)
  state.launched = state.tick
  const targets = directions.map(() => 0)
  // Aim each launch at the last piece on its outermost remaining arc.
  for (const id of state.items) {
    const { lane, offset } = layout[id - 1]
    targets[lane] = offset
  }
  state.units = directions.map((angle, lane) => {
    // Keep hulls separate and the target within the factory's 64-unit ring.
    const offset = Math.max(-0.65, Math.min(0.65, targets[lane]))
    return launch(radial(52, angle + offset))
  })
  return state
}

export function sectorView(state: Sector) {
  return {
    tick: state.tick,
    side,
    base: { ...base },
    units: state.units.map(({ x, y, vx, vy, bag }, i) => ({
      id: i + 1,
      x,
      y,
      vx,
      vy,
      angle: north,
      cargo: bag.length,
    })),
    items: state.items.map((id) => {
      const { x, y } = layout[id - 1]
      return { id, x, y, value: 1 }
    }),
    delivered: state.delivered,
    deliveries: state.deliveries,
    held: state.units.reduce((n, unit) => n + unit.bag.length, 0),
    remaining: state.items.length,
  }
}
export type SectorView = ReturnType<typeof sectorView>
