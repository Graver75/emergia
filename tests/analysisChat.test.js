import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { analysisOptions, analysisRunner, confirmation, describeAnalysis } from '../src/analysis/chat.js'
import { ENGINE } from '../src/analysis/results.js'
import { starter } from '../src/beta/policy'
import { stats } from '../src/engine/design'
import { connect } from '../server/store.mjs'
import { library } from '../server/library.mjs'
import { analysis } from '../server/analysis.mjs'
import { mentor } from '../server/mentor.mjs'

const user = { id: 'my-account', login: 'attached' }
const own = randomUUID(),
  alternate = randomUUID(),
  foreign = randomUUID()
const episode = randomUUID(),
  otherEpisode = randomUUID()
const tech = ['diagnose', 'neuroMap', 'neuroTrial', 'neuroDeep']
const ref = { type: 'version', id: own, label: 'Курьер' }
const plan = () => ({
  ...analysisOptions(ref, tech),
  id: randomUUID(),
  total: 14,
  done: 0,
  scenarios: [{ id: 'test-home-0', goal: 'home', seed: 0 }],
  status: 'ready',
})

test('only one small express check can run automatically and leaving pauses it', async () => {
  const runner = analysisRunner()
  const check = plan()
  let release
  const api = {
    run: vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    ),
    pause: vi.fn(),
  }
  const update = vi.fn()
  const run = runner.start(api, check, update)
  await runner.start(api, check, update, confirmation(check))
  runner.close()
  runner.close()
  expect(api.pause).toHaveBeenCalledExactlyOnceWith(check)
  release()
  await run
  await runner.start(api, check, update)
  await runner.start(api, { ...plan(), total: 129 }, update)
  await runner.start(api, { ...plan(), status: 'paused' }, update)
  await runner.start(api, { ...plan(), mode: 'deep' }, update)
  expect(api.run).toHaveBeenCalledTimes(1)
})

test('series, changed data and exhaustive pairs each need a matching confirmation', async () => {
  const runner = analysisRunner()
  const api = { run: vi.fn(), pause: vi.fn() }
  const check = { ...plan(), mode: 'standard' }
  const update = vi.fn()
  await runner.start(api, check, update)
  expect(api.run).not.toHaveBeenCalled()
  const approval = confirmation(check)
  for (const patch of [
    { full: true },
    { hash: 'changed' },
    { total: 21 },
    { only: false },
    { mode: 'deep' },
  ])
    await expect(runner.start(api, { ...check, ...patch }, update, approval)).rejects.toThrow(
      'изменился',
    )
  await Promise.all([
    runner.start(api, check, update, approval),
    runner.start(api, check, update, approval),
  ])
  expect(api.run).toHaveBeenCalledTimes(1)
  expect(() => analysisOptions({ type: 'blueprint' }, tech)).toThrow('нет весов')
  expect(() => analysisOptions(ref, [], {})).toThrow('исследование')
  expect(() => analysisOptions(ref, ['neuroMap'], { mode: 'deep' })).toThrow('исследование')
})

let db, ai
const calls = []
const invoke = async (payload) => {
  calls.push(payload)
  const call = (id) => ({
    type: 'function',
    id,
    function: {
      name: 'analyzeNetwork',
      arguments: JSON.stringify({ ref: 0, mode: 'express', skill: 'home' }),
    },
  })
  return {
    choices: [{ message: { role: 'assistant', tool_calls: [call('first'), call('duplicate')] } }],
    usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 },
  }
}
const request = (body) => ai.handle(user, body)
const manual = (item, args = {}) =>
  request({
    action: 'manual',
    refs: [item],
    name: 'analyzeNetwork',
    args: { ref: 0, ...args },
  })
