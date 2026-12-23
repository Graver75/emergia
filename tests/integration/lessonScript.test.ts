import { test, expect } from 'vitest'
import { wantsProject, oneLesson } from '../../src/assistant/course'
import { compileLesson, lessonTool, wantsMap } from '../../src/assistant/mapCommands'
import { lessonChecks } from '../../src/assistant/checks'
import { arrange, checkRoute, initialCargo } from '../../src/assistant/lessonMap'
import { create } from '../../src/brain/net'
import { world } from '../../src/engine/state'
import { starter } from '../../src/beta/policy'
import { visible } from '../../src/engine/walls'

const ids = [
  'receptor',
  'mentorMaps',
  'mentorPlan',
  'drill',
  'mentorResources',
  'density',
  'mentorStarts',
  'mentorWalls',
  'walls',
]
const mining =
  'Создай одну учебную карту для шахтёра. База слева, старт с 8 из 12 материалов в мешке в центре, жила из пяти кусков в 140 единицах справа. Поставь метку на жилу. Юнит должен добыть недостающие 4 и отвезти на базу полный мешок.'
const gap =
  'Создай одну карту для объезда стены и доставки груза. Старт слева, мешок полный. База справа. Между ними вертикальная стена с одним проходом внизу, юнит должен проехать через него.'
const mine = {
  commands: ['home -140 0', 'spawn 0 0', 'ore 140 0 5 v'],
  goal: 'mining' as const,
  cargo: 8,
  followMarker: true,
  returnHome: true,
  checks: ['marker', 'cut 4', 'collect 4', 'deliver 12'],
}
function scene(plan: ReturnType<typeof compileLesson>, detour = false) {
  const spec = structuredClone(starter.spec)
  spec.outputs.push('drill')
  const w = world(1, 'lesson', 'test', [create(spec, { seed: 1 })])
  if (plan.goal === 'ore') throw Error('unsupported')
  const cargo = initialCargo(plan.goal, plan.loaded, plan.cargo)
  const checks = lessonChecks(plan, ids, cargo)
  arrange(
    w,
    'layout' in plan ? plan.layout : undefined,
    ids,
    plan.distance,
    plan.loaded,
    plan.goal,
    plan,
  )
  checkRoute(w, checks, detour)
  return w
}
test('a specific map wins over planning even with a unit in the brief', () => {
  for (const s of [mining, gap, 'Создай одну учебную карту для разведчика на пути к метке']) {
    expect(wantsMap(s, false)).toBe(true)
    expect(wantsProject(s, true)).toBe(false)
    expect(oneLesson(s)).toBe(true)
  }
  expect(wantsProject('Хочу сделать разведчика. Составь план с испытаниями на новых картах')).toBe(true)
})
test('actual mining request preserves cargo and follows a moved five-part vein', () => {
  const plan = compileLesson(mine, ids, undefined, mining)
  expect(plan.checks).toEqual(['marker', 'cut 1', 'collect 4', 'deliver 12'])
  const before = scene(plan)
  expect(before.marker).toMatchObject({ x: 940, y: 800, active: true })
  if (!('layout' in plan)) throw Error('missing layout')
  const moved = compileLesson({ commands: ['move 3 140 60'], edit: true }, ids, plan)
  const after = scene(moved)
  expect(after.marker).toMatchObject({ x: 940, y: 860, active: true })
  expect(after.tanks[0]).toMatchObject({ x: 800, y: 800, material: 8 })
  expect(after.home).toEqual(before.home)
  expect(moved.checks).toEqual(plan.checks)
  expect(after.ores.flatMap((o) => o.chunks)).toHaveLength(5)
  expect(compileLesson(mine, ids, undefined, 'Распили 4 фрагмента и собери 4 единицы.').checks).toEqual(
    mine.checks,
  )
})
test('a real wall blocks the direct path while the gate is open below it', () => {
  const plan = {
    goal: 'delivery' as const,
    cargo: 12,
    commands: ['spawn -200 0', 'home 200 0', 'gate 0 128 10 128 v'],
    checks: ['via 0 128 36', 'deliver 12'],
  }
  const w = scene(compileLesson(plan, ids), true)
  expect(visible(w, w.tanks[0], w.home!)).toBe(false)
  expect(visible(w, { x: 600, y: 928 }, { x: 1000, y: 928 })).toBe(true)
  const broken = {
    ...plan,
    commands: ['spawn -200 0', 'home 200 0', 'wall 0 -288 12 v', 'wall 0 224 4 v'],
  }
  expect(() => scene(compileLesson(broken, ids), true)).toThrow(/Стена/)
})
test('sequences reject unavailable events, unsafe coordinates, and impossible goals', () => {
  for (const checks of [
    ['cut 0'],
    ['cut 6'],
    ['collect 5'],
    ['deliver 8'],
    ['via 721 0 40'],
    ['via 0 0 121'],
    ['home()'],
    ['beacon 180 0'],
    Array(9).fill('marker'),
  ]) {
    expect(() =>
      lessonChecks({ ...mine, layout: [{ kind: 'ore', x: 0, y: 0, size: 5 }], checks }, ids, 8),
    ).toThrow()
  }
  const locked = ids.filter((k) => k !== 'mentorPlan')
  expect(lessonTool(locked).function.parameters.properties).not.toHaveProperty('checks')
  expect(() => lessonChecks(mine, locked, 8)).toThrow(/Планирование/)
  const route = {
    goal: 'delivery',
    layout: [{ kind: 'spawn' as const, x: 0, y: 0 }],
    checks: ['beacon 180 0', 'home'],
  }
  expect(lessonChecks(route, ids, 0)).toEqual(route.checks)
  expect(() =>
    lessonChecks(
      route,
      ids.filter((k) => k !== 'receptor'),
      0,
    ),
  ).toThrow()
})
