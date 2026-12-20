import { describe, it, expect } from 'vitest'
import { starter } from '../src/beta/policy'
import { stats } from '../src/engine/design'
import { create } from '../src/brain/net'
import { exportModel } from '../src/storage/codec'
import { targets } from '../src/analysis/experiments'
import { series, estimate, replay, choosePairs } from '../src/analysis/series'
import { signP, interactions, summary, evaluate, unitKey, hasMarker } from '../src/analysis/results'
import { reportJSON, modelHash } from '../src/analysis/cloud'
import { Recorder } from '../server/recorder.mjs'
import { newArena, join, deploy, step } from '../src/beta/arena'
function exhaust(iter) {
  let r
  do {
    r = iter.next()
  } while (!r.done)
  return r.value
}
function plan(mode, scenarios) {
  const ts = targets(starter),
    n = ts.neurons.length,
    m = ts.links.length
  return {
    id: crypto.randomUUID(),
    created: Date.now(),
    model: starter,
    mode,
    only: true,
    full: false,
    hash: 'test',
    goal: 'home',
    node: 'fixture',
    neurons: n,
    links: m,
    scenarios,
    ...estimate(n, m, mode, scenarios, false),
  }
}
const test = { id: 'test-home-0', seed: 0, goal: 'home', only: true }
describe('Функции сети', () => {
  it('экспресс измеряет каждый нейрон без изменения оригинала', async () => {
    const before = await modelHash(starter)
    const job = plan('express', [test])
    let done = 0
    const report = exhaust(series(job, (_, n) => (done = n)))
    expect(report.valid).toBeGreaterThan(0)
    expect(report.effects).toHaveLength(job.neurons)
    expect(done).toBe(job.total)
    expect(report.rows).toHaveLength(0)
    expect(summary(report).top.length).toBeGreaterThan(0)
    expect(reportJSON(report)).not.toContain('weights')
    expect(await modelHash(starter)).toBe(before)
  })
  it('глубокий анализ, пары, продолжение, две траектории', () => {
    const job = plan('deep', [test])
    let stop
    const s = series(job, (_, n, r) => {
      if (n === 11) stop = structuredClone(r)
    })
    const r = exhaust(s)
    expect(r.links).toBe(stats(starter.spec).links)
    expect(r.rows.length + r.effects.length).toBe(job.total)
    expect(r.pairs).toHaveLength(job.pairCount)
    expect(r.rows.every((x) => x[2])).toBe(true)
    const next = exhaust(series({ ...job, report: stop }, () => {}))
    expect(next.rows).toEqual(r.rows)
    expect(next.effects).toEqual(r.effects)
    const [base, masked] = exhaust(replay(job, 'n0.0', 0))
    expect(base.frames.length).toBeGreaterThan(1)
    expect(masked.scene.tank).toBe(base.scene.tank)
  }, 30000)
  it('реальный эпизод и стандартный старт считаются отдельно', () => {
    const a = newArena(),
      rec = new Recorder()
    deploy(a, join(a, 'mine', 'A'), 0, 2)
    for (let i = 0; i < 240; i++) rec.record(a, step)
    const clip = JSON.parse(
      JSON.stringify(rec.extract('mine', { tank: a.w.tanks[0].id }), (_, v) =>
        ArrayBuffer.isView(v) ? Array.from(v) : v,
      ),
    )
    const job = plan('standard', [
      test,
      {
        id: 'episode-local',
        episode: 'local',
        goal: 'home',
        seed: 0,
        clip,
        start: 60,
        end: 239,
        only: false,
      },
    ])
    const r = exhaust(series(job, () => {}))
    expect(r.rows.find((x) => x[0] === 'b' && x[1] === 1)[2]).toBe(1)
    expect(evaluate(r).get('n0.0').size).toBe(2)
    expect(reportJSON(r)).not.toContain('actors')
  })
  it('при 128 нейронах выборка детерминирована, перебор даёт ровно 8128 пар', () => {
    const keys = Array.from({ length: 128 }, (_, i) => unitKey({ layer: i >> 5, index: i % 32 }))
    const adaptive = choosePairs(keys, false),
      full = choosePairs(keys, true)
    expect(adaptive).toHaveLength(128)
    expect(new Set(full).size).toBe(8128)
    expect(adaptive).toEqual(choosePairs(keys, false))
    expect(full).toEqual(expect.arrayContaining(adaptive))
  })
  it('полный перебор продолжает адаптивную серию без повторных заездов', () => {
    const net = create(
      { ...structuredClone(starter.spec), hidden: [17], wires: [55], outputs: ['fx'] },
      { seed: 11 },
    )
    for (const row of Object.values(net.p)) row.fill(0)
    const model = JSON.parse(exportModel(net))
    const job = { ...plan('deep', [test]), model, neurons: 17, links: stats(net.s).links }
    const partial = exhaust(series(job, () => {}))
    expect(partial.pairs).toHaveLength(128)
    let runs = 0
    const full = exhaust(
      series(
        {
          ...job,
          full: true,
          report: { ...partial, full: true, rows: partial.rows.slice(), finished: 0 },
        },
        (stage) => {
          if (stage === 'Пары нейронов') runs++
        },
      ),
    )
    expect(runs).toBe(8)
    const expected = []
    for (let i = 0; i < 17; i++) for (let j = i + 1; j < 17; j++) expected.push('p0.' + i + '-0.' + j)
    expect(full.pairs.map((row) => row[0]).sort()).toEqual(expected.sort())
    expect(full.rows.slice(0, partial.rows.length)).toEqual(partial.rows)
  }, 15000)
  it('повтор одного успеха не создаёт уверенности, учитываются независимые старты, ничьи и пропуски', () => {
    const scenarios = Array.from({ length: 11 }, (_, i) => ({ ...test, seed: i, id: 'verify-' + i }))
    const rows = scenarios.flatMap((_, i) => [
      ['b', i, 1, 1],
      ['n0.0', i, +!!i, 0],
      ['n0.1', i, 1, 1],
    ])
    const result = evaluate({ scenarios, rows })
    expect(result.get('n0.0').get('hometests')).toMatchObject({ confidence: 'confirmed', wins: 10 })
    expect(result.get('n0.1').get('hometests').confidence).toBe('neutral')
    const same = evaluate({
      scenarios: scenarios.map((x) => ({ ...x, seed: 42 })),
      rows: [...rows, ...rows],
    })
    expect(same.get('n0.1').get('hometests').count).toBe(1)
    const retried = evaluate({ scenarios, rows: [...rows, ...rows] })
    expect(retried.get('n0.0').get('hometests').hold).toBe(10)
    expect(signP(2, 0)).toBe(0.5)
    expect(
      interactions([
        ['b', 0, 1, 1],
        ['n0.0', 0, 1, 1],
        ['n0.1', 0, 1, 1],
        ['p0.0-0.1', 0, 1, 0],
      ]),
    ).toEqual([['p0.0-0.1', -1, 1]])
  })
  it('учитывает метку через сенсор точки только при правильном источнике', () => {
    expect(hasMarker(starter.spec)).toBe(false)
    expect(hasMarker({ ...starter.spec, kit: { ...starter.spec.kit, source: 'marker' } })).toBe(true)
    expect(hasMarker({ wires: [89, 90] })).toBe(true)
  })
  it('не находит функциональных различий в полностью нейтральной сети', () => {
    const job = plan('standard', [test])
    job.model = structuredClone(starter)
    for (const w of Object.values(job.model.weights)) w.fill(0)
    const report = exhaust(series(job, () => {}))
    expect(report.effects.every((e) => e[3] === 0 && e[4] === 0)).toBe(true)
    expect(
      [...evaluate(report).values()].every((skills) => skills.get('hometests').confidence === 'neutral'),
    ).toBe(true)
  })
})