const question = (item) => ({
  action: 'step',
  model: 'test-provider',
  id: randomUUID(),
  step: 0,
  device: 'device-1',
  text: 'Какой нейрон влияет на возврат?',
  thread: 'thread-1',
  budget: 50,
  refs: [item],
})

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('PUBLIC_ORIGIN', '')
  vi.stubEnv('EMERGIA_TEST_DB', 'memory://')
  vi.stubEnv('NEURO_ANALYSIS', 'on')
  vi.stubEnv('VITE_NEURO_ANALYSIS', 'on')
  db = await connect()
  await library(db, {})
  await db.q('create table episodes(uid text,id text,meta jsonb)')
  const reports = await analysis(db)
  ai = await mentor(db, (f) => f(), invoke)
  // The model transport is a local stub, including its enabled test catalog.
  await db.q(
    'update ai_config set data=$1 where id=1',
    JSON.stringify({
      enabled: true,
      allow: [user.id],
      bonus: 100,
      cap: 50,
      daily: 100,
      models: [
        {
          id: 'test-provider',
          name: 'In-memory',
          enabled: true,
          verified: true,
          input: 0.001,
          output: 0.1,
          markup: 1,
        },
      ],
    }),
  )
  const hash = 'a'.repeat(64)
  for (const uid of [user.id, 'other-account']) {
    await db.q('insert into accounts(id,created) values($1,1)', uid)
    await db.q("insert into colonies(uid,name,data) values($1,$1,'{}')", uid)
    await db.q('insert into research values($1,$2)', uid, JSON.stringify(tech))
    await db.q('insert into model_blobs values($1,$2,$3)', uid, hash, JSON.stringify(starter))
    for (const id of uid === user.id ? [own, alternate] : [foreign]) {
      await db.q('insert into species(uid,id,name) values($1,$2,$3)', uid, id, 'Курьер')
      await db.q(
        'insert into species_versions(uid,id,family,num,hash) values($1,$2,$2,1,$3)',
        uid,
        id,
        hash,
      )
      if (id === alternate) continue
      if (id === own) {
        await db.q('insert into publications(uid,node,version) values($1,$2,0)', uid, own)
        for (const clip of [episode, otherEpisode])
          await db.q(
            'insert into episodes values($1,$2,$3)',
            uid,
            clip,
            JSON.stringify({ parent: own, version: 0 }),
          )
      }
      await reports(uid, {
        action: 'save',
        report: {
          node: id,
          hash,
          id: randomUUID(),
          mode: 'express',
          goal: 'home',
          engine: ENGINE,
          created: 1,
          finished: 2,
          only: true,
          full: false,
          skipped: 0,
          valid: 8,
          neurons: starter.spec.hidden.reduce((a, b) => a + b, 0),
          links: stats(starter.spec).links,
          rows: [],
          pairs: [],
          scenarios: [
            {
              id: 'untrusted-label',
              goal: 'home',
              seed: 1,
              ...(id === own ? { episode, start: 0, end: 100 } : {}),
            },
          ],
          effects: [['n0.1', 8, 0, 0.2, 0.4, 17, [0.2, 0.3, 1, 1], [0.1, 0.1, 0, 1], 0]],
        },
      })
    }
  }
}, 30000)

afterAll(async () => {
  await db?.close()
  vi.unstubAllEnvs()
})

test('the tool reads only the selected account and exact version, even with matching weights', async () => {
  const { report } = await manual(ref)
  expect(report.summary.top[0]).toMatchObject({
    layer: 1,
    index: 2,
    example: { tick: 17, source: 'episodes', original: [0.2, 0.3] },
  })
  expect((await manual({ type: 'episode', id: episode })).report.summary).toEqual(report.summary)
  expect((await manual({ type: 'episode', id: otherEpisode })).report.summary).toBeUndefined()
  expect(describeAnalysis(report.summary)).toContain('не проверено')
  expect(JSON.stringify(report)).not.toMatch(/untrusted-label|weights|rows/)
  expect((await manual({ ...ref, id: alternate })).report.summary).toBeUndefined()
  expect((await manual(ref, { mode: 'standard' })).report.summary).toBeUndefined()
  await expect(manual({ ...ref, id: foreign })).rejects.toThrow('недоступен')
  await expect(manual(ref, { full: true })).rejects.toThrow()
  await expect(manual(ref, { mode: 'other' })).rejects.toThrow()
  await db.q('update research set data=$1 where uid=$2', JSON.stringify(['diagnose']), user.id)
  await expect(manual(ref)).rejects.toThrow('исследование')
  await db.q('update research set data=$1 where uid=$2', JSON.stringify(tech), user.id)
  vi.stubEnv('NEURO_ANALYSIS', 'off')
  await expect(manual(ref)).rejects.toThrow('отключён')
  vi.stubEnv('NEURO_ANALYSIS', 'on')
  vi.stubEnv('VITE_NEURO_ANALYSIS', 'off')
  await expect(manual(ref)).rejects.toThrow('отключён')
  vi.stubEnv('VITE_NEURO_ANALYSIS', 'on')
})

test('an empty report list produces one proposal, with no paid loop on reconnect', async () => {
  calls.length = 0
  const msg = question({ ...ref, id: alternate })
  const response = await request(msg)
  expect(response.state).toBe('done')
  expect(response.reports).toHaveLength(1)
  expect(response.reports[0].report).toMatchObject({ mode: 'express', full: false, only: true })
  expect((await request(msg)).duplicate).toBe(true)
  expect(calls).toHaveLength(1)
  expect(calls[0].tools.map((t) => t.function.name)).toContain('analyzeNetwork')
})

test('an existing result permits one explanation without tools or a third paid step', async () => {
  calls.length = 0
  const msg = question(ref)
  const first = await request(msg)
  expect(first.state).toBe('paused')
  const next = await request({ ...msg, step: 1 })
  expect(next.state).toBe('done')
  expect(next.reports).toHaveLength(1)
  expect((await request({ ...msg, step: 2 })).duplicate).toBe(true)
  expect(calls).toHaveLength(2)
  expect(calls[1].tools).toBeUndefined()
  const facts = calls[1].messages.find((m) => m.role === 'tool').content
  expect(JSON.parse(facts).summary.valid).toBe(8)
  expect(facts).not.toMatch(/untrusted-label|weights|rows|saved/)
})

test('exhausting the question budget keeps the free result and does not retry', async () => {
  calls.length = 0
  const msg = { ...question(ref), budget: 1 }
  const response = await request(msg)
  expect(response.state).toBe('limit')
  expect(response.reports[0].report.summary.valid).toBe(8)
  expect((await request({ ...msg, step: 1 })).duplicate).toBe(true)
  expect((await manual(ref)).report.summary.valid).toBe(8)
  expect(calls).toHaveLength(1)
})
