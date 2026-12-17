import { create } from '../brain/net'
import { world } from '../engine/state'
import { init, tick } from '../engine/loop'
import type { Model } from '../ui/speciesStore'
function run(model: Model, seed: number, goal: string) {
  const spec = structuredClone(model.spec)
  spec.seeded = spec.population = 1
  const w = world(seed, 'trial', 'Контроль', [create(spec, { seed: 1 }, model.weights)])
  w.mode = 'frozen'
  w.home = { x: 800, y: 800 }
  for (const f of w.sheet.factors) {
    f.on = f.key === 'matFloor'
    if (f.on) f.value = 64
  }
  if (goal === 'walls')
    for (let i = 18; i <= 31; i++)
      if (i < 24 || i > 26) for (const x of [19, 30]) w.walls.push(i * 50 + x)
  if (goal === 'marker')
    Object.assign(w.marker, {
      x: 800 + 420 * Math.cos(seed * 2.4),
      y: 800 + 420 * Math.sin(seed * 2.4),
      active: true,
    })
  init(w)
  let reached = false
  let trips = 0,
    max = 0,
    sum = 0,
    idle = 0,
    hits = 0,
    steps = 0,
    loot = 0,
    contact = false
  for (let j = 0; j < 3600; j++) {
    const prev = w.delivered,
      t = w.tanks[0],
      cargo = t?.material ?? 0
    tick(w)
    if (w.delivered > prev) trips++
    if (!t) continue
    if (goal === 'marker' && Math.hypot(t.x - w.marker.x, t.y - w.marker.y) < 48) reached = true
    loot += Math.max(0, t.material - cargo + w.delivered - prev)
    const d = Math.hypot(t.x - 800, t.y - 800)
    sum += d
    steps++
    max = Math.max(max, d)
    if (Math.hypot(t.vx, t.vy) < 3) idle++
    if (t.wallTicks && !contact) hits++
    contact = !!t.wallTicks
  }
  return [
    loot,
    w.delivered,
    trips,
    sum / Math.max(steps, 1),
    max,
    idle / 60,
    hits,
    Number(goal === 'marker' ? reached : goal === 'gather' ? loot > 0 : trips > 0),
  ]
}
self.onmessage = ({ data }) => {
  try {
    postMessage(
      data.models.map((m: Model) => Array.from({ length: 5 }, (_, i) => run(m, 71807 + i, data.goal))),
    )
  } catch (e) {
    postMessage({ error: String(e) })
  }
}
