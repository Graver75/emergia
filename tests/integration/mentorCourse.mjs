import { mentor } from '../../server/mentor.mjs'
import { connect } from '../../server/store.mjs'
import { starter } from '../../src/beta/policy'
import assert from 'node:assert/strict'

// Bundle with esbuild as for mentor.mjs. No production data or external model.
if (process.env.DATABASE_URL) throw Error('isolated only')
process.env.EMERGIA_TEST_DB = 'memory://'
const db = await connect()
const user = { id: 'planner-test', login: 'bound' }
const base = ['learning', 'orient', 'diagnose', 'mentorMaps', 'drill', 'filters', 'r1']
await db.q('insert into accounts(id,created) values($1,1)', user.id)
await db.q('insert into research values($1,$2)', user.id, JSON.stringify(base))
const research = (extras) =>
  db.q('update research set data=$1 where uid=$2', JSON.stringify([...base, ...extras]), user.id)
const calls = []
const adjustment = 'Убери броню, сделай акцент на уклонении'
const revision = {
  title: 'Манёвренный боевой юнит',
  steps: [
    { kind: 'research', tech: 'turn', title: 'Маневрирование', detail: 'Изучи поворот корпуса.' },
    { kind: 'design', title: 'Тяга и поворот', detail: 'Подключи команды движения и поворота.' },
    { kind: 'lesson', title: 'Уклонение', detail: 'Покажи уход от снаряда влево и вправо.' },
    { kind: 'check', title: 'Проверка', detail: 'Избеги попадания в трёх из пяти попыток.' },
  ],
}
const ai = await mentor(
  db,
  (fn) => fn(),
  async (payload) => {
    calls.push(payload)
    const coach = payload.tools?.[0]?.function.name === 'reviewLesson'
    const project = payload.tools?.[0]?.function.name === 'buildProject'
    if (coach || project) await ai.handle(user, {action:'pause',id:coach?'check_bag_002':'combat-revise'})
    const message =
      payload.messages.at(-1).role === 'tool'
        ? { role: 'assistant', content: 'Зелёный' }
        : {
            role: 'assistant',
            tool_calls: [
              {
                type: 'function',
                id: 'test',
                function: {
                  name: coach ? 'reviewLesson' : project ? 'buildProject' : 'inspectSpecies',
                  arguments: JSON.stringify(coach ? {answer:'Два касания',verdict:'passed',scoring:{fullPickup:0,drillFull:0},turns:[2,0,3]} : project ? revision : { ref: 0 }),
                },
              },
            ],
          }
    return {
      choices: [{ message }],
      usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 },
    }
  },
)
const model = {
  id: 'test',
  name: 'test',
  description: '',
  currency: 'unit',
  input: 0.25,
  output: 1.2,
  markup: 1,
  enabled: false,
}
const config = {
  action: 'configure',
  enabled: true,
  allow: [user.id],
  cap: 20,
  bonus: 55,
  daily: 100,
  models: [model],
}
await ai.admin(config)
await ai.admin({ action: 'probe', model: model.id })
model.enabled = true
await ai.admin(config)
calls.length = 0
const run = (b) => ai.handle(user, b)
const list = (thread) => run({ action: 'list', thread })
const send = (thread, id, text, refs = []) =>
  run({
    action: 'step',
    step: 0,
    text,
    refs,
    id,
    thread,
    model: model.id,
    budget: 10,
    device: 'local-test',
  })
const question =
  'создай карту для обучения поиску, добыче руды, доставки домой материала при полном мешке и следованию за маркером'
const miner = (saw) => [
  {
    type: 'blueprint',
    id: 'miner-test',
    spec: {
      name: 'miner_seeker_light',
      kit: starter.spec.kit,
      wires: [60, 66, 67, 68],
      outputs: saw ? ['fx', 'fy', 'drill'] : ['fx', 'fy'],
      hidden: [4],
      activations: ['tanh'],
    },
  },
]
assert.equal((await list('initial-test')).balance, 55)
for (const plan of [true, false]) {
  for (const receptor of [true, false]) {
    const extras = [...(plan ? ['mentorPlan'] : []), ...(receptor ? ['receptor'] : [])]
    await research(extras)
    for (const saw of [true, false]) {
      const key = 'mining-' + [plan, receptor, saw].map(Number).join('')
      const refs = miner(saw)
      const task = await send(key, key + '-query', question, refs)
      assert.equal(task.state, 'done', key)
      assert.equal(task.spent, 0, key)
      assert.equal(calls.length, 0, key)
      assert.deepEqual(refs, miner(saw), 'the original blueprint must remain intact')
      const history = await list(key)
      assert.equal(history.balance, 55)
      assert.deepEqual(history.tasks[0].reports, task.reports)
      if (!plan && !saw) {
        assert.match(task.answer, /Пила/)
        assert.equal(task.reports.length, 0)
        continue
      }
      const result = task.reports[0]
      assert.equal(result?.name, plan ? 'planCourse' : 'planLesson', key + ' ' + task.answer)
      const { report } = result
      if (plan) {
        assert.deepEqual(
          report.stages.map((s) => s.goal),
          ['mining', 'delivery', 'mining'],
        )
        assert.equal(report.stages[0].loaded, false)
        assert.equal(report.stages[1].loaded, true)
        assert.equal(report.stages[1].distance, 120)
        if (!saw) assert.ok(report.setup.patch.outputs.includes('drill'))
      }
      const final = plan ? report.stages.at(-1) : report
      assert.equal(final.goal, 'mining')
      assert.equal(final.loaded, false)
      assert.equal(final.returnHome, true)
      assert.equal(!!final.followMarker, receptor)
      if (!receptor) assert.match(report.warning, /Рецептор/)
    }
  }
}

