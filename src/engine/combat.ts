import { geometry } from './geometry'
import { damage, type Tank, type World, type Point } from './state'
import { recordLiving } from './cargo'
import { recordLessonEvent } from './adaptive'

// A frontal plate protects a 120° sector centred on the nose.
export function armoredLoss(t: Tank, fromX: number, fromY: number, amount: number, w?: World) {
  const armor = t.l.b.s.kit?.armor
  const forward = Math.cos(t.angle) * fromX + Math.sin(t.angle) * fromY
  const covered = forward >= 0.5 * Math.hypot(fromX, fromY)
  if (w && armor === 'front' && covered && amount > 0 && t.hp > 0)
    recordLessonEvent(w, t, 'frontal', 1, t)
  const reduction =
    armor === 'heavy' ? 0.5 : armor === 'round' ? 0.25 : armor === 'front' && covered ? 0.5 : 0
  return Math.min(Math.max(0, t.hp), amount * (1 - reduction))
}

export function contactHit(w: World, t: Tank, source: Point, speed?: number) {
  if ((t.contactReady ?? 0) > w.ticks || t.hp <= 0) return
  const { delta } = geometry(w.side)
  const loss = armoredLoss(t, delta(source.x - t.x), delta(source.y - t.y), 20, w)
  damage(w, t, loss)
  t.contactReady = w.ticks + 60
  if (t.hp <= 0) t.deathCause = 'contact'
  recordLiving(w, { type: 'collision', unit: t.id, speed, loss, hp: t.hp })
}

export function atBase(w: World, t: Tank) {
  const base = w.bases?.[t.species] ?? w.home
  return base && geometry(w.side).dist(t, base) <= 64
}
