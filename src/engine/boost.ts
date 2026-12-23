// All timers use simulation ticks (60 Hz), including in accelerated lessons.
export const boostDuration = 36
export const boostCooldown = 300
export const boosting = (ticks = 0) => ticks > boostCooldown
