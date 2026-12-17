"""Observation for the locked tank network: dome, memory, touches, body, close ring."""

from __future__ import annotations

import math

import numpy as np

import config
from .space import wrap_delta

DOME_RADIUS = config.SENSOR_DOME_RADIUS
DOME_HALF = math.radians(config.SENSOR_DOME_HALF)
SLOT_WIRES = 7
SLOTS = 3
DOME_SIZE = SLOT_WIRES * SLOTS
TOUCH_WIRES = 4
TOUCHES = 3
TOUCH_SIZE = TOUCH_WIRES * TOUCHES
BODY_SIZE = 6
RING_RADIUS = config.SENSOR_RING_RADIUS
RING_WIRES = 9
RING_SLOTS = 3
RING_SIZE = RING_WIRES * RING_SLOTS
OBS_SIZE = DOME_SIZE * 2 + TOUCH_SIZE + BODY_SIZE + RING_SIZE


def _keep_nearest(dist: np.ndarray, groups: np.ndarray) -> np.ndarray:
    """One point per ore vein: the closest chunk. Other groups stay."""
    if groups is None or len(groups) == 0 or not np.any(groups >= 0):
        return dist
    dist = np.array(dist, copy=True)
    for gid in np.unique(groups):
        if gid < 0:
            continue
        mask = groups == gid
        scored = np.where(mask, dist, np.inf)
        best = int(np.argmin(scored))
        kept = float(scored[best])
        dist[mask] = np.inf
        dist[best] = kept
    return dist


def _wrap(angle: float) -> float:
    return (angle + math.pi) % (2.0 * math.pi) - math.pi


def _tables(world):
    key = int(getattr(world, "ticks", -1))
    cached = getattr(world, "_sense_tables", None)
    if cached is not None and cached[0] == key:
        return cached[1]
    positions = []
    kinds = []
    species = []
    groups = []
    for ore in getattr(world, "ores", ()):
        if not ore.alive:
            continue
        pieces = getattr(ore, "chunks", None)
        if pieces is None or len(pieces) == 0:
            pieces = [ore.pos]
        for piece in pieces:
            positions.append(np.asarray(piece, dtype=np.float64))
            kinds.append(0)
            species.append(-1)
            groups.append(int(ore.ident))
    for loot in getattr(world, "loot", ()):
        if not loot.alive:
            continue
        if loot.kind != "material":
            continue
        kind = 4
        positions.append(np.asarray(loot.pos, dtype=np.float64))
        kinds.append(kind)
        species.append(-1)
        groups.append(-1)
    tank_at = len(positions)
    for other in getattr(world, "tanks", ()):
        if not other.alive:
            continue
        positions.append(np.asarray(other.pos, dtype=np.float64))
        kinds.append(-1)
        species.append(int(other.species))
        groups.append(-1)
    bullet_at = len(positions)
    size = float(config.ARENA_SIZE)
    for bullet in getattr(world, "bullets", ()):
        if not bullet.alive:
            continue
        pos = np.asarray(bullet.pos, dtype=np.float64)
        if int(bullet.owner_id) < 0 and (
            float(pos[0]) < 0.0 or float(pos[1]) < 0.0 or float(pos[0]) > size or float(pos[1]) > size
        ):
            continue
        positions.append(pos)
        kinds.append(3)
        species.append(-1)
        groups.append(-1)
    ident_at = []
    for other in getattr(world, "tanks", ()):
        if other.alive:
            ident_at.append(int(other.ident))
    if positions:
        pos = np.stack(positions)
    else:
        pos = np.zeros((0, 2), dtype=np.float64)
    tables = {
        "pos": pos,
        "kind": np.asarray(kinds, dtype=np.int8),
        "species": np.asarray(species, dtype=np.int8),
        "tank_at": tank_at,
        "bullet_at": bullet_at,
        "tank_ids": np.asarray(ident_at, dtype=np.int32),
        "groups": np.asarray(groups, dtype=np.int32),
    }
    world._sense_tables = (key, tables)
    return tables


def _ray_circle_near(dist: float, relative: float, edge: float, radius: float):
    """Nearest positive distance along a dome-edge ray that meets the disc."""
    cosine = math.cos(relative - edge)
    disc = cosine * cosine * dist * dist - (dist * dist - radius * radius)
    if disc < 0.0:
        return None
    root = math.sqrt(disc)
    near = dist * cosine - root
    if near < 0.0:
        near = dist * cosine + root
    if near < 0.0:
        return None
    return near


