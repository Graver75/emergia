import { test, expect } from 'vitest'
import { Recorder } from '../server/recorder.mjs'
import { newArena, join, deploy, step, recall, frame, unlock, account, migrate } from '../src/beta/arena'
import { trial } from '../src/episodes/replay'
import { create, actionWidth } from '../src/brain/net'
import { widthOf } from '../src/engine/design'
import { spawnSpore, accepts, load, unloadSpores } from '../src/engine/cargo'
import { session, command } from '../src/protocol/session'
import { snapshot } from '../src/protocol/snapshot'
import { filterName, sampleAmount, signalInfo } from '../src/ui/discovery'
import { armoredLoss, contactHit } from '../src/engine/combat'
import { observe } from '../src/engine/senses'
import { rates } from '../src/engine/state'
import { damageMigo } from '../src/engine/living'
import { objects, mote, move, execute } from '../src/engine/physics'
import { exportModel } from '../src/storage/codec'
import { research } from '../src/beta/tree'
import { geometry } from '../src/engine/geometry'
import { contactPairs } from '../src/engine/spatial'
import { unitCount } from '../src/ui/units'
import { control, position } from '../src/beta/operator'
import { stream, uniform } from '../src/engine/random'

function setup(id = 'belt', num = 1) {
  const a = newArena(8, id),
    w = a.w,
    p = join(a, 'mine', 'A')
  deploy(a, p, 0, num)
  w.walls = []
  w.ores = []
  w.loot = []
  for (const [i, t] of w.tanks.entries())
    Object.assign(t, { x: 200 + i * 50, y: 400, vx: 0, vy: 0, angle: 0 })
  return { a, p, w, t: w.tanks[0], other: w.tanks[1] }
}
function change(t, outputs, fields = [], extra = {}) {
  const s = structuredClone(t.l.b.s)
  Object.assign(s, { outputs, hidden: [4], ...extra })
  if (fields.length) {
    s.inputs.push('field')
    s.wires.push(...fields)
  }
  const b = (t.l.b = create(s, { seed: 12 }))
  t.action = new Float32Array(actionWidth(b))
  t.last = new Float32Array(widthOf(s.wires))
  return b
}

test.each(['cradle', 'belt', 'frontier'])(
  'collision, wrapping, shared contact limit and base protection in %s',
  (id) => {
    const { w, t, other } = setup(id, 2),
      p = rates(w)
    expect(other).toBeTruthy()
    const at = (x) => {
      Object.assign(t, { x, y: 400, vx: 56 })
      Object.assign(other, { x: (x + 20) % w.side, y: 400, vx: -56 })
      move(w, p)
    }
    w.bases[0] = { x: 500, y: 400 }
    at(500)
    expect(t.hp).toBe(100)
    at(w.side - 10)
    const lost = id === 'cradle' ? 0 : 20
    expect([t.hp, other.hp]).toEqual([100 - lost, 100 - lost])
    if (!lost) return
    w.ticks += 59
    contactHit(w, t, other)
    expect(t.hp).toBe(80)
    w.ticks++
    at(200)
    expect(t.hp).toBe(60)
    w.ticks += 60
    t.x = 200
    t.vx = 0
    t.vy = 125
    other.x = 220
    other.vx = 0
    other.vy = 125
    move(w, p)
    expect(t.hp).toBe(60)
  },
)

test('directional armor uses the incoming side and does not change automatic pickup', () => {
  const { t } = setup()
  for (const [mode, front, back] of [
    ['round', 15, 15],
    ['front', 10, 20],
    ['heavy', 10, 10],
    ['none', 20, 20],
  ]) {
    t.l.b.s.kit.armor = mode
    expect(armoredLoss(t, 5, 0, 20)).toBe(front)
    expect(armoredLoss(t, -5, 0, 20)).toBe(back)
  }
})

