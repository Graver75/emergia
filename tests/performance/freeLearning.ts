import { create, random, type Net } from '../../src/brain/net'
import { world, dist, delta, rates, type World } from '../../src/engine/state'
import { tick, physics, init } from '../../src/engine/loop'
import { execute } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { processLessons } from '../../src/training/demo'
import { act } from '../../src/brain/net'
import type { Lesson } from '../../src/training/population'
type Task = 'marker' | 'material'
function base(seed: number, task: Task) {
  return create(
    {
      name: task,
      inputs: task === 'marker' ? ['marker', 'body'] : ['ring', 'body'],
      wires: task === 'marker' ? [58, 59, 87, 88, 89, 90, 91, 92] : [56, 57, 58, 59, 63, 66, 67, 68],
      color: [0, 200, 210],
      population: 1,
      hidden: [8, 8],
      activations: ['tanh', 'tanh'],
      outputs: ['fx', 'fy'],
    },
    { seed },
  )
}
function setup(b: Net, seed: number) {
  const w = world(seed, 'material', 'free', [structuredClone(b)])
  for (const row of w.sheet.factors) {
    if (row.key === 'matFloor') {
      row.value = 20
      row.on = b.s.name === 'material'
    }
    if (row.key === 'sense' && b.s.name === 'material') row.value = 4
  }
  w.groups[0].overrides = { markerToward: 1, markerLeave: 0.5 }
  init(w)
  return w
}
function moveMarker(w: World, phase: number) {
  const a = phase + w.time * 0.21
  Object.assign(w.marker, {
    x: 800 + Math.cos(a) * 390,
    y: 800 + Math.sin(a) * 390,
    vx: -Math.sin(a) * 0.546,
    vy: Math.cos(a) * 0.546,
    at: w.ticks,
    active: true,
  })
}
function record(b: Net, seed: number) {
  const w = setup(b, seed),
    t = w.tanks[0]
  w.teacher = t.id
  w.lessonSettings.immortal = true
  const movie: Lesson[] = []
  for (let i = 0; i < 1200; i++) {
    if (b.s.name === 'marker') moveMarker(w, seed)
    const goal =
      b.s.name === 'marker' ? w.marker : w.loot.slice().sort((x, y) => dist(x, t) - dist(y, t))[0]
    const dx = delta(goal.x - t.x),
      dy = delta(goal.y - t.y)
    const button = (v: number) => (Math.abs(v) < 0.36 * Math.hypot(dx, dy) ? 0 : Math.sign(v))
    w.control = { fx: button(dx), fy: button(dy) }
    for (let j = 0; j < 6; j++) tick(w)
    movie.push(structuredClone(t.lesson!))
  }
  return movie
}
function test(b: Net, seed: number, noise: boolean) {
  const w = setup(b, seed),
    p = rates(w),
    rng = { seed },
    t = w.tanks[0]
  w.groups[0].quota = 0
  w.mode = 'random'
  let gap = 0,
    steps = 0
  for (let i = 0; i < 600 && w.tanks.length; i++) {
    if (b.s.name === 'marker') moveMarker(w, seed)
    const action = noise
      ? [random(rng) * 2 - 1, random(rng) * 2 - 1, 0, 0, 0, 0]
      : act(t.l.b, observe(w, t, p.sense), t.rng, w.time).action
    execute(w, t, action, p)
    for (let j = 0; j < 6 && w.tanks.length; j++) physics(w, p)
    gap += dist(t, w.marker)
    steps++
  }
  return {
    metric: b.s.name === 'marker' ? gap / steps : w.groups[0].collected,
    seconds: w.time,
    alive: !!w.tanks.length,
  }
}
function run(b: Net, seed: number, method: string, movie: Lesson[]) {
  const start = performance.now(),
    w = setup(b, seed),
    g = w.groups[0]
  const usePpo = method === 'PPO' || method === 'combined',
    demo = method === 'demo' || method === 'combined'
  const scores = [],
    millis = []
  // External recorded teacher supplies examples to an independent student.

  for (let i = 0; i <= 10200; i++) {
    if ([0, 300, 600, 1200, 1800, 4200, 10200].includes(i)) {
      if (demo && i === 1200) processLessons(w, g, true)
      millis.push(performance.now() - start)
      scores.push(test(w.tanks[0]?.l.b ?? g.b, seed + 5000, method === 'random'))
    }
    if (i === 10200) break
    if (demo && i < 1200) {
      g.demo.pending.push(structuredClone(movie[i]))
      processLessons(w, g)
    }
    if (!usePpo) {
      w.time += 0.1
      w.ticks += 6
      continue
    }
    if (b.s.name === 'marker') moveMarker(w, seed)
    // Keep incomplete external records outside the physics queue until the next sample.
    const pending = g.demo.pending
    g.demo.pending = []
    for (let j = 0; j < 6; j++) tick(w)
    g.demo.pending = pending
  }
  return { seed, task: b.s.name, method, scores, millis, demonstrations: demo ? movie.length : 0 }
}
for (const task of ['marker', 'material'] as const)
  for (let seed = 1; seed <= 20; seed++) {
    const b = base(seed, task),
      movie = record(b, seed)
    for (const method of ['random', 'PPO', 'demo', 'combined'])
      console.log(JSON.stringify(run(b, seed, method, movie)))
  }
