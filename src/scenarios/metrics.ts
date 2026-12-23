import { evaluateGoal, type Goal, type GoalKind, type Metrics } from '../analysis/goals'
import { geometry } from '../engine/geometry'
import type { Point, Tank, World } from '../engine/state'
import { visible } from '../engine/walls'

export type Result = Metrics & {
  idle: number
  hp: number
  load: number
  success: boolean | null
  results: (boolean | null)[]
}

// Sample actual transfers, including unloading and picking up in the same tick.
// Both the lab and the expedition replay use this same clock and success logic.
export function measurements(
  w: World,
  t: Tank,
  goal: Goal,
  marker?: Point,
  member: (t: Tank) => boolean = () => true,
) {
  const { dist } = geometry(w.side)
  const target = marker ?? w.bases?.[t.species] ?? w.home
  const blocked = !!target && !visible(w, t, target)
  const start = w.ticks,
    load = t.material + (t.spores ?? 0)
  const events: NonNullable<Metrics['events']> = []
  const result: Result = {
    seconds: 0,
    load,
    hp: t.hp,
    idle: 0,
    alive: true,
    picked: 0,
    delivered: 0,
    groupDelivered: 0,
    drilled: 0,
    boosts: 0,
    marker: marker ? false : undefined,
    detour: blocked ? false : undefined,
    success: null,
    results: [],
    events,
  }
  const elapsed = () => (w.ticks - start) / 60
  const event = (kind: GoalKind, value: number) => events.push({ kind, time: elapsed(), value })
  const initialHits = t.oreHits
  let ready = !t.boostTicks
  return {
    result,
    transfer(tank: Tank, kind: 'picked' | 'delivered', v: number) {
      if (kind === 'delivered' && member(tank)) {
        result.groupDelivered! += v
        event('group', result.groupDelivered!)
      }
      if (tank.id !== t.id) return
      if (kind === 'picked') {
        result.picked! += v
        event('pickup', result.picked!)
      } else {
        result.delivered! += v
        event('delivery', result.delivered!)
        if (result.firstLoad == null) {
          result.firstDelivery = elapsed()
          result.firstLoad = v
          event('return', v)
        }
      }
    },
    after(mark?: Point) {
      result.alive = w.tanks.includes(t) && t.hp > 0
      result.hp = Math.max(0, t.hp)
      result.seconds = elapsed()
      if (Math.hypot(t.vx, t.vy) < 3) result.idle += 1 / 60
      if (ready && t.boostTicks) event('boost', ++result.boosts!)
      ready = !t.boostTicks
      if (t.oreHits - initialHits > result.drilled!) {
        result.drilled = t.oreHits - initialHits
        event('drill', result.drilled)
      }
      if (mark && !result.marker) {
        result.marker = dist(t, mark) <= 40
        if (result.marker) event('marker', 1)
      }
      if (target && blocked && !result.detour && dist(t, target) <= 40) {
        result.detour = true
        event('detour', 1)
      }
    },
    finish() {
      Object.assign(result, evaluateGoal(goal, result))
      return result
    },
  }
}
