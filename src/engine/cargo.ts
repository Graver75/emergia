import { binaryLogp, forward, random, sigmoid, type Net } from '../brain/net'
import type { PickupLabel } from '../training/population'
import { stats } from './design'
import { deliverCargo, dropCargo, spend } from './provenance'
import { dt, type Mote, type Point, type Tank, type World } from './state'

export type LivingEvent = { type: string; tick: number; eventId: number; [key: string]: unknown }

export function recordLiving(w: World, event: { type: string; [key: string]: unknown }) {
  const events = (w.livingEvents ??= [])
  events.push({ ...event, tick: w.ticks, eventId: (events.at(-1)?.eventId ?? 0) + 1 })
  if (events.length > 512) events.splice(0, 128)
}

export function spawnSpore(w: World, pos: Point, droppedBy?: Tank) {
  const id = w.obj++
  w.loot.push({
    id,
    x: pos.x,
    y: pos.y,
    kind: 'spore',
    spores: 1,
    vx: 0,
    vy: 0,
    ambient: false,
    lure: false,
    seenBy: [],
    takenBy: [],
  })
  if (droppedBy) dropCargo(w, droppedBy, w.loot.at(-1)!)
  return id
}

export const load = (t: Tank) => t.material + (t.spores ?? 0)

// Cumulative transfers survive skipped display frames, but never enter saved worlds.
export type CargoTotals = { material: number; spores: number; delivered: number }
const cargoTotals = new WeakMap<Tank, CargoTotals>()
export function cargoTelemetry(t: Tank): CargoTotals {
  return { material: 0, spores: 0, delivered: 0, ...cargoTotals.get(t) }
}
export function recordCargo(t: Tank, key: keyof CargoTotals, amount: number) {
  if (amount <= 0) return
  let totals = cargoTotals.get(t)
  if (!totals) cargoTotals.set(t, totals = cargoTelemetry(t))
  totals[key] += amount
}

// Rebuild the contact observation from the normal step and a compact label.
// The same operation is used by inference, demonstration training and reports.
export function pickupInput(
  b: Net,
  input: Float32Array,
  { material, spores, spore }: Omit<PickupLabel, 'take'>,
) {
  const obs = input.slice()
  let assigned = false
  for (const i of [43, 47, 51]) {
    obs[i] = +(!spore && !assigned && b.s.wires.includes(i))
    if (obs[i]) assigned = true
  }
  obs[55] = (material + spores) / 12
  obs[107] = material / 12
  obs[108] = spores / 12
  obs[109] = +!spore
  obs[110] = +spore
  return obs
}

// A frozen counterfactual also applies to the extra policy read on contact.
// The binding lives only as long as that isolated actor, never in a save.
type PickupRead = (input: Float32Array) => ReturnType<typeof forward>
const pickupReads = new WeakMap<Tank, PickupRead>()
export function setPickupRead(t: Tank, read: PickupRead) {
  if (t.l.b.bin.includes(12)) pickupReads.set(t, read)
}

// One extra read per resource type on contact. It must not advance recurrent
// memory, change propulsion, or alter the already recorded policy observation.
export function accepts(w: World, t: Tank, m: Mote) {
  const b = t.l.b
  if (!b.bin.includes(12)) return true
  const spore = !!m.spores
  const contacts = (t.pickupContacts ??= {})
  const last = contacts[+spore]
  const decision = (w.ticks - 1) % stats(b.s).period === (t.decisionOffset ?? 0)
  const live = w.teacher === t.id || w.mode === 'manual' || !!t.replayLesson
  const held = t.recordedPickup ?? t.action[12] >= 0.5
  if (
    last &&
    !!last.live === live &&
    (!live || last.take === held) &&
    (last.tick === w.ticks || (last.tick === w.ticks - 1 && !decision))
  ) {
    last.tick = w.ticks
    return last.take
  }
  const context = { material: t.material, spores: t.spores ?? 0, spore }
  let take = held
  if (live || t.recordedPickup !== undefined)
    take = t.recordedContacts?.find((d) => d.spore === spore)?.take ?? held
  else if (w.mode !== 'random') {
    const input = pickupInput(b, t.decisionInput ?? t.last, context)
    const f = pickupReads.get(t)?.(input) ?? forward(b, input)
    const logit = f.logits[b.bin.indexOf(12)]
    const row = w.mode === 'train' ? t.l.rows.at(-1) : undefined
    if (row?.pickups) {
      take = random(t.rng) < sigmoid(logit)
      row.pickups.push({ input: f.input, take })
      row.logp += binaryLogp(logit, take).logp
    } else take = logit >= 0
  }
  const example = live
    ? (t.replayLesson ?? t.lesson)
    : w.mode === 'train' && w.groups[t.species].demo.practice.success
      ? t.trail?.at(-1)
      : undefined
  if (example?.pickups) {
    example.pickups.push({ ...context, take })
    example.force[12] = +take
  }
  t.contactDecision = { tick: w.ticks, spore, take }
  contacts[+spore] = { tick: w.ticks, take, live }
  recordLiving(w, { type: 'pickupDecision', unit: t.id, object: m.id, spore, take })
  return take
}

export function healFromBag(w: World, t: Tank) {
  if (!t.l.b.bin.includes(13)) return
  const amount = t.action[13] >= 0.5 && t.hp > 0 ? Math.min(10 * dt, 100 - t.hp, 15 * t.material) : 0
  t.healed = Math.max(0, amount)
  if (amount <= 0) return
  const spent = spend(w, t, amount / 15, amount)
  t.hp += amount
  t.material = Math.max(0, t.material - amount / 15)
  w.groups[t.species].heals += amount / 15
  recordLiving(w, { type: 'heal', unit: t.id, amount, cost: amount / 15, ...(spent && { spent }) })
}

export function unloadSpores(w: World, t: Tank) {
  if (!t.spores) return
  if (w.deposits) {
    const slots = (w.sporeDeposits ??= [])
    slots[t.species] = (slots[t.species] ?? 0) + t.spores
  }
  w.deliveredSpores = (w.deliveredSpores ?? 0) + t.spores
  const lots = deliverCargo(w, t, true)
  recordLiving(w, { type: 'sporeDelivery', unit: t.id, amount: t.spores, ...(lots && { lots }) })
  t.spores = 0
}
