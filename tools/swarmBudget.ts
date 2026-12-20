// Offline report using actual model costs and expedition budgets. Bundle with esbuild.
import { capacity, emptyUsage, usageWith } from '../src/beta/swarm'
import { budget, research, starter, validateSpecies } from '../src/beta/policy'
import { validate, type Spec } from '../src/brain/net'

const all = research.map(({ id }) => id)
const courier = starter.spec
function tank(name: string, kit: Partial<NonNullable<Spec['kit']>>, overrides: Partial<Spec> = {}) {
  const spec: Spec = { ...courier, name, kit: { ...courier.kit!, ...kit }, ...overrides }
  validate(spec)
  const { mass, energy, load, hz } = validateSpecies(spec, all)
  return { name, mass, energy, load, hz }
}
const small = tank('Малый', { hull: 6, radius: 12 })
const regular = tank('Курьер', {})
const heavyBody = { hull: 24, core: 9000, thrust: 450 }
const large = tank('Тяжёлый', heavyBody, { hidden: [16, 16], activations: ['tanh', 'tanh'] })
const scout = tank('Тяжёлый с лидаром', heavyBody, {
  inputs: [...courier.inputs, 'lidar'],
  wires: [...courier.wires, ...Array.from({ length: 10 }, (_, i) => 97 + i)],
  hidden: [16, 16],
  activations: ['tanh', 'tanh'],
})
const fleets = [small, regular, large, scout]
type Limits = ReturnType<typeof budget>
function remaining(b: Limits, tank: typeof small, occupied: (typeof small)[] = []) {
  const used = occupied.reduce((total, t) => usageWith(total, t, 1), emptyUsage)
  return capacity(b, used, occupied.length, tank).count
}
const upgraded = budget(all)
const cases = {
  'Расширение III · все бонусы': budget(['pop3', 'energy', 'mass', 'compute']),
  'Расширение IV': budget(['pop4']),
  'Расширение V': budget(['pop5']),
  'Расширение VI': budget(['pop6']),
  'Расширение VII': budget(['pop7']),
  'Расширение VII · все бонусы': upgraded,
}
console.table(fleets)
console.table(
  Object.entries(cases).map(([stage, limits]) => ({
    stage,
    ...limits,
    ...Object.fromEntries(fleets.map((t) => [t.name, remaining(limits, t)])),
  })),
)
console.table(
  [0, 4, 8, 10, remaining(upgraded, scout)].map((heavy) => ({
    heavy,
    small: remaining(upgraded, small, Array(heavy).fill(scout)),
  })),
)
