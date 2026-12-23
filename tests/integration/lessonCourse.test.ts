import { checkedScoring, lessonRules } from '../../src/assistant/lessonRules'
import { sections } from '../../src/engine/rules'
import { test, expect } from 'vitest'
import { planCourse, wantsProject } from '../../src/assistant/course'
import {
  compileLesson,
  compileStages,
  lessonTool,
  mapPrompt,
  wantsMap,
} from '../../src/assistant/mapCommands'
import { arrange } from '../../src/assistant/lessonMap'
import { world } from '../../src/engine/state'
import { create } from '../../src/brain/net'
import { starter } from '../../src/beta/policy'

const ids = ['mentorMaps', 'drill', 'receptor', 'mentorPlan']
const request =
  'создай карту для обучения поиску, добыче руды, доставки домой материала при полном мешке и следованию за маркером'

test('a project can start implicitly, and revisions need an existing project', () => {
  for (const q of [
    'хочу сделать боевого танчика',
    'Собери разведчика',
    'нужен вид для добычи',
    'помоги прокачать юнита',
    'Составь план развития колонии',
  ]) {
    expect(wantsProject(q), q).toBe(true)
  }
  for (const q of ['Убери броню', 'Лучше с ускорителем', 'Давай без пушки', 'Замени второй этап']) {
    expect(wantsProject(q), q).toBe(false)
    expect(wantsProject(q, true), q).toBe(true)
  }
  for (const q of [
    request,
    'Создай урок для боевого юнита',
    'Что ты умеешь?',
    'Хочу понять, почему юнит стоит',
    'А сколько стоит броня?',
    'Почему нужно создать вид?',
    'Спасибо',
    'Да',
  ]) {
    expect(wantsProject(q, true), q).toBe(false)
  }
})
test('without planning research the final exercise is still playable and staged tools stay hidden', () => {
  const basic = ids.filter((k) => k !== 'mentorPlan')
  expect(planCourse(request, basic)?.stages).toEqual(planCourse(request, ids)?.stages.slice(-1))
  expect(lessonTool(basic).function.parameters.properties).not.toHaveProperty('stages')
  expect(mapPrompt(basic)).not.toContain('stages')
  expect(mapPrompt(ids)).toContain('stages')
})
test('the first message can request a complete mining route or one combined lesson', () => {
  expect(wantsMap(request, false)).toBe(true)
  const course = planCourse(request, ids)!
  expect(course.stages).toMatchObject([
    { goal: 'mining', loaded: false, distance: 60 },
    { goal: 'delivery', loaded: true, distance: 120 },
    { goal: 'mining', loaded: false, returnHome: true, followMarker: true },
  ])
  expect(course.warning).toBe('')
  for (const suffix of ['всё сразу', 'на одной карте', 'не разбивай на этапы']) {
    expect(planCourse(request + ', ' + suffix, ids)?.stages).toEqual(course.stages.slice(-1))
  }
  expect(planCourse('Поиск и добыча руды', ids)).toBeUndefined()
  expect(planCourse(request + ' с тремя стенами', ids)).toBeUndefined()
  expect(planCourse(request + ' на расстоянии 170 единиц', ids)).toBeUndefined()
  expect(planCourse(request, ['mentorMaps'])).toBeUndefined()
  const partial = planCourse(request, ['mentorMaps', 'drill'])!
  expect(partial.warning).toMatch(/Рецептор/)
  expect(partial.stages.at(-1)).not.toHaveProperty('followMarker')
})
test('pickup plus walls and return use only unlocked and playable layouts', () => {
  const text = 'Сделай урок объезда стены, подбора материала и доставки на базу'
  expect(planCourse(text, ids)).toBeUndefined()
  const tech = [...ids, 'mentorWalls', 'walls', 'mentorResources', 'density']
  for (const query of [
    text,
    'Сбор материала и доставка домой',
    'Урок обхода стен и сбора материала без базы',
  ]) {
    const course = planCourse(query, tech)!
    expect(course.stages.length).toBe(query === text ? 4 : 3)
    for (const stage of course.stages) {
      if (!stage.layout) continue
      const w = world(1, 'lesson', 'test', [
        create(structuredClone(starter.spec), { seed: 1 }, starter.weights),
      ])
      arrange(w, stage.layout, tech, stage.distance, stage.loaded, stage.goal)
      expect(w.loot.length).toBeGreaterThan(0)
    }
  }
})
test('a fresh map cannot depend on an unavailable previous layout', () => {
  const props = lessonTool(ids, ['fx', 'fy', 'drill']).function.parameters.properties
  expect(props).not.toHaveProperty('edit')
  expect(props).toHaveProperty('stages.maxItems', 4)
  expect(props).not.toHaveProperty('stages.items.properties.edit')
  const tech = [...ids, 'mentorResources', 'density']
  expect(compileLesson({ edit: true, commands: [], goal: 'mining' }, ids)).toMatchObject({
    goal: 'mining',
  })
  const result = compileLesson({ commands: ['ore 0 0 5 v'], goal: 'mining', edit: true }, tech)
  expect(result).toHaveProperty('layout.length', 1)
  expect(
    lessonTool(tech, ['fx', 'fy', 'drill'], { ...result, goal: 'mining' }).function.parameters
      .properties,
  ).toHaveProperty('edit')
  expect(() => compileLesson({ edit: true, commands: ['move 1 0 0'] }, tech)).toThrow(/координатами/)
})
test('model stages validate research, length, command permissions and route options', () => {
  const first = { goal: 'delivery', commands: [], loaded: true }
  const final = {
    goal: 'mining',
    commands: [],
    returnHome: true,
    followMarker: true,
    title: 'Общий маршрут',
  }
  const batch = { commands: [], stages: [first, final] }
  expect(compileStages(batch, ids)).toMatchObject([
    { goal: 'delivery', loaded: true },
    { goal: 'mining', returnHome: true, followMarker: true, title: 'Общий маршрут' },
  ])
  expect(() => compileStages(batch, ids, 'всё сразу')).toThrow()
  for (const id of ids)
    expect(() =>
      compileStages(
        batch,
        ids.filter((t) => t !== id),
      ),
    ).toThrow()
  for (const stages of [
    [first],
    Array(5).fill(first),
    [first, { ...final, commands: ['ore 0 0'] }],
    [first, { ...final, edit: true }],
    [first, { ...first, followMarker: true }],
  ]) {
    expect(() => compileStages({ stages }, ids)).toThrow()
  }
})

test('the assistant can tune every species rule, with no arbitrary keys or values', () => {
  const rules = Object.fromEntries(lessonRules.map(r => [r.key, r.max]))
  expect(new Set(Object.keys(rules))).toEqual(new Set(Object.values(sections).flat()))
  expect(checkedScoring(rules)).toEqual(rules)
  const scoring = { approachOre: 0.001, awayOre: 0.0007, drillIdle: 0 }
  expect(compileLesson({commands:[], goal:'mining', scoring}, ['mentorMaps','drill'])).toMatchObject({scoring})
  expect(() => checkedScoring(scoring, {outputs:['drill'], wires:[55]})).toThrow(/Руда/)
  for (const bad of [{awayOre: -1}, {awayOre: 1}, {death: Infinity}, {other: 1}, {ore:'5'}, null])
    expect(() => checkedScoring(bad)).toThrow()
})
