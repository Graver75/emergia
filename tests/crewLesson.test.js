import { expect, test } from 'vitest'
import { create } from '../src/brain/net'
import { reward, rates, spawn, world } from '../src/engine/state'
import { addCrew, crewNet } from '../src/engine/crew'
import { installAdaptive, afterLessonTick } from '../src/engine/adaptive'
import { objects, mote, move } from '../src/engine/physics'
import { armoredLoss } from '../src/engine/combat'
import { renewVeins, renewalDelay } from '../src/engine/deposits'
import { drill } from '../src/engine/living'
import { initNests, damageMigo } from '../src/engine/migo'
import { spawnSpore } from '../src/engine/cargo'
import { kill, tick } from '../src/engine/loop'
import { command } from '../src/protocol/session'
import { checkpoint, importFile, verify } from '../src/storage/codec'
import courier from '../src/protocol/courier.json'
import { research } from '../src/beta/tree'

const ids = research.map((r) => r.id)
function net(seed) {
  const spec = structuredClone(courier.spec)
  spec.population = spec.seeded = 1
  spec.name = 'Версия ' + seed
  spec.hidden = [4 + seed]
  return create(spec, { seed })
}
const source = () => world(37, 'source', 'Источник', [net(0), net(1), net(2)])
const crew = { members: [2, 1], share: 0.6 }
function scene() {
  const w = world(52, 'practice-1', 'Полигон', [net(0)])
  for (const row of w.sheet.factors) row.on = false
  w.course = {
    id: 'a',
    thread: 'lesson',
    goal: 'delivery',
    index: 0,
    count: 2,
    picked: 0,
    cuts: 0,
    delivered: 0,
    reached: false,
    followMarker: false,
    returnHome: false,
  }
  spawn(w, 0, { x: 300, y: 400 })
  w.home = { x: 720, y: 500 }
  w.marker.targets = [0]
  return w
}
function ready(previous = source(), omit) {
  const w = scene()
  addCrew(w, crew, ids, previous, omit)
  return w
}
const session = (w) => ({
  runs: [w],
  active: 0,
  speed: 1,
  budget: 65,
  paused: true,
  reference: null,
  watch: null,
  notice: '',
})
const put = (m, t) => Object.assign(m, { x: t.x, y: t.y, vx: 0, vy: 0 })

test('the roster preserves source versions, shared starts and indices across paired races', () => {
  const lab = source()
  const original = structuredClone(lab.groups)
  const w = ready(lab)
  expect(w.groups.map((g) => g.b.s.name)).toEqual(['Версия 0', 'Версия 2', 'Версия 1'])
  expect(w.marker.targets).toEqual([0, 1, 2])
  expect(w.tanks.map((t) => t.colony)).toEqual([0, 0, 0])
  for (const omitted of [0, 1, 2]) {
    const reduced = ready(lab, omitted)
    expect(reduced.tanks).toEqual(w.tanks.filter((t) => t.species !== omitted))
    expect(reduced.stream).toEqual(w.stream)
    expect(reduced.groups[omitted].quota).toBe(0)
  }
  expect(lab.groups).toEqual(original)
  expect(() => addCrew(scene(), { members: [1, 2, 3] }, [], lab)).toThrow(/мест/)
  expect(() => addCrew(scene(), { members: [1, 1] }, ids, lab)).toThrow()
  expect(() => addCrew(scene(), { members: [1], share: 2 }, ids, lab)).toThrow()
  expect(() => addCrew(scene(), { members: [7] }, ids, lab)).toThrow()
})

