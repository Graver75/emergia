import { test, expect } from 'vitest'
import { validateAdaptive, type AdaptiveRule } from '../../src/assistant/adaptive'
import { compileLesson, lessonTool } from '../../src/assistant/mapCommands'
// @ts-expect-error The shared design helpers are plain JS.
import { courseDesign } from '../../src/assistant/science'
import { lessonContext } from '../../src/assistant/lessonRules'
import { starter } from '../../src/beta/policy'
import { create } from '../../src/brain/net'
import { world, spawn, reward } from '../../src/engine/state'
import {
  installAdaptive,
  recordLessonEvent,
  beforeLessonTick,
  afterLessonTick,
  guardProgress,
} from '../../src/engine/adaptive'
import { stepLiving } from '../../src/engine/living'
import { tick } from '../../src/engine/loop'

const ids = [
  'receptor',
  'mentorPlan',
  'mentorMaps',
  'mentorResources',
  'mentorStarts',
  'density',
  'mentorWalls',
  'walls',
  'diagnose',
  'drill',
  'filters',
  'orient',
  'boost',
  'risk',
  'pickup',
  'gun',
  'turn',
  'slot2',
  'core1',
  'core2',
]
type Rule = Pick<AdaptiveRule, 'metric' | 'value'> & Partial<AdaptiveRule>
const rows = (rules: Rule[]) => rules.map((r, i) => ({ title: 'Цель ' + (i + 1), ...r }))
function run(rules: Rule[], turn = 0) {
  const w = world(45, 'course', 'Проба', [create(structuredClone(starter.spec), { seed: 1 })])
  const t = spawn(w, 0, { x: 800, y: 800 })!
  t.vx = t.vy = 0
  w.home = { x: 400, y: 800 }
  installAdaptive(w, { rules: rows(rules), replace: true }, ids, turn)
  const next = (event?: () => void) => {
    w.ticks++
    beforeLessonTick(w)
    event?.()
    afterLessonTick(w)
  }
  return {
    w,
    t,
    a: w.adaptive!,
    next,
    event: (s: string, n = 1, p?: { x: number; y: number }) => recordLessonEvent(w, t, s, n, p),
  }
}

test('chat and editor use the same validated cargo, timer, scenario and reward criteria', () => {
  const adaptive = {
    replace: true,
    rules: rows([
      { metric: 'deliver', value: 8, reward: 7 },
      { metric: 'seconds', op: '<=', value: 30, current: true },
    ]),
  }
  const out = compileLesson(
    {
      commands: ['home -140 0', 'spawn 0 0'],
      goal: 'delivery',
      cargo: 8,
      shows: 3,
      adaptive: validateAdaptive(adaptive, ids),
    },
    ids,
  )
  expect(out).toMatchObject({
    goal: 'delivery',
    cargo: 8,
    shows: 3,
    adaptive: validateAdaptive(adaptive, ids),
  })
  expect(lessonTool(ids, ['fx', 'fy']).function.parameters.properties.goal.enum).toContain('mining')
  expect(() => validateAdaptive(adaptive, ['mentorMaps'])).toThrow()
  for (const bad of [
    { metric: 'teleport' },
    { while: 1 },
    { after: 1 },
    { group: '<b>' },
    { value: NaN },
    { limit: 101 },
    { scope: 'none' },
    { action: 'radio' },
    { script: 'run()' },
  ])
    expect(() => validateAdaptive({ rules: [{ ...adaptive.rules[0], ...bad }] })).toThrow()
})

test('highest priority continues to block the other rule while the bag is full, without paying twice', () => {
  const { a, t, next } = run([
    { metric: 'load', value: 12, group: 'drive', priority: 80, reward: 5 },
    { metric: 'hp', value: 1, group: 'drive', reward: 2 },
  ])
  t.material = 12
  for (let i = 0; i < 60; i++) next()
  expect(t.score).toBe(5)
  expect(a.progress.map((p) => p.count)).toEqual([1, 0])
  t.material = 0
  next()
  expect(t.score).toBe(7)
  expect(a.passed).toBe(true)
})

