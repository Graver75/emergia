import { mentor } from '../../server/mentor.mjs'
import { connect } from '../../server/store.mjs'
import { starter } from '../../src/beta/policy'
import { arrange } from '../../src/assistant/lessonMap'
import { create } from '../../src/brain/net'
import { world } from '../../src/engine/state'
import { design, returnPatch } from '../../src/assistant/science'
import assert from 'node:assert/strict'
assert.equal(process.env.MENTOR_TEST, 'yes')
assert.match(
  process.env.DATABASE_URL,
  /^postgresql:\/\/\/emergia_stage7_\d+\?host=\/var\/run\/postgresql$/,
)
const db = await connect()
try {
  const ai = await mentor(db, (f) => f()),
    uid = 'synthetic-map-11',
    user = { id: uid, login: 'test' }
  const tech = [
    'diagnose',
    'learning',
    'mentorKit',
    'mentorMaps',
    'mentorStarts',
    'mentorResources',
    'mentorWalls',
    'mentorSurface',
    'density',
    'geometry',
    'walls',
    'procedural',
  ]
  await db.q('insert into accounts(id,created) values($1,1)', uid)
  await db.q('insert into research values($1,$2)', uid, JSON.stringify(tech))
  const model = 'gpt-6.3-astra',
    m = (await ai.admin({ action: 'status' })).config.models.find((x) => x.id === model && x.verified)
  assert.ok(m)
  const used = Number(
    (await db.q('select coalesce(sum(coalesce(spent,reserved)),0) n from ai_spend'))[0].n,
  )
  await ai.admin({
    action: 'configure',
    enabled: true,
    allow: [uid],
    models: [m],
    cap: 20,
    daily: used + 40,
    bonus: 40,
  })
  const spec = {
    name: 'вид',
    kit: starter.spec.kit,
    wires: [63, 66, 67, 68],
    outputs: ['fx', 'fy'],
    hidden: [4],
    activations: ['tanh'],
  }
  const refs = [{ type: 'blueprint', label: 'Снимок схемы · вид', id: 'map-draft-1', spec }]
  const questions = [
    'создай учебную карту для тренировки возврата домой',
    'Собери учебную карту с двумя точками старта для возврата домой с полным мешком. Размести стену, руду, материал и текстуру льда.',
  ]
  for (const [i, text] of questions.entries()) {
    if (process.env.CUSTOM_ONLY === 'yes' && i === 0) continue
    const msg = {
      action: 'step',
      step: 0,
      text,
      refs,
      id: 'map-request-' + i,
      thread: 'map-thread-' + i,
      model,
      budget: 20,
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
    console.log(r.answer?.slice(0, 1000))
    const result = r.reports.find((x) => x.name === 'planLesson')?.report
    console.log(JSON.stringify(result))
    if (i === 0) assert.ok(!result.layout && result.distance === 120)
    if (result?.layout) {
      const bp = design(spec, returnPatch(spec), tech).spec
      const w = world(1, 'lesson', 'test', [
        create({ ...bp, color: [1, 2, 3], population: 1 }, { seed: 1 }),
      ])
      arrange(w, result.layout, tech, result.distance, result.loaded)
      console.log(
        'verified',
        w.tanks.length,
        w.walls.length,
        w.ores.length,
        w.loot.length,
        w.ground.length,
      )
    }
    if (i === 1)
      assert.ok(
        ['wall', 'material', 'ore', 'ice'].every((k) => result.layout.some((p) => p.kind === k)) &&
          result.layout.filter((p) => p.kind === 'spawn').length === 2,
      )
    assert.ok(result?.loaded && result.goal === 'delivery')
  }
} finally {
  await db.close()
}
