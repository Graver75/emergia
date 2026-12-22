import { pilotSample, contactSnapshot, equipment } from '../src/beta/operator.ts'
import { stats } from '../src/engine/design.ts'

// One shared tape per arena. Only retain older chunks while a death can still be saved.
export class Recorder {
  chunks = []
  deaths = []
  roster = ''
  loot = new Map()
  record(a, step) {
    const { w, players } = a,
      k = w.ticks
    const roster = w.tanks.map((t) => t.id).join(',')
    let c = this.chunks.at(-1)
    if (!c || k % 120 === 0 || this.roster !== roster) {
      this.roster = roster
      const { groups, tanks, livingEvents, ...scene } = w
      const actors = tanks.map(({ l, lesson, trail, ...body }) => {
        const owner = players.findIndex((p) => p.slots.some((s) => s.id === body.species))
        const p = players[owner],
          version = p.slots.find((s) => s.id === body.species).version
        return {
          owner,
          key: p.key,
          version,
          model: p.models[version],
          body: structuredClone(body),
          memory: l.b.memory?.slice(),
        }
      })
      c = {
        k,
        actors,
        contacts: contactSnapshot(a),
        world: structuredClone({ ...scene, livingEvents: [] }),
        bases: a.map.bases,
        frames: [],
      }
      this.chunks.push(c)
    }
    const frame = {
      k,
      pilots: players.map((p) => pilotSample(p, w.time)),
      marks: players.map((p) => p.marker && { ...p.marker }),
      commands: [],
      poses: [],
    }
    if (frame.pilots.some(Boolean))
      frame.optics = frame.pilots.map((op, i) => op && equipment(players[i].tech).range)
    const alive = w.tanks.slice()
    if (k % 6 === 0 || !c.frames.length) {
      const positions = new Map(),
        diff = []
      for (const m of w.loot) {
        const x = Math.round(m.x),
          y = Math.round(m.y)
        if (!c.frames.length || this.loot.get(m.id) !== x * 65536 + y)
          diff.push(m.spores ? [m.id, x, y, m.spores] : [m.id, x, y])
        positions.set(m.id, x * 65536 + y)
      }
      for (const id of this.loot.keys()) if (!positions.has(id)) diff.push([id])
      this.loot = positions
      frame.loot = diff
      if (w.living) {
        frame.living = structuredClone({
          mobs: w.living.mobs.map(({ motor, ...body }) => body),
          nests: w.living.nests,
          meteors: w.living.meteors.map(({ chunks, ...m }) => m),
        })
        frame.shots = w.shots.map((b) => [b.x, b.y, b.vx, b.vy, +!!b.migo])
      }
    }
    for (const t of alive) {
      if (k % 6 === 0 || !c.frames.length)
        frame.poses.push([
          t.id,
          t.x,
          t.y,
          t.angle,
          t.material,
          t.hp,
          Math.hypot(t.vx, t.vy),
          +!!t.hullContact,
          ...(w.worldId
            ? [t.spores ?? 0, t.drillHeat ?? 0, t.gunHeat ?? 0, +!!t.drillLocked, +!!t.gunLocked]
            : []),
        ])
    }
    const revision = w.terrain?.revision
    const lastEvent = w.livingEvents?.at(-1)?.eventId ?? 0
    step(a)
    if (w.livingEvents?.at(-1)?.eventId > lastEvent) {
      frame.events = w.livingEvents.slice(
        w.livingEvents.findLastIndex((e) => e.eventId <= lastEvent) + 1,
      )
    }
    if (w.worldId && revision !== w.terrain?.revision) {
      frame.oreUpdate = structuredClone(w.ores)
      frame.revision = w.terrain.revision
    }
    for (const t of alive) {
      if (k % stats(t.l.b.s).period === (t.decisionOffset ?? 0) && t.decisionInput)
        frame.commands.push([t.id, t.action, t.decisionInput, t.l.b.lastMemory?.slice()])
      if (t.hp <= 0 && !w.tanks.includes(t)) {
        const actor = c.actors.find((x) => x.body.id === t.id)
        if (actor)
          this.deaths.push({
            id: t.id,
            key: actor.key,
            version: actor.version,
            k,
            until: Date.now() + 60000,
          })
      }
    }
    c.frames.push(frame)
    if (k % 60 === 0) {
      this.deaths = this.deaths.filter((d) => d.until > Date.now())
      const min = Math.min(k, ...this.deaths.map((d) => d.k)) - 1800
      while (this.chunks[1]?.k <= min) this.chunks.shift()
    }
  }
  fallen(key) {
    return this.deaths
      .filter((d) => d.key === key && d.until > Date.now())
      .map(({ id, version, until }) => ({ id, version, left: Math.ceil((until - Date.now()) / 1000) }))
  }
  extract(key, { tank }) {
    const death = this.deaths.find((d) => d.id === tank && d.key === key && d.until > Date.now())
    const end = death?.k ?? this.chunks.at(-1)?.frames.at(-1)?.k
    const has = (c) => c.actors.some((x) => x.key === key && x.body.id === tank)
    const last = this.chunks.findLast((c) => c.k <= end)
    if (!last || !has(last) || (!death && this.deaths.some((d) => d.id === tank && d.key === key)))
      throw Error('Запись пока недоступна. Выбери своего юнита на карте.')
    const owner = last.actors.find((x) => x.body.id === tank).owner
    const start = Math.max(end - 1799, this.chunks.find(has).k)
    const chunks = this.chunks.filter((c) => c.k <= end && c.frames.at(-1).k >= start)
    const models = {},
      actors = {},
      frames = []
    for (const c of chunks) {
      const own = new Set()
      for (const x of c.actors) {
        const id = x.body.id,
          mine = x.key === key
        if (mine) {
          own.add(id)
          models[x.version] = x.model
        }
        if (!actors[id]) {
          const { decisionInput, last, prev, ...physical } = x.body
          actors[id] = {
            owner: x.owner,
            body: mine ? x.body : physical,
            version: mine ? x.version : null,
            memory: mine ? x.memory : null,
            spec: mine ? undefined : { ...x.model.spec, name: 'Другой рой' },
          }
        }
      }
      for (const f of c.frames)
        if (f.k <= end)
          frames.push({
            ...f,
            optics: f.optics?.[owner] ?? undefined,
            commands: f.commands.map((row) => (own.has(row[0]) ? row : row.slice(0, 2))),
            ids: f === c.frames[0] ? c.actors.map((x) => x.body.id) : undefined,
          })
    }
    return {
      format: 1,
      start,
      end,
      tank,
      dead: !!death,
      models,
      actors,
      frames,
      contacts: chunks[0].contacts,
      world: chunks[0].world,
      bases: chunks[0].bases,
    }
  }
}