test('all policies receive a conserved reward and train on independent rows, then transfer to the next stage', () => {
  const w = ready()
  tick(w)
  const scores = w.tanks.map((t) => t.score)
  const steps = w.tanks.map((t) => t.l.rows.at(-1))
  const before = steps.map((row) => row.reward)
  reward(w, w.tanks[1], 10, 'руда')
  expect(w.tanks.map((t, i) => t.score - scores[i])).toEqual([2, 6, 2])
  expect(steps.map((r, i) => r.reward - before[i])).toEqual([2, 6, 2])
  expect(w.crewState.members[1]).toMatchObject({ personal: 4, shared: 2 })
  expect(w.crewState.pool).toBe(6)
  reward(w, w.tanks[2], -5, 'урон')
  expect(w.crewState.pool).toBe(3)
  const initial = w.tanks.map((t) => structuredClone(t.l.b.p))
  for (let i = 0; i < 800; i++) tick(w)
  const next = ready(w)
  const reordered = scene()
  addCrew(reordered, { members: [1, 2] }, ids, w)
  expect(reordered.groups[1].b.p).toEqual(w.tanks[2].l.b.p)
  expect(reordered.groups[2].b.p).toEqual(w.tanks[1].l.b.p)
  for (const [i, t] of w.tanks.entries()) {
    expect(t.l.updates).toBeGreaterThan(0)
    expect(t.l.b.p).not.toEqual(initial[i])
    expect(crewNet(w, i)).toBe(t.l.b)
    expect(next.groups[i].b.p).toEqual(t.l.b.p)
    expect(next.tanks[i].l.b.p).not.toBe(t.l.b.p)
    expect(next.tanks[i].l.rows).toHaveLength(0)
    expect(next.tanks[i].l.updates).toBe(0)
  }
})

test('shows switch policies and advance the stage once per recorded demonstration', () => {
  const w = ready()
  const s = session(w)
  for (const g of w.groups) g.demo.practice.auto = false
  for (const t of w.tanks.slice(1)) {
    command(s, { op: 'teach', id: t.id, on: true })
    w.control = { fx: 1, fy: 0 }
    for (let i = 0; i < 10; i++) tick(w)
  }
  command(s, { op: 'teach', id: w.teacher, on: false })
  expect(w.course.demonstrations).toBe(2)
  expect(w.crewState.members.map((m) => m.demonstrations)).toEqual([0, 1, 1])
  expect(w.groups.map((g) => g.demo.replay.length > 0)).toEqual([false, true, true])
  expect(w.crewState.events.deliver).toBeUndefined()
})

test('a demonstration-only course never runs PPO but still learns from the selected teacher', () => {
  const w = ready()
  w.rewardsEnabled = false
  const before = structuredClone(w.tanks.map((t) => t.l.b.p))
  for (let i = 0; i < 800; i++) tick(w)
  expect(w.updates).toBe(0)
  expect(w.tanks.map((t) => t.l.rows.length)).toEqual([0, 0, 0])
  expect(w.tanks.map((t) => t.l.b.p)).toEqual(before)
  const s = session(w)
  const id = w.tanks[1].id
  command(s, { op: 'teach', id, on: true })
  w.control = { fx: 1, fy: 0 }
  for (let i = 0; i < 12; i++) tick(w)
  command(s, { op: 'teach', id, on: false })
  expect(w.groups[1].demo.replay.length).toBeGreaterThan(0)
  expect(w.tanks[1].l.b.p).not.toEqual(before[1])
  expect(w.tanks[0].l.b.p).toEqual(before[0])
  expect(w.tanks[2].l.b.p).toEqual(before[2])
})

test('from shared drill to delivery, including automatic healing and individual spore origin', () => {
  const w = ready()
  const [a, b, c] = w.tanks
  w.ores = [{ id: 725, chunks: [{ x: 326, y: 400, core: true, hasSpore: true }] }]
  put(b, { x: 352, y: 400 })
  for (let i = 0; i < 36; i++) drill(w, i < 9 ? a : b, 1)
  expect(w.crewState.members[0].events.work).toBeCloseTo(0.25)
  expect(w.crewState.members[1].events.work).toBeCloseTo(0.75)
  expect(w.crewState.events.sharedCut).toBe(1)
  const oreCount = w.loot.filter((m) => !m.spores).length
  put(c, { x: 660, y: 500 })
  c.hp = 92.5
  c.material = 2
  for (const m of w.loot) put(m, c)
  spawnSpore(w, c)
  objects(w, rates(w))
  expect(c.material).toBeCloseTo(oreCount + 1.5)
  expect(c.spores).toBe(2)
  expect(w.crewState.events.healCost).toBeCloseTo(0.5)
  const saved = importFile(checkpoint(session(w)), session(w)).runs[0]
  put(saved.tanks[2], saved.home)
  objects(saved, rates(saved))
  const delivered = saved.crewState.members[2].events
  expect(delivered).toMatchObject({ deliver: oreCount + 1.5, deliverSpore: 2, minedSporeDelivery: 1 })
  expect(delivered.minedDelivery).toBeCloseTo(oreCount - 0.5)
  expect(delivered.assistedDelivery).toBeCloseTo(oreCount - 0.5)
  expect(delivered.assistedSporeDelivery).toBeCloseTo(1)
  expect(saved.crewState.members[1].events.deliver).toBeUndefined()
  const lots = saved.livingEvents.find((e) => e.type === 'materialDelivery').lots
  expect(lots.find((l) => l.origin === 'ore').source).toBe(725)
  expect(lots.find((l) => l.origin === 'initial').amount).toBe(2)
  expect(saved.tanks[2].cargoLots).toHaveLength(0)
})

