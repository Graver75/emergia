import { begin } from '../training/method'
import { step } from '../beta/arena'
import { replayPilot, position, restoreContacts, contactSnapshot, pilotSample } from '../beta/operator'
import { create, deterministic } from '../brain/net'
import { group, life } from '../training/population'
import { playerAction, finishShowing, review, remember } from '../training/demo'
import { exportModel } from '../storage/codec'
import { geometry } from '../engine/geometry'
import { stats } from '../engine/design'

const net = (m) => create(structuredClone(m.spec), { seed: 1 }, m.weights)
export function simulation(c, start, changed, only, diagnostic) {
  const saved = diagnostic?.snapshot
  const { actors, tank, models } = c,
    focus = actors[tank],
    w = structuredClone(saved?.world ?? c.world)
  if (!saved) {
    w.groups = []
    w.tanks = []
  }
  if (diagnostic) w.mode = 'frozen'
  const players = saved
    ? structuredClone(saved.players)
    : c.bases.map((_, i) => ({
        key: String(i),
        slots: [],
        models: [],
        custom: [],
        tech: [],
        bank: 0,
        total: 0,
      }))
  const a = { w, players, map: { bases: c.bases, regions: w.terrain?.regions || [] }, events: [] }
  let previous = saved?.previous ?? [],
    i = saved?.index ?? 0,
    delivered = 0
  const gone = new Set(saved?.gone)
  if (saved) {
    players.forEach((p, j) => replayPilot(p, saved.pilots[j], w.time))
    restoreContacts(a, saved.contacts)
  }
  // Operator bodies and hit timers live outside the world in weak maps.
  // Capture them too when forking a replay at the selected decision interval.
  function snapshot() {
    return {
      world: structuredClone(w),
      players: structuredClone(players),
      pilots: players.map((p) => pilotSample(p, w.time)),
      contacts: contactSnapshot(a),
      gone: [...gone],
      previous,
      index: i,
    }
  }
  function sync(f) {
    if (f.ids) {
      diagnostic?.roster?.(w, f, previous)
      for (const id of previous) if (!f.ids.includes(id)) w.tanks = w.tanks.filter((t) => t.id !== id)
      for (const id of f.ids) {
        if (previous.includes(id)) continue
        const x = actors[id],
          t = structuredClone(x.body),
          s = t.species
        const replace = changed && x.version === focus.version && (!only || id === tank)
        const b = replace
          ? net(changed)
          : x.version == null
            ? create(x.spec, { seed: 1 })
            : net(models[x.version])
        w.groups[s] = group(b)
        w.groups[s].cap = 1
        w.groups[s].quota = 0
        t.l = life(b)
        t.prev ??= new Float32Array(21)
        t.last ??= new Float32Array(107)
        for (const k of ['prev', 'last', 'action', 'decisionInput'])
          if (t[k]) t[k] = Float32Array.from(t[k])
        if (x.memory) t.l.b.memory = Float32Array.from(x.memory)
        w.tanks.push(t)
        w.bases[s] = c.bases[x.owner]
        w.deposits[s] = 0
      }
      previous = f.ids
    }
    players.forEach((p, j) => {
      p.slots = w.tanks
        .filter((t) => actors[t.id].owner === j)
        .map((t) => ({ id: t.species, version: actors[t.id].version ?? 0, until: Infinity }))
      for (const slot of p.slots) p.custom[slot.version] = false
      p.marker = f.marks[j]
      if (!f.pilots[j]) {
        gone.delete(j)
        delete p.pilotReadyAt
      }
      replayPilot(p, gone.has(j) ? null : f.pilots[j], w.time)
    })
  }
  const examples = [],
    selected = () => w.tanks.find((t) => t.id === tank)
  function next(control) {
    const f = c.frames[i++]
    if (!f) return
    sync(f)
    if (i === 1 && c.contacts) restoreContacts(a, c.contacts)
    const t = selected()
    if (!t) return
    diagnostic?.before?.(w, f, t)
    const before = t.material,
      prior = delivered
    step(
      a,
      (body, obs) => {
        const row = f.commands.find((r) => r[0] === body.id)
        if (diagnostic) {
          // Other owners and unselected members follow their recorded commands,
          // including after the interacting bodies have started to diverge.
          const x = actors[body.id]
          if (x.version !== focus.version || x.owner !== focus.owner || (only && body !== t))
            return row?.[1] ?? body.action
          return diagnostic.decide(body, obs, row, f)
        }
        if (actors[body.id].version == null) return row?.[1] ?? body.action
        if (f.k < start) {
          deterministic(body.l.b, Float32Array.from(row?.[2] ?? obs))
          return row?.[1] ?? body.action
        }
        if (body === t && control) {
          w.control = control
          const force = playerAction(w, t, stats(t.l.b.s).period)
          if (control.turn && t.l.b.cont.includes(2)) force[2] = control.turn
          examples.push({ obs: obs.slice(), force, reward: 0, time: w.time })
          return force
        }
      },
      (species, value) => {
        if (species === t.species && f.k >= start) delivered += value
      },
    )
    players.forEach((p, j) => {
      if (p.pilotReadyAt) gone.add(j)
    })
    const p = players[focus.owner],
      alive = !!selected()
    return {
      k: f.k,
      x: t.x,
      y: t.y,
      speed: Math.hypot(t.vx, t.vy),
      hp: alive ? t.hp : 0,
      cargo: t.material,
      alive,
      delivered,
      picked: alive ? Math.max(0, t.material - before + delivered - prior) : 0,
      marker: p.marker,
    }
  }
  if (!diagnostic) while (c.frames[i]?.k < start) next()
  function view(state) {
    return {
      ...state,
      poses: w.tanks.map((t) => [t.id, t.x, t.y, t.angle, t.material, t.hp]),
      pilots: players.map(position),
      loot: w.loot.map((m) => [m.x, m.y]),
    }
  }
  function train(settings, progress) {
    if (!examples.length) throw Error('Покажи движение хотя бы до первого решения сети.')
    const g = w.groups[focus.body.species],
      d = g.demo
    begin(
      g,
      settings.options ?? { steps: settings.repeat },
      settings.tech ?? ['repeat'],
      true,
      net(models[focus.version]),
    )
    for (const lesson of settings.history ?? []) {
      if (d.method.lessons.includes(lesson.id))
        remember(
          g,
          lesson.items.map((x) => ({ ...x, lessonId: lesson.id })),
        )
    }
    d.pending.push(...examples.map((x) => ({ ...x, lessonId: 0 })))
    finishShowing(w, { species: focus.body.species })
    Object.assign(d.practice, {
      remaining: d.method.steps,
      mirror: d.method.mirror,
      augment: d.method.rotate,
    })
    while (d.practice.remaining) {
      review(w, g, 10)
      if (d.practice.remaining % 100 === 0) progress(d.method.steps - d.practice.remaining)
    }
    return JSON.parse(exportModel(g.b))
  }
  if (diagnostic) return { next, view, snapshot, w }
  return { next, view, train, examples, w }
}

