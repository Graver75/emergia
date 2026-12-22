import { starter, unpack } from '../beta/policy'
import { stats } from '../engine/design'
import { tick } from '../engine/loop'
import { mote, observeTransfers } from '../engine/physics'
import { world, spawn, type Mode, type Point } from '../engine/state'
import { remember, review } from '../training/demo'
import { begin } from '../training/method'
import type { Lesson } from '../training/population'

export type LessonModel = typeof starter
export type LessonCommand = [number, number]
export type LessonDemo = { short: boolean; commands: LessonCommand[] }
export type LessonFrame = {
  tick: number
  x: number
  y: number
  vx: number
  vy: number
  fx: number
  fy: number
  cargo: number
  delivered: number
  remaining: number[]
}
export type LessonEvent = {
  tick: number
  unit: number
  kind: 'picked' | 'delivered'
  amount: number
  item?: number
}
export type LessonRun = {
  frames: LessonFrame[]
  events: LessonEvent[]
  choiceTick: number | null
  passed: boolean
  delivered: number
}
export const lessonScene = {
  start: { x: 220, y: 0 },
  items: [
    { x: 160, y: 0, id: 1 },
    { x: 90, y: 30, id: 2 },
  ],
  maxTicks: 900,
}
export function lessonModel(): LessonModel {
  const model = structuredClone(starter)
  model.spec.kit!.ring = 120
  // Match the library's normalization before the first verification.
  model.spec.population = model.spec.seeded = 1
  return model
}

function setup(model: LessonModel, single = false) {
  const net = unpack(model, ['r1'])
  const w = world(518, 'lesson', 'Два за один рейс', [net])
  w.mode = 'frozen'
  w.rewardsEnabled = false
  for (const rows of Object.values(w.sheet)) for (const f of rows) f.on = false
  const home = { x: w.side / 2, y: w.side / 2 }
  w.home = home
  const offset = (p: Point) => ({ x: p.x + home.x, y: p.y + home.y })
  const tank = spawn(w, 0, offset(lessonScene.start))!
  for (const item of lessonScene.items.slice(0, single ? 1 : 2))
    mote(w, offset(item), false, false, 0, 0, undefined, 1)
  const events: LessonEvent[] = []
  observeTransfers(w, (t, kind, amount, item) => {
    events.push({ tick: w.ticks, unit: t.id, kind, amount, ...(item !== undefined ? { item } : {}) })
  })
  function frame(tick = w.ticks): LessonFrame {
    return {
      tick,
      x: tank.x - home.x,
      y: tank.y - home.y,
      vx: tank.vx,
      vy: tank.vy,
      fx: tank.action[0],
      fy: tank.action[1],
      cargo: tank.material,
      delivered: w.delivered,
      remaining: w.loot.map((m) => m.id),
    }
  }
  return { w, tank, frame, events }
}

// Only the first unloading counts. Two items worth one each must have left
// the map in separate pickup events by that same unit.
export function twoInOne(events: LessonEvent[], mode: Mode) {
  if (mode !== 'frozen' || events.length !== 3) return false
  const [first, second, drop] = events
  return (
    first.kind === 'picked' &&
    second.kind === 'picked' &&
    drop.kind === 'delivered' &&
    first.amount === 1 &&
    second.amount === 1 &&
    drop.amount === 2 &&
    Number.isInteger(first.item) &&
    Number.isInteger(second.item) &&
    first.item !== second.item &&
    Number.isInteger(first.unit) &&
    first.unit === second.unit &&
    second.unit === drop.unit &&
    first.tick <= second.tick &&
    second.tick <= drop.tick
  )
}

// Signals from a real policy decision: a nonempty bag and another material
// detected in the connected ring slot. Only two objects exist on this map.
const seesNext = (obs: Float32Array) => obs[55] > 0 && obs[63] > 0

export function runLesson(model = lessonModel(), single = false): LessonRun {
  const { w, tank, frame, events } = setup(model, single)
  const frames = [frame()]
  let choiceTick: number | null = null
  while (w.ticks < lessonScene.maxTicks && !w.delivered) {
    tick(w)
    if (choiceTick === null && tank.decisionInput && seesNext(tank.decisionInput)) choiceTick = w.ticks
    frames.push(frame())
  }
  return { frames, events, choiceTick, passed: twoInOne(events, w.mode), delivered: w.delivered }
}

