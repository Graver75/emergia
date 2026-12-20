import { mentor } from '../../server/mentor.mjs'
import { connect } from '../../server/store.mjs'
import { starter } from '../../src/beta/policy'
import { create, deterministic } from '../../src/brain/net'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
if (
  !/^postgresql:\/\/\/emergia_stage7_\d+\?host=\/var\/run\/postgresql$/.test(
    process.env.DATABASE_URL,
  ) ||
  !process.env.ARION_API_KEY ||
  process.env.MENTOR_TEST !== 'yes'
)
  throw Error('Requires disposable PG and explicit test flag')
const db = await connect()
try {
  const ai = await mentor(db, (f) => f()),
    uid = 'synthetic-11',
    user = { id: uid, login: 'test' }
  await db.q('insert into accounts(id,created) values($1,1)', uid)
  await db.q(
    'insert into research values($1,$2)',
    uid,
    JSON.stringify(['diagnose', 'learning', 'skills']),
  )
  const obs = new Float32Array(107)
  obs[55] = obs[63] = obs[67] = obs[96] = 1
  const b = create(starter.spec, { seed: 1 }, starter.weights)
  const clip = {
    tank: 56,
    actors: { 56: { version: 0 } },
    models: [starter],
    start: 0,
    end: 60,
    frames: Array.from({ length: 11 }, (_, i) => ({
      k: i * 6,
      poses: [[56, 0, 0, 0, 12, 100, 2]],
      commands: [[56, [...deterministic(b, obs)], [...obs]]],
    })),
  }
  await db.q(
    'insert into episodes values($1,$2,1,$3,$4)',
    uid,
    'test-episode',
    '{}',
    gzipSync(JSON.stringify(clip)),
  )
  const model = 'gpt-6.3-astra'
  const m = (await ai.admin({ action: 'status' })).config.models.find((x) => x.id === model)
  assert.ok(m)
  await ai.admin({ action: 'probe', model })
  await ai.admin({
    action: 'configure',
    enabled: true,
    allow: [uid],
    models: [{ ...m, enabled: true }],
    cap: 25,
    daily: 60,
    bonus: 50,
  })
  const { name, kit, wires, outputs, hidden, activations } = starter.spec
  const msg = {
    action: 'step',
    step: 0,
    text: 'Проверь через episodeSummary запись 0. Почему Курьер не берёт материал? Предложи через planLesson для копии 1 упражнение с полным мешком. Ответь кратко.',
    refs: [
      { type: 'episode', label: 'Курьер', id: 'test-episode' },
      {
        type: 'local',
        id: 'copy-12345',
        label: name,
        spec: { name, kit, wires, outputs, hidden, activations },
        world: { side: 1600, tanks: 1 },
      },
    ],
    id: 'request-123',
    thread: 'thread-123',
    model,
    budget: 25,
    device: 'first-device',
  }
  let r
  do {
    r = await ai.handle(user, msg)
    console.log(
      r.state,
      r.step,
      r.spent,
      r.reports.map((x) => x.name),
    )
    msg.step = r.step
  } while (r.state === 'paused' && r.step < 5)
  assert.equal(r.state, 'done')
  assert.ok(r.reports.some((x) => x.report.fullFrame?.hp === 100))
  console.log(
    'Full cargo explained',
    /12|полн/i.test(r.answer),
    'Lesson',
    r.reports.some((x) => x.report.loaded),
  )
} finally {
  await db.close()
}
