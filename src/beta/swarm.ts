// Additional hangars no longer multiply every resource by the number of berths.
export const expansions = [
  { id: 'pop4', level: 'IV', cost: 8500, count: 12, mass: 210, energy: 150, compute: 36000 },
  { id: 'pop5', level: 'V', cost: 14000, count: 20, mass: 275, energy: 190, compute: 47000 },
  { id: 'pop6', level: 'VI', cost: 22000, count: 32, mass: 360, energy: 245, compute: 62000 },
  { id: 'pop7', level: 'VII', cost: 35000, count: 50, mass: 470, energy: 315, compute: 80000 },
] as const
export const swarmLimit = expansions[expansions.length - 1].count
type Resources = { mass: number; energy: number; compute: number }
type Budget = Resources & { count: number }
export function swarmBudget(ids: string[]): Budget {
  const count = ids.includes('pop3') ? 8 : ids.includes('pop2') ? 5 : ids.includes('pop1') ? 4 : 3
  const base = [...expansions].reverse().find((t) => ids.includes(t.id)) ?? {
    count,
    mass: Math.ceil(20.92 * count),
    energy: Math.ceil(15.58 * count),
    compute: 3570 * count,
  }
  const cap = (key: keyof Resources) => (ids.includes(key) ? (base[key] * 115) / 100 : base[key])
  return { count: base.count, mass: cap('mass'), energy: cap('energy'), compute: cap('compute') }
}

type Unit = { mass: number; energy: number; load: number }
export function usageWith(used: Resources, unit: Unit, count: number): Resources {
  return {
    mass: used.mass + unit.mass * count,
    energy: used.energy + unit.energy * count,
    compute: used.compute + unit.load * count,
  }
}

// Same calculation for preview, API validation and the assistant. The epsilon
// only compensates for floating-point sums exactly at a budget boundary.
export function capacity(b: Budget, used: Resources, occupied: number, unit: Unit) {
  const left = (limit: number, cost: number) =>
    cost > 0 ? Math.max(0, Math.floor((limit + 1e-8) / cost)) : Infinity
  const caps = {
    места: Math.max(0, b.count - occupied),
    масса: left(b.mass - used.mass, unit.mass),
    энергия: left(b.energy - used.energy, unit.energy),
    вычисления: left(b.compute - used.compute, unit.load),
  }
  const count = Math.min(...Object.values(caps))
  return { count, limits: Object.keys(caps).filter((k) => caps[k as keyof typeof caps] === count) }
}
export const emptyUsage = { mass: 0, energy: 0, compute: 0 }
