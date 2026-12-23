import { create, commands, deterministic, forward, intervention } from '../brain/net'
import { stats } from '../engine/design'
import { geometry } from '../engine/geometry'
import { tick } from '../engine/loop'
import { appliedAction, mote, observeTransfers } from '../engine/physics'
import { world, spawn } from '../engine/state'
import { wallScene } from '../engine/wallScene'
import { visible } from '../engine/walls'
import { simulation } from '../episodes/replay'
import { observedScene } from '../episodes/sight'
import { commandError, inspectDecision, recordedVector } from '../assistant/science'

const network = (model) => create(structuredClone(model.spec), { seed: 1 }, model.weights)

// Each address points to one scalar in a behaviour matrix. Value estimates,
// exploration noise and biases are not connections to a motor command.
export function targets(model) {
  const b = network(model)
  const neurons = [],
    links = []
  function matrix(name, layer) {
    const weights = b.p[name + '.weight']
    if (!weights) return
    const height = b.p[name + '.bias'].length
    const width = weights.length / height
    for (let index = 0; index < height; index++)
      for (let from = 0; from < width; from++)
        links.push({
          kind: 'link',
          matrix: name,
          layer,
          from,
          index,
          zero: weights[index * width + from] === 0,
          weight: weights[index * width + from],
        })
  }
  b.s.hidden.forEach((width, layer) => {
    for (let index = 0; index < width; index++) neurons.push({ kind: 'neuron', layer, index })
    matrix('hidden.' + layer, layer)
    if (b.s.activations[layer] === 'gru')
      for (const name of ['hidden.keep', 'hidden.reset', 'hidden.memory']) matrix(name, layer)
  })
  matrix('policy_mean', b.s.hidden.length)
  matrix('policy_binary', b.s.hidden.length)
  return { neurons, links }
}

function directions(spec, input, angle) {
  const read = (wire) => input[spec.wires.indexOf(wire)]
  const axes = {}
  function add(name, x, y) {
    const length = Math.hypot(x, y)
    if (length > 1e-6) axes[name] = [x / length, y / length]
  }
  if (spec.kit?.source === 'home' || !spec.kit?.source) add('home', read(95), read(96))
  if (spec.kit?.source === 'marker') add('marker', read(95), read(96))
  add('marker', read(89), read(90))
  for (const i of [63, 72, 81]) {
    if (!(read(i) > 0) || !Number.isFinite(angle)) continue
    const sine = read(i + 4),
      cosine = read(i + 5)
    if (!(Math.hypot(sine, cosine) > 1e-6)) continue
    const a = angle + Math.atan2(sine, cosine)
    add('material', Math.cos(a), Math.sin(a))
    break
  }
  return axes
}

const median = (values) => {
  values.sort((a, b) => a - b)
  const i = Math.floor(values.length / 2)
  return values.length % 2 ? values[i] : (values[i - 1] + values[i]) / 2
}

