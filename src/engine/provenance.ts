import type { Mote, Point, Tank, World } from './state'
import { recordLessonEvent } from './adaptive'

// Keep both identities. A new life in the same slot is the same policy but a
// different physical unit. A vein may renew and a turret may be repaired.
export type Contribution = { unit: number; species: number; share: number }
export type Lot = {
  amount: number
  spore: boolean
  origin: 'initial' | 'ground' | 'ore' | 'migo'
  item?: number
  source?: number
  at?: Point
  life?: number
  workers?: Contribution[]
  droppedBy?: { unit: number; species: number }
}

export function tracing(w: World) {
  return !!(w.adaptive || w.crewState || w.course)
}

export function contribute(workers: Contribution[], t: Tank, share: number) {
  const prior = workers.find((row) => row.unit === t.id)
  if (prior) prior.share += share
  else workers.push({ unit: t.id, species: t.species, share })
}

export function markDrops(
  w: World,
  start: number,
  origin: 'ore' | 'migo',
  source: number,
  where: Point,
  workers: Contribution[],
  life?: number,
) {
  if (!tracing(w)) return
  const at = { x: where.x, y: where.y }
  for (let i = start; i < w.loot.length; i++) {
    const m = w.loot[i]
    m.lots = [
      {
        amount: m.spores ?? m.amount ?? 1,
        spore: !!m.spores,
        origin,
        item: m.id,
        source,
        at,
        workers,
        life,
      },
    ]
  }
}

// FIFO within each resource. Slices never share mutable amounts with either
// the residue on the ground or the immutable evidence in the event stream.
function take(lots: Lot[], spore: boolean, amount: number) {
  const result: Lot[] = []
  for (let i = 0; i < lots.length && amount > 1e-10;) {
    const lot = lots[i]
    if (lot.spore !== spore) {
      i++
      continue
    }
    const n = Math.min(amount, lot.amount)
    result.push({ ...lot, amount: n })
    lot.amount -= n
    amount -= n
    if (lot.amount <= 1e-10) lots.splice(i, 1)
    else i++
  }
  return result
}

function inventory(t: Tank) {
  if (!t.cargoLots) {
    t.cargoLots = []
    if (t.material > 0) t.cargoLots.push({ amount: t.material, spore: false, origin: 'initial' })
    if (t.spores) t.cargoLots.push({ amount: t.spores, spore: true, origin: 'initial' })
  }
  return t.cargoLots
}

export function dropCargo(w: World, t: Tank, m: Mote) {
  if (!tracing(w)) return
  const droppedBy = { unit: t.id, species: t.species }
  m.lots = take(inventory(t), !!m.spores, m.spores ?? m.amount ?? 1).map((lot) => ({
    ...lot,
    droppedBy,
  }))
}

export function spend(w: World, t: Tank, cost: number, heal = 0) {
  if (!tracing(w)) return
  const lots = take(inventory(t), false, cost)
  if (heal > 0) {
    recordLessonEvent(w, t, 'heal', heal)
    recordLessonEvent(w, t, 'healCost', cost)
  }
  return lots
}

export function packCargo(w: World, t: Tank, m: Mote, stored: number, heal = 0) {
  if (!tracing(w)) return
  const spore = !!m.spores
  const lots = (m.lots ??= [{ amount: m.spores ?? m.amount ?? 1, spore, origin: 'ground', item: m.id }])
  const spent = take(lots, false, heal / 15)
  const packed = take(lots, spore, stored)
  inventory(t).push(...packed)
  if (stored > 0) recordLessonEvent(w, t, spore ? 'spore' : 'pickup', stored, m)
  if (heal > 0) {
    recordLessonEvent(w, t, 'heal', heal, m)
    recordLessonEvent(w, t, 'healCost', heal / 15, m)
  }
  for (const lot of packed) {
    if (lot.origin === 'migo') recordLessonEvent(w, t, 'killSpore', lot.amount, lot.at)
    if (
      lot.droppedBy &&
      lot.droppedBy.species !== t.species &&
      w.crewState?.members[lot.droppedBy.species]
    )
      recordLessonEvent(w, t, 'recover', lot.amount, m)
  }
  return { packed: packed.map((lot) => ({ ...lot })), spent }
}

export function deliverCargo(w: World, t: Tank, spores: boolean) {
  if (!tracing(w)) return
  const amount = spores ? (t.spores ?? 0) : t.material
  if (amount <= 0) return
  const lots = take(inventory(t), spores, amount)
  recordLessonEvent(w, t, spores ? 'deliverSpore' : 'deliver', amount)
  for (const lot of lots) {
    if (lot.origin === 'ore')
      recordLessonEvent(w, t, spores ? 'minedSporeDelivery' : 'minedDelivery', lot.amount, lot.at)
    if (lot.origin === 'migo') recordLessonEvent(w, t, 'killSporeDelivery', lot.amount, lot.at)
    if (!lot.workers || !w.crewState) continue
    const others = lot.workers.reduce(
      (sum, c) => sum + (c.species !== t.species && w.crewState!.members[c.species] ? c.share : 0),
      0,
    )
    if (others > 0)
      recordLessonEvent(
        w,
        t,
        spores ? 'assistedSporeDelivery' : 'assistedDelivery',
        lot.amount * Math.min(1, others),
        lot.at,
      )
  }
  return lots
}
