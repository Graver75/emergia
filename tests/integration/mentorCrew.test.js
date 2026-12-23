import { test, expect, vi } from 'vitest'
import { mentor } from '../../server/mentor.mjs'
import { prepareCoach } from '../../server/mentorCoach.mjs'
import { connect } from '../../server/store.mjs'
import { starter } from '../../src/beta/policy'
import { lessonFacts } from '../../src/assistant/lessonFacts'
import { checkedCrew, compileLesson, compileStages, lessonTool } from '../../src/assistant/mapCommands'

const tech = ['mentorMaps', 'mentorPlan', 'learning', 'orient', 'r1', 'diagnose', 'filters']
const facts = {
  roster: [
    { index: 0, name: 'Лидер', outputs: ['fx', 'fy'] },
    { index: 4, name: 'Сборщик', outputs: ['fx', 'fy', 'pickup'], weights: [123] },
  ],
  adaptive: { rules: [{ title: 'Доставка', metric: 'deliver', value: 12 }] },
  check: {
    status: 'failed',
    skills: [
      {
        index: 0,
        issue: 'adaptive',
        reason: 'Доставка',
        suggestion: 'Повторить разгрузку',
        trials: [{ passed: true, trace: [1, 2, 3] }, { passed: false }],
      },
    ],
  },
  recentEvents: [{ tick: 120, title: 'Распил', token: 'never-send' }],
  results: { cut: 1, deliver: 3, account: 5 },
  account: 'never-send',
  uid: 'never-send',
}
const { roster } = lessonFacts(facts, 0)
const crew = { members: [4], share: 0.6 }
const stage = { goal: 'delivery', loaded: true, commands: [] }

test('only available companions appear in both schemas and a course keeps one roster', () => {
  const props = lessonTool(tech, [], undefined, roster).function.parameters.properties
  expect(props.crew.properties.members.items.enum).toEqual([4])
  expect(props.stages.items.properties.crew).toEqual(props.crew)
  expect(props.adaptive.properties.rules.items.properties.action.enum).toContain('launch')
  expect(props.adaptive.properties.rules.items.properties.participant.maximum).toBe(1)
  expect(lessonTool(tech).function.parameters.properties).not.toHaveProperty('crew')
  expect(
    lessonTool(['mentorMaps'], [], undefined, roster).function.parameters.properties,
  ).not.toHaveProperty('crew')
  expect(compileStages({ crew, stages: [stage, stage] }, tech, '', roster).map((s) => s.crew)).toEqual([
    crew,
    crew,
  ])
  expect(compileLesson({ ...stage, crew }, tech, undefined, '', roster).crew).toEqual(crew)
  for (const invalid of [
    null,
    { members: [] },
    { members: [0] },
    { members: [4, 4] },
    { members: [4], share: 1.1 },
    { members: [4], weights: [] },
  ]) {
    expect(() => checkedCrew(invalid, tech, roster)).toThrow()
  }
  expect(() =>
    compileLesson(
      {
        ...stage,
        crew,
        adaptive: {
          rules: [
            {
              title: 'Нет такого участника',
              actor: 2,
              metric: 'cut',
              value: 1,
            },
          ],
        },
      },
      tech,
      undefined,
      '',
      roster,
    ),
  ).toThrow('участника')
})

test('the coach receives bounded facts, events and totals without private data or replay traces', () => {
  const coach = prepareCoach(
    { ...facts, env: 'example-room', index: 0, wires: [12], outputs: ['fx'], values: {} },
    'Разбери',
    tech,
  )
  const data = JSON.parse(coach.messages.at(-1).content.split('\n').at(-1))
  expect(data.check.skills[0]).toMatchObject({ status: 'failed', wins: 1, count: 2, reason: 'Доставка' })
  expect(data.results).toEqual({ cut: 1, deliver: 3 })
  expect(data.recentEvents[0]).toEqual({ tick: 120, title: 'Распил' })
  expect(JSON.stringify(data)).not.toMatch(/never-send|weights|trace|account|example-room/)
  const full = lessonFacts({
    ...facts,
    adaptive: {
      rules: Array.from({ length: 24 }, () => ({
        title: 'Ц'.repeat(70),
        metric: 'seconds',
        value: 1,
        group: 'я'.repeat(24),
      })),
    },
  })
  expect(JSON.stringify(full).length).toBeLessThan(16000)
  expect(lessonFacts(full).adaptive).toEqual(full.adaptive)
})