test('foreign pickup of spores, mixed fractional capacity, death, recovery by a factory unit and delivery', () => {
  const { a, p, w, t } = setup('frontier')
  const m = w.living.mobs.find((x) => x.kind === 'turret')
  damageMigo(w, { mob: m, k: 0 }, 100)
  const count = w.loot.length
  expect(count).toBeGreaterThan(0)
  expect(damageMigo(w, { mob: m, k: 0 }, 100)).toBe(0)
  expect(w.loot.length).toBe(count)
  t.material = 11.2
  for (const x of w.loot) Object.assign(x, { x: t.x, y: t.y })
  objects(w, rates(w))
  expect(t.spores ?? 0).toBe(0)
  t.material = 1.25
  objects(w, rates(w))
  expect(load(t)).toBe(1.25 + count)
  expect(account(a, p).migoDiscovered).toBe(false)
  t.hp = 0
  step(a)
  expect(p.migoDiscovered).toBe(false)
  expect(w.loot.filter((x) => x.spores)).toHaveLength(count)
  expect(w.loot.filter((x) => !x.spores && !x.ambient).reduce((s, x) => s + x.amount, 0)).toBeCloseTo(
    1.25,
  )
  const third = join(a, 'third', 'C')
  deploy(a, third, 0, 1)
  const courier = w.tanks[0]
  Object.assign(courier, { x: t.x, y: t.y })
  step(a)
  expect(courier.spores).toBe(count)
  expect(frame(a).sporeLoot).toHaveLength(0)
  expect(third.spores).toBe(0)
  expect(account(a, third).migoDiscovered).toBe(false)
  Object.assign(courier, w.bases[courier.species])
  step(a)
  step(a)
  expect(third.spores).toBe(count)
  expect(p.spores).toBe(0)
  expect(frame(a).players.map((x) => x.migoDiscovered)).toEqual([false, true])
  expect(account(a, third).migoDiscovered).toBe(true)
  expect(a.events.filter((e) => e[1] === 'spore_delivery')).toHaveLength(1)
})

test('practice delivery leaves the expedition and sensor vocabulary undiscovered', () => {
  const s = session(42)
  command(s, { op: 'livingLab', index: 0, worldId: 'frontier', chase: true })
  const w = s.runs[s.active]
  const t = w.tanks[0]
  t.spores = 1
  unloadSpores(w, t)
  expect(w.deliveredSpores).toBe(1)
  expect(w.sporeDeposits).toBeUndefined()
  w.popups.push({ reason: 'споры' }, { reason: 'Ми-Го' })
  const before = snapshot(s, t.id, false)
  const labels = before.catalog.wires.map((wire) => signalInfo(wire.index))
  const info = [before.envs, before.popups, before.catalog.wires, before.telemetry.inputs, labels]
  expect(JSON.stringify(info)).not.toMatch(/ми-го|спор|щупал|✺/i)
  expect(filterName('migo')).toBe('Неизвестное существо')
  expect(filterName('spore')).toBe('Неизвестный образец')
  expect(sampleAmount(1)).not.toContain('✺')
  const after = snapshot(s, t.id, true)
  expect(after.env.name).toContain('Погоня за спорами')
  expect(after.popups.map((p) => p.reason)).toEqual(['споры', 'Ми-Го'])
  expect(after.catalog.wires[108].label).toBe('Споры в мешке')
})

test('filter on actual contact requests only spores, one network read without a second GRU memory update', () => {
  const { w, t } = setup()
  const b = change(t, ['fx', 'fy', 'pickup'], [107, 108, 109, 110], { activations: ['gru'] })
  Object.values(b.p).forEach((v) => v.fill(0))
  b.p['hidden.0.weight'][b.s.wires.indexOf(110)] = 4
  b.p['policy_binary.weight'][0] = 8
  b.p['policy_binary.bias'][0] = -0.5
  b.memory = new Float32Array(4)
  const saved = b.memory.slice()
  t.material = 2
  mote(w, t)
  spawnSpore(w, t)
  w.ticks = 3
  objects(w, rates(w))
  expect(t.material).toBe(2)
  expect(t.spores).toBe(1)
  expect(b.memory).toEqual(saved)
  accepts(w, t, w.loot[0])
  expect(w.livingEvents.filter((x) => x.type === 'pickupDecision')).toHaveLength(2)
  expect(observe(w, t, 1, false)[55]).toBeCloseTo(0.25)
})

