export function repairQuote(d: { mass: number; energy: number; load: number }) {
  const hull = (1.5 * d.mass) / 17.3,
    energy = (0.75 * d.energy) / 7.14,
    compute = (0.75 * d.load) / 920
  const price = Math.min(25, Math.max(1, Math.round(hull + energy + compute)))
  return { price, seconds: Math.min(120, 30 + 5 * price), hull, energy, compute }
}
export function operatorPrice(tech: string[]) {
  const upgrades = { optics1: 1, optics2: 2, drive1: 1, drive2: 2, relay: 3, marker: 1 }
  return Object.entries(upgrades).reduce(
    (sum, [key, value]) => sum + (tech.includes(key) ? value : 0),
    5,
  )
}
export function secondsLeft(deadline = 0, now = Date.now()) {
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}
export function stopped(deadlines: number[] | undefined, now = Date.now()) {
  return (deadlines ?? []).filter((t) => t > now)
}
