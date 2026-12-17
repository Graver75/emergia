import { newArena, join, publish, deploy, step } from '../../src/beta/arena.ts'
import { starter } from '../../src/beta/policy.ts'
import { research, ready } from '../../src/beta/tree.ts'
import { readFileSync } from 'node:fs'
import { recorded } from './directions.ts'
import { command, session } from '../../src/protocol/session.ts'
import { tick } from '../../src/engine/loop.ts'
import { world } from '../../src/engine/state.ts'
import { create } from '../../src/brain/net.ts'
import { exportModel } from '../../src/storage/codec.ts'
function trained() {
  const s = session(821)
  s.runs = [world(821, 'material', 'lab', [create(structuredClone(starter.spec), { seed: 905 })])]
  for (const row of [...s.runs[0].sheet.rewards, ...s.runs[0].sheet.penalties]) row.on = false
  command(s, { op: 'drill', index: 0, loaded: false, distance: 100, auto: true, flash: true })
  const w = s.runs[1]
  for (const key of recorded.join('').split('').map(Number)) {
    command(s, { op: 'control', control: { fx: 0, fy: 0 } })
    tick(w)
    command(s, {
      op: 'control',
      control: { fx: ((key - 1) % 3) - 1, fy: 1 - Math.floor((key - 1) / 3) },
    })
    for (let j = 0; j < 30; j++) tick(w)
  }
  command(s, { op: 'teach', id: w.tanks[0].id, on: false })
  while (w.groups[0].demo.practice.remaining) tick(w)
  return JSON.parse(exportModel(w.groups[0].b))
}
const learned = process.argv[2] ? null : trained()
const presets = ['factory', 'personal', 'light', 'compute']
if (process.argv[2]) {
  const rows = readFileSync(process.argv[2], 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((x) => JSON.parse(x))
  for (const [i, name] of presets.entries()) {
    const sample = rows.map(({ income, start }) => {
      const rate = income[i] / 2,
        first = start[i] / 2
      const order = [],
        time = []
      const distribution = [0, 0, 0, 0, 0]
      let minutes = 0
      while (order.length < 50) {
        const choices = research.filter(
          (t) => !order.includes(t.id) && ready(t, order, ['cargo', 'sparse', 'lean']),
        )
        const price = (t) => t.cost * (t.branch === [0, 3, 2, 1][i] ? 0.78 : 1)
        const t = choices.sort((a, b) => price(a) - price(b))[0]
        const capacity = order.includes('pop3')
          ? 1
          : order.includes('pop2')
            ? 0.4
            : order.includes('pop1')
              ? 0.2
              : 0
        const duration = t.cost / Math.max(0.01, first + (rate - first) * capacity)
        minutes += duration
        if (minutes <= 60) distribution[t.branch]++
        order.push(t.id)
        time.push(minutes)
      }
      return [
        first,
        rate,
        time[0],
        time.filter((m) => m <= 15).length,
        time.filter((m) => m <= 60).length,
        time[49] / 60,
        rate * 90,
        ...distribution,
      ]
    })
    const quantile = (q) =>
      sample[0].map((_, k) =>
        Number(
          sample
            .map((row) => row[k])
            .sort((a, b) => a - b)
            [Math.floor(q * (sample.length - 1))].toFixed(2),
        ),
      )
    console.log(
      name,
      sample.length,
      JSON.stringify({ p10: quantile(0.1), median: quantile(0.5), p90: quantile(0.9) }),
    )
  }
} else
  for (let seed = 0; seed < 30; seed++) {
    function run(start) {
      const a = newArena(71831 + seed)
      const players = presets.map((_, j) => {
        const i = (j + seed) % 4
        const p = join(a, String(j), presets[i])
        const model = structuredClone(i === 1 ? learned : starter)
        if (!start) p.tech = research.map((t) => t.id)
        if (i && !start) {
          if (i === 2) Object.assign(model.spec.kit, { hull: 6, radius: 12 })
          if (i === 3) Object.assign(model.spec.kit, { core: 9000, hz: 20 })
          publish(p, model)
        }
        for (let k = 0; k < 8; k++) {
          try {
            deploy(a, p, p.models.length - 1, 1)
          } catch {
            break
          }
        }
        if (!p.slots.length) throw Error('empty')
        return p
      })
      for (let t = 0; t < 7200; t++) step(a)
      return presets.map((name) => players.find((p) => p.name === name).total)
    }
    console.log(JSON.stringify({ seed, start: run(true), income: run(false) }))
  }