// Reuse the baseline across thousands of masks, but never advance it. The
// caller keeps immutable samples for one job. Discarding a sample releases it.
export function createProbe(model) {
  const b = network(model)
  const cache = new WeakMap()
  function prepare(sample) {
    if (sample.reason) return { reason: sample.reason }
    if (cache.has(sample)) return cache.get(sample)
    const r = inspectDecision(b, sample.obs, sample.memory, sample.action)
    const row = r.reason
      ? { reason: r.reason, mismatch: r.error !== undefined }
      : {
          obs: r.obs,
          state: r.state,
          requested: r.requested,
          original: r.applied,
          axes: directions(b.s, r.pass.input, sample.angle),
          seesMaterial: [63, 72, 81].some((wire) => r.pass.input[b.s.wires.indexOf(wire)] > 0),
          activations: r.pass.layers.map((x) => x.y),
        }
    cache.set(sample, row)
    return row
  }
  return (samples, mask = []) => {
    const disabled = intervention(b, mask)
    const neuron = mask.length === 1 && mask[0].kind === 'neuron' ? mask[0] : null
    const activations = neuron ? [] : undefined
    const excluded = {},
      projections = {},
      changes = [],
      conditions = {}
    let sum = 0,
      peak = 0,
      example,
      mismatched = 0,
      switches = 0
    for (const sample of samples) {
      const base = prepare(sample)
      if (base.reason) {
        excluded[base.reason] = (excluded[base.reason] ?? 0) + 1
        if (base.mismatch) mismatched++
        continue
      }
      const requested = commands(b, forward(b, base.obs, base.state, disabled))
      const changed = appliedAction(b, requested)
      const original = base.original
      let difference = 0
      for (let i = 0; i < original.length; i++) {
        const d = Math.abs(changed[i] - original[i])
        difference = Math.max(difference, d)
        if (i >= 3 && d) switches++
      }
      if (neuron) activations.push(base.activations[neuron.layer][neuron.index])
      const dx = changed[0] - original[0],
        dy = changed[1] - original[1]
      const bin = (name) => {
        const group = (conditions[name] ??= { count: 0, mean: 0, peak: 0 })
        group.count++
        group.mean += (difference - group.mean) / group.count
        group.peak = Math.max(group.peak, difference)
      }
      if (Number.isFinite(sample.cargo))
        bin(sample.cargo >= 11.99 ? 'full' : sample.cargo > 0 ? 'loaded' : 'empty')
      if (sample.contact != null) bin(sample.contact ? 'contact' : 'clear')
      if (base.axes.home) bin('home')
      if (base.axes.marker) bin('marker')
      if (base.seesMaterial) bin('material')
      for (const [name, [x, y]] of Object.entries(base.axes))
        (projections[name] ??= []).push(dx * x + dy * y)
      if (b.cont.includes(2)) (projections.turn ??= []).push(changed[2] - original[2])
      sum += difference
      changes.push(difference)
      if (!example || difference > peak) {
        peak = difference
        example = {
          tick: sample.tick,
          original: Array.from(original),
          changed: Array.from(changed),
          requested: Array.from(base.requested),
          requestedChanged: Array.from(requested),
        }
      }
    }
    const count = changes.length,
      directions = {},
      signs = {}
    for (const [key, values] of Object.entries(projections)) {
      directions[key] = values.reduce((a, v) => a + v, 0) / values.length
      signs[key] = {
        count: values.length,
        positive: values.filter((v) => v > 1e-5).length,
        negative: values.filter((v) => v < -1e-5).length,
        median: median(values),
      }
    }
    return {
      count,
      skipped: samples.length - count,
      mismatched,
      excluded,
      mean: count ? sum / count : 0,
      median: count ? median(changes) : 0,
      changes,
      peak,
      example,
      activations,
      directions,
      signs,
      switches,
      conditions,
    }
  }
}

export function probe(model, samples, mask = []) {
  return createProbe(model)(samples, mask)
}

function specimen(seed, goal, b) {
  const jam = goal === 'escape',
    mark = goal === 'marker'
  b.s.population = b.s.seeded = jam ? 4 : 1
  // Interleave ten new positions between the five original wall trials.
  const offset =
    seed >= 20 ? (((seed - 20) % 5) - 2) * 30 + (seed < 25 ? -10 : 10) : 30 * ((seed % 5) - 2)
  const w = goal === 'detour' ? wallScene(b, seed, offset) : world(seed, 'check', 'Проверка', [b])
  w.mode = 'frozen'
  for (const f of w.sheet.factors) f.on = false
  if (goal !== 'detour') {
    // Rotate the rig between starts, including the independent confirmation set.
    const angle = seed * 2.399963229728653
    const point = (r, a = angle) => ({ x: 800 + r * Math.cos(a), y: 800 + r * Math.sin(a) })
    if (mark) Object.assign(w.marker, point(-60), { active: true })
    else w.home = point(0)
    spawn(w, 0, point(jam ? 22 : 180))
    if (jam) for (let j = 1; j < 4; j++) spawn(w, 0, point(22, angle + (j * Math.PI) / 2))
    if (goal === 'collect') mote(w, point(222), true)
    if (goal === 'home') w.tanks[0].material = 12
  }
  return w
}

function scene(w, tank, clip) {
  const actors = {},
    models = {}
  if (clip) {
    for (const [id, { owner, spec, version }] of Object.entries(clip.actors))
      actors[id] = { owner, spec, version }
    for (const [id, model] of Object.entries(clip.models)) models[id] = { spec: model.spec }
  } else {
    for (const t of w.tanks) actors[t.id] = { owner: 0, version: 0 }
    models[0] = { spec: w.groups[0].b.s }
  }
  const { side, walls, ores, terrain } = w
  return {
    tank,
    actors,
    models,
    world: { side, walls, ores, terrain: { regions: terrain?.regions ?? [] } },
    // Marker-only rigs have no depot. Keep the renderer's required placeholder
    // outside the playable camera around the test strip.
    bases: clip?.bases ?? [w.home ?? { x: 0, y: 0 }],
  }
}

