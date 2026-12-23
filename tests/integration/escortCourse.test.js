import { test, expect } from 'vitest'
import { starter, validateSpecies } from '../../src/beta/policy'
import { planCourse, wantsProject } from '../../src/assistant/course'
import { compileLesson, lessonTool, mapPrompt, wantsMap } from '../../src/assistant/mapCommands'
import {
  escortDefaults,
  escortRequired,
  escortStage,
  escortSteps,
  validateEscortPlan,
} from '../../src/assistant/escort'
import { courseDesign } from '../../src/assistant/science.js'
import { lessonChecks } from '../../src/assistant/checks'
import { arrange } from '../../src/assistant/lessonMap'
import { create } from '../../src/brain/net'
import { world } from '../../src/engine/state'

const ids = [...escortRequired(escortDefaults), 'filters', 'r1', 'core1']
const message =
  'Хочу научить майнера быть рядом с оператором, собирать рядом руду с ним, а если он указал куда-то метку — поехать туда и добывать руду'
test('a miner request builds four stages with separate operator and marker objectives on a copy', () => {
  expect(wantsMap(message, false)).toBe(true)
  expect(wantsProject(message, true)).toBe(false)
  const { stages } = planCourse(message, ids)
  expect(stages.map((s) => s.escort?.mode)).toEqual(['follow', 'local', 'signal', 'switch'])
  expect(stages.map((s) => s.escort?.axis)).toEqual([0, 1, 2, 3])
  const source = structuredClone(starter.spec)
  source.kit.filters = ['material']
  const result = courseDesign(source, stages, ids)
  validateSpecies(result.spec, ids)
  expect(result.reset).toBe(false)
  expect(source.kit.filters).toEqual(['material'])
  expect(source.outputs).not.toContain('drill')
  expect(result.spec.kit.filters).toEqual(['any'])
  expect(result.spec.wires).toEqual(
    expect.arrayContaining([60, 63, 113, 87, 88, 89, 90, 125, 126, 127, 128, 129, 130]),
  )
  for (const stage of stages) {
    const w = world(17, 'demo', 'demo', [
      create({ ...result.spec, population: 1, seeded: 1 }, { seed: 1 }),
    ])
    arrange(w, stage.layout, ids, stage.distance, stage.loaded, 'mining', stage)
    expect(w.tanks).toHaveLength(1)
    expect(w.marker.active).toBe(false)
    expect(lessonChecks(stage, ids, 0)).toEqual(escortSteps(stage.escort))
  }
  expect(wantsMap('Почему мой майнер не едет за оператором?', false)).toBe(false)
  expect(planCourse('Почему он не добывает руду у оператора?', ids)).toBeUndefined()
})
test('one combined map can additionally require a full load before regrouping', () => {
  const course = planCourse(
    'Создай один урок. ' + message + ' и с полным мешком возвращаться на базу',
    ids,
  )
  expect(course.stages).toHaveLength(1)
  expect(course.stages[0].checks).toEqual([
    'escort',
    'localCut',
    'localCollect',
    'marker',
    'remoteCut',
    'remoteCollect',
    'deliver 12',
    'regroup',
  ])
  expect(course.stages[0].layout?.filter((p) => p.kind === 'home')).toHaveLength(1)
})
test('stages use the same permission checks on server and in the worker', () => {
  const stage = escortStage(escortDefaults)
  for (const x of escortRequired(escortDefaults)) {
    const limited = ids.filter((id) => id !== x)
    expect(planCourse(message, limited)).toBeUndefined()
    expect(() => lessonChecks(stage, limited, 0)).toThrow()
    const tool = lessonTool(limited).function.parameters.properties
    if (x === 'receptor') expect(tool.escort.properties.mode.enum).toEqual(['follow', 'local'])
    else expect(tool).not.toHaveProperty('escort')
  }
  const changed = structuredClone(stage)
  changed.layout[0].x += 5
  expect(() => validateEscortPlan(changed, ids, 0)).toThrow()
  expect(() => lessonChecks({ ...stage, checks: ['escort'] }, ids, 0)).toThrow()
  expect(() => lessonChecks(stage, ids, 1)).toThrow()
})
test('the Assistant tool supports timed custom exercises, rejects invalid conditions and unrelated commands', () => {
  const timed = {
    commands: [],
    goal: 'mining',
    escort: { mode: 'switch', hold: 4, speed: 70, delay: 5 },
  }
  expect(mapPrompt(ids)).toContain('escort')
  expect(compileLesson(timed, ids)).toMatchObject({ escort: { hold: 4, speed: 70, delay: 5 } })
  expect(() => compileLesson({ ...timed, commands: ['spawn 0 0'] }, ids)).toThrow()
  expect(() => compileLesson({ commands: [], goal: 'mining' }, ids, undefined, message)).toThrow()
  for (const invalid of [
    { mode: 'bad' },
    { hold: 0 },
    { speed: 121 },
    { delay: -1 },
    { axis: 4 },
    { max: 9000 },
    { min: 0 },
    { hack: true },
  ]) {
    expect(() => compileLesson({ ...timed, escort: { ...timed.escort, ...invalid } }, ids)).toThrow()
  }
})
