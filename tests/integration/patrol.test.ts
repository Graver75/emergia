import { expect, test } from 'vitest'
import { newArena, frame } from '../../src/beta/arena'
import { geometry } from '../../src/engine/geometry'
import { damageMigo, idleLiving, stepLiving } from '../../src/engine/living'
import { initPatrols, patrolTarget, advancePatrol } from '../../src/engine/patrol'
import { contact } from '../../src/engine/walls'
import type { World } from '../../src/engine/state'

function advance(w: World, count: number) {
  for (let i = 0; i < count; i++) {
    w.ticks++
    stepLiving(w)
  }
}
function scouts(w: World, nest: number) {
  return w.living!.mobs.filter((m) => m.kind === 'scout' && m.nest === nest)
}

test('different patrol sizes roam away from their garrisons and follow the same route after restore', () => {
  const a = newArena(71831, 'frontier')
  const { w } = a
  const { dist } = geometry(w.side)
  const s = w.living!
  advance(w, 1)
  expect(s.nests.map((n) => scouts(w, n.id).length).sort()).toEqual([1, 2, 3])
  expect(frame(a).living!.patrols).toBeUndefined()
  let closest = Infinity,
    farthest = 0,
    nearBase = Infinity,
    blocked = false
  for (let i = 0; i < 140; i++) {
    advance(w, 6)
    for (const n of s.nests) {
      const team = scouts(w, n.id)
      for (const m of team) {
        if (contact(w, m, m.r)) blocked = true
        for (const b of w.terrain!.bases) nearBase = Math.min(nearBase, dist(b, m))
        for (const other of team)
          if (other !== m) {
            closest = Math.min(closest, dist(other, m))
            farthest = Math.max(farthest, dist(other, m))
          }
      }
    }
  }
  expect(closest).toBeGreaterThan(24)
  expect(farthest).toBeLessThan(112)
  expect(nearBase).toBeGreaterThan(400)
  expect(blocked).toBe(false)
  for (const n of s.nests) {
    expect(scouts(w, n.id).some((m) => dist(m, n) > 300)).toBe(true)
    const guard = s.mobs.find((m) => m.nest === n.id && m.kind === 'hunter')!
    expect(dist(guard, n)).toBeLessThanOrEqual(100)
  }
  const saved = structuredClone(w)
  advance(w, 600)
  advance(saved, 600)
  expect(w.living).toEqual(saved.living)
  expect(w.stream).toEqual(saved.stream)
})

test('scouts use a weapon, drop spores once and a wiped squad must wait and pay nest stock', () => {
  const { w } = newArena(71831, 'frontier')
  const s = w.living!,
    n = s.nests[0]
  advance(w, 1)
  const team = scouts(w, n.id)
  const leg = s.patrols![0].leg!
  const leader = team[0]
  for (let i = 0; i < 100; i++) {
    w.ticks++
    stepLiving(w, [{ x: leader.x + 130 * leg.dx, y: leader.y + 130 * leg.dy, hp: 100 }])
  }
  expect(w.livingEvents.some((e) => e.type === 'migo-fire' && e.mob === leader.id)).toBe(true)
  damageMigo(w, { k: 0, mob: leader }, 100)
  expect(damageMigo(w, { k: 0, mob: leader }, 100)).toBe(0)
  expect(w.loot.filter((x) => x.spores).length).toBeGreaterThan(0)
  advance(w, 600)
  expect(scouts(w, n.id)).toHaveLength(2)
  for (const mob of scouts(w, n.id)) damageMigo(w, { k: 0, mob }, 100)
  idleLiving(w, 89)
  expect(scouts(w, n.id)).toHaveLength(0)
  expect(n.stock).toBe(8)
  advance(w, 60)
  const replacement = scouts(w, n.id)
  expect(replacement.length).toBeGreaterThanOrEqual(1)
  expect(replacement.length).toBeLessThanOrEqual(3)
  expect(replacement.every((m) => !team.some((t) => t.id === m.id))).toBe(true)
  expect(n.stock).toBe(4)
})
test('old maps opt in on live upgrade only, with no second squad on a subsequent load', () => {
  const { w } = newArena(71831, 'frontier')
  delete w.living!.patrols
  advance(w, 20)
  expect(w.living!.mobs.some((m) => m.kind === 'scout')).toBe(false)
  initPatrols(w)
  advance(w, 20)
  const saved = structuredClone(w.living!)
  initPatrols(w)
  expect(w.living).toEqual(saved)
  for (const id of ['cradle', 'belt'] as const) {
    const safe = newArena(71831, id).w
    initPatrols(safe)
    expect(safe.living!.patrols).toBeUndefined()
  }
})
test('in a cul-de-sac the last scout leads the way back without changing anyone’s position', () => {
  const { w } = newArena(71831, 'frontier')
  advance(w, 1)
  const p = w.living!.patrols![0],
    team = scouts(w, p.nest)
  p.travelled = p.leg!.length
  const points = team.map((m) => patrolTarget(w, p, m.patrolSlot!))
  w.walls = Array.from({ length: (w.side / 32) ** 2 }, (_, i) => i)
  advancePatrol(w, p)
  expect(team.map((m) => m.patrolSlot)).toEqual([2, 1, 0])
  for (const [i, m] of team.entries())
    expect(geometry(w.side).dist(points[i], patrolTarget(w, p, m.patrolSlot!))).toBeLessThan(1)
})
