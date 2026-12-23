import { expect, test } from 'vitest'
import { catalogBase, create, type Spec } from '../../src/brain/net'
import { spawnSpore } from '../../src/engine/cargo'
import { channels, standard } from '../../src/engine/design'
import { initLiving } from '../../src/engine/living'
import { mote } from '../../src/engine/physics'
import { observe } from '../../src/engine/senses'
import { north, spawn, world } from '../../src/engine/state'
import { tile, tileAt } from '../../src/engine/walls'
import { transform, transformFixed } from '../../src/training/demo'

// Rebuild the world itself, independently of the lesson transformation.
function scene(turn: boolean, filtered: boolean, cone: boolean, quarters = 0, mirror = false) {
  function vector(x: number, y: number) {
    if (mirror && turn) y = -y
    if (mirror && !turn) x = -x
    for (let i = 0; i < quarters; i++) [x, y] = [-y, x]
    return [x, y]
  }
  function at(dx: number, dy: number) {
    const [x, y] = vector(dx, dy)
    // Pivot at a tile centre so all eight wall cells map exactly to cells.
    return { x: 1040 + x, y: 1040 + y }
  }
  const spec: Spec = {
    kit: {
      ...standard(),
      ring: 256,
      arc: 100,
      lidar: 384,
      core: 10000,
      filters: filtered ? ['spore', 'ally', 'ore'] : undefined,
    },
    name: 'Symmetry',
    color: [10, 20, 30],
    population: 2,
    inputs: [...channels],
    hidden: [4],
    activations: ['tanh'],
    outputs: turn ? ['fx', 'fy', 'turn'] : ['fx', 'fy'],
    wires: catalogBase.wires.map((_, i) => i).filter((i) => cone || i >= 54),
  }
  const w = world(1, 'shared', 'Symmetry', [create(spec, { seed: 1 })], 2048)
  w.walls = [
    [0, -5],
    [5, -5],
    [6, 0],
    [6, 6],
    [0, 7],
    [-7, 7],
    [-8, 0],
    [-8, -8],
  ].map(([x, y]) => tileAt(w, at(x * tile, y * tile)))
  const unit = spawn(w, 0, at(0, 0))!
  const ally = spawn(w, 0, at(50, -73))!
  const [dx, dy] = vector(0, -1)
  unit.angle = turn ? Math.atan2(dy, dx) : north
  ;[unit.vx, unit.vy] = vector(25, -9)
  w.home = at(390, -127)
  const [vx, vy] = vector(-112, 80)
  w.operator = { ...at(-220, 100), vx, vy, angle: 0 }
  Object.assign(w.marker, at(-181, 127), { active: true })
  ;[w.marker.vx, w.marker.vy] = vector(0.7, 0.3)
  w.ores.push({ id: w.obj++, chunks: [at(-23, -59)] })
  mote(w, at(-58, -110))
  spawnSpore(w, at(65, 128))
  w.worldId = 'belt'
  initLiving(w)
  w.living!.meteors.push({
    id: w.obj++,
    ...at(110, -37),
    at: 210,
    inner: 48,
    outer: 140,
    damage: 30,
    force: 100,
    chunks: [],
  })

  const first = observe(w, unit, 1)
  w.ticks = 120
  Object.assign(ally, at(32, -80))
  const obs = observe(w, unit, 1)
  if (cone) {
    expect(obs.slice(21, 42)).toEqual(first.slice(0, 21))
    expect(obs[13]).not.toBeCloseTo(obs[34])
    for (const i of [0, 8, 17, 21, 29, 38]) expect(obs[i]).toBeGreaterThan(0.05)
  }
  // The slot order must follow distance or explicit filters, never bearing.
  const slots = filtered
    ? [
        [3, 65, 128],
        [1, 32, -80],
        [0, -23, -59],
      ]
    : [
        [0, -23, -59],
        [1, 32, -80],
        [3, -58, -110],
      ]
  slots.forEach(([kind, x, y], i) => {
    const offset = 60 + 9 * i
    expect(obs[offset + kind]).toBe(1)
    expect(obs[offset + 6]).toBeCloseTo(Math.hypot(x, y) / 256, 6)
  })
  const rays = obs.slice(97, 105)
  expect(new Set(rays).size).toBe(8)
  expect(Math.min(...rays)).toBeGreaterThan(0)
  expect(obs[117]).toBe(1)
  expect(obs[121]).toBe(0.5)
  const force = [...vector(0.43, -0.26), turn ? (mirror ? -0.64 : 0.64) : 0, 0, 0, 0]
  return { lesson: { obs, force, reward: 1 }, wires: spec.wires }
}

for (const turn of [false, true])
  for (const filtered of [false, true])
    for (const mirror of [false, true])
      test.each([0, 1, 2, 3])(
        `physical scene vs lesson, turn=${turn}, filters=${filtered}, mirror=${mirror}, quarter turns=%i`,
        (quarters) => {
          // A rotating scene can move an object out of a fixed forward cone.
          const cone = turn || quarters === 0
          const original = scene(turn, filtered, cone)
          const measured = scene(turn, filtered, cone, quarters, mirror)
          const convert = turn ? transform : transformFixed
          const result = convert(original.lesson, (quarters * Math.PI) / 2, mirror)
          for (const i of measured.wires)
            expect(result.obs[i], `input ${i} · ${catalogBase.wires[i].label}`).toBeCloseTo(
              measured.lesson.obs[i],
              5,
            )
          result.force.forEach((v, i) =>
            expect(v, 'action ' + i).toBeCloseTo(measured.lesson.force[i], 5),
          )
        },
      )
