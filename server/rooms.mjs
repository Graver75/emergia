import { Worker } from 'node:worker_threads'
import { worldCatalog } from './worldCatalog.mjs'
import { operatorSocket } from './operator.mjs'
import { account, newArena, join } from '../src/beta/arena.ts'
import { change } from './simulation.mjs'
const lobby = newArena()
export const guest = (key, name) => join({ players: [] }, key, name)
const fail = (e) => {
  console.error('Simulation interrupted', e.code || e.name)
  process.exit(1)
}
export async function rooms(db, settings, serial, inCourse = () => false) {
  const maps = new Map(),
    active = new Map(),
    workers = [],
    clients = new Set()
  const catalog = await worldCatalog(db, maps, settings)
  const { waiting, offer } = catalog
  let seq = 0,
    stopping = false
  function broadcast(r, m) {
    r.frame = m
    const prev = r.loot
    if (m.diff.length || m.gone.length) {
      r.loot = new Map(prev)
      for (const id of m.gone) r.loot.delete(id)
      for (const row of m.diff) r.loot.set(row[0], row)
    }
    if (m.looks) r.looks = m.looks
    for (const c of clients) {
      if (active.get(c.uid) !== r || c.readyState !== 1 || !c.ready || c.hidden) continue
      if (c.bufferedAmount > 131072) {
        c.last = null
        continue
      }
      if (m.slow && c.skip++ % 2) continue
      // Slow/hidden clients can skip ticks. Compute their delta from the immutable
      // map they actually received, never from another connection's sequence.
      const diff =
        c.last === prev ? m.diff : [...r.loot.values()].filter((row) => row !== c.last?.get(row[0]))
      const gone =
        c.last === prev ? m.gone : c.last ? [...c.last.keys()].filter((k) => !r.loot.has(k)) : []
      c.send(
        JSON.stringify({
          ...m.state,
          protocol: 2,
          seq: ++c.seq,
          reset: !c.last,
          diff,
          gone,
          costumes: c.looks !== r.looks ? r.looks : undefined,
        }),
      )
      c.last = r.loot
      c.looks = r.looks
      if (c.ore !== m.ore) {
        c.ore = m.ore
        void r.call('scene').then((x) => {
          if (c.readyState === 1 && active.get(c.uid) === r)
            c.send(JSON.stringify({ oreUpdate: x.ores }))
        })
      }
    }
  }
  function thread() {
    const w = new Worker(new URL(import.meta.url), { workerData: { simulation: true } })
    const pending = new Map()
    w.on('error', fail)
    w.on('exit', () => {
      if (!stopping) fail(Error('worker'))
    })
    w.on('message', (m) => {
      if (m.id) {
        const p = pending.get(m.id)
        pending.delete(m.id)
        if (m.error) p.reject(Error(m.error))
        else p.resolve(m.result)
        return
      }
      const r = maps.get(m.map)
      if (!r) return
      if (m.checkpoint) {
        // A single serialized save includes every event queued before that
        // request reaches the worker, even during a simultaneous swarm loss.
        if (r.checkpointQueued) return
        r.checkpointQueued = true
        void serial(async () => {
          r.checkpointQueued = false
          if (maps.get(r.id) === r) await store(r, await r.call('save'))
        }).catch(fail)
        return
      }
      if (m.metrics) r.metrics = m.metrics
      else broadcast(r, m)
    })
    return (map, op, key, data) =>
      new Promise((resolve, reject) => {
        const id = ++seq
        pending.set(id, { resolve, reject })
        w.postMessage({ id, map, op, key, data })
      })
  }
  async function open(id, owners = []) {
    const meta = catalog.get(id)
    const [row] = await db.q('select state from arenas where id=$1', id)
    if (!row && (owners.some(Boolean) || meta.asleep)) throw Error('Не удалось загрузить карту')
    if (workers.length < Math.min(3, maps.size + 1)) workers.push(thread())
    const run = workers[maps.size % workers.length]
    const r = { id, owners, loot: new Map(), call: (...args) => run(id, ...args) }
    const players = await Promise.all(owners.map((k) => (k ? db.load(k) : null)))
    for (const p of players) if (p) p.lastArena = id
    const opened = await r.call('open', null, {
      state: row?.state,
      players,
      seed: meta.seed,
      worldId: meta.world,
      asleep: Number(meta.asleep),
    })
    r.legacy = opened.legacy
    maps.set(id, r)
    for (const key of owners) if (key) active.set(key, r)
    return r
  }
  for (const row of catalog.active) await open(row.id, row.owners)
  await offer()
  async function unload(r) {
    maps.delete(r.id)
    await r.call('close')
  }
  function watch() {
    for (const r of maps.values())
      void r.call(
        'watch',
        null,
        [...clients].some((c) => !c.hidden && active.get(c.uid) === r),
      )
  }
  async function refresh(c) {
    c.ready = false
    c.last = null
    c.looks = null
    const r = active.get(c.uid)
    const data = r
      ? await r.call('scene')
      : { map: lobby.map, walls: lobby.w.walls, ores: lobby.w.ores, side: lobby.w.side, protocol: 2 }
    if (c.readyState !== 1 || r !== active.get(c.uid)) return
    c.send(JSON.stringify({ ...data, arena: r?.id }))
    c.ready = true
    c.ore = 0
    watch()
  }
  function attach(c, key) {
    Object.assign(c, { uid: key, seq: 0, skip: 0 })
    clients.add(c)
    void refresh(c)
    c.on('close', () => {
      clients.delete(c)
      watch()
    })
    c.on('error', () => c.terminate())
    const handle = operatorSocket(c, (data) => {
      const msg = data.msg
      if (msg?.op !== 'operator' || msg.action !== 'launch')
        return active.get(key)?.call('operator', key, data)
      return serial(async () => {
        const r = active.get(key)
        if (!r || c.readyState !== 1) return
        const id = msg.operation
        if (msg.pay && await inCourse(key))
          throw Error('Сначала заверши знакомство в учебном секторе')
        if (msg.pay || id !== undefined) {
          if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,80}$/.test(id))
            throw Error('Обнови страницу перед выпуском')
          if ((await db.q('select 1 from operations where uid=$1 and id=$2', key, id)).length) return
        }
        const reply = await r.call('operator', key, data)
        if (!reply) return
        await store(
          r,
          reply.snap,
          id ? () => db.q('insert into operations values($1,$2)', key, id) : undefined,
        )
        return reply.result
      })
    })
    c.on('message', (buf) => {
      try {
        const m = JSON.parse(buf)
        if (m.op === 'visibility') {
          c.hidden = !!m.hidden
          c.last = null
          watch()
          return
        }
        if (!c.hidden) handle(m)
      } catch {
        c.close()
      }
    })
  }
  async function store(r, snap, extra) {
    try {
      await db.tx(async () => {
        await db.q(
          'insert into arenas values($1,$2,$3) on conflict(id) do update set owners=excluded.owners,state=excluded.state',
          r.id,
          JSON.stringify(snap.owners),
          Buffer.from(snap.state),
        )
        await db.q(
          'update world_maps set asleep=$2,next_event=$3 where id=$1',
          r.id,
          snap.asleep,
          snap.nextEvent,
        )
        for (const p of snap.people) await db.save(p, r.id)
        for (const row of snap.events) await db.event(...row)
        await extra?.()
      })
    } catch (e) {
      fail(e)
    }
    const before = r.owners
    r.owners = snap.owners
    for (const k of before) if (k && !r.owners.includes(k)) active.delete(k)
    for (const k of r.owners) if (k) active.set(k, r)
    catalog.get(r.id).asleep = snap.asleep
    for (const c of clients) if (before.includes(c.uid) !== r.owners.includes(c.uid)) void refresh(c)
    if (!r.owners.some(Boolean)) await unload(r)
  }
  async function info(key) {
    const r = active.get(key)
    let profile = r ? await r.call('account', key) : null
    if (!profile) {
      const p = await db.load(key)
      profile = account({ ...lobby, players: [p] }, p)
    }
    return {
      ...profile,
      uid: key,
      arena: r?.id,
      location: catalog.destination(r?.id ?? profile.lastArena),
      queue: await catalog.queue(key),
    }
  }
  async function command(key, path, body, id, after) {
    let r = active.get(key)
    const extra = async () => {
      if (id) await db.q('insert into operations values($1,$2)', key, id)
      if (path === 'deploy') await catalog.cancel(key)
      if (path === 'model') {
        const p = await r.call('account', key)
        const model = await r.call('model', key)
        await db.q(
          'insert into models values($1,$2,$3)',
          key,
          p.versions.length - 1,
          JSON.stringify(model),
        )
      }
      await after?.()
      if (path === 'world') await db.event(key, path, { worldId: body.worldId, price: body.price })
      else if (!['deploy', 'recall', 'tank-repair'].includes(path))
        await db.event(key, path, path === 'unlock' ? { id: body.id } : {})
    }
    if (id && (await db.q('select 1 from operations where uid=$1 and id=$2', key, id)).length) return
    if (path === 'world' && !id) throw Error('Нужен идентификатор покупки')
    if (path === 'world') catalog.requireLaunch(body.worldId)
    if (path === 'deploy') {
      const player = await db.load(key)
      if (r) {
        const entry = catalog.check(player, r.id)
        if (r.legacy)
          throw Error('Карта обновится после возвращения всех экспедиций. Новый выпуск пока закрыт')
        if (
          (body.target != null && body.target !== r.id) ||
          (body.worldId != null && body.worldId !== entry.world)
        )
          throw Error('Рой ещё на другой карте. Дождись возвращения или отзови его вручную')
      } else {
        const entry = await catalog.choose(player, body)
        if (!entry) return
        r = maps.get(entry.id) ?? (await open(entry.id))
      }
      try {
        const snap = await r.call('deploy', key, { player, version: body.version, count: body.count })
        await store(r, snap, extra)
      } catch (e) {
        if (!r.owners.some(Boolean) && maps.has(r.id)) await unload(r)
        throw e
      }
    } else if (path === 'tank-repair') {
      if (!r || !id) throw Error('Нет активного ремонта')
      const snap = await r.call('recover', key, body)
      if (!snap) throw Error('Экспедиция завершена')
      await store(r, snap, extra)
    } else if (path === 'recall') {
      if (r) await store(r, await r.call('recall', key, body), extra)
      else await catalog.cancel(key)
    } else if (r) await store(r, await r.call('change', key, { path, body }), extra)
    else {
      const p = await db.load(key)
      change(p, { path, body })
      await db.tx(async () => {
        await db.save(p)
        await after?.()
        if (path === 'world') await db.event(key, path, { worldId: body.worldId, price: body.price })
        else if (path === 'model') await db.event(key, path)
        else await db.event(key, path, path === 'unlock' ? { id: body.id } : {})
        if (id) await db.q('insert into operations values($1,$2)', key, id)
      })
    }
    await offer()
  }
  let tick = 0
  const timer = setInterval(
    () =>
      serial(async () => {
        for (const r of maps.values()) {
          if (
            r.owners.some(Boolean) &&
            (tick % 30 === 0 || r.frame?.state.players.some((p, i) => r.owners[i] && !p.count))
          ) {
            await store(r, await r.call('save'))
            r.frame = null
          }
        }
        tick++
        await offer()
      }).catch(fail),
    1000,
  )
  return {
    maps,
    catalog,
    active,
    waiting,
    clients,
    attach,
    info,
    command,
    async stop() {
      stopping = true
      clearInterval(timer)
      for (const r of maps.values()) await store(r, await r.call('freeze'))
    },
  }
}
