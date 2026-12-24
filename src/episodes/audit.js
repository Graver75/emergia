import { trial } from './replay'
import { catalogBase, create, deterministic, resetMemory } from '../brain/net'
import { world, spawn } from '../engine/state'
import { mote } from '../engine/physics'
import { tick } from '../engine/loop'
import { wallScene } from '../engine/wallScene'
import { diagnose } from '../training/method'

export function blend(base, model, f) {
  const out = structuredClone(model)
  for (const [k, p] of Object.entries(out.weights))
    for (let i = 0; i < p.length; i++) p[i] = Math.fround(base.weights[k][i] * (1 - f) + p[i] * f)
  return out
}
export function check(model, tech) {
  const b = create(structuredClone(model.spec), { seed: 1 }, model.weights)
  const rows = {},
    detailed = tech.includes('skills'),
    n = detailed ? 10 : 8
  function run(kind, count = n) {
    let score = 0
    for (let i = 0; i < count; i++) {
      const a = (i * 2 * Math.PI) / count,
        point = (r) => ({ x: 800 + r * Math.cos(a), y: 800 + r * Math.sin(a) })
      const wall = kind === 'Обход',
        jam = kind === 'Затор',
        income = kind === 'Добыча'
      b.s.seeded = b.s.population = jam ? 4 : 1
      const w = wall
        ? wallScene(b, 912 + i, 30 * ((i % 5) - 2))
        : world(912 + i, 'check', 'Проверка', [b])
      w.mode = 'frozen'
      for (const f of w.sheet.factors) f.on = false
      const marker = wall || kind === 'Метка'
      if (!wall) {
        if (marker) Object.assign(w.marker, point(-60), { active: true })
        else w.home = point(0)
        spawn(w, 0, point(jam ? 22 : 180))
        if (jam)
          for (let j = 1; j <= 3; j++)
            spawn(w, 0, {
              x: 800 + 22 * Math.cos(a + (j * Math.PI) / 2),
              y: 800 + 22 * Math.sin(a + (j * Math.PI) / 2),
            })
        if (kind === 'Подбор' || income)
          for (let j = 0; j < (income ? 1 + (i % 5) : 1); j++) mote(w, point(222 + j * 25), true)
      }
      const t = w.tanks[0],
        x = t.x,
        y = t.y
      if (kind === 'Возврат') t.material = 12
      for (let k = 0; k < (income ? 1200 : wall ? 600 : 420); k++) {
        tick(w)
        if (!w.tanks.includes(t)) break
        if (income) continue
        if (
          marker
            ? Math.hypot(t.x - w.marker.x, t.y - w.marker.y) < 32
            : jam
              ? Math.hypot(t.x - x, t.y - y) > 100
              : kind === 'Навигация'
                ? Math.hypot(t.x - 800, t.y - 800) < 50
                : kind === 'Подбор'
                  ? t.material > 0 || w.delivered > 0
                  : w.delivered > 0
        ) {
          score++
          break
        }
      }
      if (income) score += w.delivered
    }
    rows[kind] = { score, n: count, income: kind === 'Добыча' }
  }
  run('Возврат')
  if (detailed) {
    run('Навигация')
    run('Подбор')
    run('Затор')
    if (b.s.wires.some((i) => i >= 87 && i <= 92)) {
      run('Метка')
      run('Обход')
    }
  }
  if (tech.includes('transfer')) run('Добыча', 10)
  return rows
}
async function exams(id) {
  const api = async (action, id) => {
    const res = await fetch('/api/episodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id }),
    })
    if (!res.ok) throw Error('Архив недоступен')
    return res.json()
  }
  const rows = (await api('list')).filter((r) => r.meta.exam?.family === id)
  return Promise.all(
    rows.map(async ({ id, meta }) => {
      const { data } = await api('read', id)
      const clip = await new Response(
        new Blob([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))])
          .stream()
          .pipeThrough(new DecompressionStream('gzip')),
      ).json()
      return {
        clip,
        title: meta.title,
        settings: {
          ...meta.exam,
          start: clip.start + meta.exam.start,
          end: clip.start + meta.exam.end,
        },
      }
    }),
  )
}
export async function audit({ base, model, tech, clip, settings, family, items = [] }, notify) {
  let tests = [],
    missing = false
  if (family && tech.includes('exams'))
    try {
      tests = await exams(family)
    } catch {
      missing = true
    }
  const measure = (m) => {
    const rows = check(m, tech)
    tests.forEach(({ clip, title, settings }, i) => {
      const name = '★ ' + (i + 1) + ' ' + title
      try {
        const s = clip.models[clip.actors[clip.tank].version].spec
        if (
          ['wires', 'outputs', 'hidden', 'activations', 'gru', 'routes', 'cuts'].some(
            (k) => JSON.stringify(s[k]) !== JSON.stringify(m.spec[k]),
          )
        )
          throw Error()
        rows[name] = { score: +trial(clip, settings, m).ok, n: 1, exam: true }
      } catch {
        rows[name] = { unknown: true }
      }
    })
    return rows
  }
  const old = measure(base),
    results = [],
    warnings = tech.includes('diagnose')
      ? diagnose(create(base.spec, { seed: 1 }, base.weights), items)
      : []
  if (missing) warnings.push('Не удалось получить обязательные проверки.')
  // Probe decisions on identical observations, independently of the physical trials.
  function decisions(candidate) {
    const pre = create(base.spec, { seed: 1 }, base.weights),
      post = create(candidate.spec, { seed: 1 }, candidate.weights)
    let diff = 0
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4,
        o = new Float32Array(catalogBase.wires.length)
      o[54] = o[55] = o[93] = 1
      o[94] = 0.16
      o[95] = Math.cos(angle)
      o[96] = Math.sin(angle)
      resetMemory(pre)
      resetMemory(post)
      const a = deterministic(pre, o),
        b = deterministic(post, o)
      diff += Math.hypot(a[0] - b[0], a[1] - b[1])
    }
    return diff / 8
  }
  const levels = tech.includes('tuneLesson') ? [100, 75, 50, 25] : [100]
  for (const level of levels) {
    notify(level)
    const candidate = level === 100 ? model : blend(base, model, level / 100)
    const rows = measure(candidate),
      lines = [],
      risk = []
    for (const [name, r] of Object.entries(rows)) {
      const prev = old[name]
      if (prev.unknown || r.unknown) {
        lines.push(name + ' · несовместимо')
        risk.push(name)
        continue
      }
      const fail = r.exam
        ? !r.score
        : r.income
          ? prev.score >= 4 && r.score < prev.score * 0.75
          : prev.score - r.score >= r.n * 0.2
      if (fail) risk.push(name)
      const format = (x) => Number(x.toFixed(2))
      lines.push(
        (fail ? '⚠ ' : '') +
          name +
          ' ' +
          format(prev.score) +
          ' → ' +
          format(r.score) +
          (r.income ? ' ◆' : ' из ' + r.n),
      )
    }
    if (base.spec.outputs.includes('fx') || base.spec.outputs.includes('fy'))
      lines.push('Среднее изменение тяги с грузом · ' + decisions(candidate).toFixed(2))
    const after = clip ? trial(clip, settings, candidate) : null
    if (missing) risk.push('Архив недоступен')
    results.push({
      level,
      lines,
      risk,
      after,
      model: candidate,
      delivery: { before: old['Возврат'].score, after: rows['Возврат'].score, total: rows['Возврат'].n },
    })
    if (level === 100 && risk.length && levels.length === 1) levels.push(50)
  }
  return { results, warnings }
}
