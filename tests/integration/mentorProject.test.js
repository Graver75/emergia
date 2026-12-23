import { expect, test } from 'vitest'
import { byId } from '../../src/beta/tree'
import { starter, validateSpecies } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { livingLesson } from '../../src/engine/living'
import { observe } from '../../src/engine/senses'
import { spawn, world } from '../../src/engine/state'
import {
  combatProject,
  compileProject,
  projectPrompt,
  projectTool,
} from '../../server/mentorProject.mjs'

const tech = ['mentorPlan', 'diagnose']
const project = {
  title: 'Научить юнита обходить стену',
  steps: [
    { kind: 'research', tech: 'walls', title: 'Препятствия', detail: 'Открой редактор стен.' },
    { kind: 'lesson', title: 'Объезд', detail: 'Покажи маршрут вокруг края стены.' },
    { kind: 'check', title: 'Проверка', detail: 'Достигни цели без столкновений три раза.' },
  ],
}
test('planning is research gated in every entry point', () => {
  expect(projectTool.function.name).toBe('buildProject')
  expect(() => projectPrompt(['diagnose'])).toThrow(/Планирование/)
  expect(() => compileProject(project, ['diagnose'])).toThrow(/Планирование/)
  expect(() => combatProject(['diagnose'])).toThrow(/Планирование/)
})
test('only well-formed inert steps can be shown or reused in later prompts', () => {
  expect(compileProject(project, tech)).toEqual(project)
  const prompt = projectPrompt([...tech, 'r1'], starter.spec, project)
  expect(prompt).toContain(project.title)
  expect(prompt).toContain('r1|Круг I|изучено')
  expect(prompt).toContain('gun|Курсовая пушка|420 ◆|turn')
  expect(prompt).toContain('К базе по X')
  const [research, lesson] = project.steps
  expect(compileProject({ ...project, steps: [{ ...lesson, demoOnly: true }] }, tech).steps[0].demoOnly).toBe(true)
  for (const steps of [
    [{ ...research, demoOnly: true }],
    [{ ...lesson, demoOnly: 'нет' }],
    [],
    Array(11).fill(lesson),
    [research, research],
    [{ ...research, tech: 'invented' }],
    [{ ...lesson, tech: 'turn' }],
    [{ ...lesson, kind: 'buy' }],
    [{ ...lesson, run: true }],
    [{ ...lesson, detail: 'Я запущу обучение' }],
    [{ ...lesson, detail: 'x'.repeat(451) }],
    [{ ...lesson, title: ' ' }],
    [null],
  ])
    expect(() => compileProject({ ...project, steps }, tech)).toThrow()
})
test('a hidden discovery does not leak through the catalog, filters, sensor names, or plan', () => {
  const spec = { wires: [108, 110, 122], kit: { filters: ['migo', 'spore', 'tentacle'] } }
  const hidden = /Ми-Го|спор[аыеу]|✺|Биокомпозит|щупальц/i
  expect(projectPrompt(tech, spec, undefined, false)).not.toMatch(hidden)
  expect(JSON.stringify(combatProject(tech, spec, false))).not.toMatch(hidden)
  expect(() => compileProject({ ...project, title: 'Собрать споры' }, tech, spec, false)).toThrow()
  expect(() =>
    compileProject({ ...project, steps: [{ ...project.steps[0], tech: 'bio' }] }, tech, spec, false),
  ).toThrow()
})

test('only the saved checklist supplies completion marks and they are sent separately', () => {
  const previous = { ...project, steps: project.steps.map((s, i) => ({ ...s, done: i !== 1 })) }
  const prompt = projectPrompt(tech, undefined, previous)
  expect(prompt).toContain('[1,3]')
  expect(prompt).toContain(project.steps[0].detail)
  expect(prompt).not.toContain('"done"')
  expect(() => compileProject(previous, tech)).toThrow()
  expect(previous.steps[0].done).toBe(true)
})
test('combat plan skips known research, orders prerequisites and fits a working baseline', () => {
  const plan = combatProject(tech)
  expect(plan.steps).toHaveLength(10)
  const access = [...tech]
  for (const step of plan.steps) {
    if (step.kind !== 'research') continue
    expect(byId.get(step.tech).needs.every((id) => access.includes(id))).toBe(true)
    access.push(step.tech)
  }
  const spec = structuredClone(starter.spec)
  spec.inputs = ['ring', 'field']
  spec.outputs = ['fx', 'fy', 'turn', 'fire']
  spec.wires = [66, 67, 68, 114, 115, 116]
  spec.kit.ring = 200
  spec.kit.filters = ['migo']
  spec.hidden = [4]
  const model = validateSpecies(spec, access)
  expect(model.load).toBeLessThanOrEqual(model.core)
  const w = world(1, 'lesson', 'combat', [create(spec, { seed: 1 })])
  w.worldId = 'frontier'
  const t = spawn(w, 0, livingLesson(w))
  const inputs = observe(w, t, 1, false)
  expect(inputs[66]).toBeCloseTo(169 / 200)
  expect(combatProject(access, spec).steps.map((s) => s.kind)).toEqual([
    'design',
    'design',
    'lesson',
    'lesson',
    'check',
  ])
})