export function trial(c, settings, model) {
  const { start, end, only, goal, target } = settings
  const sim = simulation(c, start, model, only),
    frames = [],
    dist = geometry(c.world.side).dist
  const actor = c.actors[c.tank],
    origin = sim.w.tanks.find((t) => t.id === c.tank) ?? actor.body,
    from = { x: origin.x, y: origin.y }
  const base = c.bases[actor.owner]
  let idle = 0,
    stopped = 0,
    moving = 0,
    picked = 0,
    far = 0,
    near = Infinity,
    escaped = false,
    last,
    found = false
  const range = c.models[actor.version].spec.kit.ring ?? 64
  for (let k = start; k <= end; k++) {
    const s = sim.next()
    if (!s) break
    last = s
    if (s.speed < 3) {
      idle++
      stopped++
      moving = 0
    } else {
      stopped = 0
      moving++
    }
    picked += s.picked
    far = Math.max(far, dist(from, s))
    if (s.marker) near = Math.min(near, dist(s, s.marker))
    if (dist(from, s) >= target && moving >= 120) escaped = true
    if (s.picked && dist(from, s) > range) found = true
    if ((k - start) % 6 === 0 || k === end || !s.alive) frames.push(sim.view(s))
    if (!s.alive) break
  }
  if (!last) throw Error('Танчик уже недоступен. Выбери более ранний старт.')
  const progress = dist(from, base) - dist(last, base)
  const ok = {
    escape: escaped,
    home: last.delivered > 0,
    collect: picked >= target,
    find: found,
    marker: near <= target,
    detour: progress >= target && stopped < 180,
    survive: last.alive,
    free: null,
  }[goal]
  const score = {
    escape: far,
    home: last.delivered,
    collect: picked,
    find: +found,
    marker: -near,
    detour: progress,
    survive: last.hp,
    free: far,
  }[goal]
  return { frames, ok, score, idle: idle / 60, far, hp: last.hp, delivered: last.delivered, picked }
}