test('only consecutive time inside the zone at the correct speed counts, leaving cancels the timer', () => {
  const { a, t, next } = run([
    { metric: 'toPoint', op: '<=', value: 30, required: false },
    { metric: 'speed', op: '<', value: 3, hold: 2, while: 1 },
  ])
  for (let i = 0; i < 65; i++) next()
  t.x = 900
  next()
  t.x = 800
  for (let i = 0; i < 119; i++) next()
  expect(a.passed).toBe(false)
  next()
  expect(a.passed).toBe(true)
})

test('no wall contact is a persistent constraint, and either gate is sufficient', () => {
  const rules: Rule[] = [
    { metric: 'wall', op: '==', value: 0 },
    { metric: 'crossX', value: 1, x: 10, zone: 4, either: 'gate' },
    { metric: 'crossX', value: 1, x: 10, y: 100, zone: 4, either: 'gate' },
  ]
  for (const turn of [0, 1, 2, 3])
    for (const safe of [true, false]) {
      const { a, t, next, event } = run(rules, turn)
      next()
      expect(a.passed).toBe(false)
      next(() => {
        if (!safe) event('wall')
        t.x += [20, 0, -20, 0][turn]
        t.y += [0, 20, 0, -20][turn]
      })
      expect(a.passed).toBe(safe)
    }
})

test('a later event ignores previous deliveries, can repeat twice and exhausts its budget', () => {
  const { a, t, next, event } = run([
    { metric: 'cut', value: 1 },
    { metric: 'deliver', value: 1, limit: 2, reward: 1, after: 1 },
  ])
  next(() => event('deliver', 8))
  next(() => event('cut'))
  next()
  expect(a.passed).toBe(false)
  for (let i = 0; i < 6; i++) next(() => event('deliver'))
  expect(a.passed).toBe(true)
  expect(a.progress[1].count).toBe(2)
  expect(t.score).toBe(2)
})

test('a drill from another vein and separate trips cannot fulfil an origin or mixed trip goal', () => {
  const { a, t, next, event } = run([
    { metric: 'minedSporeDelivery', x: 200, y: 0, zone: 20, value: 1 },
    { metric: 'sameTrip', value: 9, current: true },
    { metric: 'tripSpores', value: 3, current: true },
  ])
  t.material = 9
  next(() => {
    event('minedSporeDelivery', 1, { x: 500, y: 800 })
    event('deliver', 9)
  })
  t.material = 0
  t.spores = 3
  next(() => {
    event('minedSporeDelivery', 1, { x: 1000, y: 800 })
    event('deliverSpore', 3)
  })
  expect(a.progress[0].count).toBe(1)
  expect(a.passed).toBe(false)
  t.material = 9
  next(() => {
    event('deliver', 9)
    event('deliverSpore', 3)
  })
  expect(a.passed).toBe(true)
})

test('first trip, maximum and total are independent, and a manual recording earns no credit', () => {
  const { w, a, t, next, event } = run([
    { metric: 'firstTrip', value: 8 },
    { metric: 'trip', value: 12 },
    { metric: 'trips', value: 3 },
    { metric: 'deliver', value: 20 },
  ])
  w.teacher = t.id
  next(() => event('deliver', 12))
  expect(w.adaptive!.passed).toBe(false)
  w.teacher = null
  for (const n of [6, 6, 12]) next(() => event('deliver', n))
  expect(w.adaptive).not.toBe(a)
  expect(w.adaptive!.events).toMatchObject({ firstTrip: 6, trip: 12, trips: 3, deliver: 24 })
  expect(w.adaptive!.passed).toBe(false)
})

test('map transitions fire once and moving markers keep the same velocity after rotation', () => {
  const { w, a, next } = run(
    [
      { metric: 'seconds', value: 0, action: 'marker', x: 100, vx: 60 },
      { metric: 'seconds', value: 1, action: 'removeMarker', after: 1 },
    ],
    1,
  )
  next()
  expect(w.marker).toMatchObject({ active: true, x: 800, y: 900 })
  next()
  expect(w.marker.y).toBe(901)
  for (let i = 0; i < 60; i++) next()
  expect(w.marker.active).toBe(false)
  expect(a.log.length).toBe(2)
})