test('partial pickup leaves its residue, no reward is needed to count a full-bag contact', () => {
  const w = ready()
  const [a, b, c] = w.tanks
  w.rewardsEnabled = false
  b.material = 11.5
  w.ores = [{ id: 79, chunks: [{ x: 326, y: 400 }] }]
  for (let i = 0; i < 36; i++) drill(w, a, 1)
  w.loot = w.loot.slice(0, 1)
  put(b, { x: 610, y: 500 })
  put(w.loot[0], b)
  objects(w, rates(w))
  expect(w.loot[0].amount).toBeCloseTo(0.5)
  expect(w.loot[0].lots[0].amount).toBeCloseTo(0.5)
  expect(w.crewState.events.pickup).toBeCloseTo(0.5)
  mote(w, b)
  for (let i = 0; i < 3; i++) {
    w.ticks++
    objects(w, rates(w))
  }
  expect(w.crewState.events.fullContact).toBe(1)
  put(c, b)
  put(b, w.home)
  objects(w, rates(w))
  expect(w.crewState.members[1].events.minedDelivery).toBeCloseTo(0.5)
  put(c, w.home)
  objects(w, rates(w))
  expect(w.crewState.events.minedDelivery).toBeCloseTo(1)
  expect(w.crewState.events.deliver).toBeCloseTo(13.5)
})

test('spores from a killed Mi-Go retain the attacker, victim and life through a carrier death', () => {
  const w = ready()
  const [shooter, carrier, heir] = w.tanks
  w.living = { mobs: [], nests: [], nextRain: 99999, meteors: [], oreCap: 50 }
  initNests(w, w.living, { nest: { x: 800, y: 800 }, turret: { x: 650, y: 800 } })
  const mob = w.living.mobs[0]
  damageMigo(w, { k: 1, mob }, 100, shooter)
  expect(w.crewState.members[0].events).toMatchObject({ hit: 1, kill: 1 })
  const count = w.loot.length
  for (const m of w.loot) put(m, carrier)
  objects(w, rates(w))
  carrier.hp = 0
  kill(w, carrier)
  put(heir, carrier)
  objects(w, rates(w))
  expect(w.crewState.members[2].events.recover).toBe(count)
  put(heir, w.home)
  objects(w, rates(w))
  expect(w.crewState.members[2].events.killSporeDelivery).toBe(count)
  expect(w.crewState.members[2].events.assistedSporeDelivery).toBe(count)
  expect(w.livingEvents.find((e) => e.type === 'sporeDelivery').lots[0]).toMatchObject({
    source: mob.id,
    life: mob.life,
    droppedBy: { unit: carrier.id, species: 1 },
  })
})

test.each([true, false])(
  'choosing a spore requires declining simultaneous material, spore first %s',
  (sporeFirst) => {
    const w = ready()
    const [a] = w.tanks
    a.material = 11
    a.l.b.bin = [12]
    a.recordedPickup = true
    a.recordedContacts = [
      { spore: false, take: false },
      { spore: true, take: true },
    ]
    if (sporeFirst) spawnSpore(w, a)
    mote(w, a)
    if (!sporeFirst) spawnSpore(w, a)
    objects(w, rates(w))
    expect(w.crewState.events.choiceSpore).toBe(1)
    expect(a.spores).toBe(1)
    expect(w.loot.map((m) => m.kind)).toEqual(['material'])
  },
)

