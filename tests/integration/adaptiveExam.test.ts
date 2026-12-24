import { expect, test } from 'vitest'
import { defaultAdaptive, validateAdaptive } from '../../src/assistant/adaptive'
import {
  examine,
  newReview,
  passedLesson,
  reviewScene,
  type Exercise,
} from '../../src/assistant/courseReview'
import { examGeometry, NoExamStart, varyExamStart } from '../../src/assistant/examLayout'
import { examSettings, examVerdict, overallVerdict } from '../../src/assistant/examPolicy'
import { starter } from '../../src/beta/policy'
import { create, zeros, type Net } from '../../src/brain/net'
import { tick } from '../../src/engine/loop'
import { spawn, world, type World } from '../../src/engine/state'

const ids = ['mentorPlan', 'mentorMaps', 'mentorStarts', 'density', 'mentorResources', 'receptor']
const courier = () => create(structuredClone(starter.spec), { seed: 1 }, starter.weights)
function idle() {
  const b = courier()
  b.p = zeros(b.p)
  return b
}

const delivery: Exercise = {
  goal: 'delivery',
  loaded: true,
  layout: [
    { kind: 'spawn', x: -120, y: 0 },
    { kind: 'home', x: 0, y: 0 },
  ],
  adaptive: { ...defaultAdaptive(), hints: true, duration: 10 },
}
function lab(...models: Net[]) {
  const w = world(3, 'lab', 'Лаборатория', models)
  w.examSeed = 7
  w.course = {
    id: 'test',
    thread: 'test',
    index: 0,
    count: 1,
    goal: 'delivery',
    picked: 0,
    delivered: 0,
    cuts: 0,
    reached: false,
    returnHome: false,
    followMarker: false,
  }
  return w
}
function run(w: World, stages: Exercise[]) {
  w.course!.count = stages.length
  const review = newReview(w)
  const iterator = examine(w.groups[0].b, stages, w.course!.index, ids, review, w)
  while (!iterator.next().done) {
    if (review.done > review.total) throw Error('Превышено число карт')
  }
  expect(review.done).toBe(review.total)
  return review
}

test('stopping rules extend mixed samples, report uncertainty and respect each mandatory skill', () => {
  const settings = examSettings('balanced')
  expect(examVerdict(settings, 2, 2)).toBeUndefined()
  expect(examVerdict(settings, 3, 3)).toBe('passed')
  expect(examVerdict(settings, 0, 3)).toBe('failed')
  expect(examVerdict(settings, 2, 3)).toBeUndefined()
  expect(examVerdict(settings, 6, 7)).toBe('passed')
  expect(examVerdict(settings, 5, 8)).toBe('unclear')
  expect(examVerdict(settings, 4, 8)).toBe('failed')
  expect(examVerdict(examSettings('strict'), 4, 4)).toBeUndefined()
  expect(examVerdict(examSettings('quick'), 2, 2)).toBe('passed')
  expect(overallVerdict([{ passed: true }, { passed: false }])).toBe('failed')
  expect(overallVerdict([{ passed: true }, { passed: false, required: false }])).toBe('passed')
  expect(overallVerdict([{ passed: true }, { passed: false, status: 'unclear' }])).toBe('unclear')
})

test('replays use the same held-out starts; retraining changes them and isometries are excluded', () => {
  const w = lab(idle())
  const lesson = structuredClone(delivery)
  const review = run(w, [lesson])
  expect(review).toEqual(run(w, [lesson]))
  expect(review).toMatchObject({ status: 'failed', total: 3 })
  const { trials, exam } = review.skills[0]
  const practice = review.skills[0].practice!
  expect(practice.layout![0].x).toBeGreaterThan(lesson.layout![0].x)
  expect(practice.adaptive).toEqual(lesson.adaptive)
  expect(practice.warning).toContain('исходные условия')
  expect(exam).toMatchObject({ min: 3, max: 8, threshold: 0.75 })
  const training = reviewScene(w.groups[0].b, { ...lesson, adaptive: undefined }, ids, 0, 1)
  const seen = new Set([examGeometry(training)])
  for (const t of trials) {
    const replay = reviewScene(w.groups[0].b, lesson, ids, t.turn, t.seed!)
    expect(t.start).toEqual(replay.tanks.map(({ x, y }) => ({ x, y })))
    expect(seen.has(examGeometry(replay))).toBe(false)
    seen.add(examGeometry(replay))
    expect(t.moment).toMatchObject({ seconds: 10, hp: 100, cargo: 12 })
    const tape = JSON.parse(t.recording!)
    expect(tape.frames[0].tick).toBe(0)
    expect(tape.frames[0].units[0].slice(2,4)).toEqual([Math.round(t.start![0].x),Math.round(t.start![0].y)])
    expect(tape.frames.at(-1).tick).toBe(600)
    expect(tape.frames.at(-1).units[0][6]).toBe(12)
    expect(t.trace!.length).toBeLessThanOrEqual(12)
    expect(t.trace!.at(-1)).toEqual(t.moment)
  }
  w.examSeed!++
  expect(run(w, [lesson]).skills[0].trials[0].start).not.toEqual(trials[0].start)
  expect(lesson).toEqual(delivery)
  const empty = world(1, 'exam', 'Пусто', [idle()])
  spawn(empty, 0, { x: 800, y: 800 })
  expect(() => varyExamStart(empty, 1)).toThrow(NoExamStart)
})

