import { describe, expect, it } from 'vitest'
import { demoRoute, type DemoScene } from '../../src/assistant/demoRoute'
import {
  escortDefaults,
  escortLayout,
  escortModes,
  escortPoint,
  escortSteps,
} from '../../src/assistant/escort'
import { along, distance } from '../../src/assistant/demoPath'
import { contact } from '../../src/engine/walls'
import { defaultAdaptive } from '../../src/assistant/adaptive'

const scene = (): DemoScene => ({
  side: 1600,
  start: { x: 650, y: 800 },
  home: { x: 950, y: 800 },
  cargo: 1,
  goal: 'delivery',
  walls: [],
  ore: [],
  loot: [],
  radius: 16,
})

describe('Demonstration routes', () => {
  for (const mode of escortModes)
    it('rehearses ' + mode + ' on every heading without editing the lesson', () => {
      for (let axis = 0; axis < 4; axis++) {
        const c = { ...escortDefaults, mode, axis }
        const s: DemoScene = { ...scene(), escort: c, cargo: 0, goal: 'mining', home: null }
        const at = (x: number, y: number) => {
          const p = escortPoint(c, x, y)
          return { x: p.x + 800, y: p.y + 800 }
        }
        for (const row of escortLayout(c)) {
          const p = { x: row.x + 800, y: row.y + 800 }
          if (row.kind === 'spawn') s.start = p
          if (row.kind === 'home') s.home = p
          if (row.kind === 'ore')
            for (let i = 0; i < row.size!; i++) {
              const d = (i - (row.size! - 1) / 2) * 16
              s.ore.push({ x: p.x + (row.vertical ? 0 : d), y: p.y + (row.vertical ? d : 0) })
            }
        }
        const copy = structuredClone(s)
        const route = demoRoute(s)
        expect(route.problem).toBeUndefined()
        expect(route.legs.map((l) => l.kind)).toEqual(escortSteps(c).map((k) => k.split(' ')[0]))
        expect(s).toEqual(copy)
        for (const [i, l] of route.legs.entries()) {
          expect(l.points[0]).toEqual(i ? route.legs[i - 1].points.at(-1) : s.start)
          const end = l.points.at(-1)!
          if (l.kind === 'marker') expect(distance(end, at(240, 0))).toBeLessThanOrEqual(60)
          if (l.kind === 'deliver') expect(end).toEqual(s.home)
          if (l.kind === 'regroup') expect(distance(end, at(-180, 0))).toBeLessThanOrEqual(c.max)
          if (l.kind.endsWith('Cut')) {
            const d = Math.min(...s.ore.map((p) => distance(p, end)))
            expect(d).toBeGreaterThanOrEqual(s.radius + 10)
            expect(d).toBeLessThanOrEqual(s.radius + 12)
          }
        }
      }
    })
  it('uses the selected start and routes the full hull around a wall', () => {
    const s = scene()
    s.walls = [24, 25, 26].map((y) => 25 + 50 * y)
    const { legs, problem } = demoRoute(s)
    expect(problem).toBeUndefined()
    const path = legs[0].points
    expect(path.length).toBeGreaterThan(2)
    for (let i = 1; i < path.length; i++)
      for (let j = 0; j <= 100; j++)
        expect(contact(s, along(path[i - 1], path[i], j / 100), s.radius)).toBeUndefined()
    s.start = { x: 1100, y: 820 }
    expect(demoRoute(s).legs[0].points).toEqual([s.start, s.home])
  })
  it('does not project a line through an impassable barrier', () => {
    const s = scene()
    s.walls = Array.from({ length: 50 }, (_, y) => 25 + 50 * y)
    expect(demoRoute(s)).toMatchObject({ legs: [], problem: expect.any(String) })
  })
  it('links each waypoint, pickup and delivery in order', () => {
    const s = scene()
    s.cargo = 0
    s.loot = [
      { x: 849, y: 751 },
      { x: 835, y: 748 },
    ]
    s.steps = ['via -25 -60 40', 'beacon 10 0', 'collect 2', 'deliver 2']
    const { legs } = demoRoute(s)
    expect(legs.map((l) => l.points.at(-1))).toEqual([
      { x: 775, y: 740 },
      { x: 810, y: 800 },
      s.loot[0],
      s.home,
    ])
    expect(legs[2].points.length).toBe(3)
  })
  it('does not give a default delivery hint when adaptive rules replace it', () => {
    const s = scene()
    s.adaptive = { ...defaultAdaptive(), replace: true, rules: [] }
    expect(demoRoute(s).legs).toEqual([])
  })
})
