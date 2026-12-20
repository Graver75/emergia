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
    const b = budget(tech),
      s = stats(spec)
    const caps = {
      места: b.count,
      масса: Math.floor(b.mass / s.mass),
      энергия: Math.floor(b.energy / s.energy),
      вычисления: Math.floor(b.compute / s.load),
    }
    const count = Math.min(...Object.values(caps))
    report.fleet = { count, limits: Object.keys(caps).filter((k) => caps[k] === count) }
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
export function analyze(c, tech, probe) {
  const version = c.actors[c.tank].version,
    model = c.models[version]
  const rows = [],
    poses = []
  let last,
    changes = 0,
    sign = 0,
    fullFrame
  const start = c.start + Math.max(0, Number(probe?.start ?? 0)) * 60,
    end = c.start + Math.min(30, Number(probe?.end ?? 30)) * 60
  if (!(start <= end)) throw Error('Проверь границы отрезка')
  for (const f of c.frames) {
    if (f.k < start || f.k > end) continue
    const cmd = f.commands.find((v) => v[0] === c.tank && v[2])
    if (cmd) rows.push([f.k, ...cmd.slice(1)])
    const p = f.poses.find((v) => v[0] === c.tank)
    if (p) {
      poses.push(p)
      last = p
      if (!fullFrame && p[4] >= 12 && p[5] >= 100)
        fullFrame = { tick: f.k, seconds: round((f.k - c.start) / 60), cargo: p[4], hp: p[5] }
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
    range: [start, Math.min(end, c.end)],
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
    if (kind === 'input') {
      obs[obs.length === s.wires.length && obs.length < 87 ? index : s.wires[index]] = 0
      alt = forward(b, obs, state)
    }
    if (kind === 'material') {
      for (const wire of [63, 66, 67, 68]) obs[wire] = 0
      alt = forward(b, obs, state)
      if (raw[63] > 0 && s.wires.includes(95) && s.wires.includes(96)) {
        const target = Float32Array.from(Object.values(raw))
        target[95] = target[96] = 0
        const resource = outputs(alt),
          home = outputs(forward(b, target, state))
        const dx = base[0] - resource[0],
          dy = base[1] - resource[1],
          hx = base[0] - home[0],
          hy = base[1] - home[1]
        const scale = Math.hypot(dx, dy) * Math.hypot(hx, hy)
        if (scale > 1e-5) {
          tested++
          if (dx * hx + dy * hy < -0.5 * scale) opposite++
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
            ? raw[63]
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

// Preserve input order: network weights correspond to specific input positions.
export function uniqueDesignReports(reports, refs) {
  const seen = new Set()
  return reports.filter(({ name, args, report }) => {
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
