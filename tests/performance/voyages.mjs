import { newArena, join, deploy, step } from '../../src/beta/arena'
import { geometry } from '../../src/engine/geometry'
import { readFileSync } from 'node:fs'
const [file, seconds = '600', first = '0', count = '1', size = '3', owners = '4'] =
  process.argv.slice(2)
for (let seed = +first; seed < +first + +count; seed++) {
  const a = newArena(71831 + seed),
    w = a.w,
    { dist } = geometry(w.side)
  const rows = Array.from({ length: +owners }, (_, i) => {
    const p = join(a, String(i), 'base' + i)
    if (file && file !== 'default') Object.assign(p.models[0], JSON.parse(readFileSync(file, 'utf8')))
    deploy(a, p, 0, +size)
    return {
      first: null,
      unlock: null,
      max: p.slots.map(() => 0),
      away: 0,
      units: 0,
      stuck: 0,
      longest: 0,
      path: 0,
      visited: new Set(),
      loaded: 0,
      closed: 0,
      orbit: 0,
    }
  })
  const start = performance.now()
  let before = w.tanks.map((t) => ({ ...t })),
    previous = w.tanks.map((t) => t.material)
  for (let tick = 1; tick <= seconds * 60; tick++) {
    step(a)
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i],
        p = a.players[i],
        home = a.map.bases[i]
      if (p.bank > 0) r.first ??= Math.ceil(tick / 60)
      if (p.bank >= 60) r.unlock ??= Math.ceil(tick / 60)
      let stopped = true
      for (let j = 0; j < p.slots.length; j++) {
        const k = p.slots[j].id,
          t = w.tanks[k]
        if (!t) continue
        if (t.material > previous[k]) {
          r.units++
          if (dist(t, home) > 230) r.away++
        }
        previous[k] = t.material
        if (tick % 60 === 0) {
          const d = dist(t, home)
          const rel = geometry(w.side).delta
          const diff =
            Math.atan2(rel(t.y - home.y), rel(t.x - home.x)) -
            Math.atan2(rel(before[k].y - home.y), rel(before[k].x - home.x))
          if (d <= 230) r.orbit += Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff))) / (Math.PI * 2)
          if (t.material === 0 && before[k].material > 0) r.closed++
          if (tick <= 7200) r.max[j] = Math.max(r.max[j], Math.floor(d))
          const length = dist(t, before[k])
          if (length > 5) stopped = false
          r.path += length
          if (t.material) r.loaded++
          r.visited.add(Math.floor(t.x / 100) + ':' + Math.floor(t.y / 100))
          before[k] = { x: t.x, y: t.y, material: t.material }
        }
      }
      if (tick % 60 === 0) {
        r.stuck = stopped ? r.stuck + 1 : 0
        r.longest = Math.max(r.longest, r.stuck)
      }
    }
  }
  console.log(
    JSON.stringify({
      seed,
      seconds: +seconds,
      ms: Math.round(performance.now() - start),
      rows: rows.map((r, i) => ({
        ...r,
        visited: r.visited.size,
        path: Math.round(r.path),
        bank: Math.floor(a.players[i].bank),
      })),
    }),
  )
}
