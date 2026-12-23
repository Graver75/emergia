import { expect, test } from 'vitest'
import { planCourse } from '../../src/assistant/course'
import { courseDesign, inspectDecision } from '../../src/assistant/science'
import { deploy, join, newArena, publish, step } from '../../src/beta/arena'
import { control } from '../../src/beta/operator'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { exportModel } from '../../src/storage/codec'

test('Assistant blueprint survives publication, live inference for two pilots and replay diagnostics', () => {
  const tech = [
    'operator',
    'marker',
    'receptor',
    'filters',
    'drill',
    'r1',
    'core1',
    'mentorPlan',
    'mentorMaps',
  ]
  const { stages } = planCourse('Создай урок добычи руды рядом с оператором и у метки', tech)
  const { spec, reset } = courseDesign(starter.spec, stages, tech)
  expect(reset).toBe(false)
  expect(spec.inputs).toEqual(expect.arrayContaining(['operator', 'marker', 'ring']))
  expect(spec.wires).toEqual(
    expect.arrayContaining([60, 63, 87, 89, 90, 113, 125, 126, 127, 128, 129, 130]),
  )
  const model = JSON.parse(exportModel(create(spec, { seed: 3 })))
  const arena = newArena(71831, 'cradle')
  const owners = [join(arena, 'A', 'A'), join(arena, 'B', 'B')]
  owners.forEach((p) => {
    p.tech = tech
    publish(p, model)
    deploy(arena, p, p.models.length - 1, 1)
    control(arena, p, p.key, { op: 'operator', action: 'launch', x: 0, y: 0 })
  })
  for (let i = 0; i < 180; i++) step(arena)
  owners.forEach((p, index) => {
    const { x, y } = arena.map.bases[index]
    control(arena, p, p.key, { op: 'marker', x: x + 120, y })
    control(arena, p, p.key, { op: 'operator', action: 'move', x: index ? -1 : 1, y: 0 })
  })
  for (let i = 0; i < 18; i++) step(arena)
  owners.forEach((p, index) => {
    const t = arena.w.tanks.find((t) => t.species === p.slots[0].id)
    const obs = t.decisionInput
    expect(obs.length).toBe(131)
    expect([obs[87], obs[125]]).toEqual([1, 1])
    expect(Math.sign(obs[129])).toBe(index ? -1 : 1)
    const check = inspectDecision(t.l.b, obs, undefined, t.action)
    expect(check.reason).toBeUndefined()
    expect(check.error).toBeLessThan(1e-5)
  })
})
