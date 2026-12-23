import { capacity, emptyUsage, usageWith } from '../src/beta/swarm.ts'
import { budget } from '../src/beta/policy.ts'
import { stats } from '../src/engine/design.ts'
import { stopped } from '../src/beta/economy.ts'

// Keep a single colony and one row in expeditions. Slot ids and simulation
// clocks are local to an arena, so only restore the slots belonging to it.
export function localPlayer(player, arena) {
  const { detachments, ...p } = player
  if (detachments) {
    const local = detachments.find((d) => d.arena === arena)
    if (!local) throw Error('Нет сохранённого отряда на карте')
    p.slots = p.slots.filter((s) => s.arena === arena).map(({ arena: _, ...s }) => s)
    p.expeditionNo = local.expeditionNo
    p.expeditionStartedAt = local.expeditionStartedAt
    p.marker = local.marker
    if (p.lastArena !== arena) delete p.operating
  }
  p.lastArena = arena
  return p
}

export function colonyRecord(rooms, focus, key) {
  const p = focus.records.get(key)
  if (rooms.length === 1) return p
  const detachments = [],
    slots = []
  for (const r of rooms) {
    const { expeditionNo, expeditionStartedAt, marker, slots: local } = r.records.get(key)
    detachments.push({ arena: r.id, expeditionNo, expeditionStartedAt, marker })
    for (const s of local) slots.push({ ...s, arena: r.id })
  }
  // Repair tokens are local to the selected map. Restore above every
  // outstanding token, even when two maps repaired units concurrently.
  const repairSeq = Math.max(...rooms.map((r) => r.records.get(key).repairSeq ?? 0))
  return { ...p, repairSeq, detachments, slots }
}

// A worker can earn resources while a sibling is checkpointing. Replicate
// committed increments, never overwrite the pending earnings on that worker.
const counters = ['bank', 'total', 'earned', 'personal', 'spores']
const sums = ['seconds', 'trips', 'sum', 'full', 'stuck', 'contacts', 'income']
function differences(keys, next, prev) {
  return Object.fromEntries(keys.map((k) => [k, (next[k] ?? 0) - (prev[k] ?? 0)]))
}
export function fleetDelta(p, previous, focused) {
  const base = previous ?? p
  const shared = { expeditionSerial: p.expeditionSerial ?? p.expeditionNo }
  if (focused) {
    for (const k of [
      'tech',
      'revision',
      'proofs',
      'pin',
      'worlds',
      'custom',
      'locks',
      'operatorHp',
      'repairStarted',
      'pilotReadyAt',
      'freeAt',
    ])
      shared[k] = p[k]
  }
  const totals = differences(counters, p, base)
  const stats = {}
  for (const [v, row] of Object.entries(p.stats ?? {})) {
    const changes = differences(sums, row, base.stats?.[v] ?? {})
    if (Object.values(changes).some(Boolean))
      stats[v] = { ...changes, max: row.max, idle: row.idle, last: row.last }
  }
  return {
    totals,
    shared,
    stats,
    discovered: p.migoDiscovered,
    first: p.firstDelivery,
    expedition: p.expeditionNo,
    lives: p.lives?.filter((l) => l.expedition === p.expeditionNo),
    deliveries: differences(Object.keys(p.deliveries ?? {}), p.deliveries ?? {}, base.deliveries ?? {}),
  }
}

export function applyFleetDelta(p, delta) {
  Object.assign(p, delta.shared)
  if (delta.discovered) p.migoDiscovered = true
  if (delta.first) p.firstDelivery ??= delta.first
  for (const k of counters) if (delta.totals[k]) p[k] = (p[k] ?? 0) + delta.totals[k]
  for (const [v, value] of Object.entries(delta.deliveries)) {
    if (value) (p.deliveries ??= [])[v] = (p.deliveries?.[v] ?? 0) + value
  }
  for (const [v, row] of Object.entries(delta.stats)) {
    const stat = ((p.stats ??= {})[v] ??= {})
    for (const k of sums) stat[k] = (stat[k] ?? 0) + row[k]
    stat.max = Math.max(stat.max ?? 0, row.max ?? 0)
    if (row.trips || stat.last === undefined) {
      stat.last = row.last
      stat.idle = row.idle
    }
  }
  if (delta.lives?.length) {
    // Keep local life objects in place: the simulation caches them by slot.
    const others = (p.lives ?? []).filter((l) => l.expedition !== delta.expedition)
    p.lives = [...others, ...delta.lives].sort((a, b) => a.expedition - b.expedition)
    while (p.lives.length > 128) {
      const i = p.lives.findIndex(
        (l) => l.expedition !== p.expeditionNo && l.expedition !== delta.expedition,
      )
      p.lives.splice(i < 0 ? 0 : i, 1)
    }
  }
}

export function checkFleet(player, body) {
  const { version, count } = body
  if (!Number.isInteger(version) || !player.models[version] || !Number.isInteger(count) || count < 1)
    throw Error('Проверь версию и численность')
  if (!player.tech.includes('mixed') && player.slots.some((s) => s.version !== version))
    throw Error('Для разных версий на картах нужен «Смешанный рой»')
  const used = player.slots.reduce(
    (sum, s) => usageWith(sum, stats(player.models[s.version].spec), 1),
    emptyUsage,
  )
  const occupied = player.slots.length + stopped(player.locks).length
  const fit = capacity(budget(player.tech), used, occupied, stats(player.models[version].spec))
  if (count > fit.count)
    throw Error(
      'Общий лимит роя на всех картах. Можно отправить ещё ' +
        fit.count +
        '. Ограничение — ' +
        fit.limits.join(', '),
    )
}
