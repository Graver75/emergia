import { advanceSector, createSector, sectorView, type Sector } from '../../src/onboarding/sector'

// Compare launch points with the same finite field. Record the first tick of
// each crossing, even if a network-sized chunk contains several deliveries.
function flight(radius: number, speed: number, pause: boolean) {
  let state = createSector()
  const { base } = sectorView(state)
  for (const [i, unit] of state.units.entries()) {
    const angle = (i * 2 * Math.PI) / 3
    unit.x = base.x + radius * Math.cos(angle)
    unit.y = base.y + radius * Math.sin(angle)
    unit.vx = speed * Math.cos(angle)
    unit.vy = speed * Math.sin(angle)
  }
  const seconds: Record<number, number> = {}
  const started = performance.now()
  while (state.delivered < 100 && state.tick < 60 * 75) {
    const before = structuredClone(state)
    advanceSector(state, pause ? 37 : 300)
    for (const n of [1, 60, 100]) {
      if (before.delivered >= n || state.delivered < n) continue
      const crossing = structuredClone(before)
      while (crossing.delivered < n) advanceSector(crossing, 1)
      seconds[n] = +(crossing.tick / 60).toFixed(3)
    }
    if (pause) state = JSON.parse(JSON.stringify(state))
  }
  console.log({
    radius,
    speed,
    pause,
    seconds,
    delivered: state.delivered,
    benchMs: Math.round(performance.now() - started),
  })
  return state
}

for (const radius of [36, 48]) flight(radius, 50, false)
const uninterrupted = flight(42, 0, false)
if (
  uninterrupted.delivered !== 100 ||
  JSON.stringify(flight(42, 0, true)) !== JSON.stringify(uninterrupted)
)
  throw Error('Sector checkpoint diverged or the factory missed an item')

// Synchronous worst-case burst on a single thread, including restore, controls,
// simulation, checkpoint and response encoding. DB and HTTP are measured separately.
function burst(count: number, ticks: number) {
  const saves = Array.from({ length: count }, () => JSON.stringify(createSector()))
  const costs: number[] = []
  let checkpointBytes = 0,
    responseBytes = 0
  for (let i = 0; i < 21; i++) {
    const started = performance.now()
    for (let j = 0; j < count; j++) {
      const state: Sector = JSON.parse(saves[j])
      advanceSector(state, ticks)
      saves[j] = JSON.stringify(state)
      if (i) {
        checkpointBytes += saves[j].length
        responseBytes += JSON.stringify(sectorView(state)).length
      }
    }
    if (i) costs.push(performance.now() - started)
  }
  costs.sort((a, b) => a - b)
  console.log({
    count,
    ticks,
    medianMs: +costs[9].toFixed(2),
    p95Ms: +costs[18].toFixed(2),
    meanSaveBytes: Math.round(checkpointBytes / (20 * count)),
    meanResponseBytes: Math.round(responseBytes / (20 * count)),
  })
}
for (const count of [10, 50]) for (const ticks of [36, 90]) burst(count, ticks)