def _sense_radius(world, kind: str) -> float:
    """Current sensor radius. Distance wires stay 0 at the hull and 1 at this edge."""
    reach = getattr(world, "sensor_reach", None)
    if callable(reach):
        return float(reach(kind))
    base = config.SENSOR_RING_RADIUS if kind == "ring" else config.SENSOR_DOME_RADIUS
    return float(base)


def _disc_in_dome(dist: float, relative: float, dome_radius: float):
    """Angular slice of one ore bead that lies inside the network dome."""
    radius = config.ORE_RADIUS
    if dist - radius > dome_radius:
        return None
    if dist <= radius:
        return -DOME_HALF, DOME_HALF, 0.0
    alpha = math.asin(min(1.0, radius / max(dist, 1e-6)))
    lo = max(relative - alpha, -DOME_HALF)
    hi = min(relative + alpha, DOME_HALF)
    if hi - lo <= 1e-6:
        return None
    if abs(relative) <= DOME_HALF:
        near = max(0.0, dist - radius)
    else:
        edge = -DOME_HALF if relative < 0.0 else DOME_HALF
        near = _ray_circle_near(dist, relative, edge, radius)
        if near is None:
            return None
    if near > dome_radius:
        return None
    return lo, hi, near


def _ore_silhouettes(dist, relative, groups, dome_radius: float) -> list:
    """One candidate per vein: nearest visible point, mean angle, cone fraction."""
    found = []
    if groups is None or len(groups) == 0 or not np.any(groups >= 0):
        return found
    for gid in np.unique(groups):
        if int(gid) < 0:
            continue
        mask = np.flatnonzero(groups == gid)
        intervals = []
        nearest = None
        for index in mask:
            span = _disc_in_dome(float(dist[index]), float(relative[index]), dome_radius)
            if span is None:
                continue
            lo, hi, near = span
            intervals.append((lo, hi))
            nearest = near if nearest is None else min(nearest, near)
        if not intervals:
            continue
        intervals.sort()
        merged = []
        for lo, hi in intervals:
            if not merged or lo > merged[-1][1] + 1e-6:
                merged.append([lo, hi])
            else:
                merged[-1][1] = max(merged[-1][1], hi)
        total = 0.0
        moment = 0.0
        for lo, hi in merged:
            length = hi - lo
            total += length
            moment += 0.5 * (lo + hi) * length
        if total <= 1e-6:
            continue
        fraction = min(1.0, total / (2.0 * DOME_HALF))
        found.append((float(nearest), 0, float(moment / total), float(fraction)))
    return found


def _pack_dome(candidates, dome_radius: float) -> np.ndarray:
    frame = np.zeros(DOME_SIZE, dtype=np.float32)
    candidates.sort(key=lambda item: item[0])
    for index, (dist, kind, relative, amount) in enumerate(candidates[:SLOTS]):
        block = frame[index * SLOT_WIRES:(index + 1) * SLOT_WIRES]
        block[int(kind)] = float(amount)
        if int(kind) in (1, 2):
            block[4] = float(amount)
        block[SLOT_WIRES - 2] = float(np.clip(dist / dome_radius, 0.0, 1.0))
        block[SLOT_WIRES - 1] = float(np.clip(relative / DOME_HALF, -1.0, 1.0))
    return frame


def _dome_from_points(dist, relative, kind, groups, dome_radius: float) -> np.ndarray:
    """Three nearest dome slots. A vein is one object, sized by the cone it fills."""
    candidates = []
    ore = (kind == 0) & (groups >= 0)
    other = ~ore
    seen = other & (dist > 1e-9) & (dist <= dome_radius) & (np.abs(relative) <= DOME_HALF)
    for index in np.flatnonzero(seen):
        candidates.append((float(dist[index]), int(kind[index]), float(relative[index]), 1.0))
    candidates.extend(_ore_silhouettes(dist, relative, np.where(ore, groups, -1), dome_radius))
    return _pack_dome(candidates, dome_radius)