await research(['mentorPlan'])
const thread = 'combat-project'
const id = 'combat-goal'
const original = await send(thread, id, 'хочу сделать боевого танчика')
assert.equal(original.state, 'done')
assert.equal(original.spent, 0)
assert.equal(original.reports[0]?.name, 'project', original.answer)
const project = original.reports[0].report
const index = project.steps.findIndex((s) => s.kind === 'design')
const locked = project.steps.findIndex((s) => s.kind === 'research')
assert.ok(index >= 0 && locked >= 0 && project.steps.some((s) => s.kind === 'check'))
const mark = { action: 'projectStep', id, thread, index, done: true }
await assert.rejects(run({ ...mark, index: locked }))
await assert.rejects(run({ ...mark, thread: 'invalid-thread' }))
await assert.rejects(run({ ...mark, done: 'yes' }))
assert.deepEqual(await run(mark), { ok: true })
const saved = await list(thread)
assert.equal(saved.tasks[0].reports[0].report.steps[index].done, true)
assert.equal(saved.balance, 55)
assert.equal(calls.length, 0)
await db.q(
  'insert into colonies values($1,$2,$3)',
  user.id,
  'sample-test',
  JSON.stringify({ bank: 123.75, spores: 4 }),
)
await db.q(
  'insert into proofs values($1,$2)',
  user.id,
  JSON.stringify([
    { scenario: 1, passed: ['trips'] },
    { scenario: 2, passed: ['sparse'] },
  ]),
)
assert.deepEqual((await list(thread)).resources, { bank: 123.75, spores: 4, passed: ['trips'] })
const updated = await send(thread, 'combat-revise', adjustment, miner(true))
assert.equal(updated.state, 'done')
assert.equal(updated.stop, 'pause')
assert.equal(calls.length, 1)
assert.equal(calls[0].tools[0].function.name, 'buildProject')
assert.ok(calls[0].messages.at(-1).content.startsWith(adjustment))
assert.match(calls[0].messages.at(-1).content, /возможностиАссистента/)
assert.match(calls[0].messages.at(-1).content, /доступныеОбъекты/)
assert.ok(calls[0].messages.some((x) => x.content === original.text))
const prompt = calls[0].messages[0].content
for (const term of [
  'нагрузка',
  'запасМатериала":123.75',
  'запасСпор":4',
  'готовыеУроки',
  'mining',
  'лимитыРоя',
])
  assert.ok(prompt.includes(term), term)
assert.ok(!JSON.stringify(calls[0]).includes('planner-test'))
assert.ok(!JSON.stringify(calls[0]).includes('weights'))
assert.ok(calls[0].messages[0].content.includes(project.title))
assert.ok(calls[0].messages[0].content.includes(JSON.stringify([index + 1])))
assert.equal(updated.reports[0]?.name, 'project', updated.answer)
assert.deepEqual(updated.reports[0].report, revision)
const after = await list(thread)
assert.equal(after.tasks.length, 2)
assert.equal(after.tasks.find((row) => row.id === id).reports[0].report.steps[index].done, true)
assert.equal(after.balance, 55 - updated.spent)
await run({ ...mark, done: false })
assert.equal(
  (await list(thread)).tasks.find((row) => row.id === id).reports[0].report.steps[index].done,
  false,
)
await research([])
await assert.rejects(run(mark))
assert.ok((await list(thread)).tasks.every((t) => !t.reports.some((r) => r.name === 'project')))
assert.equal(calls.length, 1)
console.log(
  'OK: 8 miner requests without model calls, combat project, saved step, revision and research gates',
)
await research(['mentorPlan'])
const coach = {index:0,env:'practice-2',course:{id:'miner',count:2,index:1},check:{status:'failed'},outputs:['drill'],wires:[60],values:{fullPickup:0.5,drillFull:0.5},stats:{fullPickup:{count:2,sum:-1}}}
const analyzed = await run({action:'step',step:0,text:'Почему штраф за полный мешок?',refs:[],id:'check_bag_002',thread,model:model.id,budget:10,device:'local-test',coach})
assert.equal(analyzed.state,'done')
assert.equal(analyzed.stop,'pause')
assert.equal(analyzed.answer,'Два касания')
assert.equal(analyzed.reports[0].report.verdict,'retry')
assert.deepEqual(analyzed.reports[0].report.scoring,{fullPickup:0,drillFull:0})
assert.deepEqual(analyzed.reports[0].report.turns,[2,0,3])
assert.ok(calls.at(-1).messages.at(-1).content.includes('"count":2'))
assert.ok(!analyzed.coachMode)
console.log('OK: current rules, score delta, controlled correction and exam proposal')
await db.close?.()