test('wall, meteor and mineral actions respect occupied positions and research', () => {
  const { w, a, next } = run([
    { metric: 'seconds', value: 0, action: 'close', x: 100 },
    { metric: 'seconds', value: 0, action: 'open', x: 100, after: 1 },
    { metric: 'seconds', value: 0, action: 'ore', x: 200 },
    { metric: 'seconds', value: 0, action: 'meteor', x: 300 },
    { metric: 'seconds', value: 0, action: 'close' },
  ])
  next()
  expect(w.walls).toHaveLength(1)
  expect(w.ores[0].chunks[0]).toMatchObject({ x: 1000, y: 800 })
  expect(w.living!.meteors[0].at).toBe(181)
  expect(a.progress[4].blocked).toBe(true)
  next()
  expect(w.walls).toHaveLength(0)
  expect(a.passed).toBe(false)
  expect(() =>
    validateAdaptive({ rules: rows([{ metric: 'seconds', value: 1, action: 'close' }]) }, [
      'mentorMaps',
      'mentorPlan',
    ]),
  ).toThrow()
})

test('guard limits positive shaping and oscillation until a delivery or real work', () => {
  const { w, t, a, event } = run([{ metric: 'cut', value: 1 }])
  expect(guardProgress(w, t, 'ore', 100, 75)).toBe(25)
  expect(guardProgress(w, t, 'ore', 75, 100)).toBe(-25)
  expect(guardProgress(w, t, 'ore', 100, 75)).toBe(0)
  for (let i = 0; i < 3; i++) reward(w, t, 4, 'pointProgress', undefined, true)
  expect(t.score).toBe(a.config.cap)
  event('cut')
  expect(guardProgress(w, t, 'ore', 100, 75)).toBe(25)
  a.config.guard = false
  reward(w, t, 4, 'pointProgress', undefined, true)
  expect(t.score).toBe(a.config.cap + 4)
})

test('assistance tapers and cannot reward an exam; visible ore requires an actual input', () => {
  const { w, t, a, next } = run([{ metric: 'toOre', op: '<=', value: 50 }])
  a.config.hints = true
  a.config.fade = 1
  w.ores.push({ id: w.obj++, chunks: [{ x: 1000, y: 800 }] })
  next(() => t.x++)
  const gain = t.score
  expect(gain).toBeGreaterThan(0)
  const other = run([{ metric: 'toOre', op: '<=', value: 50 }])
  other.a.config.hints = true
  other.a.config.fade = 1
  other.w.ores.push({ id: other.w.obj++, chunks: [{ x: 600, y: 800 }] })
  other.next(() => other.t.x++)
  expect(other.t.score).toBeCloseTo(gain)
  next(() => t.x++)
  expect(t.score).toBe(gain)
  w.mode = 'frozen'
  next(() => t.x++)
  expect(t.score).toBe(gain)
  w.mode = 'train'
  w.ticks += 60
  next(() => t.x++)
  expect(t.score).toBe(gain)
  t.x = 960
  tick(w)
  expect(a.passed).toBe(false)
  expect(lessonContext(w, 0)).toMatchObject({ adaptive: { fade: 1 }, roster: [{ index: 0 }] })
})

test('research-aware copy prepares modules for different rules and preserves the original', () => {
  const source = structuredClone(starter.spec)
  const plan = (...names: string[]) => [
    { goal: 'delivery', adaptive: { rules: names.map((metric) => ({ metric, value: 1 })) } },
  ]
  const course = plan('cut', 'boost', 'choiceSpore', 'danger')
  const { spec } = courseDesign(source, course, ids)
  expect(spec.outputs).toEqual(expect.arrayContaining(['boost', 'pickup', 'drill']))
  expect(spec.wires).toEqual(expect.arrayContaining([111, 113, 117, 124]))
  expect(spec.kit.filters).toEqual(['any', 'spore'])
  expect(source).toEqual(starter.spec)
  expect(() =>
    courseDesign(
      source,
      course,
      ids.filter((k) => k !== 'boost'),
    ),
  ).toThrow(/Ускоритель/)
  const combat = courseDesign(source, plan('chargingTentacle'), ids)
  expect(combat.spec.kit.filters[0]).toBe('tentacle')
  expect(combat.spec.outputs).toEqual(expect.arrayContaining(['turn', 'fire']))
})