function view(w, state) {
  return {
    ...state,
    pilots: [],
    poses: w.tanks.map((t) => [t.id, t.x, t.y, t.angle, t.material, t.hp]),
    loot: w.loot.map((m) => [m.x, m.y]),
  }
}

// Track transfers on the physical objects themselves, including material
// picked up and unloaded in one tick. Keep the focal and group results apart.
function measure(w, goal, focus, member, target, observe) {
  const rows = new Map(),
    { dist } = geometry(w.side)
  const row = (t) => {
    if (!rows.has(t.id))
      rows.set(t.id, {
        from: { x: t.x, y: t.y },
        idle: 0,
        moving: 0,
        far: 0,
        near: Infinity,
        contacts: 0,
        delivered: 0,
        picked: 0,
        alive: true,
        ok: ['home', 'collect', 'escape'].includes(goal) ? false : null,
        firstSuccess: null,
        score: 0,
      })
    return rows.get(t.id)
  }
  const detach = observeTransfers(w, (t, key, amount) => {
    if (member(t)) row(t)[key] += amount
    observe?.transfer(t, key, amount)
  })
  function before() {
    for (const t of w.tanks) if (member(t)) row(t)
  }
  function after(elapsed, marker) {
    for (const r of rows.values()) r.alive = false
    for (const t of w.tanks) {
      if (!member(t)) continue
      const r = row(t)
      r.alive = true
      r.hp = t.hp
      const slow = Math.hypot(t.vx, t.vy) < 3
      if (slow) r.idle++
      r.moving = slow ? 0 : r.moving + 1
      const contact = !!(t.hullContact || t.wallTicks)
      if (contact && !r.contact) r.contacts++
      r.contact = contact
      const distance = dist(r.from, t)
      r.far = Math.max(r.far, distance)
      if (marker && (goal !== 'detour' || !visible(w, r.from, marker)))
        r.near = Math.min(r.near, dist(t, marker))
      if (goal === 'home') {
        r.score = r.delivered
        r.ok = r.delivered > 0
      } else if (goal === 'collect') {
        r.score = r.picked
        r.ok = target ? r.picked >= target : r.picked > 0
      } else if (goal === 'escape') {
        r.score = r.far
        r.ok = !!r.ok || (distance >= (target ?? 100) && r.moving >= 120)
      } else if ((goal === 'marker' || goal === 'detour') && Number.isFinite(r.near)) {
        r.score = -r.near
        r.ok = !!r.ok || (!!marker && dist(t, marker) <= (target ?? 32) && visible(w, t, marker))
      } else if (goal === 'survive') {
        r.score = t.hp
        r.ok = true
      }
      if (r.ok && r.firstSuccess === null) r.firstSuccess = elapsed
    }
  }
  function result(elapsed) {
    const all = [...rows.values()]
    if (goal === 'survive')
      for (const r of all)
        if (!r.alive) {
          r.ok = false
          r.score = 0
        }
    const group = {
      total: all.length,
      alive: all.filter((r) => r.alive).length,
      success: all.filter((r) => r.ok).length,
      delivered: all.reduce((n, r) => n + r.delivered, 0),
      picked: all.reduce((n, r) => n + r.picked, 0),
    }
    const r = rows.get(focus)
    if (!r) return invalid('Выбранный юнит недоступен')
    return {
      ok: r.ok,
      score: r.score,
      delivered: r.delivered,
      picked: r.picked,
      idle: r.idle / 60,
      alive: r.alive,
      hp: r.alive ? r.hp : 0,
      contacts: r.contacts,
      firstSuccess: r.firstSuccess,
      elapsed,
      group,
      valid: true,
    }
  }
  return { before, after, result, detach }
}

function invalid(reason) {
  return { ok: null, score: 0, delivered: 0, picked: 0, idle: 0, alive: false, valid: false, reason }
}