test('chat asks for a real companion, validates the answer and returns a paused course proposal', async () => {
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('PUBLIC_ORIGIN', '')
  vi.stubEnv('EMERGIA_TEST_DB', 'memory://')
  let db
  try {
    db = await connect()
    const user = { id: 'test-companions', login: 'test' }
    await db.q('insert into accounts(id,created) values($1,1)', user.id)
    await db.q('insert into research values($1,$2)', user.id, JSON.stringify(tech))
    const maps = []
    const ai = await mentor(
      db,
      (fn) => fn(),
      async (payload) => {
        const build = payload.tools?.[0]?.function.name === 'buildMap'
        if (build) maps.push(payload)
        const args = build
          ? {
              ...stage,
              crew,
              adaptive: {
                replace: true,
                rules: [{ title: 'Общая разгрузка', metric: 'deliver', value: 12, scope: 'team' }],
              },
            }
          : { ref: 0 }
        const message =
          payload.messages.at(-1).role === 'tool'
            ? { role: 'assistant', content: 'Зелёный' }
            : {
                role: 'assistant',
                tool_calls: [
                  {
                    type: 'function',
                    id: 'map',
                    function: {
                      name: build ? 'buildMap' : 'inspectSpecies',
                      arguments: JSON.stringify(args),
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
      id: 'mock',
      name: 'Mock',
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
    const send = (id, lessonFacts, budget = 10, extra = '') =>
      ai.handle(user, {
        action: 'step',
        step: 0,
        text: 'Создай совместный урок доставки для роя' + extra,
        lesson: true,
        thread: id,
        id,
        device: 'local-test',
        model: model.id,
        budget,
        lessonFacts,
        refs: [
          {
            type: 'blueprint',
            id: 'test-blueprint',
            spec: {
              name: 'Ведущий',
              kit: starter.spec.kit,
              wires: [60, 66, 67, 68],
              outputs: ['fx', 'fy'],
              hidden: [4],
              activations: ['tanh'],
            },
          },
        ],
      })
    const missing = await send('missing-roster')
    expect(missing.answer).toContain('ещё одну версию')
    expect(missing.spent).toBe(0)
    const response = await send('present-roster', { ...facts, roster })
    expect(maps).toHaveLength(1)
    expect(maps[0].tools[0].function.parameters.properties.crew.properties.members.items.enum).toEqual([
      4,
    ])
    expect(JSON.stringify(maps)).not.toMatch(/never-send|weights|trace|account|test-companions/)
    const saved = (
      await db.q('select data from ai_tasks where uid=$1 and id=$2', user.id, response.id)
    )[0].data
    expect(response.state, saved.messages.at(-1).content).toBe('done')
    expect(response.reports[0]?.report.stages[0].crew).toEqual(crew)
    expect(response.answer).toContain('Сборщик')
    expect(response.answer).toContain('60%')
    expect(maps[0].messages[0].content).toContain('"radius":' + starter.spec.kit.ring)
    expect(maps[0].messages[0].content).toContain('При потере сигнала')
    const long = ' Учитывай дальность круга.'.repeat(115) + ' Проверяй смену целей.'
    const detailed = await send('long-roster', { ...facts, roster }, 20, long)
    expect(maps[1].messages.at(-1).content.endsWith(long)).toBe(true)
    expect(maps[1].max_tokens).toBeGreaterThan(1800)
    expect(detailed.spent).toBe(response.spent)
    await expect(send('tiny-roster', { ...facts, roster }, 1)).rejects.toThrow('Кредиты не списаны')
    expect(maps).toHaveLength(2)
  } finally {
    await db?.close?.()
    vi.unstubAllEnvs()
  }
}, 25000)
