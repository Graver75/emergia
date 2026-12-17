// Controlled trials. Same initial student, environment and recorded teacher across methods.
import { create, forward, type Net, random } from '../../src/brain/net'
import { world, spawn, dist, rates, type World, type Tank } from '../../src/engine/state'
import { physics } from '../../src/engine/loop'
import { observe } from '../../src/engine/senses'
import { execute, mote } from '../../src/engine/physics'
import { complete, processLessons } from '../../src/training/demo'
import { decide, train } from '../../src/training/population'
type Task = 'marker' | 'material'
function base(seed: number, task: Task) {
  return create(
    {
      name: task,
      inputs: task === 'marker' ? ['marker', 'body'] : ['ring', 'body'],
      wires: task === 'marker' ? [89, 90, 58, 59] : [63, 67, 68, 58, 59],
      color: [0, 200, 210],
      population: 2,
      hidden: [8, 8],
      activations: ['tanh', 'tanh'],
      outputs: ['fx', 'fy'],
    },
    { seed },
  )
}
function setup(b: Net, seed: number) {
  const w = world(seed, 'test', 'test', [structuredClone(b)])
  for (const row of w.sheet.factors) if (row.key !== 'sense') row.on = false
  const g = w.groups[0]
  g.quota = 0
  g.overrides = { cruise: 0, markerToward: 1, markerLeave: 0.5 }

  const t = spawn(w, 0, { x: 800, y: 800 })!
  t.angle = 0
  return { w, t }
}
function target(w: World, t: Tank, task: Task, a: number) {
  t.x = t.y = 800
  t.vx = t.vy = 0
  t.material = 0
  const r = task === 'marker' ? 300 : 55
  const pos = { x: 800 + r * Math.cos(a), y: 800 + r * Math.sin(a) }
  if (task === 'marker') Object.assign(w.marker, pos, { active: true })
  else {
    w.loot = []
    mote(w, pos)
  }
  return pos
}
function test(b: Net, task: Task, noise: boolean, seed: number) {
  const { w, t } = setup(b, seed),
    p = rates(w),
    rng = { seed }
  let gap = 0,
    steps = 0
  for (let j = 0; j < 20; j++) {
    const pos = target(w, t, task, random(rng) * 2 * Math.PI)
    for (let k = 0; k < (task === 'marker' ? 30 : 10); k++) {
      if (task === 'marker') {
        pos.y += 2
        w.marker.y = pos.y
      }
      const f = forward(b, observe(w, t, p.sense))
      const [x, y] = Array.from(f.mean, (m) => (noise ? random(rng) * 2 - 1 : Math.tanh(m)))
      execute(w, t, [x, y, 0, 0, 0, 0], p)
      for (let i = 0; i < 6; i++) physics(w, p)
      gap += dist(t, pos)
      steps++
    }
  }
  return task === 'marker' ? gap / steps : (w.groups[0].collected * 600) / steps
}
function run(seed: number, task: Task, method: string) {
  const start = performance.now(),
    b = base(seed, task)
  const { w, t } = setup(b, seed),
    g = w.groups[0],
    rng = { seed: seed + 100 },
    teacher = spawn(w, 0, { x: 40, y: 40 })!
  w.teacher = teacher.id
  const p = rates(w),
    ppo = method === 'PPO' || method === 'combined',
    demo = method === 'demo' || method === 'combined'
  const duration = task === 'marker' ? 30 : 10
  const scores: number[] = [],
    millis: number[] = []
  let pos = { x: 0, y: 0 }
  for (let i = 0; i <= 10200; i++) {
    if ([0, 300, 600, 1200, 1800, 4200, 10200].includes(i)) {
      if (demo && i === 1200) processLessons(w, teacher, true)
      millis.push(performance.now() - start)
      scores.push(test(t.l.b, task, method === 'random', seed + 5000))
    }
    if (i === 10200) break
    if (i % duration === 0) pos = target(w, t, task, random(rng) * 2 * Math.PI)
    if (task === 'marker') {
      pos.y += 2
      w.marker.y = pos.y
    }
    if (demo && i < 1200) {
      // Scripted recording samples. Same axes and velocities, no network-specific answers.
      const a = i * 2.399963 + seed,
        dx = Math.cos(a),
        dy = Math.sin(a)
      const obs = new Float32Array(task === 'marker' ? 93 : 87)
      if (task === 'marker') {
        obs[89] = dx
        obs[90] = dy
      } else {
        obs[63] = 1
        obs[67] = dy
        obs[68] = dx
      }
      obs[58] = 0.2 * Math.sin(i)
      obs[59] = 0.2 * Math.cos(i)
      teacher.lesson = { obs, force: [dx, dy, 0, 0, 0, 0], reward: 0, time: w.time }
      complete(w, teacher)
      processLessons(w, teacher)
    }
    if (!ppo) {
      w.time += 0.1
      w.ticks += 6
      continue
    }
    const obs = observe(w, t, p.sense)
    g.obs.push(obs)
    if (g.obs.length > 64) g.obs.shift()
    execute(w, t, decide(g, t.l, obs, t.rng, w.time), p)
    for (let k = 0; k < 6; k++) physics(w, p)
    if ((i + 1) % duration === 0) t.l.rows.at(-1)!.done = true
    if (t.l.rows.length >= 128) train(t.l, t.rng)
  }
  return { seed, task, method, scores, millis, decisions: 10200, demonstrations: demo ? 1200 : 0 }
}
for (const task of ['marker', 'material'] as const)
  for (let seed = 1; seed <= 20; seed++)
    for (const method of ['random', 'PPO', 'demo', 'combined'])
      console.log(JSON.stringify(run(seed, task, method)))