test('a directional policy triggers the deterministic reserve', () => {
  const b = idle()
  b.p['policy_mean.bias'][0] = 4
  const w = lab(b)
  const result = run(w, [delivery])
  expect(result.skills[0].trials.slice(0, 3).map((t) => t.passed)).toContain(true)
  expect(result.total).toBeGreaterThan(3)
  expect(result.total).toBeLessThanOrEqual(8)
  expect(result).toEqual(run(w, [delivery]))
})

test('omitting the only active pilot cannot start a waiting partner or crash the comparison', () => {
  const w = lab(idle(), idle())
  w.crew = { members: [1] }
  const stage = {
    ...delivery,
    crew: w.crew,
    adaptive: validateAdaptive({
      strictness: 'quick',
      duration: 10,
      replace: true,
      rules: [
        {
          title: 'Запуск',
          metric: 'seconds',
          value: 1,
          action: 'launch',
          participant: 1,
          x: 200,
          y: 200,
        },
      ],
    }),
  }
  const result = run(w, [stage])
  expect(result.status).toBe('passed')
  expect(result.skills[0].trials[0].without![0]).toMatchObject({
    member: 0,
    passed: false,
    seconds: 0,
    losses: 0,
  })
})

test('a solo learner uses the latest PPO parameters without replaying queued examples', () => {
  const w = lab(idle())
  const learner = spawn(w, 0, { x: 680, y: 800 })!
  learner.l.b = courier()
  learner.l.updates = 3
  w.examBefore = [structuredClone(w.groups[0].b)]
  w.groups[0].demo.practice.remaining = 25
  w.groups[0].demo.pending.push({ obs: new Float32Array(2), force: [0, 0], reward: 1 })
  const old = structuredClone(w)
  const result = run(w, [delivery])
  expect(result.status).toBe('passed')
  expect(result.skills[0].trials.every((t) => t.before?.passed === false)).toBe(true)
  expect(w).toEqual(old)
})

test('changing team order preserves identity and a missing version cannot be replaced by a neighbor', () => {
  const w = lab(idle(), idle(), courier())
  w.crew = { members: [7, 4] }
  const stage = {
    ...delivery,
    crew: { members: [4] },
    adaptive: validateAdaptive({
      strictness: 'quick',
      duration: 10,
      replace: true,
      rules: [
        { title: 'Доставка вторым юнитом', metric: 'deliver', scope: 'self', actor: 1, value: 12 },
      ],
    }),
  }
  const absent = run(w, [{ ...stage, crew: { members: [1] } }])
  expect(absent.status).toBe('unclear')
  expect(absent.skills[0].issue).toBe('crew')
  const review = run(w, [stage])
  expect(review.status).toBe('passed')
  expect(review.skills[0].trials[0].members![1].events.deliver).toBe(12)
})

test('a blocked reserve is inconclusive; never award a checkpoint by spawning in it', () => {
  const stage = {
    ...delivery,
    adaptive: validateAdaptive({
      strictness: 'quick',
      replace: true,
      rules: [
        [80, 0],
        [-80, 0],
        [0, 80],
        [0, -80],
      ].map(([x, y], i) => ({
        title: 'Точка ' + i,
        metric: 'toPoint',
        x: x - 120,
        y,
        op: '<=',
        value: 79,
      })),
    }),
  }
  const review = run(lab(idle()), [stage])
  expect(review).toMatchObject({ status: 'unclear', done: 0, total: 0 })
  expect(review.skills[0].reason).toContain('Не хватает независимых карт')
})