test('controlled healing spends only carried material, before collecting and unloading', () => {
  const { w, t } = setup()
  change(t, ['fx', 'fy', 'heal'])
  t.hp = 50
  spawnSpore(w, t)
  mote(w, t)
  objects(w, rates(w))
  expect([t.hp, t.material, t.spores]).toEqual([50, 1, 1])
  t.action[13] = 1
  for (let n = 0; n < 60; n++) objects(w, rates(w))
  expect(t.hp).toBeCloseTo(60)
  expect(t.material).toBeCloseTo(1 / 3)
  for (let n = 0; n < 60; n++) objects(w, rates(w))
  expect(t.hp).toBeCloseTo(65)
  expect(t.material).toBeCloseTo(0)
  expect(t.spores).toBe(1)
  t.hp = 0
  t.material = 1
  objects(w, rates(w))
  expect(t.hp).toBe(0)
})

test('lethal shot precedes unload, carrier death spills once, no spore charge on recall', () => {
  const { w, t, p, a } = setup()
  Object.assign(t, w.bases[t.species], { hp: 20, material: 2.25, spores: 2 })
  const before = p.bank
  w.shots.push({
    x: t.x,
    y: t.y,
    x0: t.x,
    y0: t.y,
    vx: 200,
    vy: 0,
    owner: -1,
    migo: true,
    damage: 20,
    left: 1,
  })
  step(a)
  expect(w.tanks).toHaveLength(0)
  expect([p.spores, p.bank]).toEqual([0, before])
  expect(p.migoDiscovered).toBe(false)
  recall(a, p)
  expect(w.loot.filter((m) => m.spores)).toHaveLength(2)
  expect(a.events.find((x) => x[1] === 'tank_death')[2]).toMatchObject({
    cause: 'migo',
    cargo: 2.25,
    spores: 2,
  })
})

test('recalling a carrier never reveals the sample, legacy technology stays intact', () => {
  const { a, p, t } = setup()
  t.spores = 1
  recall(a, p)
  expect(account(a, p)).toMatchObject({ spores: 0, migoDiscovered: false })
  delete p.migoDiscovered
  p.tech = ['relay']
  migrate(p)
  expect(account(a, p)).toMatchObject({ tech: ['relay'], migoDiscovered: false })
  p.spores = 1
  migrate(p)
  expect(account(a, p).migoDiscovered).toBe(true)
})

test('only spores pay for Assistant after discovery, no retroactive charge, no replay double spend', () => {
  const { a, p } = setup()
  p.bank = 20000
  p.tech = ['learning', 'orient']
  p.spores = 3
  expect(() => unlock(p, 'diagnose', p.revision)).toThrow(/Обновите/)
  expect(p.spores).toBe(3)
  p.spores = 0
  p.migoDiscovered = true
  expect(() => unlock(p, 'diagnose', p.revision)).toThrow(/спор/)
  p.spores = 1
  const rev = p.revision
  unlock(p, 'diagnose', rev)
  expect(() => unlock(p, 'diagnose', rev)).toThrow()
  expect([p.spores, p.bank]).toEqual([0, 20000])
  expect(account(a, p).migoDiscovered).toBe(true)
})

test('gun heat blocks shooting, cooling and recoil are independent of HP', () => {
  const { w, t } = setup()
  change(t, ['fx', 'fy', 'fire', 'turn'])
  const p = rates(w)
  t.action[3] = 1
  for (let i = 0; i < 4; i++) {
    execute(w, t, t.action, p)
    for (let n = 0; n < 90; n++) move(w, p)
  }
  expect(t.hp).toBe(100)
  expect(t.gunLocked).toBe(true)
  expect(t.shots).toBe(4)
  execute(w, t, t.action, p)
  expect(t.shots).toBe(4)
  for (let n = 0; n < 300; n++) move(w, p)
  execute(w, t, t.action, p)
  expect(t.shots).toBe(5)
})

