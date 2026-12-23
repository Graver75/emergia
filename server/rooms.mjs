import { Worker } from 'node:worker_threads'
import { worldCatalog } from './worldCatalog.mjs'
import { operatorSocket } from './operator.mjs'
import { account, newArena, join } from '../src/beta/arena.ts'
import { change } from './simulation.mjs'
import { applyFleetDelta, checkFleet, colonyRecord, fleetDelta, localPlayer } from './fleet.mjs'
import { project, visibleLoot, Survey } from './fog.mjs'
const lobby = newArena()
// The waiting screen has no expedition or permanent progress.
const preview = new Survey(lobby)
lobby.players.push({key:'preview', name:'', slots:[]})
preview.observe(lobby,lobby.players[0])
const waitingScene = preview.scene(lobby)
lobby.players.length = 0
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
  // active is the camera/Operator destination. Membership is independent:
  // every room keeps simulating its own part of the same fleet.
  const deployed = (key) => [...maps.values()].filter(r => r.records.has(key))
  async function loadChart(uid, arena) {
    const [row] = await db.q('select state from fog_charts where uid=$1 and arena=$2', uid, arena)
    return row?.state
  }
  function chartInfo(id) {
    const { title: name, world: worldId } = catalog.get(id)
    return { id, name, worldId }
  }
  async function charts(uid) {
    const rows = await db.q('select arena from fog_charts where uid=$1 order by arena', uid)
    const ids = new Set([...deployed(uid).map(r => r.id), ...rows.map(r => r.arena)])
    return Array.from(ids, chartInfo)
  }
  async function lessonChart(uid, id) {
    const activeMap = maps.get(id)
    if (activeMap?.records.has(uid)) {
      const live = await activeMap.call('lessonChart', uid)
      if (live) return { ...chartInfo(id), ...live }
    }
    const [row] = await db.q(
      'select f.state as chart, a.state as world, c.name from fog_charts f ' +
      'join arenas a on a.id=f.arena join colonies c on c.uid=f.uid where f.uid=$1 and f.arena=$2',
      uid, id,
    )
    if (!row) return null
    if (!workers.length) workers.push(thread())
    const saved = await workers[0](id, 'savedChart', uid, row)
    return saved && { ...chartInfo(id), ...saved }
  }
  let seq = 0,
    stopping = false
  function broadcast(r, m) {
    r.frame = m
    for (const id of m.gone) r.loot.delete(id)
    for (const row of m.diff) r.loot.set(row[0], row)
    if (m.looks) r.looks = m.looks
    for (const c of clients) {
      if (active.get(c.uid) !== r || c.readyState !== 1 || !c.ready || c.hidden) continue
      if (c.bufferedAmount > 131072) {
        c.resync = true
        continue
      }
      if (c.resync) {
        void refresh(c)
        continue
      }
      const owner = m.views.findIndex(v => v?.uid === c.uid)
      if (owner < 0) continue
      const { fog } = m.views[owner]
      // Dropping a terrain delta would permanently leave a hole in the map.
      if (m.slow && c.skip++ % 2 && Object.keys(fog).length === 1) continue
      const state = project(m.state, fog, owner, m.side)
      const {visible, diff, gone} = visibleLoot(r.loot, c.last, m.side, fog.sources)
      const looks = {}
      for (const t of state.tanks) {
        const k = t[7]
        if (r.looks?.[k] && c.looks[k] !== r.looks[k]) looks[k] = c.looks[k] = r.looks[k]
      }
      c.send(
        JSON.stringify({
          ...state,
          protocol: 2,
          seq: ++c.seq,
          reset: !c.last,
          diff,
          gone,
          costumes: Object.keys(looks).length ? looks : undefined,
        }),
      )
      c.last = visible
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
    const r = { id, owners, loot: new Map(), records: new Map(), call: (...args) => run(id, ...args) }
    const players = await Promise.all(owners.map(async key => {
      if (!key) return null
      const saved = await db.load(key)
      const player = localPlayer(saved, id)
      const { models, ...record } = player
      r.records.set(key, record)
      if (!active.has(key) || saved.lastArena === id) active.set(key, r)
      return player
    }))
    const charts = new Map(await Promise.all(owners.filter(Boolean).map(async k => [k, await loadChart(k,id)])))
    const opened = await r.call('open', null, {
      state: row?.state,
      players,
      charts,
      seed: meta.seed,
      worldId: meta.world,
      asleep: Number(meta.asleep),
    })
    r.legacy = opened.legacy
    maps.set(id, r)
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
    c.looks = {}
    c.resync = false
    const ticket = ++c.generation
    const r = active.get(c.uid)
    const data = r ? await r.call('scene', c.uid) : waitingScene
    if (!data || c.readyState !== 1 || ticket !== c.generation || r !== active.get(c.uid)) return
    c.send(JSON.stringify({ ...data, arena: r?.id }))
    c.ready = true
    watch()
  }
  function attach(c, key) {
    Object.assign(c, { uid: key, seq: 0, skip: 0, generation: 0 })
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
          handle(m)
          if (c.hidden && !m.hidden) void refresh(c)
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
  function show(key, room) {
    if (room === active.get(key)) return
    if (room) active.set(key, room)
    else active.delete(key)
    for (const c of clients) if (c.uid === key) void refresh(c)
  }
  async function store(r, snap, extra, focusKey) {
    const changes = []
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
        for (const p of snap.people) {
          const key = p.key
          const previous = r.records.get(key)
          const current = active.get(key)
          if (p.slots.length) r.records.set(key, p)
          else r.records.delete(key)
          const fleet = deployed(key)
          const siblings = fleet.filter(other => other !== r)
          if (siblings.length) {
            const delta = fleetDelta(p, previous, current === r)
            const model = snap.publication?.key === key ? snap.publication.model : undefined
            for (const other of siblings) {
              await other.call('syncFleet', key, { delta, model })
              applyFleetDelta(other.records.get(key), delta)
            }
          }
          const focus = key === focusKey && r.records.has(key) ? r
            : fleet.includes(current) ? current : fleet[0]
          await db.save(focus ? colonyRecord(fleet, focus, key) : p, focus?.id)
          changes.push({ key, focus, changed: previous?.slots.length !== p.slots.length })
        }
        for (const [uid,chart] of snap.charts)
          await db.q('insert into fog_charts values($1,$2,$3) on conflict(uid,arena) do update set state=excluded.state',uid,r.id,Buffer.from(chart))
        for (const [uid, kind, data] of snap.events) {
          const scoped = ['deploy', 'recall', 'expired'].includes(kind)
          await db.event(uid, kind, scoped ? { ...data, map: catalog.destination(r.id).name } : data)
        }
        if (snap.publication) {
          const { key, version, model } = snap.publication
          await db.q('insert into models values($1,$2,$3)', key, version, JSON.stringify(model))
        }
        await extra?.()
      })
    } catch (e) {
      fail(e)
    }
    r.owners = snap.owners
    catalog.get(r.id).asleep = snap.asleep
    for (const {key, focus, changed} of changes) {
      if (active.get(key) !== focus) show(key, focus)
      else if (changed && r !== focus)
        for (const c of clients)
          if (c.uid === key && c.readyState === 1) c.send(JSON.stringify({fleetChanged:true}))
    }
    if (!r.owners.some(Boolean)) await unload(r)
  }
  async function info(key) {
    const r = active.get(key)
    let profile = r ? await r.call('account', key) : null
    if (!profile) {
      const p = await db.load(key)
      profile = account({ ...lobby, players: [p] }, p)
    }
    const detachments = []
    const fleetVersions = []
    for (const room of deployed(key)) {
      const local = room === r ? profile : await room.call('account', key)
      if (!local?.slots.length) continue
      if (room !== r) {
        for (const k of ['mass','energy','compute']) profile.used[k] += local.used[k]
      }
      fleetVersions.push(...local.slots.map(s => s.version))
      detachments.push({
        ...catalog.destination(room.id), count: local.slots.length,
        seconds: Math.max(0, Math.ceil(Math.max(...local.slots.map(s=>s.until)) - local.time)),
      })
    }
    return {
      ...profile,
      detachments, fleetVersions,
      uid: key,
      arena: r?.id,
      location: catalog.destination(r?.id ?? profile.lastArena),
      queue: await catalog.queue(key),
    }
  }
  async function liveReport(key) {
    const focus = active.get(key)
    if (!focus) return
    const report = await focus.call('report', key)
    if (!report) return
    report.activeMaps = {}
    for (const room of deployed(key)) {
      const local = room === focus ? report : await room.call('report', key)
      if (local?.active == null) continue
      const { active: run, currentTanks, startedAt } = local
      const { name, worldId } = catalog.destination(room.id)
      report.activeMaps[run] = { name, worldId, currentTanks, startedAt, slots: local.slots, coverage: local.coverage }
      if (room !== focus) {
        Object.assign(report.versions, local.versions)
        report.lives = report.lives.filter(l => l.expedition !== run)
          .concat(local.lives.filter(l => l.expedition === run))
      }
    }
    return report
  }
  async function checkSwitch(key, current) {
    if (!current) return
    const profile = await current.call('account', key)
    if (!profile?.tech.includes('split')) throw Error('Для другой карты изучи «Разделение роя»')
    if (profile.operating) throw Error('Сначала заверши эвакуацию Оператора')
  }
  async function recallAll(key) {
    const current = active.get(key)
    if (current && (await current.call('account', key))?.operating)
      throw Error('Сначала заверши эвакуацию Оператора')
    for (const r of deployed(key)) await store(r, await r.call('recall', key, {}))
    await catalog.cancel(key)
    await offer()
  }
  async function command(key, path, body, id, after) {
    let r = active.get(key)
    let result
    const extra = async () => {
      if (id) await db.q('insert into operations values($1,$2)', key, id)
      if (path === 'deploy') await catalog.cancel(key)
      await after?.()
      if (path === 'world') await db.event(key, path, { worldId: body.worldId, price: body.price })
      else if (!['deploy', 'recall', 'tank-repair'].includes(path))
        await db.event(key, path, path === 'unlock' ? { id: body.id } : {})
    }
    if (id && (await db.q('select 1 from operations where uid=$1 and id=$2', key, id)).length) return
    if (path === 'world' && !id) throw Error('Нужен идентификатор покупки')
    if (path === 'world') catalog.requireLaunch(body.worldId)
    if (path === 'focus') {
      const next = maps.get(body.target)
      if (!next?.records.has(key)) throw Error('На этой карте нет твоего отряда')
      if (next !== r) {
        await checkSwitch(key, r)
        await store(r, await r.call('save'))
        if (!next.records.has(key)) throw Error('Экспедиция завершена')
        await store(next, await next.call('save'), extra, key)
      }
      return
    }
    if (['recall', 'tank-repair'].includes(path) && body.arena != null && body.arena !== r?.id)
      throw Error('Текущая карта изменилась. Обнови данные')
    if (path === 'deploy') {
      const switching = r && ((body.target != null && body.target !== r.id) ||
        (body.worldId != null && body.worldId !== catalog.get(r.id).world))
      if (switching) {
        await checkSwitch(key, r)
        await store(r, await r.call('save'))
        r = body.target ? deployed(key).find(m => m.id === body.target) : undefined
      }
      const player = await db.load(key)
      if (player.tech.includes('split')) checkFleet(player, body)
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
        const chart = r.records.has(key) ? undefined : await loadChart(key, r.id)
        // The worker must never receive another arena's group indices or marker.
        player.slots = []
        player.marker = null
        delete player.detachments
        const snap = await r.call('deploy', key, { player, chart, version: body.version, count: body.count })
        await store(r, snap, extra, key)
        if (snap.baseRelocated) result = { baseRelocated: true }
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
    return result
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
    charts,
    lessonChart,
    active,
    waiting,
    clients,
    attach,
    info,
    liveReport,
    command,
    recallAll,
    async stop() {
      stopping = true
      clearInterval(timer)
      for (const r of maps.values()) await store(r, await r.call('freeze'))
    },
  }
}
