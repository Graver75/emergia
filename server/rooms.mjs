import { Worker } from 'node:worker_threads'
import { randomUUID, randomInt } from 'node:crypto'
import { operatorSocket } from './operator.mjs'
import { account, newArena, join } from '../src/beta/arena.ts'
import { change } from './simulation.mjs'
const lobby = newArena()
export const guest = (key, name) => join({ players: [] }, key, name)
const fail = (e) => {
  console.error('Simulation interrupted', e.code || e.name)
  process.exit(1)
}
export async function rooms(db, settings, serial) {
  const maps = new Map(),
    active = new Map(),
    workers = [],
    waiting = new Map(),
    clients = new Set()
  let seq = 0,
    stopping = false
  function broadcast(r, m) {
    r.frame = m
    for (const c of clients) {
      if (active.get(c.uid) !== r || c.readyState !== 1 || !c.ready || c.hidden) continue
      if (c.bufferedAmount > 131072) {
        c.last = null
        continue
      }
      if (m.slow && c.skip++ % 2) continue
      const next = new Map(m.loot.map(([id, x, y]) => [id, [x, y]]))
      const diff = m.loot.filter(([id, x, y]) => {
        const p = c.last?.get(id)
        return !p || p[0] !== x || p[1] !== y
      })
      const gone = c.last ? [...c.last.keys()].filter((k) => !next.has(k)) : []
      const looks = JSON.stringify(m.looks)
      c.send(
        JSON.stringify({
          ...m.state,
          protocol: 2,
          seq: ++c.seq,
          reset: !c.last,
          diff,
          gone,
          costumes: c.looks !== looks ? m.looks : undefined,
        }),
      )
      c.last = next
      c.looks = looks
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
        void serial(async () => {
          if (maps.has(r.id)) await store(r, await r.call('save'))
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
  async function open(id = randomUUID(), state = null, owners = []) {
    if (workers.length < Math.min(3, maps.size + 1)) workers.push(thread())
    const run = workers[maps.size % workers.length]
    const r = { id, owners, call: (...args) => run(id, ...args), idle: Date.now() }
    const players = await Promise.all(owners.map((k) => (k ? db.load(k) : null)))
    await r.call('open', null, { state, players, seed: maps.size ? randomInt(1, 2 ** 30) : 71831 })
    maps.set(id, r)
    for (const key of owners) if (key) active.set(key, r)
    return r
  }
  for (const row of await db.q('select * from arenas')) await open(row.id, row.state, row.owners)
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
    if (c.readyState !== 1) return
    c.send(JSON.stringify(data))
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
    if (r.owners.some(Boolean) || before.some(Boolean)) r.idle = Date.now()
    for (const c of clients) if (before.includes(c.uid) !== r.owners.includes(c.uid)) void refresh(c)
  }
  function space(r) {
    const reserved = [...waiting.values()].filter((x) => x.offer === r.id).length
    return (
      r.owners.filter(Boolean).length + reserved < 4 &&
      !(r.metrics?.p95 >= 12 || r.metrics?.p99 >= 16.67)
    )
  }
  async function offer() {
    const now = Date.now()
    for (const [key, w] of waiting) {
      if (w.seen + 120000 < now || w.deadline < now) {
        waiting.delete(key)
        continue
      }
      if (w.offer) continue
      const r = w.target ? maps.get(w.target) : [...maps.values()].find(space)
      if (r && space(r)) {
        w.offer = r.id
        w.deadline = now + 60000
      }
    }
  }
  async function info(key) {
    const r = active.get(key)
    let profile = r ? await r.call('account', key) : null
    if (!profile) {
      const p = await db.load(key)
      profile = account({ ...lobby, players: [p] }, p)
    }
    const w = waiting.get(key)
    if (w) w.seen = Date.now()
    return {
      ...profile,
      uid: key,
      arena: r?.id,
      queue: w
        ? { position: [...waiting.keys()].indexOf(key) + 1, until: w.deadline, target: !!w.target }
        : null,
    }
  }
  async function command(key, path, body, id, after) {
    let r = active.get(key)
    const extra = async () => {
      if (id) await db.q('insert into operations values($1,$2)', key, id)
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
      if (!['deploy', 'recall', 'tank-repair'].includes(path))
        await db.event(key, path, path === 'unlock' ? { id: body.id } : {})
    }
    if (id && (await db.q('select 1 from operations where uid=$1 and id=$2', key, id)).length) return
    if (path === 'deploy') {
      if (!r) {
        const w = waiting.get(key)
        await offer()
        const target = body.target && maps.has(body.target) ? body.target : null
        if (w?.offer && w.deadline >= Date.now()) r = maps.get(w.offer)
        else if (target) r = space(maps.get(target)) ? maps.get(target) : null
        else r = [...maps.values()].find(space)
        if (
          !r &&
          !target &&
          maps.size < settings.limit &&
          ![...maps.values()].some((m) => m.metrics?.p95 >= 12)
        )
          r = await open()
        if (!r) {
          if (!waiting.has(key) || w?.target !== target) waiting.set(key, { target, seen: Date.now() })
          return
        }
      }
      const snap = await r.call('deploy', key, {
        player: await db.load(key),
        version: body.version,
        count: body.count,
      })
      waiting.delete(key)
      await store(r, snap, extra)
    } else if (path === 'tank-repair') {
      if (!r || !id) throw Error('Нет активного ремонта')
      const snap = await r.call('recover', key, body)
      if (!snap) throw Error('Экспедиция завершена')
      await store(r, snap, extra)
    } else if (path === 'recall') {
      if (r) await store(r, await r.call('recall', key, body), extra)
      else waiting.delete(key)
    } else if (r) await store(r, await r.call('change', key, { path, body }), extra)
    else {
      const p = await db.load(key)
      change(p, { path, body })
      await db.tx(async () => {
        await db.save(p)
        await after?.()
        if (path === 'model') await db.event(key, path)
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
          if (
            !r.owners.some(Boolean) &&
            Date.now() - r.idle > 300000 &&
            ![...waiting.values()].some((w) => w.offer === r.id)
          ) {
            await r.call('close')
            maps.delete(r.id)
            await db.q('delete from arenas where id=$1', r.id)
          }
        }
        tick++
        await offer()
      }).catch(fail),
    1000,
  )
  return {
    maps,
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