test('spores flee at 24 units/s at close range, stop when left alone, and a courier can catch one', () => {
  const { w, t, a } = setup('frontier')
  const p = rates(w)
  spawnSpore(w, { x: t.x + 40, y: t.y })
  const [m] = w.loot
  const start = m.x
  for (let i = 0; i < 60; i++) objects(w, p)
  expect(m.x - start).toBeCloseTo(24)
  expect(m.y).toBeCloseTo(t.y)
  expect(frame(a).sporeLoot[0].slice(2)).toEqual([24, 0])
  const previous = m.x
  t.x = 600
  objects(w, p)
  expect(m.x).toBe(previous)
  expect(m.vx).toBe(0)
  t.x = 200
  for (let i = 0; i < 90 && !t.spores; i++) {
    t.x += 1
    objects(w, p)
  }
  expect(t.spores).toBe(1)
  expect(w.loot).not.toContain(m)
})

test('spore escape uses the seam, respects walls, ore and live operators', () => {
  const { w, t } = setup('frontier')
  const p = rates(w)
  t.x = w.side - 40
  spawnSpore(w, { x: 2, y: t.y })
  const [m] = w.loot
  objects(w, p)
  expect(m.x).toBeCloseTo(2.4)
  t.x = 200
  m.x = 249.95
  w.walls = [8 + 12 * (w.side / 32)]
  objects(w, p)
  expect(m.x).toBe(249.95)
  w.walls = []
  w.ores = [{ id: 1, chunks: [{ x: 266, y: t.y }] }]
  objects(w, p)
  expect(m.x).toBe(249.95)
  w.ores = []
  t.hp = 0
  objects(w, p, [{ x: 290, y: t.y, hp: 100 }])
  expect(m.x).toBeCloseTo(249.55)
})

test('recorded spore motion matches a deterministic re-simulation', () => {
  const { w, t, a } = setup('frontier')
  spawnSpore(w, { x: t.x + 64, y: t.y })
  const r = new Recorder()
  for (let i = 0; i < 44; i++) r.record(a, step)
  const c = JSON.parse(
    JSON.stringify(r.extract('mine', { tank: t.id }), (_, v) =>
      ArrayBuffer.isView(v) ? Array.from(v) : v,
    ),
  )
  const result = trial(c, { goal: 'free', start: 0, end: 43 })
  const replay = result.frames.at(-1).loot.find((row) => row[2])
  expect(replay[0]).toBeGreaterThan(264)
  const original = w.loot.find((m) => m.spores)
  expect(replay.slice(0, 2)).toEqual([original.x, original.y])
})

test('spore-only cargo counts for replay pickup and return without crediting material', () => {
  const { w, t, p, a } = setup('frontier')
  Object.assign(t, w.bases[t.species])
  spawnSpore(w, t)
  const before = p.bank
  const r = new Recorder()
  for (let i = 0; i < 44; i++) r.record(a, step)
  const c = JSON.parse(
    JSON.stringify(r.extract('mine', { tank: t.id }), (_, v) =>
      ArrayBuffer.isView(v) ? Array.from(v) : v,
    ),
  )
  const result = trial(c, { goal: 'home', start: 0, end: 43 })
  expect(result).toMatchObject({ ok: true, picked: 1, delivered: 1 })
  expect(p.spores).toBe(1)
  expect(p.bank).toBe(before)
})

test('mine a hole in a recorded vein and reproduce its disappearance in the replay', () => {
  const { w, t, p, a } = setup('cradle')
  p.tech = research.map((r) => r.id)
  const b = change(t, ['fx', 'fy', 'drill'])
  for (const v of Object.values(b.p)) v.fill(0)
  b.p['policy_binary.bias'][0] = 1
  p.models[0] = JSON.parse(exportModel(b))
  w.ores.push({
    id: w.obj++,
    chunks: [
      { x: t.x + 24, y: t.y },
      { x: t.x + 42, y: t.y },
    ],
  })
  const r = new Recorder()
  for (let i = 0; i < 44; i++) r.record(a, step)
  const c = JSON.parse(
    JSON.stringify(r.extract('mine', { tank: t.id }), (_, v) =>
      ArrayBuffer.isView(v) ? Array.from(v) : v,
    ),
  )
  const cut = c.frames.find((f) => f.oreUpdate)
  expect(cut.events.some((e) => e.type === 'drill')).toBe(true)
  expect(c.world.ores[0].chunks).toHaveLength(2)
  expect(cut.oreUpdate[0].chunks).toHaveLength(1)
  const result = trial(c, { goal: 'free', start: 0, end: 43 })
  expect(result.frames.at(-1).ores[0].chunks).toHaveLength(1)
})

