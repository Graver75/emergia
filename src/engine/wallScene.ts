import type { Net } from '../brain/net'
import { world, spawn } from './state'

// One 160-unit barrier, always on the same 1600-unit grid.
export function wallScene(source: Net, seed: number, offset: number, id = 'wall-trial') {
  const b = structuredClone(source)
  b.s.population = b.s.seeded = 1
  const w = world(seed, id, 'Обход · ' + b.s.name, [b])
  for (const f of w.sheet.factors) f.on = false
  w.walls = Array.from({ length: 5 }, (_, i) => 25 + 50 * (23 + i))
  spawn(w, 0, { x: 680, y: 816 + offset })
  Object.assign(w.marker, { active: true, x: 952, y: 816 + offset })
  return w
}