def _fill_dome(world, tank) -> np.ndarray:
    frame = np.zeros(DOME_SIZE, dtype=np.float32)
    tables = _tables(world)
    pos = tables["pos"][: tables["bullet_at"]]
    if len(pos) == 0:
        return frame
    groups = tables["groups"][: tables["bullet_at"]]
    kind = tables["kind"][: tables["bullet_at"]].copy()
    kind[kind == 4] = 3
    tank_slice = slice(tables["tank_at"], tables["bullet_at"])
    tank_ids = tables["tank_ids"]
    if len(tank_ids):
        own = tank_ids == int(tank.ident)
        kind[tank_slice] = np.where(
            tables["species"][tank_slice] == int(tank.species), 1, 2
        ).astype(np.int8)
        keep = np.ones(len(pos), dtype=bool)
        keep[tank_slice] = ~own
        pos = pos[keep]
        kind = kind[keep]
        groups = groups[keep]
    if len(pos) == 0:
        return frame
    origin = np.asarray(tank.pos, dtype=np.float64)
    delta = wrap_delta(pos - origin)
    dist = np.hypot(delta[:, 0], delta[:, 1])
    relative = np.arctan2(delta[:, 1], delta[:, 0]) - float(tank.angle)
    relative = (relative + math.pi) % (2.0 * math.pi) - math.pi
    return _dome_from_points(dist, relative, kind, groups, _sense_radius(world, "dome"))


def _fill_touches(world, tank) -> np.ndarray:
    frame = np.zeros(TOUCH_SIZE, dtype=np.float32)
    tables = _tables(world)
    pos = tables["pos"]
    if len(pos) == 0:
        return frame
    origin = np.asarray(tank.pos, dtype=np.float64)
    delta = wrap_delta(pos - origin)
    dist = _keep_nearest(np.hypot(delta[:, 0], delta[:, 1]), tables["groups"])
    body = config.TANK_RADIUS
    kind = tables["kind"]
    limit = np.full(len(pos), np.inf)
    ore = kind == 0
    fuel = kind == 1
    material = kind == 4
    tanks = kind == -1
    bullets = kind == 3
    limit[ore] = body + config.ORE_RADIUS
    limit[material] = body + config.ORE_DROP_RADIUS
    limit[tanks] = body * 2.0
    limit[bullets] = body + config.BULLET_RADIUS
    limit[fuel] = -1.0
    if len(tables["tank_ids"]):
        own = np.zeros(len(pos), dtype=bool)
        own[tables["tank_at"]:tables["bullet_at"]] = tables["tank_ids"] == int(tank.ident)
        limit[own] = -1.0
    seen = dist <= limit
    if not np.any(seen):
        return frame
    dist = dist[seen]
    raw = kind[seen]
    # Same wires as the batch path: ore, material, tank, bullet. Material is kind 4.
    mapped = np.full(raw.shape, -1, dtype=np.int8)
    mapped[raw == 0] = 0
    mapped[raw == 4] = 1
    mapped[raw == -1] = 2
    mapped[raw == 3] = 3
    order = np.argsort(dist, kind="stable")
    placed = 0
    for src in order:
        wire = int(mapped[src])
        if wire < 0 or wire >= TOUCH_WIRES:
            continue
        frame[placed * TOUCH_WIRES + wire] = 1.0
        placed += 1
        if placed >= TOUCHES:
            break
    return frame


def _fill_ring(world, tank) -> np.ndarray:
    """Three nearest objects inside the close disc. Bearing is sin and cos, not one angle."""
    frame = np.zeros(RING_SIZE, dtype=np.float32)
    tables = _tables(world)
    pos = tables["pos"]
    if len(pos) == 0:
        return frame
    origin = np.asarray(tank.pos, dtype=np.float64)
    delta = wrap_delta(pos - origin)
    dist = _keep_nearest(np.hypot(delta[:, 0], delta[:, 1]), tables["groups"])
    relative = np.arctan2(delta[:, 1], delta[:, 0]) - float(tank.angle)
    relative = (relative + math.pi) % (2.0 * math.pi) - math.pi
    raw = tables["kind"]
    mapped = np.full(raw.shape, -1, dtype=np.int8)
    mapped[raw == 0] = 0
    mapped[raw == 4] = 3
    mapped[raw == 3] = 4
    tank_at = tables["tank_at"]
    bullet_at = tables["bullet_at"]
    if bullet_at > tank_at and len(tables["tank_ids"]):
        species = tables["species"][tank_at:bullet_at]
        ids = tables["tank_ids"]
        friends = (species == int(tank.species)) & (ids != int(tank.ident))
        foes = species != int(tank.species)
        mapped[tank_at:bullet_at] = np.where(friends, 1, np.where(foes, 2, -1)).astype(np.int8)
    radius = _sense_radius(world, "ring")
    seen = (mapped >= 0) & (dist <= radius) & (dist > 1e-6)
    if not np.any(seen):
        return frame
    order = np.argsort(np.where(seen, dist, np.inf), kind="stable")
    placed = 0
    for src in order:
        if not seen[src]:
            break
        wire = int(mapped[src])
        if wire < 0 or wire > 4:
            continue
        block = frame[placed * RING_WIRES:(placed + 1) * RING_WIRES]
        block[wire] = 1.0
        if wire in (1, 2):
            block[5] = 1.0
        block[RING_WIRES - 3] = float(np.clip(dist[src] / radius, 0.0, 1.0))
        block[RING_WIRES - 2] = float(np.sin(relative[src]))
        block[RING_WIRES - 1] = float(np.cos(relative[src]))
        placed += 1
        if placed >= RING_SLOTS:
            break
    return frame


