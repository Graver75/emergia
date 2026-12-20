import { test, expect } from 'vitest'
import { arrange, checkLayout, missingMapTech, mapReply } from '../../src/assistant/lessonMap'
import { world } from '../../src/engine/state'
import { create } from '../../src/brain/net'
import { starter } from '../../src/beta/policy'
import { ancestors } from '../../src/beta/tree'

const ids = [
  ...new Set(['mentorStarts', 'mentorResources', 'mentorSurface'].flatMap((id) => [...ancestors(id)])),
]
const lab = () =>
  world(1, 'lesson', 'test', [create(structuredClone(starter.spec), { seed: 1 }, starter.weights)])
test('research gates apply before requesting a lesson and to every placement', () => {
  expect(missingMapTech('создай учебную карту для тренировки возврата домой', [])).toBe('mentorMaps')
  expect(missingMapTech('создай карту с рудой', ['mentorMaps'])).toBe('mentorResources')
  expect(missingMapTech('создай карту с рудой', ids)).toBeUndefined()
  for (const [kind, id] of [
    ['wall', 'mentorWalls'],
    ['ore', 'mentorResources'],
    ['spawn', 'mentorStarts'],
    ['ice', 'mentorSurface'],
  ] as const) {
    const p = { kind, x: 160, y: 120 }
    for (const missing of [id, 'mentorMaps'])
      expect(() =>
        checkLayout(
          [p],
          ids.filter((k) => k !== missing),
        ),
      ).toThrow()
    expect(checkLayout([p], ids)).toEqual([p])
  }
})
test('same arrangement on preview and approval, no teaching or random resets', () => {
  function build() {
    const w = lab()
    arrange(
      w,
      [
        { kind: 'spawn', x: -200, y: 40 },
        { kind: 'spawn', x: -200, y: -40 },
        { kind: 'wall', x: 160, y: 0, size: 3 },
        { kind: 'material', x: -100, y: 100, size: 2 },
        { kind: 'ore', x: 0, y: -100, size: 4 },
        { kind: 'ice', x: 0, y: -100, size: 2 },
      ],
      ids,
      120,
      true,
    )
    return w
  }
  const w = build()
  expect(w.walls).toEqual(build().walls)
  expect(w.ground).toEqual([{ kind: 'ice', x: 800, y: 700, r: 64 }])
  expect(w.tanks.map((t) => [t.x, t.y, t.material])).toEqual([
    [600, 840, 12],
    [600, 760, 12],
  ])
  expect(w.loot).toHaveLength(2)
  expect(w.walls).toHaveLength(3)
  expect(w.ores[0].chunks).toHaveLength(4)
  expect(w.teacher).toBeNull()
  expect(w.drill).toBeNull()
})
test('invalid layouts fail without silently losing objects', () => {
  expect(() => arrange(lab(), [{ kind: 'wall', x: 0, y: 0 }], ids, 120, true)).toThrow()
  expect(() => arrange(lab(), [{ kind: 'ore', x: 120, y: 0 }], ids, 120, true)).toThrow()
  expect(() => checkLayout([{ kind: 'home', x: NaN, y: 0 }], ids)).toThrow()
  expect(() => checkLayout(Array(9).fill({ kind: 'spawn', x: 0, y: 0 }), ids)).toThrow()
})

test('wall below home is described using the actual map coordinates', () => {
  const text = mapReply('Стена сверху.\n\nПроверь схему.', [
    { kind: 'wall', x: 0, y: 160 },
    { kind: 'ice', x: 0, y: -320 },
  ])
  expect(text).toContain('Стена — снизу')
  expect(text).toContain('Лёд — сверху')
  expect(text).toContain('Проверь схему.')
  expect(text).not.toContain('Стена сверху')
})