test('meteor impact requires a genuine warning and records a shock even when no HP is lost', () => {
  for (const escape of [true, false]) {
    const { w, t, a, next } = run([
      { metric: 'seconds', value: 0, action: 'meteor', x: 75 },
      { metric: 'evasion', value: 1 },
    ])
    next()
    next()
    expect(a.events.threats).toBe(1)
    if (escape) t.x = 550
    w.ticks = 180
    next(() => stepLiving(w))
    expect(a.passed).toBe(escape)
    expect(a.events.knockback ?? 0).toBe(escape ? 0 : 1)
    expect(t.hp).toBe(100)
    expect(a.events.impacts).toBe(1)
    expect(a.warnings).toEqual({})
  }
})

test('the patrol is simulated and the same health is installed on a practice copy and a frozen test', () => {
  for (const frozen of [false, true]) {
    const { w, t, next } = run([{ metric: 'seconds', value: 0 }])
    if (frozen) w.mode = 'frozen'
    installAdaptive(
      w,
      {
        initialHp: 70,
        rules: rows([{ metric: 'seconds', value: 0, action: 'patrol', x: 400, y: -350 }]),
      },
      ids,
    )
    next()
    next(() => stepLiving(w))
    expect(t.hp).toBe(70)
    expect(w.living!.mobs.some((m) => m.kind === 'scout')).toBe(true)
  }
})

import { planCourse } from '../../src/assistant/course'
import { reviewScene } from '../../src/assistant/courseReview'

test('marker guard follows the next signal and only hits in the marked area pass the exam', () => {
  const plan = planCourse('Создай вид и уроки, юнит следует за меткой и стреляет по врагам у метки',ids)!
  expect(plan.stages).toHaveLength(3)
  const {spec} = courseDesign(starter.spec,plan.stages,ids)
  const net = create(spec,{seed:7})
  for (const turn of [0,1,2,3]) {
    for (const [i,stage] of plan.stages.entries()) {
      const w = reviewScene(net,stage,ids,turn,432)
      const t = w.tanks[0]
      const step = () => { w.ticks++; beforeLessonTick(w); afterLessonTick(w) }
      step()
      const reach = () => { t.x = w.marker.x; t.y = w.marker.y; step() }
      reach()
      expect(w.adaptive!.passed).toBe(false)
      if (!i) {
        expect(Math.hypot(w.marker.x-t.x,w.marker.y-t.y)).toBeGreaterThan(70)
        reach()
      } else {
        expect(w.living!.mobs.some(m=>m.kind==='turret')).toBe(true)
        recordLessonEvent(w,t,'hit',1,{x:800,y:800})
        step()
        expect(w.adaptive!.passed).toBe(false)
        recordLessonEvent(w,t,'hit',1,w.marker)
        step()
      }
      expect(w.adaptive!.passed).toBe(true)
    }
  }
})

test('lesson design merges equipment, scores and events across unrelated stages within research limits', () => {
  const source = structuredClone(starter.spec)
  const tech = [...ids,'r1','heal']
  const stages = [
    {goal:'delivery', scoring:{enemy:2, miss:0.25}},
    {goal:'pickup', adaptive:{rules:[{metric:'boost'}, {metric:'seconds',action:'marker'}]}},
  ]
  const equipment = {wires:[58,59],outputs:['heal'],ring:96}
  const {spec} = courseDesign(source,stages,tech,equipment)
  expect(spec.outputs).toEqual(expect.arrayContaining(['heal','boost','turn','fire']))
  expect(spec.wires).toEqual(expect.arrayContaining([58,59,87,89,90,124]))
  expect(spec.kit.ring).toBe(96)
  expect(source).toEqual(starter.spec)
  for(const blocked of [{ring:121},{wires:[999]},{outputs:['admin']},{weights:[1]}])
    expect(()=>courseDesign(source,stages,tech,blocked)).toThrow()
})
