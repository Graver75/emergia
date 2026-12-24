import { rates, type World, type Tank, type Point } from '../engine/state'
import { observe } from '../engine/senses'
import { contact } from '../engine/walls'
import { escortPoint } from './escort'
import { demoRoute, type DemoScene } from './demoRoute'
import { guide } from './sensorGuide'
import { checkLabel } from './checks'
import { along, distance } from './demoPath'

type Plan = Pick<DemoScene, 'goal' | 'returnHome' | 'followMarker'>
type Frame = ReturnType<typeof guide> & { at: number }
type PreviewStep = { name: string; kind: string; offset: number; duration: number; frames: Frame[] }

// A separate rehearsal per objective. Geometry sets up the hypothetical state
// after previous successes. It never supplies steering or a line to the canvas.
export function demoPreview(world: World, original: Tank, plan: Plan) {
  const scale = rates(world).sense
  const spec = original.l.b.s,
    kit = spec.kit,
    radius = kit?.radius ?? 16,
    c = world.escort?.config
  const legs: PreviewStep[] = []
  let elapsed = 0
  const motion = (x: number, y: number) => {
    const p = escortPoint(c!, x, y)
    return { x: p.x + world.side / 2, y: p.y + world.side / 2 }
  }
  const route = demoRoute(
    {
      ...plan,
      side: world.side,
      walls: world.walls,
      start: { x: original.x, y: original.y },
      radius,
      participant: original.species,
      cargo: original.material,
      escort: c,
      steps: world.objectives?.steps,
      adaptive: world.adaptive?.config,
      home: world.bases?.[original.species] ?? world.home,
      marker: world.marker.active ? world.marker : null,
      ore: world.ores.flatMap((o) => o.chunks),
      loot: world.loot.filter((m) => m.kind === 'material' && !m.spores),
    },
    (step, start, chunks, drops, cargo) => {
      const kind = step.split(' ')[0]
      const t: Tank = {
        ...original,
        x: start.x,
        y: start.y,
        material: cargo,
        samples: undefined,
        last: original.last.slice(),
        prev: original.prev.slice(),
      }
      const remaining = new Set(chunks)
      const w: World = {
        ...world,
        tanks: world.tanks.map((u) => (u === original ? t : u)),
        marker: { ...world.marker },
        reports: world.reports.slice(),
        ores: world.ores
          .map((o) => ({ ...o, chunks: o.chunks.filter((p) => remaining.has(p)) }))
          .filter((o) => o.chunks.length),
        loot: drops.map(
          (p, i) =>
            world.loot.find((m) => m === p) ?? {
              ...p,
              id: -i - 1,
              kind: 'material',
              vx: 0,
              vy: 0,
              ambient: false,
              lure: false,
              seenBy: [],
              takenBy: [],
            },
        ),
      }
      if (c) {
        if (kind === 'marker' && c.mode !== 'signal') elapsed += c.delay
        w.marker = {
          ...w.marker,
          ...motion(240, 0),
          active: kind === 'marker' || kind.startsWith('remote') || kind === 'deliver',
        }
      } else if (legs.some((l) => l.kind === 'beacon')) w.marker.active = false
      const frames: Frame[] = []
      const duration =
        kind === 'escort' && c
          ? c.hold
          : kind === 'marker' || kind === 'deliver' || kind === 'regroup'
            ? 3
            : 2.5
      // Re-sample through the engine, including the module's actual scan cadence.
      // The preview has no control input and never ticks the player's world.
      const delta = 0.2
      for (let i = 0; i < Math.ceil(duration / delta); i++) {
        const time = i * delta
        w.ticks = world.ticks + Math.round((elapsed + time) * 60)
        if (c) {
          const d = ((elapsed + time) * c.speed) % 320,
            v = escortPoint(c, 0, d > 160 ? -c.speed : c.speed)
          w.operator = {
            ...motion(-180, 80 - Math.abs(d - 160)),
            vx: v.x,
            vy: v.y,
            angle: Math.atan2(v.y, v.x),
          }
        }
        const obs = observe(w, t, scale)
        const advice = guide(
          {
            routes: spec.routes,
            inputs: spec.wires.map((index) => ({ index, value: obs[index] })),
            angle: t.angle,
            side: w.side,
            radius,
            kit,
            escort: c,
            returning: !!plan.returnHome || plan.goal === 'delivery',
            mining: plan.goal === 'mining' || plan.goal === 'ore',
            saw: spec.outputs.includes('drill'),
            ring: 64 * scale,
            dome: 288 * scale,
          },
          step,
        )
        const here = { x: t.x, y: t.y }
        const path = [here, ...advice.points.map((q) => ({ x: q.x + t.x, y: q.y + t.y }))]
        frames.push({ ...advice, at: time / duration, points: path })
        if (path.length === 1) break
        let budget = delta * (kind === 'escort' && c ? c.speed : 105)
        let blocked = false
        for (const p of path.slice(1)) {
          const len = distance(t, p)
          if (len < 0.01) continue
          const n = Math.ceil(Math.min(budget, len) / 2),
            origin = { x: t.x, y: t.y }
          for (let j = 1; j <= n; j++) {
            const q = along(origin, p, (Math.min(1, budget / len) * j) / n)
            if (contact(w, q, radius) || chunks.some((b) => distance(b, q) < radius + 10)) {
              blocked = true
              break
            }
            Object.assign(t, q)
          }
          budget -= len
          if (blocked || budget <= 0) break
        }
        if (blocked && distance(t, here) < 0.01) break
      }
      legs.push({
        kind,
        name:
          kind === 'vein'
            ? 'Подойти к жиле'
            : kind === 'material'
              ? 'Подойти к материалу'
              : checkLabel(step),
        frames,
        offset: elapsed,
        duration,
      })
      elapsed += duration
    },
  )
  return { legs, problem: route.problem }
}