test('collisions count contact edges and frontal protection checks the actual hit direction', () => {
  const w = ready()
  const [a, b] = w.tanks
  a.angle = 0
  a.l.b.s.kit.armor = 'front'
  expect(armoredLoss(a, 1, 0, 20, w)).toBe(10)
  expect(armoredLoss(a, -1, 0, 20, w)).toBe(20)
  for (let i = 0; i < 2; i++) {
    put(a, { x: 300, y: 400 })
    put(b, { x: 328, y: 400 })
    move(w, rates(w))
  }
  expect(w.crewState.members[0].events).toMatchObject({ frontal: 1, collision: 1 })
  expect(w.crewState.members[1].events.collision).toBe(1)
})

test('only extended pickup range earns collector credit', () => {
  const w = ready()
  const [t] = w.tanks
  put(t, { x: 900, y: 900 })
  t.l.b.s.kit.mounts = ['collector']
  t.angle = -Math.PI / 4
  mote(w, { x: t.x + 40, y: t.y })
  mote(w, { x: t.x + 30, y: t.y })
  mote(w, t)
  objects(w, rates(w))
  expect(w.crewState.events.collector).toBe(1)
  expect(w.crewState.events.pickup).toBe(3)
})

test('a miner cannot score a blocked renewal until the crystals grow back', () => {
  const w = ready()
  installAdaptive(w, { rules: [{ title: 'Жила', metric: 'regrown', value: 1 }] }, ids)
  const [a] = w.tanks
  w.ores = [{ id: 72, chunks: [{ x: 326, y: 400 }] }]
  for (let i = 0; i < 36; i++) drill(w, a, 1)
  w.ticks += renewalDelay
  renewVeins(w)
  expect(w.crewState.events.regrown).toBeUndefined()
  for (const t of w.tanks) put(t, w.home)
  w.ticks += 60
  renewVeins(w)
  expect(w.crewState.members[0].events.regrown).toBe(1)
  expect(w.ores[0].chunks).toEqual([{ x: 326, y: 400 }])
})

test('only a charging gun severed before firing earns interruption credit', () => {
  const w = ready()
  w.living = { mobs: [], nests: [], nextRain: 99999, meteors: [], oreCap: 50 }
  initNests(w, w.living, { nest: { x: 800, y: 800 }, turret: { x: 650, y: 800 } })
  const mob = w.living.mobs[0]
  const [gun, sense] = mob.limbs
  gun.charge = 0.5
  damageMigo(w, { k: 1, mob, limb: gun }, 10, w.tanks[0])
  expect(w.crewState.events.tentacle).toBeUndefined()
  damageMigo(w, { k: 1, mob, limb: gun }, 10, w.tanks[0])
  damageMigo(w, { k: 1, mob, limb: sense }, 20, w.tanks[0])
  expect(w.crewState.members[0].events).toMatchObject({ tentacle: 2, chargingTentacle: 1 })
})

test('two six-unit trips pass a shared total but cannot pass a twelve-unit trip, restart keeps the team', () => {
  const w = ready()
  const s = session(w)
  installAdaptive(
    w,
    {
      replace: true,
      rules: [
        { title: 'Вместе', metric: 'deliver', scope: 'team', value: 12 },
        { title: 'За один раз', metric: 'trip', scope: 'any', value: 12 },
        { title: 'Каждый', metric: 'deliver', scope: 'all', value: 6 },
      ],
    },
    ids,
  )
  for (const t of w.tanks.slice(0, 2)) {
    t.material = 6
    put(t, w.home)
  }
  objects(w, rates(w))
  afterLessonTick(w)
  expect(w.adaptive.progress.map((p) => p.count)).toEqual([1, 0, 0])
  const positions = w.crewState.members.map((m) => m.start)
  command(s, { op: 'restart' }, ids)
  const next = s.runs[0]
  expect(next.crew).toEqual(crew)
  expect(next.crewState.events).toEqual({})
  expect(next.adaptive.progress.map((p) => p.count)).toEqual([0, 0, 0])
  for (const [i, t] of next.tanks.entries()) expect(t).toMatchObject(positions[i])
  expect(verify(s)).toBe(s)
})
