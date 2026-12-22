// Bundle with esbuild --platform=node and run with Node. Each generation plays
// on a fresh instance of the same 12 maps, with four colonies of three units.
import { deploy, join, newArena, step } from '../../src/beta/arena'
import { starter, unpack } from '../../src/beta/policy'
import { stats } from '../../src/engine/design'
import { advanceSector, createSector } from '../../src/onboarding/sector'
import original from '../../src/protocol/courier-v1.json'

function measure(model: typeof starter) {
  const net = unpack(model, [])
  const sector = advanceSector(createSector(), 90 * 60, model)
  const delivered: number[] = []
  for (let seed = 94625; seed < 94637; seed++) {
    const arena = newArena(seed, 'cradle')
    const owners = Array.from({ length: 4 }, (_, i) => {
      const owner = join(arena, String(i), 'user' + i)
      owner.models[0] = structuredClone(model)
      deploy(arena, owner, 0, 3)
      return owner
    })
    for (let tick = 0; tick < 120 * 60; tick++) step(arena)
    for (const owner of owners) delivered.push(+owner.bank.toFixed(2))
  }
  return {
    links: stats(net.s).links,
    sectorSeconds: sector.delivered === 100 ? sector.tick / 60 : null,
    successful: delivered.filter((n) => n > 0).length,
    fleets: delivered.length,
    meanDelivered: delivered.reduce((sum, n) => sum + n, 0) / delivered.length,
  }
}

console.table({
  original: measure({
    ...starter,
    spec: original.spec as typeof starter.spec,
    weights: original.weights,
  }),
  current: measure(starter),
})
