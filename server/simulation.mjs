import { appearance } from '../src/beta/appearance.ts'
import { applyFleetDelta } from './fleet.mjs'
import { Recorder } from './recorder.mjs'
import { Survey } from './fog.mjs'
import { watchExpedition } from '../src/analysis/telemetry.ts'
import { applyAnalysisGrant } from './analysisGrant.mjs'
import { repairQuote } from '../src/beta/economy.ts'
import { stats as specs } from '../src/engine/design.ts'
import { control, release } from '../src/beta/operator.ts'
import { parentPort, workerData, isMarkedAsUntransferable } from 'node:worker_threads'
import { serialize, deserialize } from 'node:v8'
import {
  newArena,
  frame,
  step,
  unlock,
  publish,
  deploy,
  recover,
  recall,
  costumes,
  account,
} from '../src/beta/arena.ts'
import { sensorFrame } from '../src/protocol/snapshot.ts'
import { forward, slots } from '../src/brain/net.ts'
import { signalInfo } from '../src/brain/signals.ts'
import { geometry } from '../src/engine/geometry.ts'
import { byId } from '../src/beta/tree.ts'
import { examine } from '../src/beta/trials.ts'
import { unpack } from '../src/beta/policy.ts'
import { purchaseWorld } from '../src/beta/worlds.ts'
import { initLiving, idleLiving, nextLivingTick } from '../src/engine/living.ts'
import { initPatrols } from '../src/engine/patrol.ts'
import { addLargeVeins, upgradeExpeditionVeins } from '../src/engine/deposits.ts'

const send = (x) => {
  const buffer = (x.result?.state ?? x.result?.snap?.state)?.buffer
  // Only the serialized snapshot is disposable. Never transfer live game arrays.
  parentPort.postMessage(x, buffer && !isMarkedAsUntransferable(buffer) ? [buffer] : [])
}
const empty = () => ({ name: 'Свободно', slots: [], total: 0, bank: 0, revision: 0 })
const maps = new Map()
function read(a, p, id, since) {
  const t = a.w.tanks.find((t) => (!id || id === t.id) && p.slots.some((s) => s.id === t.species))
  if (!t) return { empty: true }
  const b = t.l.b,
    obs = t.decisionInput ?? t.last,
    f = forward(b, obs, b.lastMemory)
  return {
    id: t.id,
    trace: Number.isSafeInteger(since) ? watchExpedition(a.w, t, p.key, since) : undefined,
    version: p.slots.find((s) => s.id === t.species).version,
    sensors: sensorFrame(t, obs, f, !!p.migoDiscovered),
    material: t.material,
    spores: t.spores ?? 0,
    drillHeat: t.drillHeat ?? 0,
    sawPower: t.sawPower,
    drillLocked: !!t.drillLocked,
    boostTicks: t.boostTicks,
    gunHeat: t.gunHeat ?? 0,
    gunLocked: !!t.gunLocked,
    healed: t.healed ?? 0,
    contactDecision: t.contactDecision,
    hp: t.hp,
    recovery: repairQuote(specs(b.s)),
    speed: Math.hypot(t.vx, t.vy),
    tick: a.w.ticks,
    decision: t.decisionNo ?? 0,
    contact: !!t.hullContact,
    inputs: b.s.wires.map((i) => [signalInfo(i, b.s.kit?.source, !!p.migoDiscovered).label, obs[i]]),
    prior: f.layers[0]?.cell && Array.from(f.layers[0].cell.prev),
    layers: f.layers.map((l) => Array.from(l.y)),
    actions: b.s.outputs.map((k) => [k, t.action[slots.indexOf(k)]]),
  }
}
function snapshot(r) {
  const a = r.a,
    people = [],
    charts = []
  r.savedTick = a.w.ticks
  r.resourceDue = Infinity
  r.resourceSaving = false
  const owners = a.players.map((p, i) => {
    if (!p.key) return null
    const survey = r.surveys.get(p.key)
    if (p.slots.length) survey.observe(a, p)
    if (!r.live) survey.discardDelta()
    const chart = survey.save()
    if (chart) charts.push([p.key, chart])
    const { models, ...data } = p
    people.push(data)
    if (!p.slots.length) {
      r.surveys.delete(p.key)
      a.players[i] = empty()
      return null
    }
    return p.key
  })
  const asleep = owners.some(Boolean) ? null : Date.now()
  // Preserve legacy physics until its last expedition returns. Keep old terrain and drops.
  if (asleep && !a.w.worldId) {
    a.w.worldId = 'cradle'
    upgradeExpeditionVeins(a.w)
    initLiving(a.w)
  }
  const due = asleep ? nextLivingTick(a.w) : Infinity
  return {
    people,
    charts,
    owners,
    asleep,
    nextEvent: Number.isFinite(due) ? asleep + Math.ceil(((due - a.w.ticks) * 1000) / 60) : null,
    state: serialize({ w: a.w, map: a.map }),
    events: r.events.splice(0),
  }
}
// The same projection for live and checkpointed expeditions. Keep models and weights private.
export function expeditionReport(p) {
  const versions = {}
  for (const id of new Set([
    ...Object.keys(p.stats ?? {}).map(Number),
    ...(p.lives ?? []).map((l) => l.version),
    ...p.slots.map((s) => s.version),
  ])) {
    const spec = p.models[id]?.spec
    if (spec) versions[id] = { name: spec.name, look: spec.kit ? appearance(spec) : undefined }
  }
  return {
    versions,
    stats: p.stats ?? {},
    total: p.total,
    lives: p.lives ?? [],
    active: p.slots.length ? p.expeditionNo : null,
    startedAt: p.expeditionStartedAt,
    currentTanks: p.slots
      .filter((s) => !s.repair)
      .map((s) => s.lifeTank)
      .filter(Number.isInteger),
  }
}