test('mutable grid keeps exhaustive order even for clustered bodies crossing cells and seams', () => {
  const { wrap, delta } = geometry(1024)
  const rng = stream(47)
  const bodies = Array.from({ length: 200 }, (_, i) => ({
    x: wrap(uniform(rng) * 210 - 100),
    y: wrap(uniform(rng) * 210 - 100),
    i,
  }))
  const copy = structuredClone(bodies)
  const solve = (a, b) => {
    const x = delta(a.x - b.x),
      y = delta(a.y - b.y)
    if (x * x + y * y >= 40 * 40) return false
    a.x = wrap(a.x + Math.sign(x) * 8)
    b.x = wrap(b.x - Math.sign(x) * 8)
    a.y = wrap(a.y + Math.sign(y) * 5)
    b.y = wrap(b.y - Math.sign(y) * 5)
    return true
  }
  for (let n = 0; n < 6; n++) {
    contactPairs(bodies, 1024, 20, solve)
    for (let i = 0; i < copy.length; i++)
      for (let j = i + 1; j < copy.length; j++) solve(copy[i], copy[j])
    expect(bodies).toEqual(copy)
  }
})

test('ring filters distinguish a spore and a charging filament from closer material', () => {
  const { w, t } = setup('frontier')
  const b = change(t, ['fx', 'fy'], [108, 110, 117, 118, 119, 120, 121, 122, 123])
  mote(w, { x: t.x + 5, y: t.y })
  spawnSpore(w, { x: t.x + 10, y: t.y })
  b.s.kit.filters = ['spore']
  expect(observe(w, t, 1, false)[66]).toBeCloseTo(10 / b.s.kit.ring)
  const mob = w.living.mobs[0],
    limb = mob.limbs.find((l) => l.kind === 'gun')
  Object.assign(limb, { x: t.x + 40, y: t.y, charge: 0.75, hp: limb.maxHp / 2 })
  b.s.kit.filters = ['tentacle']
  const live = observe(w, t, 1, false)
  expect(live[122]).toBeCloseTo(0.75)
  expect(live[123]).toBeCloseTo(0.5)
  b.s.wires = b.s.wires.filter((i) => i > 106)
  expect(observe(w, t, 1, false)[122]).toBeCloseTo(0.75)
  limb.hp = 0
  expect(observe(w, t, 1, false)[122]).toBe(0)
})

test('projectiles reach a pilot, stop at a vein, and never let bank fall below protection', () => {
  const { a, w, p } = setup('frontier')
  p.tech = ['operator']
  p.bank = 31
  control(a, p, 'me', { op: 'operator', action: 'launch' })
  const op = position(p)
  function attack() {
    w.shots.push({
      x: op.x,
      y: op.y,
      x0: op.x,
      y0: op.y,
      vx: 150,
      vy: 0,
      owner: -1,
      migo: true,
      damage: 100,
      left: 1,
    })
    step(a)
  }
  w.ores.push({ id: w.obj++, chunks: [{ x: op.x, y: op.y }] })
  attack()
  expect(position(p).hp).toBe(100)
  w.ores = []
  attack()
  expect(position(p)).toBeUndefined()
  expect(p.bank).toBe(30)
  expect(a.events.filter((e) => e[1] === 'operator_death')).toHaveLength(1)
})

test('Russian plural forms for unit counts', () => {
  expect([1, 2, 5, 11, 21, 32, 50].map(unitCount)).toEqual([
    '1 юнит',
    '2 юнита',
    '5 юнитов',
    '11 юнитов',
    '21 юнит',
    '32 юнита',
    '50 юнитов',
  ])
})
