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
await db.q('insert into research values($1,\'["diagnose"]\')', uid)
let calls = 0
const ai = await mentor(db, serial, async (p) => {
  calls++
  if (calls === 5) throw Error('disconnect')
  if (calls === 6) throw new DOMException('deadline', 'TimeoutError')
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
const timeout = await run({ ...msg, id: 'request-timeout' })
assert.equal(timeout.state, 'uncertain')
assert.equal(timeout.timedOut, true)
assert.equal(timeout.spent, 0)
assert.equal(calls, 6)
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
// The live catalog is open to existing and future bound accounts after research.
const second = { id: 'player-two', login: 'second' }
await db.q('insert into accounts(id,created) values($1,1)', second.id)
await db.q("insert into research values($1,'[]')", second.id)
await ai.admin({ ...c, access: 'research', allow: [] })
const beforeCalls = calls
assert.equal((await ai.handle(second, { action: 'list' })).models.length, 0)
const manual = {
  action: 'manual',
  refs: [{ type: 'tech', id: 'skills' }],
  name: 'researchPath',
  args: { ref: 0 },
}
await assert.rejects(ai.handle(second, manual), /изучи технологию/)
await assert.rejects(ai.handle(second, { ...msg, id: 'blocked-user' }), /изучи/)
const tech = [
  'learning',
  'orient',
  'diagnose',
  'mentorMaps',
  'mentorStarts',
  'mentorWalls',
  'mentorResources',
  'walls',
  'density',
  'geometry',
  'pop2',
]
await db.q('update research set data=$1 where uid=$2', JSON.stringify(tech), second.id)
assert.ok((await ai.handle({ id: second.id }, manual)).report)
assert.equal(calls, beforeCalls)
assert.equal((await ai.handle({ id: second.id }, { action: 'list' })).balance, 0)
await assert.rejects(ai.handle({ id: second.id }, { ...msg, id: 'guest-user' }), /Привяжи/)
const eligible = await ai.handle(second, { action: 'list' })
assert.equal(eligible.models.length, 1)
assert.equal(eligible.balance, 55)
assert.equal((await ai.handle(second, { action: 'list' })).balance, 55)
assert.equal((await list()).balance, 55)
const { starter } = await import('../../src/beta/policy')
const spec = {
  name: 'вид',
  kit: starter.spec.kit,
  wires: [63, 66, 67, 68],
  outputs: ['fx', 'fy'],
  hidden: [4],
  activations: ['tanh'],
}
const refs = [{ type: 'blueprint', id: 'test-blueprint', spec }]
const layout = [
  { kind: 'home', x: 0, y: 0 },
  ...[-160, -80, 0, 80, 160].map((y) => ({ kind: 'spawn', x: -320, y })),
  { kind: 'wall', x: 160, y: 0, size: 5, vertical: true },
  { kind: 'material', x: 320, y: 0, size: 2 },
]
const args = { ref: 0, goal: 'delivery', layout }
const report = (await ai.handle(second, { action: 'manual', refs, name: 'planLesson', args })).report
const seed = {
  ...msg,
  id: 'first-map',
  state: 'done',
  text: 'урок объезда',
  refs,
  reports: [{ name: 'planLesson', args, report }],
  answer: 'Карта',
}
const followup = 'нет, без базы, чисто урок объезда стены и подбора материала'
await db.q('insert into ai_threads values($1,$2,$3,1)', second.id, msg.thread, 'Карта')
await db.q(
  'insert into ai_tasks values($1,$2,$3,1,$4)',
  second.id,
  seed.id,
  msg.thread,
  JSON.stringify(seed),
)
const corrected = await ai.handle(second, { ...msg, id: 'edit-map', refs, text: followup })
assert.equal(corrected.state, 'done')
assert.equal(corrected.spent, 0)
assert.equal(corrected.reports[0].report.goal, 'pickup')
assert.equal(corrected.reports[0].report.layout.length, 7)
const failed = {
  ...seed,
  id: 'old-failure',
  text: followup,
  reports: [],
  messages: [
    {
      tool_calls: [
        {
          function: {
            name: 'planLesson',
            arguments: JSON.stringify({ ...args, goal: 'wall', layout: layout.slice(1) }),
          },
        },
      ],
    },
  ],
}
await db.q(
  'insert into ai_tasks values($1,$2,$3,2,$4)',
  second.id,
  failed.id,
  msg.thread,
  JSON.stringify(failed),
)
const history = await ai.handle(second, { action: 'list', thread: msg.thread })
assert.equal(history.tasks.find((x) => x.id === failed.id).reports[0].report.goal, 'pickup')
assert.equal(history.balance, 55)
assert.equal(calls, beforeCalls)
assert.equal(
  (await db.q("select jsonb_array_length(data->'reports') n from ai_tasks where id=$1", failed.id))[0].n,
  0,
)
const lidarQuery = {
  ...msg,
  id: 'add-lidar-1',
  thread: 'lidar-test',
  text: 'создай мне танчик курьер с лидаром',
  refs,
}
const locked = await ai.handle(second, lidarQuery)
assert.equal(locked.spent, 0)
assert.equal(locked.state, 'done')
assert.equal(locked.researchId, 'lidar')
assert.match(locked.answer, /1650 ◆/)
assert.equal(locked.reports.length, 0)
assert.equal(calls, beforeCalls)
const { describeEquipment, requestsLidar, equipmentHistory } =
  await import('../../server/mentorEquipment.mjs')
assert.equal(requestsLidar('собери курьера без лидара'), false)
assert.equal(requestsLidar('создай карту для проверки лидара'), false)
const withDefaults = {
  ...spec,
  kit: { ...spec.kit, lidar: 256, scans: { ...spec.kit.scans, lidar: 10 } },
}
assert.equal(describeEquipment(withDefaults).kit.lidar, undefined)
assert.equal(describeEquipment(withDefaults).kit.scans.lidar, undefined)
assert.equal(withDefaults.kit.lidar, 256)
const noBeams = { ref: 0, patch: { wires: [55, 63, 66, 67, 68, 95, 96] } }
const obsolete = {
  ...locked,
  reports: [{ name: 'proposeDesign', args: noBeams, report: { patch: noBeams.patch } }],
  answer: 'Лидар уже был установлен',
}
assert.match(equipmentHistory(obsolete, tech).answer, /нет лучей/)
const rays = { ref: 0, patch: { wires: [...noBeams.patch.wires, 97, 98, 99, 100, 101, 102, 103, 104] } }
const tryDesign = (args) =>
  ai.handle(second, { ...lidarQuery, action: 'manual', name: 'proposeDesign', args })
await assert.rejects(tryDesign(rays), /недоступны/)
await db.q('update research set data=$1 where uid=$2', JSON.stringify([...tech, 'lidar']), second.id)
await assert.rejects(tryDesign(noBeams), /Подключи лучи/)
assert.equal((await tryDesign(rays)).report.lidarBeams, 8)
assert.equal(describeEquipment({ ...withDefaults, wires: rays.patch.wires }).kit.lidar, 256)
const pathways = [{ wire: 95, to: [0, -1], gate: 147 }, { wire: 96, to: [0, -1], gate: 147 }]
const configure = (routes) => ai.handle(second, {
  ...lidarQuery, text:'Направь оба входа базы прямо к командам при полном мешке',
  action: 'manual', name: 'proposeDesign', args: { ref: 0, patch: { routes } },
})
const routed = await configure(pathways)
assert.deepEqual(routed.report.patch.routes, pathways)
assert.ok([95,96,147].every(i => routed.report.patch.wires.includes(i)))
assert.equal(routed.report.reset, false)
await assert.rejects(configure([{ wire:95, to:[1] }]), /маршрут/)
await assert.rejects(configure([{ wire:95, to:[0], gate:55 }]), /маршрут/)
// Exercise chat dispatch, schema and the server's real proposal/course builders.
// Only the paid provider is stubbed.
await db.q('update research set data=$1 where uid=$2', JSON.stringify([...tech, 'mentorPlan']), second.id)
const payloads = []
let duringRequest
const agent = await mentor(db, serial, async p => {
  const invalid = await duringRequest?.()
  payloads.push(p)
  const map = p.tools.some(t => t.function.name === 'buildMap')
  const args = map
    ? { goal:'delivery', commands:[], cargo:12, equipment:{ routes:pathways } }
    : { ref:0, patch:{ routes:pathways } }
  return {
    choices:[{message:{role:'assistant',tool_calls:[{id:'one',type:'function',function:{
      name:map?'buildMap':'proposeDesign', arguments: invalid ? '{' : JSON.stringify(args),
    }}]}}],
    usage:{prompt_tokens:120, completion_tokens:10,total_tokens:130},
  }
})
const chat = (id,text) => agent.handle(second, {...msg,refs,id,thread:id,text})
const proposal = await chat('routes-dialog', 'Настрой входы к базе по X и Y напрямую к командам только при полном мешке')
assert.deepEqual(proposal.reports[0]?.report.patch.routes, pathways)
const tool = payloads[0].tools.find(t=>t.function.name==='proposeDesign')
const routeFields = tool.function.parameters.properties.patch.properties.routes.items.properties
assert.ok(routeFields.gate.enum.includes(147) && !routeFields.gate.enum.includes(148))
assert.match(payloads[0].messages[0].content, /patch.routes/)
const lesson = await chat('routes-lesson','Сделай урок возврата с полным мешком. Направь сигналы базы прямо к командам при полном мешке.')
assert.equal(lesson.reports[0]?.name,'planCourse',JSON.stringify(lesson.answer))
assert.deepEqual(lesson.reports[0].report.setup.patch.routes, pathways)
assert.ok(payloads[1].tools[0].function.parameters.properties.equipment.properties.routes)
// Simulate a pause while the provider is producing a real lesson proposal.
// The first response is paid for once. A stop remains final even after a late pause.
await agent.admin({...c, access:'research', cap:50, daily:500})
const status = () => agent.handle(second, {action:'list',thread:'paused-map'})
const before = await status()
assert.equal(before.cap,50)
const request = {...msg,refs,id:'paused-map',thread:'paused-map',budget:50,
  text:'Сделай урок возврата с полным мешком. Направь сигналы базы прямо к командам при полном мешке.'}
await assert.rejects(agent.handle(second,{...request,budget:51}))
duringRequest = async () => {
  await agent.handle(second,{action:'pause',id:request.id})
}
const received = await agent.handle(second,request)
assert.equal(received.stop,'pause')
assert.equal(received.state,'done')
assert.equal(received.reports[0]?.name,'planCourse')
assert.equal(received.budget,50)
assert.equal(received.spent,1)
assert.equal((await agent.handle(second,request)).duplicate,true)
assert.equal((await status()).balance,before.balance-1)
assert.equal((await status()).tasks[0].reports[0].name,'planCourse')
duringRequest = async () => {
  await agent.handle(second,{action:'cancel',id:'cancel-map'})
  await agent.handle(second,{action:'pause',id:'cancel-map'})
}
const stopped = await agent.handle(second,{...request,id:'cancel-map',thread:'cancel-map',budget:10})
assert.equal(stopped.state,'cancelled')
assert.equal(stopped.stop,'cancel')
assert.equal(stopped.reports.length,0)
duringRequest = async () => {
  await agent.handle(second,{action:'pause',id:'repair-map'})
  return true
}
const retry = {...request,id:'repair-map',thread:'repair-map'}
const waiting = await agent.handle(second,retry)
assert.equal(waiting.state,'paused')
assert.equal(waiting.lessonRepairs,1)
assert.equal(waiting.stop,'pause')
duringRequest = undefined
const resumed = await agent.handle(second,{...retry,step:waiting.step})
assert.equal(resumed.state,'done')
assert.equal(resumed.spent,2)
assert.equal(resumed.reports[0].name,'planCourse')
console.log('mentor OK')
process.exit(0)