function demonstration(model: LessonModel, short: boolean) {
  const { w, tank, frame } = setup(model)
  if (short) {
    // Let this exact snapshot reach the pickup. Keep its actual momentum.
    // No action from this pre-roll is ever added to the player's examples.
    while (!tank.material && w.ticks < lessonScene.maxTicks) tick(w)
    if (tank.material !== 1)
      throw Error('Курьер не добрался до первого кусочка. Начните показ со старта.')
  }
  w.mode = 'manual'
  const start = w.ticks,
    period = stats(tank.l.b.s).period
  const examples: Lesson[] = []
  return {
    w,
    examples,
    get frame() {
      return frame(w.ticks - start)
    },
    step([fx, fy]: LessonCommand) {
      if (w.delivered || (short && tank.material === 2) || w.ticks - start >= lessonScene.maxTicks)
        throw Error('Показ уже завершён')
      w.control = { fx, fy }
      const count = w.ticks % period
      tick(w)
      // One target per policy decision. Average applied (jointly clipped)
      // thrust, ignoring any partial period left over from the pre-roll.
      if (!count) examples.push({ obs: tank.decisionInput!, force: [0, 0], reward: 0 })
      const sample = examples.at(-1)
      if (sample)
        for (let j = 0; j < 2; j++) sample.force[j] += (tank.action[j] - sample.force[j]) / (count + 1)
      return frame(w.ticks - start)
    },
  }
}
export function createLesson(model = lessonModel(), short = false) {
  const scene = demonstration(model, short)
  return {
    get frame() {
      return scene.frame
    },
    step: scene.step,
  }
}
export function validateDemo(demo: LessonDemo) {
  if (
    typeof demo?.short !== 'boolean' ||
    !Array.isArray(demo.commands) ||
    !demo.commands.length ||
    demo.commands.length > lessonScene.maxTicks
  )
    throw Error('Нужна запись показа до 15 секунд')
  for (const a of demo.commands)
    if (
      !Array.isArray(a) ||
      a.length !== 2 ||
      a.some((n) => !Number.isFinite(n) || Math.abs(n) > 1) ||
      (!a[0] && !a[1])
    )
      throw Error('Неверное направление в записи показа')
}
export function trainLesson(
  model: LessonModel,
  demo: LessonDemo,
  strategy: 'focused' | 'ordinary' = 'focused',
) {
  validateDemo(demo)
  const scene = demonstration(model, demo.short)
  for (const c of demo.commands) scene.step(c)
  const { cargo: manualCargo, delivered: manualDelivered, tick } = scene.frame
  const complete = demo.short ? manualCargo === 2 : manualDelivered === 2
  if (!complete && !manualDelivered && tick < lessonScene.maxTicks)
    throw Error('Показ прерван. Начните его заново.')
  const g = scene.w.groups[0]
  const trained = structuredClone(model)
  if (complete) {
    // Use the ordinary starter correction. In a long demonstration, give
    // the brief turn between pickups three chances per replay cycle. Keep
    // the original approach and return examples, too, to prevent drift.
    const focused = strategy === 'focused'
    const turn = focused && !demo.short ? scene.examples.filter((a) => seesNext(a.obs)) : []
    begin(g, {}, ['r1'], true)
    remember(g, [...scene.examples, ...turn, ...turn])
    g.demo.practice.remaining = focused && demo.short ? 24 : g.demo.method!.steps
    while (g.demo.practice.remaining) review(scene.w, g)
    // The species and its living instance can have different weights.
    // Export the species, then instantiate each trial from that export.
    for (const key of Object.keys(trained.weights) as (keyof typeof trained.weights)[])
      trained.weights[key] = Array.from(g.b.p[key])
  }
  return {
    model: trained,
    run: runLesson(trained),
    single: runLesson(trained, true).delivered,
    updates: g.teacher.t,
    manualDelivered,
    manualCargo,
  }
}
