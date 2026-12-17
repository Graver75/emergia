import { world, spawn } from '../engine/state'
import { init, tick } from '../engine/loop'
import { stats } from '../engine/design'
import type { Net } from '../brain/net'
import type { Proof } from './arena'
import type { Trial } from './tree'
export function examine(b: Net, version: number): Proof {
  const passed: Trial[] = []
  const { mass, load } = stats(b.s)
  let cargo = 0,
    trips = 0,
    sparse = 0,
    beacon = 0
  function scene(seed: number) {
    const copy = structuredClone(b)
    copy.s.seeded = copy.s.population = 1
    const w = world(seed, 'trial', 'Контроль', [copy])
    w.mode = 'frozen'
    for (const f of w.sheet.factors) f.on = false
    return w
  }
  for (const floor of [64, 6])
    for (let i = 0; i < 3; i++) {
      const w = scene(71807 + i)
      w.home = { x: 800, y: 800 }
      const f = w.sheet.factors.find((x) => x.key === 'matFloor')!
      f.on = true
      f.value = floor
      init(w)
      for (let j = 0; j < 3600; j++) {
        const prev = w.delivered
        tick(w)
        if (floor === 64 && w.delivered > prev) trips++
      }
      if (floor === 6) sparse += w.delivered
      else cargo += w.delivered
    }
  if (b.s.wires.some((i) => i >= 87 && i <= 92) || b.s.kit?.source === 'marker')
    for (let i = 0; i < 4; i++) {
      const w = scene(5501 + i)
      Object.assign(w.marker, { x: 800, y: 800, active: true })
      const t = spawn(w, 0, {
        x: 800 + 180 * Math.cos((i * Math.PI) / 2),
        y: 800 + 180 * Math.sin((i * Math.PI) / 2),
      })!
      for (let j = 0; j < 600 && w.tanks.includes(t); j++) {
        tick(w)
        if (Math.hypot(t.x - 800, t.y - 800) < 32) {
          beacon++
          break
        }
      }
    }
  if (cargo >= 2) passed.push('cargo')
  if (trips >= 3) passed.push('trips')
  if (sparse > 0) passed.push('sparse')
  if (load <= 3600 && cargo > 0) passed.push('lean')
  if (mass <= 21 && cargo > 0) passed.push('light')
  if (beacon >= 3) passed.push('beacon')
  return {
    version,
    scenario: 1,
    passed,
    summary:
      'Груз ' +
      cargo.toFixed(2) +
      ' · разгрузки ' +
      trips +
      ' · на редкой карте ' +
      sparse.toFixed(2) +
      ' · маркер ' +
      beacon +
      '/4 · масса ' +
      mass.toFixed(2) +
      ' · нагрузка ' +
      load,
  }
}
