// Bundle with esbuild --platform=node --format=esm. Pass --trace to emit
// a reproducible 60 Hz recording and both complete autonomous trajectories.
import { random } from '../../src/brain/net'
import {
  createLesson,
  lessonModel,
  lessonScene,
  runLesson,
  trainLesson,
  type LessonCommand,
  type LessonDemo,
  type LessonModel,
} from '../../src/onboarding/lesson'

declare const process: { argv: string[] }
const modes = ['point', 'keys', 'stick'] as const
type Input = (typeof modes)[number]

// Synthetic inputs for the manual phase only. Keys update every 5–22 ticks
// with angular error, sticks have variable throw and drift. A held field
// point is fixed on the map. All modes include aim and reaction errors.
function simulate(mode: Input, seed: number, model: LessonModel, short: boolean): LessonDemo {
  const rng = { seed }
  const jitter = (n: number) => n * (2 * random(rng) - 1)
  const wait = () => Math.floor(14 + jitter(14))
  const scene = createLesson(model, short),
    commands: LessonCommand[] = []
  let f = scene.frame,
    goal = f.cargo,
    send = 0,
    c: LessonCommand = [-1, 0],
    lag = wait()
  const speed = mode === 'stick' ? 0.7 + jitter(0.27) : 1
  const targets = [...lessonScene.items, { x: 0, y: 0 }].map((t) => ({
    x: t.x + jitter(15),
    y: t.y + jitter(15),
  }))
  for (let i = 0; i < lessonScene.maxTicks && !f.delivered && (!short || f.cargo < 2); i++) {
    if (f.cargo > goal && lag-- <= 0) {
      goal = f.cargo
      lag = wait()
      send = i
    }
    if (i === send) {
      const target = targets[goal]
      let a = Math.atan2(target.y - f.y, target.x - f.x)
      if (mode === 'keys') {
        a = (Math.round(((a + jitter(0.2)) * 4) / Math.PI) * Math.PI) / 4
        c = [Math.round(Math.cos(a)), Math.round(Math.sin(a))]
      } else {
        const mag = Math.min(1, speed + (mode === 'stick' ? jitter(0.1) : 0))
        if (mode === 'stick') a += jitter(0.34)
        c = [mag * Math.cos(a), mag * Math.sin(a)]
      }
      send += mode === 'point' ? 1 : Math.floor(14 + jitter(9))
    }
    f = scene.step(c)
    commands.push(c)
  }
  return { commands, short }
}

const result = () => ({
  trials: 0,
  incompleteManual: 0,
  updates: 0,
  timeout: 0,
  one: 0,
  two: 0,
  singleRetained: 0,
  manualTicks: 0,
  autonomousTicks: 0,
  cpuMs: 0,
})
function measure(
  row: ReturnType<typeof result>,
  model: LessonModel,
  demo: LessonDemo,
  strategy: 'ordinary' | 'focused',
) {
  const start = performance.now()
  const outcome = trainLesson(model, demo, strategy)
  row.cpuMs += performance.now() - start
  row.trials++
  row.updates += outcome.updates
  row.incompleteManual += Number(!outcome.updates)
  row.manualTicks += demo.commands.length
  row.autonomousTicks += outcome.run.frames.length - 1
  row.singleRetained += outcome.single
  if (outcome.run.passed) row.two++
  else if (outcome.run.delivered === 1) row.one++
  else row.timeout++
  return outcome
}

function benchmark() {
  const initial = lessonModel()
  const before = runLesson(initial)
  console.log(
    'Factory',
    before.events,
    'second visible at',
    before.choiceTick,
    'single',
    runLesson(initial, true).delivered,
  )
  const ordinary = result(),
    focused = result(),
    short = result(),
    retries = result()
  const attempts = []
  for (const mode of modes) {
    const hits = [0, 0, 0, 0]
    for (let i = 0; i < 40; i++) {
      const seed = 1234 + i * 37
      const first = simulate(mode, seed, initial, false)
      // Compare both training strategies on exactly the same record.
      measure(ordinary, initial, first, 'ordinary')
      let outcome = measure(focused, initial, first, 'focused')
      for (let attempt = 0; attempt < hits.length; attempt++) {
        if (outcome.run.passed) {
          hits[attempt]++
          break
        }
        if (attempt === hits.length - 1) break
        const correction = outcome.run.delivered === 1
        const demo = simulate(mode, seed + 1001 * (attempt + 1), outcome.model, correction)
        outcome = measure(correction ? short : retries, outcome.model, demo, 'focused')
      }
    }
    attempts.push({
      mode,
      first: hits[0],
      second: hits[1],
      third: hits[2],
      fourth: hits[3],
      unfinished: 40 - hits.reduce((a, b) => a + b, 0),
    })
  }
  const rows = { ordinary, focused, short, retries }
  console.table(
    Object.entries(rows)
      .filter(([, r]) => r.trials)
      .map(([method, r]) => {
        const average = (n: number) => +(n / r.trials).toFixed(2)
        return {
          method,
          trials: r.trials,
          updates: average(r.updates),
          manualMiss: r.incompleteManual,
          timeout: r.timeout,
          one: r.one,
          two: r.two,
          singleRetained: r.singleRetained,
          meanDemoSec: average(r.manualTicks / 60),
          meanRunSec: average(r.autonomousTicks / 60),
          meanCpuMs: average(r.cpuMs),
        }
      }),
  )
  console.table(attempts)
}

if (process.argv.includes('--trace')) {
  const demo: LessonDemo = {
    short: false,
    commands: Array.from({ length: 127 }, (_, i) => [-1, i < 40 ? 0 : i < 80 ? 1 : -1]),
  }
  const initial = lessonModel()
  const after = trainLesson(initial, demo)
  console.log(JSON.stringify({ scene: lessonScene, demo, before: runLesson(initial), after }))
} else benchmark()