const surroundings = new WeakMap()
function* standard(model, scenario, mask, { frames, samples }) {
  const { goal, seed } = scenario
  const only = scenario.only !== false
  const b = network(model)
  const disabled = intervention(b, mask)
  const w = specimen(seed, goal, b)
  const t = w.tanks[0]
  const end = goal === 'detour' ? 599 : 419
  const controlled = only && goal === 'escape'
  let baseline = surroundings.get(scenario)
  if (controlled && disabled && (baseline?.seed !== seed || baseline.model !== model)) {
    yield* standard(model, scenario, [], {})
    baseline = surroundings.get(scenario)
  }
  const tape = controlled ? (disabled ? baseline.tape : []) : null
  const watch = measure(w, goal, t.id, () => true, scenario.target)
  const result = {}
  if (frames) {
    result.frames = []
    result.scene = scene(w, t.id)
  }
  if (samples && !disabled) result.samples = []
  let k = 0
  function decide(body, obs) {
    if (tape && disabled && body !== t) return tape[k]?.[body.id] ?? body.action
    const action = deterministic(body.l.b, obs, disabled)
    if (tape && !disabled && body !== t) (tape[k] ??= {})[body.id] = action
    if (result.samples && t === body)
      result.samples.push({
        tick: k,
        obs,
        memory: t.l.b.lastMemory,
        action: appliedAction(t.l.b, action),
        angle: t.angle,
        cargo: t.material,
        hp: t.hp,
        contact: !!t.hullContact,
      })
    return action
  }
  try {
    for (k = 0; k <= end; k++) {
      watch.before()
      tick(w, false, decide)
      const marker = w.marker.active ? w.marker : null
      watch.after((k + 1) / 60, marker)
      const alive = w.tanks.includes(t)
      if (frames && (k % 6 === 0 || !alive || k === end)) {
        for (const other of w.tanks) result.scene.actors[other.id] ??= { owner: 0, version: 0 }
        result.frames.push(
          view(w, {
            k,
            x: t.x,
            y: t.y,
            hp: alive ? t.hp : 0,
            cargo: t.material,
            alive,
            marker,
            delivered: w.delivered,
            speed: Math.hypot(t.vx, t.vy),
          }),
        )
      }
      if (!alive) break
      if (k % 12 === 11) yield
    }
    if (tape && !disabled) surroundings.set(scenario, { model, seed, tape })
    return Object.assign(result, watch.result(Math.min(k + 1, end + 1) / 60))
  } finally {
    watch.detach()
  }
}

const histories = new WeakMap()

// Keep the evidence for individual decisions usable even if a damaged world
// cannot be stepped to the end of the clip. Missing ticks remain explicit.
function samplesFromTape(c, start, end, b) {
  const { period } = stats(b.s)
  const offset = c.actors[c.tank].body.decisionOffset ?? 0
  const found = new Map()
  for (const f of c.frames) {
    if (f.k < start || f.k > end) continue
    for (const row of f.commands) {
      if (row[0] !== c.tank) continue
      if (f.k % period !== offset || found.has(f.k)) {
        found.set(f.k, { tick: f.k, reason: 'Нарушен ритм решений' })
        continue
      }
      const pose = f.poses.find((r) => r[0] === c.tank)
      found.set(f.k, {
        tick: f.k,
        obs: recordedVector(row[2]),
        memory: recordedVector(row[3]),
        action: recordedVector(row[1]),
        angle: pose?.[3],
        cargo: pose ? pose[4] + (pose[8] ?? 0) : undefined,
        hp: pose?.[5],
        contact: pose?.[7] == null ? undefined : !!pose[7],
      })
    }
  }
  const rows = new Map()
  for (let k = start; k <= end; k++) {
    if (found.has(k)) rows.set(k, found.get(k))
    else if (k % period === offset) rows.set(k, { tick: k, reason: 'Пропущено решение' })
  }
  return rows
}

function sameModel(model, saved) {
  if (!saved) return false
  if (model === saved) return true
  const definition = (s) =>
    JSON.stringify({ ...s, removed: undefined, population: 1, seeded: 1 }, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
    )
  if (definition(model.spec) !== definition(saved.spec)) return false
  const keys = Object.keys(model.weights)
  return (
    keys.length === Object.keys(saved.weights).length &&
    keys.every((k) => {
      const a = model.weights[k],
        b = saved.weights[k]
      return b?.length === a.length && a.every((v, i) => Math.fround(v) === Math.fround(b[i]))
    })
  )
}

