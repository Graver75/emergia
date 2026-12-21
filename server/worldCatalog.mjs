import { randomInt, randomUUID } from 'node:crypto'
import { worlds, canVisit } from '../src/beta/worlds.ts'

const names = {
  cradle: ['Тихая гавань', 'Лазурь', 'Созвездие'],
  belt: ['Красный сдвиг', 'Осколок', 'Полярная дуга'],
  frontier: ['Первый контакт', 'Бездонный риф', 'Туманность'],
}

// Only small directory rows live here. A reservation must not start a simulation.
export async function worldCatalog(db, maps, settings) {
  const entries = new Map(),
    waiting = new Map()
  for (const row of await db.q('select * from world_maps order by world,title')) entries.set(row.id, row)
  async function add(world, id = randomUUID(), legacy = false) {
    const n = [...entries.values()].filter((m) => m.world === world).length
    const title = names[world][n] ?? names[world][2] + ' ' + (n - 1)
    const seed = !n && world === 'cradle' ? 71831 : randomInt(1, 2 ** 30)
    const asleep = legacy ? Date.now() : null
    await db.q(
      'insert into world_maps(id,world,title,seed,asleep) values($1,$2,$3,$4,$5)',
      id,
      world,
      title,
      seed,
      asleep,
    )
    entries.set(id, { id, world, title, seed, asleep })
  }
  const active = []
  for (const { id, owners } of await db.q('select id,owners from arenas')) {
    if (!entries.has(id)) await add('cradle', id, true)
    if (owners.some(Boolean)) active.push({ id, owners })
  }
  async function expand() {
    for (const world of worlds) {
      const current = [...entries.values()].filter((m) => m.world === world.id).length
      for (let n = current; n < Math.max(2, settings.limit); n++) await add(world.id)
    }
  }
  await expand()
  for (const { uid, data } of await db.q('select uid,data from world_queue order by joined'))
    waiting.set(uid, data)

  function get(id) {
    const entry = entries.get(id)
    if (!entry) throw Error('Карта недоступна. Выбери другую карту')
    return entry
  }
  function paused(world) {
    return settings.disabledWorlds?.includes(world) ?? false
  }
  function requireLaunch(world) {
    if (paused(world)) throw Error('Выпуск в этот мир временно приостановлен')
  }
  function check(player, id) {
    const entry = get(id)
    requireLaunch(entry.world)
    if (!canVisit(player, entry.world)) {
      const name = worlds.find((w) => w.id === entry.world)?.title
      throw Error('Сначала открой мир «' + name + '»')
    }
    return entry
  }
  function destination(id) {
    if (!id) return
    const entry = get(id)
    return { arenaId: id, name: entry.title, worldId: entry.world, paused: paused(entry.world) }
  }
  function occupancy(id, key) {
    const r = maps.get(id)
    const population = r?.owners.filter(Boolean).length ?? 0
    const offers = [...waiting.values()].filter((w) => w.offer === id).length
    const offered = waiting.get(key)?.offer === id
    const running = [...maps.values()]
    const reserved = new Set([...waiting.values()].map((w) => w.offer).filter(Boolean))
    const occupied = new Set([...maps.keys(), ...reserved])
    let reason
    if (paused(get(id).world)) reason = 'Выпуск временно приостановлен'
    else if (r?.legacy) reason = 'Карта обновится после возвращения всех экспедиций'
    else if (population === 4) reason = 'Все базы заняты'
    else if (!offered && population + offers >= 4) reason = 'Свободные базы забронированы'
    else if (!r && !reserved.has(id) && occupied.size >= settings.limit)
      reason = 'Достигнут лимит активных карт'
    else if (
      r?.metrics?.p95 >= 12 ||
      r?.metrics?.p99 >= 16.67 ||
      (!r && running.some((m) => m.metrics?.p95 >= 12))
    )
      reason = 'Сервер занят'
    return { population, capacity: 4, reserved: offers, reason }
  }
  async function list(uid) {
    const stars = new Set(
      (await db.q('select arena from world_favorites where uid=$1', uid)).map((r) => r.arena),
    )
    return [...entries.keys()].map((id) => ({
      ...destination(id),
      ...occupancy(id, uid),
      favorite: stars.has(id),
    }))
  }
  async function favorite(uid, body) {
    const { arenaId, favorite } = body
    get(arenaId)
    if (typeof favorite !== 'boolean') throw Error('Выбери состояние звёздочки')
    await db.q(
      favorite
        ? 'insert into world_favorites values($1,$2) on conflict do nothing'
        : 'delete from world_favorites where uid=$1 and arena=$2',
      uid,
      arenaId,
    )
    return { arenaId, favorite }
  }

  async function cancel(uid) {
    if (!waiting.has(uid)) return
    await db.q('delete from world_queue where uid=$1', uid)
    waiting.delete(uid)
  }
  async function save(uid, w) {
    await db.q(
      'insert into world_queue values($1,$2,$3) on conflict(uid) do update set data=excluded.data',
      uid,
      Date.now(),
      JSON.stringify(w),
    )
    waiting.set(uid, w)
  }
  function candidate(key, world, target) {
    if (target) return occupancy(target, key).reason ? undefined : get(target)
    // Old clients and the quick-start action only match within one world.
    const free = [...entries.values()].filter((m) => m.world === world && !occupancy(m.id, key).reason)
    return free.find((m) => maps.has(m.id)) ?? free[0]
  }
  async function offer() {
    const now = Date.now()
    for (const [uid, w] of waiting) {
      if (paused(w.world) || w.seen + 120000 < now || w.deadline < now) {
        await cancel(uid)
        continue
      }
      if (w.offer) continue
      const m = candidate(uid, w.world, w.target)
      if (!m) continue
      const [row] = await db.q("select data->'worlds' worlds from colonies where uid=$1", uid)
      if (!row || !canVisit(row, m.world)) await cancel(uid)
      else await save(uid, { ...w, offer: m.id, deadline: now + 60000 })
    }
  }
  async function choose(player, body) {
    const uid = player.key
    await offer()
    let w = waiting.get(uid)
    const target = body.target ?? (body.worldId ? null : (w?.target ?? null))
    const world = body.worldId ?? (target !== null ? get(target).world : (w?.world ?? 'cradle'))
    if (!worlds.some((item) => item.id === world)) throw Error('Неизвестный мир')
    requireLaunch(world)
    if (target !== null && check(player, target).world !== world) throw Error('Карта из другого мира')
    if (!canVisit(player, world)) throw Error('Мир ещё не открыт')
    if (w && (w.world !== world || (w.target !== target && w.offer !== target))) {
      await cancel(uid)
      w = null
      await offer()
    }
    const entry = candidate(uid, world, w?.offer ?? target)
    if (entry) return check(player, entry.id)
    if (!w) await save(uid, { world, target, seen: Date.now() })
  }
  async function queue(uid) {
    const w = waiting.get(uid)
    if (!w) return null
    if (w.seen + 30000 < Date.now()) await save(uid, { ...w, seen: Date.now() })
    const id = w.offer ?? w.target
    return {
      position: [...waiting.keys()].indexOf(uid) + 1,
      until: w.deadline,
      target: !!w.target,
      worldId: w.world,
      arenaId: id,
      reason: id ? occupancy(id, uid).reason : undefined,
    }
  }
  return {
    get,
    requireLaunch,
    check,
    destination,
    active,
    expand,
    list,
    favorite,
    waiting,
    offer,
    queue,
    cancel,
    choose,
  }
}
