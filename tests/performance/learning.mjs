import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { newArena, deploy, join, step } from '../../src/beta/arena'
import { research } from '../../src/beta/tree'
import { check } from '../../src/episodes/audit'
import { simulation, trial } from '../../src/episodes/replay'
// Feed a hex-encoded gzip archive via stdin. Manual commands are synthetic.
const clip = JSON.parse(gunzipSync(Buffer.from(readFileSync(0, 'utf8').trim(), 'hex')))
const settings = {
  start: Math.max(clip.start, clip.end - 329),
  end: clip.end,
  goal: 'escape',
  target: 64,
}
const old = clip.models[clip.actors[clip.tank].version]
const models = [old]
for (const tech of [['retrain'], ['learning'], ['learning', 'retain']]) {
  const s = simulation(clip, settings.start)
  for (let i = settings.start; i <= settings.end; i++) s.next({ fx: 0.55, fy: 0.85 })
  models.push(
    s.train(
      { ...settings, tech, options: { mode: tech[0] === 'retrain' ? 'retrain' : 'auto' } },
      () => {},
    ),
  )
}
for (const m of models) console.log(check(m, ['skills']), trial(clip, settings, m).ok)
const results = []
for (const m of models) {
  let income = 0,
    idle = 0
  for (let seed = 1; seed <= 30; seed++) {
    const a = newArena(seed),
      p = join(a, 'mine', 'A')
    p.tech = research.map((x) => x.id)
    p.models.push(structuredClone(m))
    deploy(a, p, 1, 5)
    for (let k = 0; k < 3600; k++) {
      step(a)
      if (k % 60 === 0) idle += a.w.tanks.filter((t) => Math.hypot(t.vx, t.vy) < 3).length
    }
    income += p.total
  }
  results.push(income)
  console.log({ income, idle, ratio: income / results[0] })
}