function request({ op, map, key, data }) {
  if (op === 'savedChart') {
    // Read the persisted snapshot in isolation. Do not fast-forward or start
    // a simulation for a sleeping arena just to build a lesson.
    const a = deserialize(data.world)
    return new Survey(a, data.chart).lesson(a, { name: data.name })
  }
  if (op === 'open') {
    const a = data.state ? deserialize(data.state) : newArena(data.seed, data.worldId)
    const sleeping = data.state && !data.players.some(Boolean)
    if (sleeping) a.w.worldId ??= data.worldId
    if (data.state) upgradeExpeditionVeins(a.w)
    if (sleeping) {
      if (!a.w.living) initLiving(a.w)
      if (data.asleep) idleLiving(a.w, Math.max(0, Date.now() - data.asleep) / 1000)
    }
    // Upgrade live maps only. Historical episode checkpoints retain their own rules.
    if (data.state && a.w.worldId === 'frontier') initPatrols(a.w)
    if (data.state) addLargeVeins(a.w)
    a.events = []
    a.players = Array.from({ length: 4 }, (_, i) => data.players[i] || empty())
    for (const player of a.players) release(player)
    const surveys = new Map()
    for (const p of a.players) {
      if (!p.key) continue
      const survey = new Survey(a, data.charts?.get(p.key))
      survey.observe(a,p)
      surveys.set(p.key, survey)
    }
    maps.set(map, {
      map,
      a,
      surveys,
      tape: new Recorder(),
      last: performance.now(),
      acc: 0,
      events: a.events,
      savedTick: a.w.ticks,
      resourceDue: Infinity,
      resourceSaving: false,
      samples: [],
      live: false,
      previous: new Map(),
      bodies: [],
      histories: new WeakMap(),
      slow: false,
      seconds: 0,
      at: performance.now(),
    })
    return { legacy: !!data.state && !a.w.worldId }
  }
  const r = maps.get(map),
    a = r.a
  let p = a.players.find((x) => x.key === key)
  if (op === 'close') {
    maps.delete(map)
    return
  }
  if (op === 'freeze') r.frozen = true
  if (op === 'freeze' || op === 'save') return snapshot(r)
  if (op === 'watch') {
    r.live = data
    return
  }
  if (op === 'clip') return r.tape.extract(key, data)
  if (op === 'lessonChart') {
    if (!p?.slots.length) return null
    return r.surveys.get(key)?.lesson(a, p, true)
  }
  if (op === 'fallen') return r.tape.fallen(key)
  if (op === 'scene') {
    if (!p) return null
    const survey = r.surveys.get(key)
    survey.observe(a,p)
    if (!r.live) survey.discardDelta()
    return survey.scene(a)
  }
  if (op === 'deploy') {
    const survey = p ? null : new Survey(a, data.chart)
    const previous = survey?.previousBase(data.player) ?? -1
    // A recall frees the site for others. Prefer returning to it if still free.
    const slot = a.players[previous] && !a.players[previous].key
      ? previous
      : a.players.findIndex((x) => !x.key)
    if (survey && slot < 0) throw Error('Карта заполнена')
    if (survey) a.players[slot] = p = data.player
    try {
      deploy(a, p, data.version, data.count)
    } catch (e) {
      if (survey) a.players[slot] = empty()
      throw e
    }
    if (survey) {
      r.surveys.set(key, survey)
      p.expeditionStartedAt = Date.now()
    }
    p.lastArena = map
    r.events.push([key, 'deploy', { version: data.version, count: data.count }])
    const snap = snapshot(r)
    if (previous >= 0 && previous !== slot) snap.baseRelocated = true
    return snap
  } else if (!p) return null
  else if (op === 'syncFleet') {
    applyFleetDelta(p, data.delta)
    if (data.model) p.models.push(data.model)
    return
  } else if (op === 'report') return { ...expeditionReport(p), coverage: r.surveys.get(key)?.coverage(), slots: p.slots.length }
  else if (op === 'account') return account(a, p)
  else if (op === 'observe') return typeof data === 'object' && data
    ? read(a, p, data.id, data.since)
    : read(a, p, data)
  else if (op === 'recover') recover(a, p, data.token, data.price)
  else if (op === 'change') {
    change(p, data)
    if (data.path === 'model') {
      // Capture the publication before snapshot releases an expired slot.
      const publication = { key, version: p.models.length - 1, model: p.models.at(-1) }
      return { ...snapshot(r), publication }
    }
  } else if (op === 'recall') {
    r.surveys.get(key).observe(a,p)
    recall(a, p, false, data.version, data.count)
    r.events.push([key, 'recall', { version: data.version, count: data.count }])
  } else if (op === 'operator') {
    if (!data.msg) return release(p, data.driver)
    const result = control(a, p, data.driver, data.msg)
    if (data.msg.op === 'marker') r.events.push([key, 'marker', p.marker])
    return data.msg.action === 'launch' && data.msg.op === 'operator'
      ? { result, snap: snapshot(r) }
      : result
  }
  return snapshot(r)
}
function update(r) {
  const { a } = r,
    w = a.w
  const now = performance.now()
  if (r.frozen || !a.players.some((p) => p.slots.length)) {
    r.last = now
    return
  }
  r.acc += Math.min(250, now - r.last)
  r.last = now
  while (r.acc >= 1000 / 60) {
    const start = performance.now()
    const prev = a.players.map((p) => p.slots.length)
    const before = r.events.length
    const lastEvent = w.livingEvents?.at(-1)?.eventId ?? 0
    r.tape.record(a, step)
    // Exploration belongs to the expedition, not to the connected sockets.
    if (w.ticks % 4 === 0) {
      for (const p of a.players) {
        if (!p.slots.length) continue
        const survey = r.surveys.get(p.key)
        survey.observe(a,p)
        if (!r.live) survey.discardDelta()
      }
    }
    r.acc -= 1000 / 60
    const bodies = r.bodies
    bodies.length = 0
    for (const tank of w.tanks) bodies[tank.species] = tank
    for (const [i, p] of a.players.entries()) {
      if (prev[i] && !p.slots.length) r.events.push([p.key, 'expired', {}])
      for (const slot of p.slots) {
        const v = slot.version
        const stats = ((p.stats ??= {})[v] ??= {
          seconds: 0,
          trips: 0,
          last: 0,
          max: 0,
          sum: 0,
          full: 0,
          stuck: 0,
          contacts: 0,
          income: 0,
        })
        const income = p.deliveries?.[v] || 0
        if (income > stats.income) {
          stats.income = income
          stats.trips++
          stats.last = w.time
          stats.idle = 0
          if (!p.firstDelivery) {
            p.firstDelivery = w.time
            r.events.push([p.key, 'delivery', {}])
          }
        }
        const t = bodies[slot.id]
        if (!t) continue
        const lives = (p.lives ??= [])
        p.expeditionNo ??= 1
        if (slot.lifeTank !== t.id) {
          slot.lifeTank = t.id
          lives.push({
            expedition: p.expeditionNo,
            startedAt: p.expeditionStartedAt,
            tank: t.id,
            version: v,
            seconds: 0,
            distance: 0,
            collected: 0,
            delivered: 0,
            trips: 0,
            full: 0,
            idle: 0,
            contacts: 0,
          })
          if (lives.length > 128)
            lives.splice(
              lives.findIndex(
                (x) => !p.slots.some((s) => s.lifeTank === x.tank && x.expedition === p.expeditionNo),
              ),
              1,
            )
          slot.cargo = t.material
          slot.delivered = 0
          slot.contact = false
        }
        let life = r.histories.get(slot)
        if (life?.tank !== t.id) {
          life = lives.findLast((x) => x.expedition === p.expeditionNo && x.tank === t.id)
          if (life) r.histories.set(slot, life)
        }
        if (life) {
          life.collected += Math.max(0, t.material - slot.cargo + life.delivered - slot.delivered)
          slot.cargo = t.material
          slot.delivered = life.delivered
          life.seconds += 1 / 60
          const speed = Math.hypot(t.vx, t.vy)
          life.distance += speed / 60
          if (speed < 3) life.idle += 1 / 60
          if (t.material + (t.spores ?? 0) >= 11.99) life.full += 1 / 60
          if (t.hullContact && !slot.contact) life.contacts++
          slot.contact = !!t.hullContact
        }
        if (w.ticks % 60) continue
        const { dist, delta } = geometry(w.side),
          d = dist(t, a.map.bases[i])
        if (stats.sampleAt !== w.ticks) {
          stats.sampleAt = w.ticks
          stats.idle = (stats.idle ?? 0) + 1
        }
        stats.seconds++
        stats.sum += d
        stats.max = Math.max(stats.max, d)
        if (t.material + (t.spores ?? 0) >= 11.9) stats.full++
        if (slot.prev && dist(t, slot.prev) < 3) stats.stuck++
        for (const q of w.tanks) {
          if (q === t) continue
          const reach = q.l.b.s.kit.radius + t.l.b.s.kit.radius + 1
          if (Math.abs(delta(q.x - t.x)) <= reach && dist(q, t) <= reach) {
            stats.contacts++
            break
          }
        }
        slot.prev = { x: t.x, y: t.y }
      }
    }
    // Keep an absolute deadline, not a trailing debounce. Continuous drilling
    // alone requests one save per 5 s; spore movement shortens this to 2 s.
    // Any intervening snapshot already contains these events and resets both.
    const events = w.livingEvents
    for (let i = (events?.length ?? 0) - 1; i >= 0 && events[i].eventId > lastEvent; i--) {
      const { type, spores } = events[i]
      if (
        (type === 'drill' && spores) ||
        type === 'migo-death' ||
        type === 'sporePickup' ||
        type === 'sporeDrop' ||
        type === 'sporeDelivery'
      )
        r.resourceDue = Math.min(r.resourceDue, r.savedTick + 120)
      else if (type === 'drill' || type === 'meteor-impact')
        r.resourceDue = Math.min(r.resourceDue, r.savedTick + 300)
    }
    if (r.events.length !== before || (!r.resourceSaving && w.ticks >= r.resourceDue)) {
      // The worker can process several physics ticks before handling 'save'.
      r.resourceSaving = true
      send({ map: r.map, checkpoint: true })
    }
    r.samples.push(performance.now() - start)
  }
}
function broadcast(map, r) {
  const a = r.a
  if (r.live && !r.frozen) {
    // Send one material delta to the server for the whole arena. Spores are
    // already included in frame.sporeLoot. A new viewer receives the full cache.
    const state = frame(a),
      diff = [],
      gone = [],
      next = new Map()
    let i = 0
    for (const mote of a.w.loot) {
      if (mote.spores) continue
      const [x, y] = state.loot[i++]
      const position = x * 65536 + y
      if (r.previous.get(mote.id) !== position) diff.push([mote.id, x, y])
      next.set(mote.id, position)
    }
    for (const id of r.previous.keys()) if (!next.has(id)) gone.push(id)
    r.previous = next
    delete state.loot
    const groups = a.players.flatMap((p) => p.slots.map((s) => a.w.groups[s.id]))
    const changed = groups.length !== r.groups?.length || groups.some((g, j) => g !== r.groups[j])
    r.groups = groups
    const views = a.players.map(p => {
      if (!p.key || !p.slots.length) return null
      const survey = r.surveys.get(p.key)
      if (a.w.ticks % 4) survey.observe(a,p)
      return {uid: p.key, fog: survey.delta()}
    })
    send({
      map,
      side: a.w.side,
      views,
      state,
      diff,
      gone,
      looks: changed ? costumes(a) : undefined,
      slow: r.slow,
    })
  }
  if (performance.now() - r.at >= 5000 && r.samples.length) {
    const s = r.samples.sort((a, b) => a - b),
      p95 = s[Math.floor(s.length * 0.95)],
      p99 = s[Math.floor(s.length * 0.99)]
    r.slow = p95 >= 12 || p99 >= 16.67
    send({
      map,
      metrics: {
        p95,
        p99,
        samples: workerData.benchmark ? s : undefined,
        speed: (s.length * 1000) / (60 * (performance.now() - r.at)),
        tanks: a.w.tanks.length,
      },
    })
    r.samples = []
    r.at = performance.now()
  }
}
export function change(p, { path, body }) {
  if (path === 'unlock') unlock(p, body.id, body.revision)
  else if (path === 'sectorDelivery') {
    p.bank += body.amount
    p.total += body.amount
  }
  else if (path === 'world') purchaseWorld(p, body)
  else if (path === 'grantAnalysis') applyAnalysisGrant(p)
  else if (path === 'model') publish(p, body, true)
  else if (path === 'pin') {
    if (body.id !== null && (!byId.has(body.id) || (byId.get(body.id).currency === 'spores' && !p.migoDiscovered)))
      throw Error('Неизвестная цель')
    p.pin = body.id ?? undefined
    p.revision++
  } else if (path === 'trial') {
    p.proofs.push(body)
    p.revision++
  } else throw Error('Нет команды')
}
export function simulation() {
  if (workerData.exam) {
    const { model, version, tech } = workerData.exam
    send(examine(unpack(model, tech), version))
    return
  }
  parentPort.on('message', (m) => {
    try {
      send({ id: m.id, result: request(m) })
    } catch (e) {
      send({ id: m.id, error: e.message })
    }
  })
  setInterval(() => {
    for (const r of maps.values()) update(r)
  }, 5)
  setInterval(() => {
    for (const [id, r] of maps) broadcast(id, r)
  }, 1000 / 15)
}
