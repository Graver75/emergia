// Use a fixed scale across frames. A large weight on a different connection
// must not make a smaller contribution disappear when the cargo changes.
export function signalLink(product: number) {
  const magnitude = Math.abs(product)
  // A perpendicular direction can be cos(π/2) rather than exactly zero.
  if (magnitude < 1e-6) return { color: '#5487ac', opacity: 0.24, width: 0.85, active: false }
  const strength = Math.sqrt(magnitude / (magnitude + 0.8))
  return {
    color: product > 0 ? '#66f4d2' : '#ff927f',
    opacity: 0.24 + 0.73 * strength,
    width: 0.9 + 2.2 * strength,
    active: true,
  }
}
