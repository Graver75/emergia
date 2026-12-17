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
const learned = trained()
const presets = ['factory', 'personal', 'light', 'compute']

const a = newArena()
const players = presets.map((name, i) => {
  const p = join(a, String(i), name)
  p.tech = research.map((r) => r.id)
  if (i) {
    const model = structuredClone(i === 1 ? learned : starter)
    if (i === 2) Object.assign(model.spec.kit, { hull: 6, radius: 12 })
    if (i === 3) Object.assign(model.spec.kit, { core: 9000, hz: 20 })
    publish(p, model)
  }
  deploy(a, p, p.models.length - 1, 3)
  return p
})
for (let t = 1; t <= 216000; t++) {
  step(a)
  if (t % 18000 === 0)
    console.log(JSON.stringify({ minutes: t / 3600, bank: players.map((p) => Math.floor(p.total)) }))
}
