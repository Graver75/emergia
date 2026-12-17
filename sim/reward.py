from __future__ import annotations

import config


def approach_reward(closed: float, distance: float, radius: float, gain: float) -> float:
    """Small reward for moving closer. It grows as the item gets nearer."""
    if closed <= 0.0 or distance < 0.0 or distance >= radius or radius <= 0.0 or gain <= 0.0:
        return 0.0
    closeness = 1.0 - distance / radius
    return gain * closed * (0.35 + 1.65 * closeness)


def interval_reward(
    fuel: float = 0.0,
    material: float = 0.0,
    ore: float = 0.0,
    friendly_damage: float = 0.0,
    damage_taken: float = 0.0,
    splits: float = 0.0,
    death: float = 0.0,
) -> float:
    """Compute reward for an interval without mutating simulation state."""
    return (
        config.REWARD_FUEL * fuel
        + config.REWARD_MATERIAL * material
        + config.REWARD_ORE_OWN * ore
        - config.PENALTY_FRIENDLY_DAMAGE * friendly_damage
        - config.PENALTY_DAMAGE_TAKEN * damage_taken
        + config.REWARD_SPLIT * splits
        - config.PENALTY_DEATH * death
    )
