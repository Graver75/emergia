// Recorded and re-simulated poses share the same optional equipment fields.
// Keep the first 13 positions compatible with existing episodes.
export function episodePose(t, living) {
  const pose = [t.id, t.x, t.y, t.angle, t.material, t.hp, Math.hypot(t.vx, t.vy), +!!t.hullContact]
  if (living || t.sawAngle != null)
    pose.push(t.spores ?? 0, t.drillHeat ?? 0, t.gunHeat ?? 0, +!!t.drillLocked, +!!t.gunLocked)
  if (t.sawAngle != null) pose.push(t.sawAngle, t.sawPower ?? 0)
  return pose
}
