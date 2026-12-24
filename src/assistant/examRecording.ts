import type { World, Point } from '../engine/state'
import type { Review } from './courseReview'

const xy = (p: Point) => [Math.round(p.x), Math.round(p.y)]
// Store positions from the actual exam. Neither the network nor the simulator
// executes during playback. Share unchanged scenery between consecutive frames.
export function recordExam(w: World) {
  // Store only added/removed map objects. A moving spore should not duplicate
  // the entire wall grid and all remaining ore for every frame.
  const scenery: { add: number[][]; remove: string[] }[] = []
  let previous = new Map<string, number[]>()
  const frames: string[] = []
  let last = -1
  function capture() {
    if (last === w.ticks) return
    last = w.ticks
    const scene = [
      ...w.ores.flatMap((o) => o.chunks.map((c) => [0, ...xy(c)])),
      ...w.loot.map((p) => [p.spores ? 2 : 1, ...xy(p)]),
      ...w.walls.map((id) => [3, id]),
      ...(w.home ? [[4, ...xy(w.home)]] : []),
      ...w.ground.map((p) => [p.kind === 'sand' ? 5 : p.kind === 'ice' ? 6 : 7, ...xy(p), p.r]),
    ]
    const current = new Map(scene.map((row) => [row.join(','), row]))
    const add = scene.filter((row) => !previous.has(row.join(',')))
    const remove = [...previous.keys()].filter((key) => !current.has(key))
    if (add.length || remove.length || !scenery.length) scenery.push({ add, remove })
    previous = current
    frames.push(
      JSON.stringify({
        tick: last,
        map: scenery.length - 1,
        units: w.tanks.map((t) => [
          t.id,
          t.species,
          ...xy(t),
          Math.round(t.angle * 1000),
          Math.round(t.hp),
          Math.round((t.material + (t.spores ?? 0)) * 100) / 100,
          t.l.b.s.kit?.radius ?? 16,
          Number(!!t.sawPower && !t.drillLocked),
        ]),
        marker: w.marker.active ? xy(w.marker) : undefined,
        operator: w.operator ? [...xy(w.operator), Math.round(w.operator.angle * 1000)] : undefined,
        meteors: w.living?.meteors.map((m) => [...xy(m), m.outer]),
        enemies: w.living?.mobs
          .filter((m) => m.hp > 0)
          .map((m) => [...xy(m), Number(m.kind === 'turret')]),
        shots: w.shots.length ? w.shots.map(xy) : undefined,
        cuts: w.adaptive?.events.cut ?? w.course?.cuts ?? 0,
        delivered: Math.round((w.adaptive ? w.delivered : (w.course?.delivered ?? 0)) * 100) / 100,
      }),
    )
  }
  capture()
  return {
    capture,
    finish() {
      capture()
      return (
        '{"side":' +
        w.side +
        ',"scenery":' +
        JSON.stringify(scenery) +
        ',"frames":[' +
        frames.join(',') +
        ']}'
      )
    },
  }
}

// Keep the recording in the local checkpoint, out of routine snapshots and AI prompts.
export function reviewSummary(review?: Review) {
  if (!review) return
  return {
    ...review,
    skills: review.skills.map((s) => ({
      ...s,
      trials: s.trials.map(({ recording, ...v }) => (recording ? { ...v, recorded: true } : v)),
    })),
  }
}
