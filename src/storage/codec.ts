import { SERIES_LENGTH } from '../engine/drills'
import { sampleLimit } from '../training/results'
import { tile } from '../engine/walls'
import { geometry } from '../engine/geometry'
import { validEscort } from '../engine/escort'
import { validateAdaptive } from '../assistant/adaptive'
import { resetObjectives, startObjectives } from '../engine/objectives'
import { exploredMask, recoverSurveyUnits } from '../engine/chart'
import { upgradePracticeVeins } from '../engine/deposits'
import { create, type Net, type Params, type Spec } from '../brain/net'
import { type Session, release } from '../protocol/session'
import { snapshot } from '../protocol/snapshot'
import { capacity, standard, widthOf } from '../engine/design'
import { adam } from '../brain/ppo'
import { demoState, counters, type PickupLabel } from '../training/population'
import { selfCounters, selfDefaults } from '../training/selfLearning'
import { type Adam } from '../brain/ppo'
import { type World, world, north } from '../engine/state'
import { tick } from '../engine/loop'
import { actionWidth } from '../brain/net'
export function exportModel(b: Net) {
  const weights = Object.fromEntries(Object.entries(b.p).map(([k, x]) => [k, Array.from(x)]))
  return JSON.stringify({ version: 1, kind: 'model', spec: b.s, weights })
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Повреждённое или несовместимое сохранение')
}
function floats(a: unknown, n: number) {
  check(a instanceof Float32Array && a.length === n && a.every(Number.isFinite))
}
function checkObjectives(w: World) {
  if (w.crew || w.crewState) {
    const c = w.crew, state = w.crewState
    check(c && state && Array.isArray(c.members) && c.members.length > 0 && c.members.length <= 7 &&
      new Set(c.members).size === c.members.length && c.members.every(i => Number.isSafeInteger(i) && i >= 0) &&
      (c.share === undefined || (Number.isFinite(c.share) && c.share >= 0 && c.share <= 1)))
    check(Array.isArray(state.members) && state.members.length === c.members.length + 1 &&
      state.members.length === w.groups.length && Number.isFinite(state.pool) && state.omit === undefined)
    for (const member of state.members) {
      check(member && typeof member.name === 'string' && member.start &&
        [member.personal, member.shared, member.start.x, member.start.y, member.start.angle, member.start.material].every(Number.isFinite) &&
        Number.isSafeInteger(member.demonstrations) && member.demonstrations >= 0 &&
        member.events && Object.values(member.events).every(Number.isFinite))
    }
    check(state.events && Object.values(state.events).every(Number.isFinite))
  }
  if (w.adaptive) {
    const rules = validateAdaptive(w.adaptive.config).rules
    check(Array.isArray(w.adaptive.progress) && w.adaptive.progress.length === rules.length &&
      Array.isArray(w.adaptive.log) && typeof w.adaptive.passed === 'boolean')
  }
  if (w.examBefore) {
    check(Array.isArray(w.examBefore) && w.examBefore.length <= w.groups.length)
    for (const model of w.examBefore) checkNet(model)
  }
  const o = w.objectives
  check(validEscort(w))
  if (o === undefined) return
  check(o && typeof o.passed === 'boolean' && typeof o.showing === 'boolean')
  const { checks } = startObjectives(o.steps)
  check(Array.isArray(o.checks) && o.checks.length === checks.length)
  for (const [i, step] of checks.entries()) {
    const saved: Record<string, unknown> = o.checks[i]
    check(
      saved &&
        Object.keys(saved).length === Object.keys(step).length &&
        Object.entries(step).every(([key, value]) => saved[key] === value),
    )
  }
  check(o.units && typeof o.units === 'object' && !Array.isArray(o.units) && !ArrayBuffer.isView(o.units))
  for (const [id, cur] of Object.entries(o.units)) {
    check(/^[1-9]\d*$/.test(id) && Number.isSafeInteger(+id) && +id < w.next && cur)
    const { index, value, mustLeave } = cur
    check(
      Number.isInteger(index) &&
        index >= 0 &&
        (index < checks.length || (index === checks.length && o.passed)),
    )
    check(Number.isFinite(value) && value >= 0)
    const step = checks[index]
    if (step && 'goal' in step) {
      check(value < step.goal && (step.kind !== 'cut' || Number.isInteger(value)))
    } else if (step?.kind==='escort') {
      check(w.escort && Number.isInteger(value) && value < w.escort.config.hold*60)
    } else check(value === 0)
    check(mustLeave === undefined || (mustLeave === true && !index && !('goal' in step)))
  }
}
function pickupLabels(labels: PickupLabel[] | undefined, b: Net) {
  if (labels === undefined) return
  check(b.bin.includes(12) && Array.isArray(labels) && labels.length <= 60)
  for (const x of labels)
    check(
      typeof x.spore === 'boolean' &&
        typeof x.take === 'boolean' &&
        Number.isFinite(x.material) &&
        x.material >= 0 &&
        Number.isInteger(x.spores) &&
        x.spores >= 0 &&
        x.material + x.spores <= 12 + 1e-8,
    )
}
function checkNet(b: Net, opt?: Adam, base?: Params) {
  const ref = create(b.s, { seed: 1 }, b.p)
  check(
    Array.isArray(b.cont) &&
      Array.isArray(b.bin) &&
      JSON.stringify(ref.cont) === JSON.stringify(b.cont) &&
      JSON.stringify(ref.bin) === JSON.stringify(b.bin),
  )
  if (b.lastMemory !== undefined) floats(b.lastMemory, b.s.hidden[0])
  if (b.memory !== undefined) {
    check(b.s.activations[0] === 'gru')
    floats(b.memory, b.s.hidden[0])
  }
  if (b.gates !== undefined) floats(b.gates, b.s.hidden[0])
  if (b.history !== undefined)
    check(Array.isArray(b.history) && b.history.length <= 48 && b.history.every(Number.isFinite))
  for (const [k, v] of Object.entries(ref.p)) {
    floats(b.p[k], v.length)
    if (base) floats(base[k], v.length)
    if (opt) {
      floats(opt.m[k], v.length)
      floats(opt.v[k], v.length)
      check(Number.isSafeInteger(opt.t) && opt.t >= 0)
    }
  }
}
export function verify(s: Session) {
  check(
    Array.isArray(s.runs) &&
      Number.isSafeInteger(s.active) &&
      s.runs.length &&
      s.runs[s.active] &&
      s.speed >= 0 &&
      s.speed <= 40 &&
      s.budget >= 10 &&
      s.budget <= 95,
  )
  if (s.reference) checkNet(s.reference)
  const template = world(1, '', '', []).sheet
  for (const w of s.runs) {
    geometry(w.side)
    const maxCells = (w.side / tile) ** 2
    if (w.ground !== undefined)
      check(
        Array.isArray(w.ground) &&
          w.ground.length <= 40 &&
          w.ground.every(
            (p) =>
              p &&
              ['ice', 'sand', 'moss'].includes(p.kind) &&
              Number.isInteger(p.r) &&
              p.r > 0 &&
              p.r <= 384 &&
              [p.x, p.y].every((n) => Number.isInteger(n) && n >= 0 && n < w.side),
          ),
      )
    check(
      Array.isArray(w.walls) &&
        w.walls.length <= maxCells &&
        new Set(w.walls).size === w.walls.length &&
        w.walls.every((i) => Number.isInteger(i) && i >= 0 && i < maxCells),
    )
    check(
      ['train', 'manual', 'random', 'frozen'].includes(w.mode) &&
        Number.isSafeInteger(w.ticks) &&
        Number.isFinite(w.time) &&
        Number.isInteger(w.rng.seed),
    )
    check(
      w.stream.words.length === 624 &&
        w.stream.words.every((x) => Number.isSafeInteger(x) && x >= 0 && x <= 4294967295) &&
        Number.isInteger(w.stream.index) &&
        w.stream.index >= 0 &&
        w.stream.index <= 624,
    )
    check(
      Array.isArray(w.queue) &&
        Array.isArray(w.groups) &&
        Array.isArray(w.tanks) &&
        Array.isArray(w.shots) &&
        Array.isArray(w.loot) &&
        Array.isArray(w.ores),
    )
    check(
      Number.isFinite(w.marker.x + w.marker.y + w.marker.vx + w.marker.vy + w.marker.at) &&
        (w.marker.targets === null ||
          (Array.isArray(w.marker.targets) && w.marker.targets.every(Number.isInteger))),
    )
    check(
      !w.operator ||
        Number.isFinite(w.operator.x + w.operator.y + w.operator.angle + w.operator.vx + w.operator.vy),
    )
    check(
      w.lessonSettings.interval >= 0.5 &&
        w.lessonSettings.interval <= 30 &&
        Number.isFinite(w.lessonSettings.penalty),
    )
    check(
      Number.isFinite(w.delivered) &&
        w.delivered >= 0 &&
        (!w.home || Number.isFinite(w.home.x + w.home.y)),
    )
    checkObjectives(w)
    check(
      Array.isArray(w.reports) &&
        w.reports.every(
          (r) => Number.isFinite(r.x + r.y) && Number.isSafeInteger(r.at) && r.at <= w.ticks,
        ),
    )
    for (const m of w.loot)
      check(
        Array.isArray(m.seenBy) && Array.isArray(m.takenBy) && Number.isFinite(m.x + m.y + m.vx + m.vy),
      )
    for (const key of Object.keys(template) as (keyof World['sheet'])[]) {
      const rows = w.sheet[key]
      check(rows.length === template[key].length)
      for (const x of template[key]) {
        const v = rows.find((z) => z.key === x.key)
        check(
          v &&
            typeof v.on === 'boolean' &&
            Number.isFinite(v.value) &&
            v.value >= x.min &&
            v.value <= x.max &&
            v.min === x.min &&
            v.max === x.max,
        )
      }
    }
    for (const g of w.groups) {
      for (const key of Object.keys(counters()) as (keyof ReturnType<typeof counters>)[])
        check(key === 'lastDeath' ? typeof g[key] === 'string' : Number.isFinite(g[key]))
      checkNet(g.b, g.teacher)
      for (const k of Object.keys(selfDefaults()) as (keyof typeof g.selfLearning)[])
        check(typeof g.selfLearning[k] === 'boolean')
      for (const k of Object.keys(selfCounters()) as (keyof typeof g.selfStats)[])
        check(Number.isSafeInteger(g.selfStats[k]) && g.selfStats[k] >= 0)
      check(g.protectDelivery == null || typeof g.protectDelivery === 'boolean')
      check(g.timedDelivery == null || typeof g.timedDelivery === 'boolean')
      if (g.sharing) {
        const { elapsed, previous, last } = g.sharing
        check(Number.isSafeInteger(elapsed) && elapsed >= 0 && elapsed <= 3600)
        if (previous) checkNet({ ...g.b, p: previous })
        if (last) {
          check([last.before, last.after, last.tested].every(Number.isFinite))
          if (last.indexBefore != null || last.indexAfter != null)
            check([last.indexBefore, last.indexAfter].every(Number.isFinite))
        }
      }
      check(g.quota >= 0 && g.quota <= g.cap && g.cap <= 24 && g.obs.length <= 512)
      check(Array.isArray(g.held) && Number.isInteger(g.cap) && Number.isInteger(g.quota))
      const width = widthOf(g.b.s.wires)
      for (const obs of g.obs) floats(obs, width)
      for (const [key, value] of Object.entries(g.overrides)) {
        const row = [...w.sheet.rewards, ...w.sheet.penalties].find((r) => r.key === key)
        check(row && Number.isFinite(value) && value >= 0 && value <= row.max)
      }
      const k = g.demo.practice
      check(
        Number.isSafeInteger(k.serial) &&
          k.serial >= 0 &&
          Number.isSafeInteger(k.steps) &&
          k.steps >= 0 &&
          Number.isSafeInteger(k.selected),
      )
      check(
        [1024, 4096, 16384].includes(k.limit) &&
          Number.isSafeInteger(k.remaining) &&
          k.remaining >= 0 &&
          k.remaining <= 5000 &&
          Number.isInteger(k.seed) &&
          [k.augment, k.mirror, k.auto, k.success].every((v) => typeof v === 'boolean'),
      )
      check(g.demo.replay.length <= k.limit && g.demo.pending.length <= 800)
      for (const x of [...g.demo.replay, ...g.demo.pending]) {
        pickupLabels(x.pickups, g.b)
        floats(x.obs, width)
        check(
          x.force.length === actionWidth(g.b) &&
            x.force.every(Number.isFinite) &&
            Number.isFinite(x.reward + (x.time ?? 0) + (x.weight ?? 0)),
        )
      }
      const { report, recording, probe } = g.demo
      const natural = (v: number) => Number.isSafeInteger(v) && v >= 0
      for (const set of [recording?.items, probe]) {
        if (set === undefined) continue
        check(Array.isArray(set) && set.length <= sampleLimit)
        for (const x of set) {
          pickupLabels(x.pickups, g.b)
          floats(x.obs, width)
          check(
            Array.isArray(x.force) &&
              x.force.length === actionWidth(g.b) &&
              x.force.every(Number.isFinite),
          )
        }
      }
      if (recording)
        check(
          natural(recording.count) &&
            natural(recording.ticks) &&
            Number.isInteger(recording.seed) &&
            recording.items.length === Math.min(sampleLimit, recording.count),
        )
      if (report) {
        check(
          ['shown', 'running', 'done', 'stopped'].includes(report.state) &&
            [report.steps, report.examples, report.checked, report.sent, report.peers].every(natural) &&
            (report.ticks === null || natural(report.ticks)),
        )
        check(report.checked <= sampleLimit && report.checked <= report.examples && !!report.before)
        if (report.directions !== undefined) {
          const d = report.directions
          check(
            d &&
              natural(d.pairs) &&
              natural(d.opposite) &&
              d.opposite <= d.pairs &&
              d.pairs <= report.checked,
          )
        }
        if (report.state === 'running') check(probe?.length === report.checked)
        for (const stage of [report.before, report.shown, report.after]) {
          if (stage === undefined) continue
          check(
            Array.isArray(stage.parts) &&
              stage.parts.length === report.before.parts.length &&
              stage.parts.length <= 3 + +g.b.cont.includes(11) + +g.b.bin.includes(12),
          )
          check(
            stage.score === null ||
              (Number.isFinite(stage.score) && stage.score >= 0 && stage.score <= 1),
          )
          for (const part of stage.parts)
            check(
              typeof part.name === 'string' &&
                natural(part.count) &&
                Number.isFinite(part.value) &&
                part.value >= 0 &&
                part.value <= 1,
            )
        }
      }
      if (g.demo.backup) checkNet(g.demo.backup, adam(g.demo.backup))
    }
    for (const l of [...w.groups.flatMap((g) => g.held.map((x) => x.l)), ...w.tanks.map((t) => t.l)]) {
      checkNet(l.b, l.opt, l.base)
      if (l.tested != null)
        check(Number.isSafeInteger(l.tested) && l.tested >= 0 && l.tested <= l.updates)
      for (const x of l.rows) {
        if (x.pickups !== undefined) {
          check(l.b.bin.includes(12) && Array.isArray(x.pickups) && x.pickups.length <= 60)
          for (const item of x.pickups) {
            floats(item.input, l.b.s.wires.length)
            check(typeof item.take === 'boolean')
          }
        }
        if (x.memory !== undefined) floats(x.memory, l.b.s.hidden[0])
        floats(x.obs, l.b.s.wires.length)
        floats(x.pre, l.b.cont.length)
        floats(x.binary, l.b.bin.length)
        check(
          x.duration === undefined ||
            (Number.isFinite(x.duration) && x.duration >= 1 / 30 && x.duration <= 0.5),
        )
        check(Number.isFinite(x.reward + x.logp + x.value + x.time))
      }
    }
    for (const t of w.tanks) {
      check(w.groups[t.species] && Number.isFinite(t.x + t.y + t.vx + t.vy + t.angle + t.score + t.hp))
      check(
        t.wallTicks === undefined ||
          (Number.isInteger(t.wallTicks) && t.wallTicks >= 0 && t.wallTicks <= 30),
      )
      floats(t.prev, 21)
      floats(t.last, widthOf(t.l.b.s.wires))
      if (t.decisionInput) floats(t.decisionInput, widthOf(t.l.b.s.wires))
      if (t.samples)
        for (const n of Object.values(t.samples))
          check(Number.isSafeInteger(n) && n >= 0 && n <= w.ticks)
      floats(t.action, actionWidth(t.l.b))
      check(
        t.charge === undefined || (Number.isFinite(t.charge) && t.charge >= 0 && t.charge <= capacity),
      )
      check(t.cooling === undefined || typeof t.cooling === 'boolean')
      check(t.cd.length === 5 && t.cd.every(Number.isFinite) && Number.isInteger(t.rng.seed))
      if (t.trail) {
        check(t.trail.length <= 60)
        for (const example of t.trail) {
          pickupLabels(example.pickups, t.l.b)
          floats(example.obs, widthOf(t.l.b.s.wires))
          check(
            example.force.length === actionWidth(t.l.b) &&
              example.force.every(Number.isFinite) &&
              Number.isFinite(example.time),
          )
        }
      }
      if (t.lesson) {
        pickupLabels(t.lesson.pickups, t.l.b)
        floats(t.lesson.obs, widthOf(t.l.b.s.wires))
        check(t.lesson.force.length === actionWidth(t.l.b) && t.lesson.force.every(Number.isFinite))
      }
    }
    for (const o of w.ores) check(o.chunks.length && o.chunks.every((c) => Number.isFinite(c.x + c.y)))
  }
  return s
}
export function checkpoint(s: Session) {
  return JSON.stringify({ version: 2, kind: 'checkpoint', state: s }, (k, v) => {
    // The survey already stores this mask in chart.mask. JSON loses the typed array otherwise.
    if (k === 'revealed' && v instanceof Uint8Array) return undefined
    return k === 'updateMs' ? 0 : v instanceof Float32Array ? { $float: Array.from(v) } : v
  })
}
export function upgrade(s: Session) {
  const defaults = world(1, '', '', [])
  for (const w of s.runs) {
    if (w.chart && w.terrain && !(w.terrain.revealed instanceof Uint8Array))
      w.terrain.revealed = exploredMask(w.chart.mask, w.side)
    upgradePracticeVeins(w)
    for (const g of w.groups) {
      g.selfLearning ??= selfDefaults()
      g.selfStats ??= selfCounters()
    }
    w.renewingVeins ??= []
    if (w.walls === undefined) w.walls = []
    w.ground ??= []
    if (w.side === undefined) w.side = 1600
    // Freeze an old world multiplier in its original species before normalizing the world.
    const factor = w.sheet.factors.find((row) => row.key === 'sense')
    if (factor?.on && factor.value !== 1) {
      const convert = (b: Net) => {
        b.s.kit ??= { ...standard(factor.value), classic: true }
      }
      for (const g of w.groups) {
        convert(g.b)
        if (g.demo?.backup) convert(g.demo.backup)
        for (const h of g.held) convert(h.l.b)
      }
      for (const t of w.tanks) convert(t.l.b)
      factor.value = 1
    }
    w.home ??= null
    w.delivered ??= 0
    w.reports ??= []
    for (const k of ['rewards', 'penalties'] as const)
      for (const row of defaults.sheet[k]) {
        const existing = w.sheet[k].find((r) => r.key === row.key)
        if (existing && row.key.startsWith('drill')) existing.label = row.label
        if (
          (row.key.startsWith('drill') ||
            ['awayOre', 'delivery', 'pointProgress', 'pointMin', 'searchMax', 'fullPickup'].includes(row.key)) &&
          !existing
        ) {
          w.sheet[k].push({ ...row })
          if (row.key === 'awayOre' && (w.course?.goal === 'mining' || w.escort) &&
              w.escort?.config.mode !== 'follow' && w.groups[0]?.overrides.approachOre > 0) {
            w.groups[0].overrides.awayOre ??= w.groups[0].overrides.approachOre
            const popup = w.sheet.rewards.find(r => r.key === 'approachPopup')
            if (popup) popup.on = true
          }
        }
      }
    w.drill ??= null
    if (w.drill)
      check(
        Number.isFinite(w.drill.distance + w.drill.start + w.drill.last) &&
          (w.drill.cargo === undefined ||
            (Number.isInteger(w.drill.cargo) && w.drill.cargo >= 0 && w.drill.cargo <= 12)) &&
          w.drill.distance >= 60 &&
          w.drill.distance <= 200 &&
          [0, 1, 2].includes(w.drill.wait) &&
          Number.isInteger(w.drill.level) &&
          w.drill.level >= 0 &&
          w.drill.level <= 5 &&
          (w.drill.series === undefined ||
            (!w.drill.flash &&
              Array.isArray(w.drill.series) &&
              w.drill.series.length <= SERIES_LENGTH &&
              w.drill.series.every((v) => typeof v === 'boolean'))),
      )
    if (w.lessonSettings) {
      for (const g of w.groups) {
        const k = (g.demo.practice ??= demoState().practice)
        k.mirror ??= k.augment
        k.samples = {}
        for (const x of g.demo.replay) {
          const id = (x.lessonId ??= 1)
          check(Number.isSafeInteger(id) && id >= 0)
          k.serial = Math.max(id, k.serial)
          k.samples[id] = (k.samples[id] ?? 0) + 1
        }
      }
      continue
    }
    w.lessonSettings = { ...defaults.lessonSettings }
    w.operator = null
    w.piloting = false
    w.marker = { ...defaults.marker }
    w.nextPenalty = 0
    for (const k of ['rewards', 'penalties'] as const)
      for (const r of defaults.sheet[k])
        if (!w.sheet[k].some((x) => x.key === r.key)) w.sheet[k].push({ ...r })
    for (const g of w.groups) {
      g.overrides = {}
      g.stats = {}
      g.demo = demoState()
    }
    for (const t of w.tanks) delete t.lesson
    w.teacher = null
  }
  return s
}
export function restore(s: Session): Session {
  upgrade(s)
  verify(s)
  s.paused = true
  s.watch = null
  s.notice = ''
  for (const w of s.runs) {
    if (w.drill?.flash) {
      w.drill.flash = false
      w.drill.wait = 0
    }
    w.control = { fx: 0, fy: 0 }
    w.piloting = false
    w.pressed = {}
    for (const t of w.tanks) {
      if (t.l.b.cont.includes(2)) continue
      t.action[2] = 0
      if (t.angle === north) continue
      t.angle = north
      t.samples = undefined
      t.decisionInput = undefined
      t.prev.fill(0)
      t.last.fill(0)
      t.near = {}
      t.bearings = {}
    }
    recoverSurveyUnits(w)
    const teacher = w.tanks.find((t) => t.id === w.teacher)
    if (teacher) {
      if (teacher.lesson) w.groups[teacher.species].demo.pending.push(teacher.lesson)
      delete teacher.lesson
      teacher.action.fill(0)
    }
    w.teacher = null
    if (w.objectives?.showing) resetObjectives(w)
    for (const b of w.shots)
      if (b.demo) b.demo = w.groups[b.species]?.demo.pending.find((x) => x.time === b.demo?.time)
    // JSON cannot preserve the shared decision object held by a projectile.
    for (const b of w.shots)
      if (b.decision) {
        const row = w.tanks
          .find((t) => t.id === b.owner)
          ?.l.rows.find((r) => r.time === b.decision?.time)
        if (row) b.decision = row
      }
  }
  return s
}
export function importFile(text: string, current: Session): Session {
  const data = JSON.parse(text, (key, v) => {
    check(!['__proto__', 'prototype', 'constructor'].includes(key))
    if (v && typeof v === 'object' && Object.hasOwn(v, '$float')) {
      check(Array.isArray(v.$float) && v.$float.every(Number.isFinite))
      return Float32Array.from(v.$float)
    }
    return v
  })
  check(data.version === 1 || (data.version === 2 && data.kind === 'checkpoint'))
  if (data.kind === 'model') {
    const spec: Spec = data.spec
    check(
      !spec.removed &&
        (spec.seeded == null ||
          (Number.isInteger(spec.seeded) && spec.seeded >= 0 && spec.seeded <= spec.population)),
    )
    check(
      data.weights &&
        typeof data.weights === 'object' &&
        Object.values(data.weights).every(Array.isArray),
    )
    const b = create(spec, { seed: 0 }, data.weights)
    release(current.runs[current.active], b)
    current.runs[current.active].groups.at(-1)!.demo.trained = true
    current.notice = 'Импортирован вид «' + spec.name + '»'
    return current
  }
  check(data.kind === 'checkpoint')
  const s = restore(data.state)
  const probe = structuredClone(s)
  for (const [i, w] of probe.runs.entries()) {
    probe.active = i
    tick(w)
    snapshot(probe)
  }
  return s
}
