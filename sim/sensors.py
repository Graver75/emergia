from __future__ import annotations

import math

import numpy as np

import config
from .space import wrap_delta

SECTORS = config.SECTOR_COUNT
CHANNELS = 6
PROPRIOCEPTION = 18
OBS_SIZE = config.OBSERVATION_FRAME


def _relative_angle(angle: float) -> float:
    return (angle + math.pi) % (2.0 * math.pi) - math.pi


def observe(world, tank, sector_shift: int = 0) -> np.ndarray:
    """Return a 162-element float32 observation frame."""
    frame = np.zeros(OBS_SIZE, dtype=np.float32)
    blocks = frame[: SECTORS * CHANNELS].reshape(SECTORS, CHANNELS)

    objects = []
    for ore in getattr(world, "ores", ()):
        if not ore.alive:
            continue
        pieces = getattr(ore, "chunks", None)
        if pieces is None or len(pieces) == 0:
            objects.append((ore.pos, 0))
        else:
            for piece in pieces:
                objects.append((piece, 0))
    for loot in getattr(world, "loot", ()):
        if loot.alive:
            objects.append((loot.pos, 1 if loot.kind == "fuel" else 2))
    for other in getattr(world, "tanks", ()):
        if other is tank or not other.alive:
            continue
        objects.append((other.pos, 4 if other.species == tank.species else 3))
    for bullet in getattr(world, "bullets", ()):
        if bullet.alive:
            objects.append((bullet.pos, 5))

    radius = float(getattr(world, "sensor_radius", config.VISION_RADIUS))
    radius = max(radius, 1e-9)
    position = np.asarray(tank.pos, dtype=np.float64)
    heading = float(tank.angle)

    for pos, channel in objects:
        delta = wrap_delta(np.asarray(pos, dtype=np.float64) - position)
        distance = float(np.linalg.norm(delta))
        if distance <= 1e-9 or distance > radius:
            continue
        relative = _relative_angle(math.atan2(float(delta[1]), float(delta[0])) - heading)
        if relative < -math.pi / 3.0:
            sector = 12 + int((relative + math.pi / 3.0) / (math.pi / 9.0))
        elif relative <= math.pi / 3.0:
            sector = int((relative + math.pi / 3.0) / (math.pi / 18.0))
        else:
            sector = 18 + int((relative - math.pi / 3.0) / (math.pi / 9.0))
        sector = min(max(sector, 0), SECTORS - 1)
        value = max(0.0, 1.0 - distance / radius)
        blocks[sector, channel] = max(blocks[sector, channel], value)

    shift = int(sector_shift) % SECTORS
    if shift:
        blocks[:] = np.roll(blocks, shift, axis=0)

    frame[-PROPRIOCEPTION:] = _proprioception(world, tank)
    return frame


def _proprioception(world, tank) -> np.ndarray:
    result = np.zeros(PROPRIOCEPTION, dtype=np.float32)
    result[0] = np.clip(float(tank.hp) / config.TANK_CAPACITY_HP, 0.0, 1.0)
    result[1] = np.clip(float(tank.fuel) / config.TANK_CAPACITY_FUEL, 0.0, 1.0)
    result[2] = np.clip(float(tank.material) / config.TANK_CAPACITY_MATERIAL, 0.0, 1.0)

    cosine = math.cos(float(tank.angle))
    sine = math.sin(float(tank.angle))
    velocity = np.asarray(tank.vel, dtype=np.float64)
    result[3] = np.clip((velocity[0] * cosine + velocity[1] * sine) / config.MAX_SPEED, -1.0, 1.0)
    result[4] = np.clip((-velocity[0] * sine + velocity[1] * cosine) / config.MAX_SPEED, -1.0, 1.0)
    result[5] = np.clip(float(tank.shot_cd) / config.SHOT_COOLDOWN, 0.0, 1.0)
    result[6] = np.clip(float(tank.heal_cd) / config.HEAL_COOLDOWN, 0.0, 1.0)
    result[7] = np.clip(float(tank.split_cd) / config.SPLIT_COOLDOWN, 0.0, 1.0)

    result[8:12] = 0.0
    result[12:18] = _touches(world, tank)
    return result


def _touches(world, tank) -> np.ndarray:
    """1 when the hull overlaps ore, an ally, an enemy, a bullet, material, or fuel."""
    touches = np.zeros(6, dtype=np.float32)
    pos = np.asarray(tank.pos, dtype=np.float64)
    body = config.TANK_RADIUS
    for ore in getattr(world, "ores", ()):
        if not ore.alive:
            continue
        pieces = getattr(ore, "chunks", None)
        if pieces is None or len(pieces) == 0:
            pieces = (ore.pos,)
        if any(float(np.linalg.norm(wrap_delta(piece - pos))) <= body + config.ORE_RADIUS for piece in pieces):
            touches[0] = 1.0
            break
    for other in getattr(world, "tanks", ()):
        if other is tank or not other.alive:
            continue
        if float(np.linalg.norm(wrap_delta(other.pos - pos))) > body * 2.0:
            continue
        if other.species == tank.species:
            touches[1] = 1.0
        else:
            touches[2] = 1.0
    for bullet in getattr(world, "bullets", ()):
        if bullet.alive and float(np.linalg.norm(wrap_delta(bullet.pos - pos))) <= body + config.BULLET_RADIUS:
            touches[3] = 1.0
            break
    for item in getattr(world, "loot", ()):
        if not item.alive:
            continue
        if item.kind == "material" and float(np.linalg.norm(wrap_delta(item.pos - pos))) <= body + config.ORE_DROP_RADIUS:
            touches[4] = 1.0
        elif item.kind == "fuel" and float(np.linalg.norm(wrap_delta(item.pos - pos))) <= body + config.FUEL_BUBBLE_RADIUS:
            touches[5] = 1.0
    return touches


def stack_observations(previous: np.ndarray, current: np.ndarray) -> np.ndarray:
    """Stack consecutive frames in chronological order into a network input."""
    previous = np.asarray(previous, dtype=np.float32)
    current = np.asarray(current, dtype=np.float32)
    if previous.shape != (OBS_SIZE,) or current.shape != (OBS_SIZE,):
        raise ValueError(f"expected two ({OBS_SIZE},) frames")
    return np.concatenate((previous, current)).astype(np.float32, copy=False)
