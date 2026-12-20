import { appearance } from '../src/beta/appearance.ts'
import { Recorder } from './recorder.mjs'
import { applyAnalysisGrant } from './analysisGrant.mjs'
import { repairQuote } from '../src/beta/economy.ts'
import { stats as specs } from '../src/engine/design.ts'
import { control, release } from '../src/beta/operator.ts'
import { parentPort, workerData } from 'node:worker_threads'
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
import { forward, catalogBase, slots } from '../src/brain/net.ts'
import { geometry } from '../src/engine/geometry.ts'
import { byId } from '../src/beta/tree.ts'
import { examine } from '../src/beta/trials.ts'
import { unpack } from '../src/beta/policy.ts'

const send = (x) => parentPort.postMessage(x)
const empty = () => ({ name: 'Свободно', slots: [], total: 0, bank: 0, revision: 0 })
const maps = new Map()
function read(a, p, id) {
  const t = a.w.tanks.find((t) => (!id || id === t.id) && p.slots.some((s) => s.id === t.species))
  if (!t) return { empty: true }
  const b = t.l.b,
    obs = t.decisionInput ?? t.last,
    f = forward(b, obs, b.lastMemory)
  return {
    id: t.id,
    version: p.slots.find((s) => s.id === t.species).version,
    sensors: sensorFrame(t, obs, f),
    material: t.material,
    hp: t.hp,
    recovery: repairQuote(specs(b.s)),
    speed: Math.hypot(t.vx, t.vy),
    tick: a.w.ticks,
    decision: t.decisionNo ?? 0,
    contact: !!t.hullContact,
    inputs: b.s.wires.map((i) => [catalogBase.wires[i].label, obs[i]]),
    layers: f.layers.map((l) => Array.from(l.y)),
    actions: b.s.outputs.map((k) => [k, t.action[slots.indexOf(k)]]),
  }
}
function snapshot(r) {
  const a = r.a,
    people = []
  const owners = a.players.map((p, i) => {
    if (!p.key) return null
    const { models, ...data } = p
    people.push(data)
    if (!p.slots.length) {
      a.players[i] = empty()
      return null
    }
    return p.key
  })
  return { people, owners, state: serialize({ w: a.w, map: a.map }), events: r.events.splice(0) }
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
  if (op === 'open') {
    const a = data.state ? deserialize(data.state) : newArena(data.seed)
    a.events = []
    a.players = Array.from({ length: 4 }, (_, i) => data.players[i] || empty())
    for (const player of a.players) release(player)
    maps.set(map, {
      map,
      a,
      tape: new Recorder(),
      last: performance.now(),
      acc: 0,
      events: a.events,
      samples: [],
      live: false,
      previous: new Map(),
      slow: false,
      seconds: 0,
      at: performance.now(),
    })
    return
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
  if (op === 'fallen') return r.tape.fallen(key)
  if (op === 'scene')
    return { map: a.map, walls: a.w.walls, ores: a.w.ores, side: a.w.side, protocol: 2 }
  if (op === 'deploy') {
    const slot = a.players.findIndex((x) => !x.key)
    if (!p && slot < 0) throw Error('Карта заполнена')
    const fresh = !p
    if (fresh) a.players[slot] = p = data.player
    try {
      deploy(a, p, data.version, data.count)
    } catch (e) {
      if (fresh) a.players[slot] = empty()
      throw e
    }
    if (fresh) p.expeditionStartedAt = Date.now()
    r.events.push([key, 'deploy', { version: data.version, count: data.count }])
  } else if (!p) return null
  else if (op === 'model') return p.models.at(-1)
  else if (op === 'report') return expeditionReport(p)
  else if (op === 'account') return account(a, p)
  else if (op === 'observe') return read(a, p, data)
  else if (op === 'recover') recover(a, p, data.token, data.price)
  else if (op === 'change') {
    change(p, data)
  } else if (op === 'recall') {
    recall(a, p, false, data.version)
    r.events.push([key, 'recall', { version: data.version }])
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
    r.tape.record(a, step)
    if (r.events.length !== before) send({ map: r.map, checkpoint: true })
    r.acc -= 1000 / 60
    const bodies = new Map(w.tanks.map((t) => [t.species,t]))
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
        const t = bodies.get(slot.id)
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
        const life = lives.findLast((x) => x.expedition === p.expeditionNo && x.tank === t.id)
        if (life) {
          life.collected += Math.max(0, t.material - slot.cargo + life.delivered - slot.delivered)
          slot.cargo = t.material
          slot.delivered = life.delivered
          life.seconds += 1 / 60
          const speed = Math.hypot(t.vx, t.vy)
          life.distance += speed / 60
          if (speed < 3) life.idle += 1 / 60
          if (t.material >= 11.99) life.full += 1 / 60
          if (t.hullContact && !slot.contact) life.contacts++
          slot.contact = !!t.hullContact
        }
        if (w.ticks % 60) continue
        const dist = geometry(w.side).dist,
          d = dist(t, a.map.bases[i])
        if (stats.sampleAt !== w.ticks) {
          stats.sampleAt = w.ticks
          stats.idle = (stats.idle ?? 0) + 1
        }
        stats.seconds++
        stats.sum += d
        stats.max = Math.max(stats.max, d)
        if (t.material >= 11.9) stats.full++
        if (slot.prev && dist(t, slot.prev) < 3) stats.stuck++
        if (w.tanks.some((q) => q !== t && dist(q, t) <= q.l.b.s.kit.radius + t.l.b.s.kit.radius + 1))
          stats.contacts++
        slot.prev = { x: t.x, y: t.y }
      }
    }
    r.samples.push(performance.now() - start)
  }
}
function broadcast(map, r) {
  const a = r.a
  if (r.live && !r.frozen) {
    const state = frame(a),
      loot = a.w.loot.map((m, i) => [m.id, ...state.loot[i]])
    delete state.loot
    send({ map, state, loot, looks: costumes(a), ore: a.w.terrain.revision, slow: r.slow })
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
  else if (path === 'grantAnalysis') applyAnalysisGrant(p)
  else if (path === 'model') publish(p, body, true)
  else if (path === 'pin') {
    if (body.id !== null && !byId.has(body.id)) throw Error('Неизвестная цель')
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