import { compileMap, compactMap, wantsMap } from '../../src/assistant/mapCommands'
test('compact model tools build, edit and mirror without mutating the previous map', () => {
  const plan = compileMap(
    { commands: ['pair spawn 240 0', 'corridor 0 0 4 200', 'ring material 0 0 300 5'], loaded: true },
    ids,
  )
  expect(plan.layout.map((p) => p.kind)).toEqual([
    'spawn',
    'spawn',
    'wall',
    'wall',
    ...Array(5).fill('material'),
  ])
  expect(compactMap(plan)).toContain('2 spawn -240 0')
  const next = compileMap(
    { edit: true, commands: ['move 2 -320 0', 'copy 4 0 350', 'del 3'] },
    ids,
    plan,
  )
  expect(next.loaded).toBe(true)
  expect(next.layout[1].x).toBe(-320)
  expect(plan.layout[1].x).toBe(-240)
  expect(next.layout.at(-1)?.y).toBe(350)
  expect(wantsMap('перенеси стену вправо', true)).toBe(true)
  expect(wantsMap('почему танк стоит у стены', true)).toBe(false)
})
test('model commands cannot override research or exceed shape limits', () => {
  for (const bad of [
    'wall 0 0 999',
    'ring material 0 0 100 8000',
    'move 4 1 1',
    'home x y',
    'wall 200 0;run',
    'unknown 2 3',
    'corridor 0 0 3 2',
  ]) {
    expect(() => compileMap({ commands: [bad] }, ids)).toThrow()
  }
  expect(() => compileMap({ commands: ['corridor 0 0 5 200'] }, ['mentorMaps'])).toThrow()
  expect(() => compileMap({ commands: ['spawn 70 70'], edit: true }, ids)).toThrow()
})

import { simplePickupEdit } from '../../src/assistant/mapCommands'

const followup = 'нет, без базы, чисто урок объезда стены и подбора материала'
test('a follow-up can remove the base without moving any objects or charging for a new plan', () => {
  const tech = [...ids, 'pop2']
  const before = compileMap(
    {
      commands: [
        'home 0 0',
        ...[-160, -80, 0, 80, 160].map((y) => 'spawn -320 ' + y),
        'wall 160 0 5 v',
        'material 320 0 2',
      ],
    },
    tech,
  )
  expect(wantsMap(followup, true)).toBe(true)
  expect(wantsMap('почему без базы?', true)).toBe(false)
  const edited = simplePickupEdit(followup, before)!
  expect(edited.layout).toHaveLength(7)
  expect(before.layout).toHaveLength(8)
  expect(simplePickupEdit('убери базу и добавь ещё стену', before)).toBeUndefined()
  expect(compileMap({ edit: true, commands: [] }, tech, before, followup)).toEqual(edited)
  const w = lab()
  arrange(w, edited.layout, tech, edited.distance, edited.loaded, edited.goal)
  expect(w.home).toBeNull()
  expect(w.marker.active).toBe(false)
  expect(w.drill).toBeNull()
  expect(w.tanks.map((t) => t.material)).toEqual([0, 0, 0, 0, 0])
  expect(w.walls).toHaveLength(5)
  expect(w.loot).toHaveLength(2)
  expect(() =>
    arrange(
      lab(),
      edited.layout,
      tech.filter((t) => t !== 'mentorWalls'),
      120,
      false,
      edited.goal,
    ),
  ).toThrow()
  expect(() => arrange(lab(), edited.layout, tech, 120, true, edited.goal)).toThrow()
  expect(() => arrange(lab(), before.layout, tech, 120, false, edited.goal)).toThrow()
  expect(() => arrange(lab(), [{ kind: 'wall', x: 0, y: 0 }], tech, 120, false, 'pickup')).toThrow()
  const moved = compileMap({ edit: true, commands: ['move 6 0 0'] }, tech, edited)
  expect(moved.goal).toBe('pickup')
  expect(() => arrange(lab(), moved.layout, tech, 120, false, moved.goal)).not.toThrow()
})
