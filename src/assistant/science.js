import { navigation } from './mentorLanguage'
import { capacity, emptyUsage } from '../beta/swarm'
import { create, forward, slots, validate, catalogBase } from '../brain/net'
import { stats } from '../engine/design'
import { budget, validateSpecies } from '../beta/policy'
import { research, tests } from '../beta/tree'
const round = (n) => Math.round(n * 10000) / 10000
export function signalNames(spec) {
  return spec.wires.map((i) => catalogBase.wires[i]?.label ?? 'Дополнительный датчик')
}
export function inspectDesign(spec, tech) {
  const report = {}
  if (tech.includes('mentorKit')) {
    const checklist = [
      ['Сбор рядом', [63, 66, 67, 68]],
      ['Возврат с грузом', [55, 95, 96]],
      ['К метке', [87, 89, 90]],
    ]
    report.audit = checklist.map(([task, ids]) => ({
      task,
      missing: [
        ...ids
          .filter((id) => !spec.wires.includes(id))
          .map((id) => catalogBase.wires[id].label ?? String(id)),
        ...['fx', 'fy']
          .filter((key) => !spec.outputs.includes(key))
          .map((key) => (key === 'fx' ? 'Тяга X' : 'Тяга Y')),
      ],
    }))
  }
  if (tech.includes('mentorFleet') && spec.outputs.length && spec.wires.length) {
    report.fleet = capacity(budget(tech), emptyUsage, 0, stats(spec))
  }
  return report
}
export function route(id, tech) {
  const paths = new Map()
  function add(key) {
    const item = research.find((t) => t.id === key)
    if (!item) throw Error('Нет технологии')
    if (tech.includes(key) || paths.has(key)) return
    item.needs.forEach(add)
    paths.set(key, { name: item.name, cost: item.cost, oneOf: item.trials.map((t) => tests[t]) })
  }
  add(id)
  return { steps: [...paths.values()], total: [...paths.values()].reduce((s, t) => s + t.cost, 0) }
}
export function returnPatch(spec) {
  const patch = {}
  const wires = [...new Set([...spec.wires, 55, 95, 96])].sort((a, b) => a - b)
  if (wires.length !== spec.wires.length) patch.wires = wires
  const outputs = [...new Set(['fx', 'fy', ...spec.outputs])]
  if (outputs.length !== spec.outputs.length) patch.outputs = outputs
  if (spec.kit.source !== 'home') patch.source = 'home'
  return patch
}
export function design(spec, patch, tech) {
  const next = structuredClone(spec)
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'source' && v === 'home') next.kit.source = v
    else if (['hull', 'radius', 'thrust', 'core', 'hz', 'ring'].includes(k) && Number.isFinite(v))
      next.kit[k] = v
    else if (
      ['wires', 'hidden', 'outputs', 'activations'].includes(k) &&
      Array.isArray(v) &&
      v.length <= 120
    )
      next[k] = v
    else throw Error('Недоступная настройка')
  }
  const reset = ['wires', 'hidden', 'outputs', 'activations'].some(
    (k) => JSON.stringify(next[k]) !== JSON.stringify(spec[k]),
  )
  if (reset) {
    delete next.gains
    delete next.thresholds
  }
  if (!next.inputs || patch.wires)
    next.inputs = [...new Set(next.wires.map((i) => catalogBase.wires[i]?.group))]
  validate({
    ...next,
    inputs: next.inputs ?? [],
    color: next.color ?? [1, 2, 3],
    population: next.population ?? 1,
  })
  validateSpecies(next, tech)
  return { spec: next, reset, before: stats(spec), after: stats(next) }
}
// Use the last samples at or before the cursor, just like the replay renderer.
// Decision ticks and physics samples need not coincide.
export function episodeMoment(c, offset) {
  if (!Number.isInteger(offset) || offset < 0 || c.start + offset > c.end)
    throw Error('Выбери момент внутри записи')
  const spec = c.models[c.actors[c.tank].version].spec
  let pose, decision
  for (const f of c.frames) {
    if (f.k > c.start + offset) break
    const p = f.poses.find((row) => row[0] === c.tank)
    const cmd = f.commands.find((row) => row[0] === c.tank && row[2])
    const seconds = round((f.k - c.start) / 60)
    if (p) pose = { seconds, cargo: round(p[4]), hp: p[5], speed: round(p[6]), contact: !!p[7] }
    if (cmd) decision = { seconds, cmd }
  }
  const sample = { tank: c.tank, seconds: round(offset / 60), pose }
  if (!decision) return sample
  const [, action, obs] = decision.cmd
  const compact = Object.keys(obs).length === spec.wires.length && spec.wires.length < 87
  const labels = signalNames(spec)
  sample.decision = {
    seconds: decision.seconds,
    thrustX: round(action[0]),
    thrustY: round(action[1]),
    signals: spec.wires.map((w, i) => [labels[i], round(obs[compact ? i : w])]),
  }
  return sample
}
export function analyze(c, tech, probe) {
  const version = c.actors[c.tank].version,
    model = c.models[version]
  const rows = [],
    poses = []
  let last,
    changes = 0,
    sign = 0,
    fullFrame
  const fromSecond = probe?.start ?? 0,
    toSecond = probe?.end ?? 30
  if (
    ![fromSecond, toSecond].every((x) => Number.isFinite(x) && x >= 0 && x <= 30) ||
    fromSecond > toSecond
  )
    throw Error('Задай отрезок в секундах от начала записи, от 0 до 30')
  const start = c.start + Math.round(fromSecond * 60),
    end = Math.min(c.end, c.start + Math.round(toSecond * 60))
  if (start > end) throw Error('Отрезок за пределами записи')
  for (const f of c.frames) {
    if (f.k < start || f.k > end) continue
    const cmd = f.commands.find((v) => v[0] === c.tank && v[2])
    if (cmd) rows.push([f.k, ...cmd.slice(1)])
    const p = f.poses.find((v) => v[0] === c.tank)
    if (p) {
      poses.push(p)
      last = p
      if (!fullFrame && p[4] >= 12 && p[5] >= 100)
        fullFrame = { seconds: round((f.k - c.start) / 60), cargo: p[4], hp: p[5] }
    }
    if (
      tech.includes('diagnose') &&
      cmd &&
      last &&
      cmd[2][63] > 0 &&
      [63, 67, 68].every((i) => model.spec.wires.includes(i))
    ) {
      const a = last[3] + Math.atan2(cmd[2][67], cmd[2][68]),
        dot = cmd[1][0] * Math.cos(a) + cmd[1][1] * Math.sin(a)
      if (Math.abs(dot) > 0.04) {
        if (sign && sign !== Math.sign(dot)) changes++
        sign = Math.sign(dot)
      }
    } else if (cmd) sign = 0
  }
  const result = {
    fullFrame,
    rangeSeconds: [round((start - c.start) / 60), round((end - c.start) / 60)],
    navigation: navigation(model.spec),
    inputs:
      !probe && tech.includes('diagnose')
        ? signalNames(model.spec).map((name, index) => ({ index, name, wire: model.spec.wires[index] }))
        : undefined,
    directionChanges: tech.includes('diagnose') ? changes : undefined,
    reference: 'По ближайшему объекту, один и тот же объект не гарантирован',
    tank: c.tank,
    publication: version,
    seconds: round(Math.max(0, Math.min(end, c.end) - start) / 60),
    decisions: rows.length,
    death: c.dead && end >= c.end,
    samples: poses.length,
    full: poses.filter((p) => p[4] >= 11.99).length,
    slow: poses.filter((p) => p[6] < 3).length,
    contactSamples: poses.filter((p) => p[7]).length,
    cargo: poses.at(-1)?.[4],
  }
  if (!probe) return result
  if (!tech.includes('diagnose')) throw Error('Нужна диагностика')
  const { kind, index, layer = 0, from = 0 } = probe
  if (
    !['input', 'neuron', 'link', 'material'].includes(kind) ||
    ![index, layer, from].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error('Выбери сигнал')
  if (kind !== 'input' && kind !== 'material' && !tech.includes('intervention'))
    throw Error('Нужно исследование «Влияние нейронов»')
  const b = create(model.spec, { seed: 1 }, model.weights),
    s = b.s
  const key = layer === s.hidden.length ? 'policy_mean' : 'hidden.' + layer,
    width = layer ? s.hidden[layer - 1] : s.wires.length
  if (
    kind === 'material'
      ? !s.wires.includes(63)
      : kind === 'input'
        ? index >= s.wires.length
        : kind === 'neuron'
          ? !(index < s.hidden[layer])
          : !(index < (layer === s.hidden.length ? b.cont.length : s.hidden[layer]) && from < width)
  )
    throw Error('Нет такого элемента сети')
  const outputs = (f) => {
    const a = slots.map(() => 0)
    b.cont.forEach((j, i) => (a[j] = Math.tanh(f.mean[i])))
    b.bin.forEach((j, i) => (a[j] = Number(f.logits[i] >= 0)))
    return a
  }
  let error = 0,
    n = 0,
    peak = 0,
    example
  const sum = slots.map(() => 0)
  let conflictExample,
    conflictPeak = -1
  let opposite = 0,
    tested = 0
  for (const [tick, recorded, raw, mem] of rows) {
    if (s.activations[0] === 'gru' && !mem) continue
    const obs = Float32Array.from(Object.values(raw)),
      state = mem ? Float32Array.from(Object.values(mem)) : undefined
    const a = forward(b, obs, state),
      base = outputs(a)
    const e = Math.max(...base.map((v, i) => Math.abs(v - (recorded[i] ?? 0))))
    if (!Number.isFinite(e)) continue
    error = Math.max(error, e)
    if (e > 1e-5) continue
    let alt
    const compact = obs.length === s.wires.length && obs.length < 87
    const at = (wire) => (compact ? s.wires.indexOf(wire) : wire)
    if (kind === 'input') {
      obs[compact ? index : s.wires[index]] = 0
      alt = forward(b, obs, state)
    }
    if (kind === 'material') {
      for (const wire of [63, 66, 67, 68]) if (at(wire) >= 0) obs[at(wire)] = 0
      alt = forward(b, obs, state)
      if (s.wires.includes(63) && raw[at(63)] > 0 && s.wires.includes(95) && s.wires.includes(96)) {
        const target = Float32Array.from(Object.values(raw))
        target[at(95)] = target[at(96)] = 0
        const resource = outputs(alt),
          home = outputs(forward(b, target, state))
        const dx = base[0] - resource[0],
          dy = base[1] - resource[1],
          hx = base[0] - home[0],
          hy = base[1] - home[1]
        const scale = Math.hypot(dx, dy) * Math.hypot(hx, hy)
        if (scale > 1e-5) {
          tested++
          const cos = (dx * hx + dy * hy) / scale
          if (cos < -0.5) {
            opposite++
            // Two independent masks, with the same observation and recurrent state.
            const power = Math.max(Math.abs(dx), Math.abs(dy))
            if (power > conflictPeak) {
              conflictPeak = power
              conflictExample = {
                seconds: round((tick - c.start) / 60),
                angleDegrees: round((Math.acos(Math.max(-1, cos)) * 180) / Math.PI),
                original: base.slice(0, 2).map(round),
                withoutMaterial: resource.slice(0, 2).map(round),
                withoutDirection: home.slice(0, 2).map(round),
                materialDelta: [round(dx), round(dy)],
                directionDelta: [round(hx), round(hy)],
              }
            }
          }
        }
      }
    }
    if (kind === 'neuron') alt = forward(b, obs, state, { layer, index })
    if (kind === 'link') {
      const w = b.p[key + '.weight'],
        i = index * width + from,
        old = w[i]
      w[i] = 0
      alt = forward(b, obs, state)
      w[i] = old
    }
    const changed = outputs(alt),
      diff = changed.map((v, i) => Math.abs(v - base[i]))
    diff.forEach((v, i) => (sum[i] += v))
    n++
    if (!example || Math.max(...diff) > peak) {
      peak = Math.max(...diff)
      example = {
        seconds: round((tick - c.start) / 60),
        original: base.map(round),
        masked: changed.map(round),
        value: round(
          kind === 'material'
            ? (raw[at(63)] ?? 0)
            : kind === 'input'
              ? a.input[index]
              : kind === 'neuron'
                ? a.layers[layer].y[index]
                : (a.layers[layer]?.x[from] ?? a.h[from]),
        ),
      }
    }
  }
  return {
    ...result,
    probe,
    matched: n,
    conflict: tested
      ? {
          opposite,
          tested,
          example: conflictExample,
          meaning: 'Влияние материала и направления на точку расходится более чем на 120 градусов',
        }
      : undefined,
    maxError: round(error),
    outputs: slots,
    meanAbsChange: n ? sum.map((v) => round(v / n)) : null,
    example,
    scope:
      'Реконструкция одного решения с исходной памятью. Путь не пересчитан. Несовпавшие кадры исключены.',
  }
}

// Ignore irrelevant or omitted default parameters and JSON key order.
export function episodeCheckKey(name, args) {
  if (!args || !Number.isInteger(args.ref)) return null
  if (name === 'episodeSummary') return JSON.stringify([name, args.ref])
  if (name !== 'measureSignal') return null
  const { kind, ref, index, from = 0, layer = 0, start = 0, end = 30 } = args
  return JSON.stringify([
    name,
    ref,
    kind,
    kind === 'material' ? 0 : index,
    kind === 'link' ? from : 0,
    ['link', 'neuron'].includes(kind) ? layer : 0,
    start,
    end,
  ])
}

// Preserve input order: network weights correspond to specific input positions.
export function uniqueDesignReports(reports, refs) {
  const seen = new Set()
  return reports.filter(({ name, args, report }) => {
    const check = episodeCheckKey(name, args)
    if (check) {
      if (seen.has(check)) return false
      seen.add(check)
      return true
    }
    if (name === 'planLesson') {
      const key = JSON.stringify(['lesson', args.ref, report])
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }
    if (name !== 'proposeDesign') return true
    const base = refs[args.ref]?.spec
    const changes = Object.entries(report.patch)
      .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(base?.[k] ?? base?.kit?.[k]))
      .sort(([a], [b]) => a.localeCompare(b))
    const key = JSON.stringify([args.ref, changes])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