function checkPose(t, pose, dist) {
  if (!pose) return true
  const [, x, y, angle, cargo, hp, speed, contact] = pose
  return (
    dist(t, { x, y }) <= 0.001 &&
    Math.abs(Math.sin((t.angle - angle) / 2)) <= 1e-5 &&
    Math.abs(cargo - t.material) <= 1e-5 &&
    (pose[8] == null || pose[8] === (t.spores ?? 0)) &&
    Math.abs(hp - t.hp) <= 1e-5 &&
    (speed == null || Math.abs(speed - Math.hypot(t.vx, t.vy)) <= 0.001) &&
    (contact == null || !!contact === !!t.hullContact)
  )
}

function scheduled(t, k) {
  return k % stats(t.l.b.s).period === (t.decisionOffset ?? 0)
}

// Before a step we know the recorded pose. The command written in this frame
// is applied during the step. Never compare its resulting pose to this sample.
function* recorded(model, scenario, mask, { frames, samples, transform, observe }) {
  const { clip: c, goal, start = c.start, end = c.end } = scenario
  const only = scenario.only !== false
  const actor = c.actors?.[c.tank]
  if (c.format !== 1 || actor?.version == null || !actor.body || !c.world || !c.frames?.length)
    return invalid('Нужна запись своего юнита с исходным миром')
  if (!sameModel(model, c.models?.[actor.version]))
    return invalid('Запись относится к другой версии сети')
  if (
    ![start, end].every(Number.isSafeInteger) ||
    start < c.start ||
    start > end ||
    end > c.end ||
    end - start >= 1800 ||
    c.frames[0].k > start ||
    c.frames.at(-1).k < end
  )
    return invalid('Отрезок за пределами записи')
  const b = network(model)
  const disabled = intervention(b, mask)
  // An input transformation also forks the tape. Its prehistory has to pass
  // the same full neutral replay as a deleted neuron or connection.
  const changed = !!(disabled || transform)
  const { dist } = geometry(c.world.side)
  const member = (t) => c.actors[t.id]?.version === actor.version && c.actors[t.id].owner === actor.owner
  const studied = (t) => t.id === c.tank || (!only && member(t))
  const result = {},
    lost = new Set()
  let reason,
    watch,
    initial,
    elapsed = 0
  const fail = (why, k) => {
    reason ??= why + ' · кадр ' + k
  }
  let saved = changed ? histories.get(scenario) : undefined
  if (
    changed &&
    (!saved ||
      saved.start !== start ||
      saved.end !== end ||
      saved.clip !== c ||
      saved.only !== only ||
      saved.model !== model)
  ) {
    const baseline = yield* recorded(model, scenario, [], {})
    if (!baseline.valid) return baseline
    saved = histories.get(scenario)
  }
  if (!changed) histories.delete(scenario)
  if (frames) {
    result.frames = []
    result.scene = scene(c.world, c.tank, c)
  }
  const decisions = samples && !changed ? samplesFromTape(c, start, end, b) : null
  if (decisions) result.samples = [...decisions.values()]
  const hooks = {
    snapshot: saved?.snapshot,
    roster(w, f, previous) {
      // Removal after a recalculated death is already reflected in the world.
      // Never impose a recorded death on a surviving counterfactual actor.
      if (changed && f.k >= start) {
        for (const id of previous) {
          if (f.ids.includes(id) || !w.tanks.some((t) => t.id === id)) continue
          if (saved.lost.has(id)) throw Error('Записанная гибель не повторилась · кадр ' + f.k)
        }
      }
    },
    before(w, f, focus) {
      if (f.k !== w.ticks) fail('Нарушена нумерация кадров', f.k)
      const neutral = !changed || f.k < start
      if (neutral) {
        const ids = new Set(f.commands.map((r) => r[0]))
        if (
          ids.size !== f.commands.length ||
          f.commands.some(
            (row) =>
              !w.tanks.some((t) => t.id === row[0]) || !row[1]?.length || !row[1].every(Number.isFinite),
          )
        )
          fail('Повреждены команды', f.k)
        if (f.ids && (f.ids.length !== w.tanks.length || f.ids.some((id, i) => id !== w.tanks[i].id)))
          fail('Состав группы расходится с записью', f.k)
      }
      for (const t of w.tanks) {
        const due = scheduled(t, f.k)
        const row = f.commands.find((r) => r[0] === t.id)
        if (due !== !!row) fail('Нарушен ритм решений', f.k)
        const pose = f.poses.find((r) => r[0] === t.id)
        if (neutral && !checkPose(t, pose, dist)) fail('Поза, груз или здоровье расходятся', f.k)
        if (neutral && !pose && (f.ids || f.k % 6 === 0)) fail('Пропущена поза', f.k)
        if (neutral && studied(t) && due && row && !row[2]) fail('Нет записанных входов', f.k)
        if (t === focus && decisions?.has(f.k) && !reason) {
          const sample = decisions.get(f.k)
          sample.angle ??= t.angle
          sample.cargo ??= t.material + (t.spores ?? 0)
          sample.hp ??= t.hp
        }
      }
      if (f.k >= start) {
        watch.before()
        observe?.before(w, focus, f.k)
      }
    },
    decide(t, obs, row, f) {
      const brain = t.l.b
      if (changed && f.k >= start) {
        const input = transform ? transform(brain, obs) : obs
        return deterministic(brain, input, disabled)
      }
      const logged = recordedVector(row?.[2])
      const recordedCommand = recordedVector(row?.[1])
      const mem = recordedVector(row?.[3])
      const compact = logged?.length < 87 && logged.length === brain.s.wires.length
      const missing =
        !logged ||
        brain.s.wires.some((wire, i) => !(Math.abs(logged[compact ? i : wire] - obs[wire]) <= 1e-5))
      if (missing) fail('Не удалось сверить входы', f.k)
      if (brain.s.activations[0] === 'gru') {
        const state = brain.memory
        if (
          mem?.length !== brain.s.hidden[0] ||
          mem.some((v, i) => Math.abs((state?.[i] ?? 0) - v) > 1e-5) ||
          (!state && t.decisionNo > 1)
        )
          fail('Память GRU не восстановлена', f.k)
      }
      const action = deterministic(brain, obs)
      if (commandError(appliedAction(brain, action), recordedCommand) > 1e-5)
        fail('Команда расходится с записью', f.k)
      return action
    },
  }
  try {
    const sim = simulation(c, start, undefined, only, hooks)
    const w = sim.w
    let i = saved?.snapshot.index ?? 0
    for (; c.frames[i]?.k < start; i++) {
      if (!sim.next()) return invalid('Начало записи недоступно')
      if (i % 6 === 5) yield
    }
    if (!saved) initial = sim.snapshot()
    watch = measure(w, goal, c.tank, member, scenario.target, observe)
    for (; i < c.frames.length && c.frames[i].k <= end; i++) {
      const f = c.frames[i]
      const before = !changed && w.tanks.map((t) => t.id)
      const state = sim.next()
      if (!state) {
        fail('Юнит исчез из записи', f.k)
        break
      }
      if (before)
        for (const id of before) {
          if (!w.tanks.some((t) => t.id === id) && (!f.ids || f.ids.includes(id))) lost.add(id)
        }
      elapsed = (state.k - start + 1) / 60
      watch.after(elapsed, state.marker)
      observe?.after(w, state)
      if (frames && ((state.k - start) % 6 === 0 || state.k === end || !state.alive))
        result.frames.push(observedScene(c, sim.view(state)))
      if (!changed && !state.alive && (state.k !== c.end || !c.dead))
        fail('Гибель не совпала с записью', state.k)
      if (!changed && state.alive && state.k === c.end && c.dead) fail('Гибель не повторилась', state.k)
      if (!state.alive) break
      if (i % 6 === 5) yield
    }
    Object.assign(result, watch.result(elapsed))
    if ((goal === 'marker' || goal === 'detour') && result.ok === null)
      reason ??=
        goal === 'detour' ? 'На отрезке нет метки за стеной' : 'На отрезке нет метки для проверки'
    if (reason) Object.assign(result, { reason, valid: false })
    if (!changed && result.valid)
      histories.set(scenario, { model, clip: c, start, end, only, snapshot: initial, lost })
    return result
  } catch (e) {
    return { ...result, ...invalid(e.message || 'Ошибка чтения эпизода') }
  } finally {
    watch?.detach()
  }
}

export function* experiment(model, scenario, mask = [], options = {}) {
  if (scenario.clip) return yield* recorded(model, scenario, mask, options)
  if (scenario.episode) return invalid('Запись недоступна')
  if (
    !Number.isSafeInteger(scenario.seed) ||
    !['home', 'collect', 'escape', 'marker', 'detour'].includes(scenario.goal)
  )
    return invalid('Неизвестное испытание')
  return yield* standard(model, scenario, mask, options)
}