def _top_slots(dist_row, kind_row, relative_row, seen) -> np.ndarray:
    dome = relative_row is not None
    wires = SLOT_WIRES if dome else TOUCH_WIRES
    slots = SLOTS if dome else TOUCHES
    frame = np.zeros(wires * slots, dtype=np.float32)
    if not np.any(seen):
        return frame
    dist = dist_row[seen]
    kind = kind_row[seen]
    order = np.argsort(dist, kind="stable")[:slots]
    if dome:
        relative = relative_row[seen]
        for index, src in enumerate(order):
            block = frame[index * wires:(index + 1) * wires]
            block[int(kind[src])] = 1.0
            if int(kind[src]) in (1, 2):
                block[4] = 1.0
            block[wires - 2] = float(np.clip(dist[src] / DOME_RADIUS, 0.0, 1.0))
            block[wires - 1] = float(np.clip(relative[src] / DOME_HALF, -1.0, 1.0))
    else:
        for index, src in enumerate(order):
            frame[index * wires + int(kind[src])] = 1.0
    return frame


def _sensor_mask(world, tank) -> set[int] | None:
    specs = getattr(world, "specs", None)
    if specs is None or not (0 <= int(tank.species) < len(specs)):
        return None
    return {int(index) for index in specs[int(tank.species)].input_index()}


def _repack_enabled(frame: np.ndarray, enabled: set[int], base: int, slots: int, width: int,
                    type_offsets: tuple[int, ...], geom_offsets: tuple[int, ...]) -> None:
    """Each wired slot keeps the nearest object of a type that slot actually reads."""
    wired = []
    for slot in range(slots):
        start = base + slot * width
        if any(start + offset in enabled for offset in type_offsets + geom_offsets):
            wired.append(slot)
    if not wired:
        return
    blocks = [frame[base + slot * width:base + (slot + 1) * width].copy() for slot in range(slots)]
    used = [False] * slots
    for slot in range(slots):
        frame[base + slot * width:base + (slot + 1) * width] = 0.0
    for slot in wired:
        start = base + slot * width
        wanted = {offset for offset in type_offsets if (start + offset) in enabled}
        if not wanted:
            continue
        chosen = None
        for index, block in enumerate(blocks):
            if used[index]:
                continue
            active = [offset for offset in type_offsets if float(block[offset]) > 0.05]
            if any(offset in wanted for offset in active):
                chosen = index
                break
        if chosen is None:
            continue
        used[chosen] = True
        frame[start:start + width] = blocks[chosen]


def _limit_geometry(frame: np.ndarray, enabled: set[int] | None) -> None:
    if enabled is None:
        return
    for base in (0, DOME_SIZE):
        _repack_enabled(frame, enabled, base, SLOTS, SLOT_WIRES, (0, 1, 2, 3, 4), (5, 6))
    ring_at = DOME_SIZE * 2 + TOUCH_SIZE + BODY_SIZE
    _repack_enabled(frame, enabled, ring_at, RING_SLOTS, RING_WIRES, (0, 1, 2, 3, 4, 5), (6, 7, 8))