test('required criteria extend or replace the route without letting demonstrations certify it', () => {
  const w = lab(idle())
  const adaptive = validateAdaptive({
    duration: 10,
    strictness: 'quick',
    replace: true,
    hints: true,
    rules: [
      { title: 'Выжить', metric: 'seconds', value: 1, reward: 3 },
      { title: 'Распил', metric: 'cut', value: 1, required: false },
    ],
  })
  const exercise = { ...delivery, adaptive }
  const scene = reviewScene(w.groups[0].b, exercise, ids, 0, 77)
  expect(scene.mode).toBe('frozen')
  expect(scene.rewardsEnabled).toBe(false)
  expect(scene.adaptive!.config.hints).toBe(false)
  for (let n = 0; n < 60; n++) tick(scene)
  expect(passedLesson(scene)).toBe(true)
  expect(scene.tanks[0].score).toBe(0)
  expect(scene.tanks[0].l.updates).toBe(0)
  expect(scene.groups[0].demo.replay).toHaveLength(0)
  expect(scene.groups[0].demo.pending).toHaveLength(0)
  scene.mode = 'train'
  scene.practiceStage = { ...exercise, shows: 2 }
  scene.course!.demonstrations = 1
  expect(passedLesson(scene)).toBe(false)
  scene.course!.demonstrations++
  expect(passedLesson(scene)).toBe(true)
  w.course!.finalRetry = true
  const review = run(w, [exercise, { ...delivery, adaptive: { ...adaptive, replace: false } }])
  expect(review.status).toBe('failed')
  expect(review.skills.map((s) => s.status)).toEqual(['passed', 'failed'])
  expect(review.skills[0].trials[0].conditions).toEqual([true, false])
  expect(review.skills[1].trials[0].log![0]).toMatchObject({ tick: 60 })
})

test('retry history retains earlier thresholds and observed cause; the paired baseline stays frozen', () => {
  const w = lab(courier())
  w.examBefore = [idle()]
  const old = structuredClone(w.examBefore)
  const failed = {
    ...delivery,
    adaptive: validateAdaptive({
      duration: 10,
      strictness: 'quick',
      rules: [{ title: 'Два рейса', metric: 'trips', value: 2 }],
    }),
  }
  const report = run(w, [failed])
  expect(report.status).toBe('failed')
  expect(report.skills[0].trials[0].reason).toBe('Два рейса')
  w.previousReview = report
  const later = run(w, [delivery])
  expect(later.history![0].skills[0]).toMatchObject({
    wins: 0,
    count: 2,
    exam: { min: 2, max: 5 },
    criteria: { strictness: 'quick' },
  })
  expect(later.status).toBe('passed')
  for (const t of later.skills[0].trials) {
    expect(t.delivered).toBe(12)
    expect(t.before).toMatchObject({ passed: false, delivered: 0, losses: 0 })
  }
  expect(w.examBefore).toEqual(old)
})

test('ablations preserve everyone else’s starts and networks; the second unit alone supplies the cargo', () => {
  const w = lab(idle(), courier())
  w.crew = { members: [1] }
  w.examBefore = [idle(), idle()]
  const stage: Exercise = {
    ...delivery,
    crew: w.crew,
    layout: [...delivery.layout!, { kind: 'spawn', x: 0, y: 120 }],
    adaptive: validateAdaptive({
      strictness: 'quick',
      duration: 10,
      replace: true,
      rules: [{ title: 'Вместе доставить 12', metric: 'deliver', scope: 'team', value: 12 }],
    }),
  }
  w.groups[1].demo.practice.remaining = 100
  const old = structuredClone(w)
  const review = run(w, [stage])
  expect(review.status).toBe('passed')
  for (const t of review.skills[0].trials) {
    expect(t.before?.passed).toBe(false)
    expect(t.members![1].events.deliver).toBe(12)
    expect(t.without).toMatchObject([
      { member: 0, passed: true, delivered: 12 },
      { member: 1, passed: false, delivered: 0 },
    ])
    const copy = reviewScene(w.groups[0].b, stage, ids, t.turn, t.seed!, w, 0)
    expect(copy.tanks).toHaveLength(1)
    expect(copy.tanks[0]).toMatchObject(t.start![1])
    expect(copy.crewState!.members[1].start).toMatchObject(t.start![1])
    for (let i = 0; i < 120; i++) tick(copy)
    expect(copy.groups[0].cap).toBe(0)
    expect(copy.groups[1].demo.practice.remaining).toBe(0)
    expect(copy.groups[1].b.p).toEqual(old.groups[1].b.p)
    expect(copy.tanks[0].l.updates).toBe(0)
  }
  expect(w).toEqual(old)
})
