import { world, rates } from '../engine/state'
import { init, physics, tick } from '../engine/loop'
import { execute } from '../engine/physics'
import { observe } from '../engine/senses'
import { stats } from '../engine/design'
import { act, type Net } from '../brain/net'

// Frozen paired trials. Yield after each decision so the worker can still handle input.
export function* compareDelivery(before: Net, after: Net, materials: number) {
  const pair = structuredClone([before, after])
  const scores = [0, 0]
  const hits = [0, 0]
  const trials: { seed: number; before: number; after: number }[] = []
  for (let map = 0; map < 4; map++) {
    const trial = { seed: 9301 + map, before: 0, after: 0 }
    trials.push(trial)
    for (const [index, b] of pair.entries()) {
      b.s.population = b.s.seeded = 3
      const w = world(trial.seed, 'material', 'trial', [b])
      w.home = { x: 800, y: 800 }
      for (const f of w.sheet.factors) {
        f.on = f.key === 'matFloor'
        if (f.on) f.value = materials
      }
      // Run the same decision and sensor schedule as the lab's frozen mode.
      w.mode = 'frozen'
      init(w)
      for (let i = 0; i < 3600; i++) {
        tick(w)
        if (i % 6 === 5) yield
      }
      trial[index === 0 ? 'before' : 'after'] = w.delivered
      scores[index] += w.delivered
      if (w.delivered > 0) hits[index]++
    }
  }
  return { scores, hits, materials, trials }
}

import { wallScene } from '../engine/wallScene'
import { scanDue } from '../engine/senses'
import { contact, visible } from '../engine/walls'
import { hull } from '../engine/state'

// Zero materials identifies a marker trial. Hits count runs with any contact.
export function* compareWalls(before: Net, after: Net, longWall = false) {
  const pair = structuredClone([before, after])
  const scores = [0, 0],
    hits = [0, 0]
  for (let i = 0; i < 100; i++) {
    for (const [index, b] of pair.entries()) {
      const w = wallScene(b, 123456 + i * 7919, ((i % 5) - 2) * 30)
      if (longWall) w.walls = [...w.walls, ...[21, 22, 28, 29].map((y) => 25 + 50 * y)]
      const t = w.tanks[0],
        p = rates(w),
        period = stats(b.s).period
      let touched = false
      for (let j = 0; j < 600; j++) {
        if (j % period === 0) execute(w, t, act(t.l.b, observe(w, t, 1), t.rng, w.time).action, p)
        else if (scanDue(w, t)) observe(w, t, 1)
        physics(w, p)
        if (!w.tanks.includes(t)) break
        if (!touched && hull(t, w.side).some((c) => contact(w, c, c.r))) touched = true
        if (Math.hypot(t.x - w.marker.x, t.y - w.marker.y) < 32 && visible(w, t, w.marker)) {
          scores[index]++
          break
        }
        if (j % 6 === 5) yield
      }
      if (touched) hits[index]++
      yield
    }
  }
  return { scores, hits, materials: 0, length: longWall ? 288 : 160 }
}