def observe_tanks(world, tanks) -> list[np.ndarray]:
    """Same wires as observe_policy, one pass over the arena for every tank."""
    if not tanks:
        return []
    tables = _tables(world)
    pos = tables["pos"]
    origins = np.stack([np.asarray(tank.pos, dtype=np.float64) for tank in tanks])
    headings = np.array([float(tank.angle) for tank in tanks], dtype=np.float64)
    empty = len(pos) == 0
    if empty:
        dist = np.zeros((len(tanks), 0))
        relative = dist
    else:
        delta = wrap_delta(pos[None, :, :] - origins[:, None, :])
        dist = np.hypot(delta[..., 0], delta[..., 1])
        relative = np.arctan2(delta[..., 1], delta[..., 0]) - headings[:, None]
        relative = (relative + math.pi) % (2.0 * math.pi) - math.pi
    dome_end = tables["bullet_at"]
    tank_at = tables["tank_at"]
    base_kind = tables["kind"]
    results = []
    for index, tank in enumerate(tanks):
        if empty:
            current = np.zeros(DOME_SIZE, dtype=np.float32)
            touches = np.zeros(TOUCH_SIZE, dtype=np.float32)
            ring = np.zeros(RING_SIZE, dtype=np.float32)
        else:
            dome_kind = base_kind[:dome_end].copy()
            dome_kind[dome_kind == 4] = 3
            dome_dist = dist[index, :dome_end].copy()
            dome_rel = relative[index, :dome_end].copy()
            dome_groups = tables["groups"][:dome_end].copy()
            if len(tables["tank_ids"]):
                own = tables["tank_ids"] == int(tank.ident)
                dome_kind[tank_at:dome_end] = np.where(
                    tables["species"][tank_at:dome_end] == int(tank.species), 1, 2
                ).astype(np.int8)
                dome_dist[tank_at:dome_end] = np.where(own, np.inf, dome_dist[tank_at:dome_end])
            current = _dome_from_points(
                dome_dist, dome_rel, dome_kind, dome_groups, _sense_radius(world, "dome"),
            )
            body = config.TANK_RADIUS
            touch_kind = np.full(len(pos), -1, dtype=np.int8)
            touch_kind[base_kind == 0] = 0
            touch_kind[base_kind == 4] = 1
            if dome_end > tank_at:
                touch_kind[tank_at:dome_end] = 2
            touch_kind[base_kind == 3] = 3
            limit = np.full(len(pos), -1.0)
            limit[touch_kind == 0] = body + config.ORE_RADIUS
            limit[touch_kind == 1] = body + config.ORE_DROP_RADIUS
            limit[touch_kind == 2] = body * 2.0
            limit[touch_kind == 3] = body + config.BULLET_RADIUS
            if len(tables["tank_ids"]):
                own_row = np.zeros(len(pos), dtype=bool)
                own_row[tank_at:dome_end] = tables["tank_ids"] == int(tank.ident)
                limit[own_row] = -1.0
            touch_dist = _keep_nearest(dist[index].copy(), tables["groups"])
            touches = _top_slots(touch_dist, touch_kind, None, touch_dist <= limit)
        ring = _fill_ring(world, tank)
        previous = getattr(tank, "prev_dome", None)
        if previous is None or np.asarray(previous).shape != (DOME_SIZE,):
            previous = np.zeros(DOME_SIZE, dtype=np.float32)
        body_wire = np.zeros(BODY_SIZE, dtype=np.float32)
        body_wire[0] = float(np.clip(tank.hp / config.TANK_CAPACITY_HP, 0.0, 1.0))
        body_wire[1] = float(np.clip(tank.material / config.TANK_CAPACITY_MATERIAL, 0.0, 1.0))
        body_wire[2] = math.cos(float(tank.angle))
        body_wire[3] = math.sin(float(tank.angle))
        body_wire[4] = float(np.clip(tank.vel[0] / config.MAX_SPEED, -1.0, 1.0))
        body_wire[5] = float(np.clip(tank.vel[1] / config.MAX_SPEED, -1.0, 1.0))
        tank.prev_dome = current.copy()
        observed = np.concatenate((
            current, np.asarray(previous, dtype=np.float32), touches, body_wire, ring
        ))
        _limit_geometry(observed, _sensor_mask(world, tank))
        results.append(observed)
    return results


def observe_policy(world, tank, *, commit: bool = True) -> np.ndarray:
    """Dome, memory, touch, body, and the close ring. commit=False leaves the decision memory alone."""
    current = _fill_dome(world, tank)
    previous = getattr(tank, "prev_dome", None)
    if previous is None or np.asarray(previous).shape != (DOME_SIZE,):
        previous = np.zeros(DOME_SIZE, dtype=np.float32)
    touches = _fill_touches(world, tank)
    ring = _fill_ring(world, tank)
    body = np.zeros(BODY_SIZE, dtype=np.float32)
    body[0] = float(np.clip(tank.hp / config.TANK_CAPACITY_HP, 0.0, 1.0))
    body[1] = float(np.clip(tank.material / config.TANK_CAPACITY_MATERIAL, 0.0, 1.0))
    body[2] = math.cos(float(tank.angle))
    body[3] = math.sin(float(tank.angle))
    body[4] = float(np.clip(tank.vel[0] / config.MAX_SPEED, -1.0, 1.0))
    body[5] = float(np.clip(tank.vel[1] / config.MAX_SPEED, -1.0, 1.0))
    if commit:
        tank.prev_dome = current.copy()
    observed = np.concatenate((current, np.asarray(previous, dtype=np.float32), touches, body, ring))
    _limit_geometry(observed, _sensor_mask(world, tank))
    return observed
