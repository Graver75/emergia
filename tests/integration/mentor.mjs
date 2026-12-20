import { mentor } from '../../server/mentor.mjs'
import { connect } from '../../server/store.mjs'
import assert from 'node:assert/strict'
if (process.env.DATABASE_URL) throw Error('isolated only')
process.env.EMERGIA_TEST_DB = 'memory://'
const db = await connect(),
  uid = 'sample-test',
  user = { id: uid, login: 'bound' }
const serial = (() => {
  let p = Promise.resolve()
  return (fn) => {
    const r = p.then(fn)
    p = r.catch(() => {})
    return r
  }
})()
await db.q('insert into accounts(id,created) values($1,1)', uid)
await db.q("insert into research values($1,'[]')", uid)
let calls = 0
const ai = await mentor(db, serial, async (p) => {
  calls++
  if (calls === 5) throw Error('disconnect')
  const message =
    p.messages.at(-1).role === 'tool'
      ? { role: 'assistant', content: 'Зелёный' }
      : {
          role: 'assistant',
          tool_calls: [
            {
              id: 'one',
              type: 'function',
              function: {
                name: calls === 1 ? 'inspectSpecies' : 'researchPath',
                arguments: '{"ref":0}',
              },
            },
          ],
        }
  return {
    choices: [{ message }],
    usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 },
  }
})
const m = {
  id: 'test',
  name: 'test',
  description: '',
  currency: 'unit',
  input: 0.25,
  output: 1.2,
  markup: 1,
  enabled: false,
}
const c = {
  action: 'configure',
  enabled: true,
  allow: [uid],
  cap: 20,
  bonus: 55,
  daily: 100,
  models: [m],
}
await ai.admin(c)
await ai.admin({ action: 'probe', model: m.id })
m.enabled = true
await ai.admin(c)
const run = (b) => ai.handle(user, b)
const list = () => run({ action: 'list', thread: 'thread-123' })
assert.equal((await list()).balance, 55)
const msg = {
  action: 'step',
  step: 0,
  text: 'Привет',
  refs: [{ type: 'tech', id: 'r1' }],
  id: 'request-123',
  thread: 'thread-123',
  model: 'test',
  budget: 10,
  device: 'first-device',
}
await assert.rejects(run({ ...msg, refs: [{ type: 'version', id: 'unknown' }] }))
await assert.rejects(run({ ...msg, budget: 50 }))
const [a] = await Promise.all([run(msg), run({ ...msg, device: 'second-device' })])
assert.equal(a.state, 'paused')
assert.ok(a.reports[0].report.total)
assert.equal(calls, 3)
await assert.rejects(run({ ...msg, step: 1, model: 'fake' }))
await ai.admin({ ...c, models: [{ ...m, markup: 2 }] })
await assert.rejects(run({ ...msg, step: 1 }))
await ai.admin(c)
const next = await run({ ...msg, step: 1 })
assert.equal(next.state, 'done')
assert.equal((await list()).balance, 53)
assert.equal((await run({ ...msg, id: 'request-456' })).state, 'uncertain')
assert.equal((await list()).balance, 53)
const cancelled = await run({ ...msg, id: 'request-789' })
assert.equal(cancelled.state, 'paused')
await run({ action: 'cancel', id: 'request-789' })
assert.equal((await run({ ...msg, id: 'request-789', step: 1 })).state, 'cancelled')
await ai.admin({ action: 'grant', uid, request: 'grant-123', amount: 3 })
await ai.admin({ action: 'grant', uid, request: 'grant-123', amount: 3 })
assert.equal((await list()).balance, 55)
await run({ action: 'delete', id: msg.thread })
assert.equal((await list()).tasks.length, 0)
await assert.rejects(run(msg))
assert.equal((await ai.handle({ id: uid }, { action: 'list' })).models.length, 0)
console.log('mentor OK')
process.exit(0)
