from __future__ import annotations
import math
import random
from dataclasses import dataclass, field
from typing import Any
import numpy as np
import config
from .space import wrap_delta, wrap_pos

# The cursor lure pays once per this many seconds per tank, so parking on it
# cannot farm score at frame rate.
LURE_TOUCH_GAP = 0.5
# If the pointer stops feeding the lure, it fades instead of hanging in the air.
LURE_FEED_TIMEOUT = 0.6


def _unit(angle: float) -> np.ndarray:
    return np.array((math.cos(angle), math.sin(angle)), dtype=np.float64)


def _span(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(wrap_delta(np.asarray(a, dtype=np.float64) - np.asarray(b, dtype=np.float64))))


def _mark_reach(ore: Ore) -> None:
    """Farthest bead center from the vein centroid. Used to skip far shots."""
    if len(ore.chunks) == 0:
        ore.reach = 0.0
        return
    delta = wrap_delta(ore.chunks - ore.pos)
    ore.reach = float(np.max(np.linalg.norm(delta, axis=1)))


@dataclass
class Ore:
    ident: int
    pos: np.ndarray
    chunks: np.ndarray | None = None
    hue: int = 0
    charges: int = config.ORE_CHARGES
    alive: bool = True
    respawn_at: float = math.inf
    reach: float = 0.0

    def __post_init__(self) -> None:
        if self.chunks is None:
            self.chunks = np.asarray(self.pos, dtype=np.float64).reshape(1, 2).copy()
        else:
            self.chunks = np.asarray(self.chunks, dtype=np.float64).reshape(-1, 2)
        self.charges = int(len(self.chunks))
        _mark_reach(self)


@dataclass
class Bullet:
    ident: int
    owner_id: int
    owner_species: int
    pos: np.ndarray
    vel: np.ndarray
    age: float = 0.0
    alive: bool = True
    origin: np.ndarray | None = None
    max_range: float = 0.0
    flight: np.ndarray | None = None
    decision: Any = None
    lifetime: float = 0.0


@dataclass
class Bolt:
    ident: int
    owner_id: int
    owner_species: int
    pos: np.ndarray
    vel: np.ndarray
    origin: np.ndarray
    alive: bool = True
    decision: Any = None
    show_until: float = 0.0


@dataclass
class Loot:
    ident: int
    kind: str
    pos: np.ndarray
    amount: float
    vel: np.ndarray = field(default_factory=lambda: np.zeros(2, dtype=np.float64))
    age: float = 0.0
    lifetime: float = config.ORE_DROP_LIFETIME
    world_spawn: bool = False
    source_species: int | None = None
    alive: bool = True
    respawn_at: float = math.inf
    pinned: bool = False
    ambient: bool = False
    lure: bool = False


@dataclass
class Tank:
    ident: int
    species: int
    pos: np.ndarray
    angle: float
    hp: float = config.START_HP
    fuel: float = config.START_FUEL
    material: float = config.START_MATERIAL
    vel: np.ndarray = field(default_factory=lambda: np.zeros(2, dtype=np.float64))
    alive: bool = True
    age: float = 0.0
    shot_cd: float = 0.0
    bolt_cd: float = 0.0
    heal_cd: float = 0.0
    split_cd: float = 0.0
    damage_dealt: float = 0.0
    shots: int = 0
    ore_hits: int = 0
    friendly_hits: int = 0
    enemy_hits: int = 0
    heals: int = 0
    decisions: int = 0
    ppo_updates: int = 0
    episode_return: float = 0.0
    origin: str = "seed"
    parent_id: int | None = None
    brain: Any = None
    prev_obs: np.ndarray | None = None
    pending_action: Any = None
    rollout: list = field(default_factory=list)
    theta0: dict | None = None
    lifetime_initial_return: float = 0.0
    total_fuel_collected: float = 0.0
    total_material_collected: float = 0.0


class World:
    def __init__(self, seed: int = 1, mode: str = "train", species_brains: list | None = None,
                 environment=None, specs=None, sheet=None):
        from brain.spec import arena_specs
        from sim.sheet import sheet_from_config

        self.rng = random.Random(seed)
        self.seed = seed
        self.mode = mode
        self.environment = environment
        auto_ore = True if environment is None else bool(environment.auto_ore)
        material_floor = 0 if environment is None else int(environment.material_floor)
        self.sheet = sheet.copy() if sheet is not None else sheet_from_config(
            auto_ore=auto_ore, material_floor=material_floor,
        )
        self.auto_ore = bool(self.sheet.factor("autoOre").on)
        self.material_floor = int(self.sheet.factor("matFloor").amount())
        self.env_key = "arena" if environment is None else environment.key
        self.env_name = "арена" if environment is None else environment.name
        self.time = 0.0
        self.ticks = 0
        self.tanks: list[Tank] = []
        self.bullets: list[Bullet] = []
        self.bolts: list[Bolt] = []
        self.ores: list[Ore] = []
        self.loot: list[Loot] = []
        self.specs = [spec.copy() for spec in (specs if specs is not None else arena_specs())]
        brains = list(species_brains or [])
        if len(brains) < len(self.specs):
            brains.extend([None] * (len(self.specs) - len(brains)))
        self.species_brains = brains
        self.next_id = 1
        self.next_object_id = 1
        count = len(self.specs)
        self.spawn_queue = [math.inf] * count
        self._respawn_target = [0] * count
        self.quota = [0] * count
        self.caps = [int(spec.population) for spec in self.specs]
        self.stats = [self._new_species_stats() for _ in range(count)]
        self._material_seen: dict[int, set[int]] = {}
        self._material_taken: dict[int, set[int]] = {}
        self.death_records: list[dict] = []
        self.events: list[dict] = []
        self.reward_popups: list[dict] = []
        self._lure: Loot | None = None
        self._lure_at = 0.0
        self._ore_grow_at = config.ORE_GROW_INTERVAL
        self._ore_new_at = config.ORE_NEW_INTERVAL
        self._ambient_bullet_at = float(config.AMBIENT_BULLET_INTERVAL)
        self._spawn_initial_world()

    @staticmethod
    def _new_species_stats() -> dict:
        return {
            "born": 0, "deaths": 0, "merges_accepted": 0, "merges_rejected": 0,
            "shots": 0, "ore_hits": 0, "friendly_hits": 0, "enemy_hits": 0, "heals": 0,
            "damage_own": 0.0, "damage_enemy": 0.0, "ore_material_own": 0.0,
            "ore_material_enemy": 0.0, "picked_material_own": 0.0, "picked_material_enemy": 0.0,
            "fuel_collected": 0.0, "empty_deaths": 0, "splits": 0,
            "sensor_seen": 0, "sensor_taken": 0,
            "last_death": None, "completed_lives": 0, "оценка": None,
        }

    def _roster(self) -> tuple[tuple[int, int], ...]:
        if self.environment is None:
            count = int(config.INITIAL_PER_SPECIES)
            return tuple((species, count) for species in range(len(self.specs)))
        return tuple((int(species), int(count)) for species, count in self.environment.roster)

    def pay(self, key: str) -> float:
        return self.sheet.pay(key)

    def sensor_scale(self) -> float:
        """Multiplier for ring and dome. Off, or missing, stays at 1 so inputs keep their scale."""
        knob = self.sheet.factors.get("sense") if self.sheet is not None else None
        if knob is None or not knob.on:
            return 1.0
        return max(0.25, min(4.0, float(knob.amount())))

    def sensor_reach(self, kind: str) -> float:
        base = config.SENSOR_RING_RADIUS if kind == "ring" else config.SENSOR_DOME_RADIUS
        return float(base) * self.sensor_scale()

    def _spawn_initial_world(self) -> None:
        if self.sheet.factor("autoOre").on:
            self._spawn_ore_fields()
        roster = {species: count for species, count in self._roster()}
        for index, spec in enumerate(self.specs):
            count = int(spec.seeded) if spec.seeded is not None else int(roster.get(index, 0))
            self.quota[index] = count
            self.caps[index] = int(spec.population)
            for _ in range(count):
                self.spawn_tank(index, origin="seed", use_start=True)
        self._fill_material()

    def add_species(self, spec) -> int:
        """Grow the roster and release `spec.population` bodies under that cap."""
        self.specs.append(spec.copy())
        self.species_brains.append(None)
        self.spawn_queue.append(math.inf)
        self._respawn_target.append(0)
        self.caps.append(int(spec.population))
        self.quota.append(int(spec.population))
        self.stats.append(self._new_species_stats())
        index = len(self.specs) - 1
        self.specs[index].seeded = int(spec.population)
        for _ in range(int(spec.population)):
            self.spawn_tank(index, origin="seed", use_start=True)
        return index

    def remove_species(self, index: int) -> bool:
        """Drop a species from the world. Its bodies leave without a death or a respawn."""
        from dataclasses import replace
        if index < 0 or index >= len(self.specs):
            return False
        spec = self.specs[index]
        if getattr(spec, "removed", False):
            return False
        self.specs[index] = replace(spec, removed=True, population=0, seeded=0)
        self.quota[index] = 0
        self.caps[index] = 0
        self.spawn_queue[index] = math.inf
        self._respawn_target[index] = 0
        for tank in self.tanks:
            if tank.alive and tank.species == index:
                tank.alive = False
        return True

    def _trim_species(self, species: int, count: int) -> None:
        """Drop the newest bodies above `count`. They leave without a death."""
        alive = [tank for tank in self.tanks if tank.alive and tank.species == species]
        extra = len(alive) - int(count)
        if extra <= 0:
            return
        alive.sort(key=lambda tank: int(tank.ident))
        drop = {int(tank.ident) for tank in alive[-extra:]}
        self.tanks = [tank for tank in self.tanks if int(tank.ident) not in drop]

    def _fill_species(self, species: int, count: int) -> None:
        """Spawn until `count` bodies exist, without passing the maximum."""
        while sum(tank.alive and tank.species == species for tank in self.tanks) < int(count):
            if self.spawn_tank(species, origin="seed", use_start=True) is None:
                self.spawn_queue[species] = self.time + config.RESPAWN_DELAY
                self._respawn_target[species] = int(count)
                return
        self._respawn_target[species] = 0
        self.spawn_queue[species] = math.inf

    def set_population(self, species: int, count: int) -> None:
        """How many bodies the world keeps generating. Extras from division stay."""
        from dataclasses import replace
        species = int(species)
        if species < 0 or species >= len(self.specs):
            return
        spec = self.specs[species]
        if getattr(spec, "removed", False):
            return
        count = max(0, min(24, int(count)))
        cap = int(self.caps[species])
        if count > cap:
            cap = count
            self.caps[species] = cap
        self.quota[species] = count
        self.specs[species] = replace(spec, population=cap, seeded=count)
        self._fill_species(species, count)

    def set_maximum(self, species: int, count: int) -> None:
        """The divide ceiling. Bodies above it leave without a death."""
        from dataclasses import replace
        species = int(species)
        if species < 0 or species >= len(self.specs):
            return
        spec = self.specs[species]
        if getattr(spec, "removed", False):
            return
        count = max(0, min(24, int(count)))
        self.caps[species] = count
        if int(self.quota[species]) > count:
            self.quota[species] = count
        self.specs[species] = replace(spec, population=count, seeded=int(self.quota[species]))
        self._trim_species(species, count)
        self._fill_species(species, int(self.quota[species]))

    def _recenter(self, ore: Ore) -> None:
        if len(ore.chunks) == 0:
            return
        origin = np.asarray(ore.chunks[0], dtype=np.float64)
        ore.pos = wrap_pos(origin + wrap_delta(ore.chunks - origin).mean(axis=0))
        ore.charges = int(len(ore.chunks))
        _mark_reach(ore)

    def _blob_local(self) -> np.ndarray:
        """Scatter overlapping discs into one of four silhouettes, around the origin."""
        style = self.rng.randrange(4)
        span = self.rng.uniform(*config.ORE_BLOB_SPAN)
        turn = self.rng.uniform(0.0, math.tau)
        cosine, sine = math.cos(turn), math.sin(turn)
        count = self.rng.randint(config.ORE_BLOB_MIN, config.ORE_BLOB_MAX)
        raw = []
        for index in range(count * 3):
            if len(raw) >= count:
                break
            if style == 0:
                angle = self.rng.random() * math.tau
                radius = span * math.sqrt(self.rng.random())
                point = (math.cos(angle) * radius, math.sin(angle) * radius)
            elif style == 1:
                angle = self.rng.random() * math.tau
                radius = span * 0.42 * math.sqrt(self.rng.random())
                point = ((self.rng.random() - 0.5) * span * 2.6, math.sin(angle) * radius)
            elif style == 2:
                lobe = -1.0 if index % 2 == 0 else 1.0
                angle = self.rng.random() * math.tau
                radius = span * 0.48 * math.sqrt(self.rng.random())
                point = (lobe * span * 0.72 + math.cos(angle) * radius, math.sin(angle) * radius)
            else:
                along = self.rng.random()
                bend = (along - 0.5) * 2.4
                side = self.rng.uniform(-span * 0.28, span * 0.28)
                forward = (along - 0.5) * span * 2.3
                point = (
                    math.cos(bend) * forward - math.sin(bend) * side,
                    math.sin(bend) * forward + math.cos(bend) * side,
                )
            placed = (cosine * point[0] - sine * point[1], sine * point[0] + cosine * point[1])
            if any(math.hypot(placed[0] - other[0], placed[1] - other[1]) < config.ORE_RADIUS * 0.85 for other in raw):
                continue
            raw.append(placed)
        if len(raw) < 8:
            raw.append((0.0, 0.0))
        return np.asarray(raw, dtype=np.float64)

    def _extent(self, ore: Ore) -> float:
        if len(ore.chunks) == 0:
            return 0.0
        reach = float(np.max(np.linalg.norm(wrap_delta(ore.chunks - ore.pos), axis=1)))
        return reach + config.ORE_RADIUS

    def _fresh_hue(self) -> int:
        return 0

    def _open_point(self) -> np.ndarray:
        best = np.array((config.ARENA_SIZE * 0.5, config.ARENA_SIZE * 0.5), dtype=np.float64)
        best_score = -1.0
        margin = config.ORE_BLOB_SPAN[1]
        living = [ore for ore in self.ores if ore.alive and len(ore.chunks)]
        for _ in range(40):
            point = np.array((
                self.rng.uniform(margin, config.ARENA_SIZE - margin),
                self.rng.uniform(margin, config.ARENA_SIZE - margin),
            ), dtype=np.float64)
            score = min((_span(ore.pos, point) for ore in living), default=config.ARENA_SIZE)
            if score > best_score:
                best = point
                best_score = score
        return best

    def _min_chunk_gap(self, chunks: np.ndarray) -> float:
        best = math.inf
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            delta = wrap_delta(chunks[:, None, :] - ore.chunks[None, :, :])
            best = min(best, float(np.linalg.norm(delta, axis=-1).min()))
        return best

    def _install_ore(self, chunks: np.ndarray, hue: int) -> Ore:
        dead = next((ore for ore in self.ores if not ore.alive), None)
        if dead is None:
            ore = Ore(self._obj_id(), chunks[0], chunks=chunks, hue=0)
            self._recenter(ore)
            self.ores.append(ore)
            return ore
        dead.chunks = np.asarray(chunks, dtype=np.float64)
        dead.hue = 0
        dead.alive = True
        dead.respawn_at = math.inf
        self._recenter(dead)
        return dead

    def _place_chunks(self, local: np.ndarray, hue: int, beside: Ore | None) -> Ore | None:
        """Drop a vein in the clear. Beside an existing one it keeps that color and sits close."""
        local = np.asarray(local, dtype=np.float64).reshape(-1, 2)
        if len(local) == 0:
            return None
        reach = float(np.max(np.linalg.norm(local, axis=1))) + config.ORE_RADIUS
        near, far = config.ORE_CLUSTER_GAP
        clear = 2.0 * config.ORE_RADIUS + near
        for attempt in range(24):
            if beside is not None:
                direction = _unit(self.rng.random() * math.tau)
                landed = None
                for extra in range(0, 320, 6):
                    center = wrap_pos(beside.pos + direction * float(extra))
                    chunks = np.array([wrap_pos(center + point) for point in local], dtype=np.float64)
                    edge = self._min_chunk_gap(chunks) - 2.0 * config.ORE_RADIUS
                    if edge < near:
                        continue
                    if edge <= far:
                        landed = chunks
                    break
                if landed is not None:
                    return self._install_ore(landed, hue)
                continue
            relax = attempt >= 16
            center = np.array((
                self.rng.uniform(reach, config.ARENA_SIZE - reach),
                self.rng.uniform(reach, config.ARENA_SIZE - reach),
            ), dtype=np.float64)
            if not relax and any(ore.alive and _span(ore.pos, center) < 420.0 for ore in self.ores):
                continue
            chunks = np.array([wrap_pos(center + point) for point in local], dtype=np.float64)
            if self._min_chunk_gap(chunks) < clear:
                continue
            return self._install_ore(chunks, hue)
        return None

    def _spawn_ore_fields(self) -> None:
        fields = min(config.ORE_FIELD_COUNT, config.ORE_VEINS)
        remaining = config.ORE_VEINS
        for index in range(fields):
            count = remaining // (fields - index)
            remaining -= count
            hue = self._fresh_hue()
            host = None
            for _ in range(count):
                ore = self._place_chunks(self._blob_local(), hue, host)
                if ore is None and host is not None:
                    ore = self._place_chunks(self._blob_local(), self._fresh_hue(), None)
                if ore is not None:
                    host = ore
        self._merge_touching()

    def _veins_touch(self, left: Ore, right: Ore) -> bool:
        delta = wrap_delta(left.chunks[:, None, :] - right.chunks[None, :, :])
        return float(np.linalg.norm(delta, axis=-1).min()) <= 2.0 * config.ORE_RADIUS + 0.75

    def _absorb(self, keeper: Ore, other: Ore) -> None:
        if len(other.chunks) > len(keeper.chunks):
            keeper.hue = int(other.hue)
        keeper.chunks = np.vstack((keeper.chunks, other.chunks))
        other.chunks = np.zeros((0, 2), dtype=np.float64)
        other.alive = False
        other.charges = 0
        other.respawn_at = math.inf
        self._recenter(keeper)

    def _merge_touching(self) -> None:
        """Discs that meet are one vein: one color, one object for the network eye."""
        changed = True
        while changed:
            changed = False
            living = [ore for ore in self.ores if ore.alive and len(ore.chunks)]
            for index, keeper in enumerate(living):
                for other in living[index + 1:]:
                    if self._veins_touch(keeper, other):
                        self._absorb(keeper, other)
                        changed = True
                        break
                if changed:
                    break

    def _obj_id(self) -> int:
        value = self.next_object_id
        self.next_object_id += 1
        return value

    def _random_free_position(self, radius: float, avoid_tanks: bool = True, attempts: int = 300) -> np.ndarray:
        for _ in range(attempts):
            p = np.array((self.rng.uniform(radius, config.ARENA_SIZE - radius),
                          self.rng.uniform(radius, config.ARENA_SIZE - radius)), dtype=np.float64)
            if avoid_tanks and any(t.alive and _span(t.pos, p) < radius + config.TANK_RADIUS + 4 for t in self.tanks):
                continue
            if any(o.alive and len(o.chunks) and float(np.min(np.linalg.norm(wrap_delta(o.chunks - p), axis=1))) < radius + config.ORE_RADIUS + 3 for o in self.ores):
                continue
            return p
        return np.array((config.ARENA_SIZE * 0.5, config.ARENA_SIZE * 0.5), dtype=np.float64)

    def spawn_tank(self, species: int, origin: str = "seed", use_start: bool = False,
                   parent: Tank | None = None, brain: Any = None, pos=None) -> Tank | None:
        if species < 0 or species >= len(self.caps):
            return None
        if getattr(self.specs[species], "removed", False):
            return None
        if sum(t.alive and t.species == species for t in self.tanks) >= int(self.caps[species]):
            return None
        if parent is None:
            if pos is None:
                pos = self._random_free_position(config.TANK_RADIUS, avoid_tanks=True)
                if any(o.alive and len(o.chunks) and float(np.min(np.linalg.norm(wrap_delta(o.chunks - pos), axis=1))) < config.TANK_RADIUS + config.ORE_RADIUS for o in self.ores):
                    return None
            else:
                pos = wrap_pos(np.asarray(pos, dtype=np.float64))
            angle = self.rng.uniform(-math.pi, math.pi)
            hp = config.START_HP if use_start else config.RESPAWN_HP
            fuel = config.START_FUEL if use_start else config.RESPAWN_FUEL
            material = config.START_MATERIAL if use_start else config.RESPAWN_MATERIAL
        else:
            pos = self._split_position(parent)
            if pos is None:
                return None
            angle = self.rng.uniform(-math.pi, math.pi)
            hp, fuel, material = config.SPLIT_CHILD_HP, config.SPLIT_CHILD_FUEL, 0.0
        tank = Tank(self.next_id, species, pos, angle, hp=hp, fuel=fuel, material=material,
                    origin=origin, parent_id=parent.ident if parent else None)
        self.next_id += 1
        tank.brain = brain
        if tank.brain is None and self.species_brains[species] is not None:
            tank.brain = self.species_brains[species].clone_for_tank(tank)
        if tank.brain is not None and hasattr(tank.brain, "snapshot"):
            tank.theta0 = tank.brain.snapshot()
        self.tanks.append(tank)
        self.stats[species]["born"] += 1
        self.events.append({"type": "born", "tank": tank, "time": self.time})
        return tank

    def _split_position(self, parent: Tank) -> np.ndarray | None:
        start = self.rng.uniform(0, 2 * math.pi)
        for i in range(12):
            p = wrap_pos(parent.pos + _unit(start + i * 2 * math.pi / 12) * 34)
            if any(t.alive and _span(t.pos, p) < config.TANK_RADIUS * 2 for t in self.tanks):
                continue
            if any(o.alive and len(o.chunks) and float(np.min(np.linalg.norm(wrap_delta(o.chunks - p), axis=1))) < config.TANK_RADIUS + config.ORE_RADIUS for o in self.ores):
                continue
            return p
        return None

    def add_reward(self, tank: Tank, amount: float, *, popup: bool = True, reason: str = "награда", decision=None, shot: bool = False) -> None:
        if tank.alive and amount:
            tank.episode_return += amount
            self.events.append({
                "type": "reward", "tank": tank, "amount": amount,
                "time": self.time, "reason": reason, "decision": decision, "shot": shot,
            })
            if not popup:
                return
            self._push_popup(tank.ident, amount, reason)

    def _push_popup(self, tank_id: int, amount: float, reason: str) -> None:
        self.reward_popups.append({
            "id": int(tank_id),
            "amount": float(amount),
            "time": self.time,
            "reason": str(reason or ""),
        })
        if len(self.reward_popups) > 48:
            del self.reward_popups[:24]

    def _nearest_floating(self, pos: np.ndarray, heading: float, kind: str) -> tuple[int | None, float | None]:
        """Nearest fuel bubble or material mote inside the forward dome."""
        positions = []
        idents = []
        for item in self.loot:
            if item.alive and item.kind == kind:
                positions.append(item.pos)
                idents.append(item.ident)
        if not positions:
            return None, None
        delta = wrap_delta(np.stack(positions) - pos)
        dist = np.hypot(delta[:, 0], delta[:, 1])
        relative = np.arctan2(delta[:, 1], delta[:, 0]) - heading
        relative = (relative + math.pi) % (2.0 * math.pi) - math.pi
        half = math.radians(config.DOME_HALF_ANGLE)
        visible = (dist > 1e-9) & (dist < config.VISION_RADIUS) & (np.abs(relative) <= half)
        if not np.any(visible):
            return None, None
        dist = np.where(visible, dist, np.inf)
        index = int(np.argmin(dist))
        return idents[index], float(dist[index])

    def _nearest_batch(self, positions, idents, tank_pos, headings, half_angle=None, radius=None):
        count = len(tank_pos)
        if count == 0 or len(positions) == 0:
            return [None] * count, [None] * count
        delta = wrap_delta(positions[None, :, :] - tank_pos[:, None, :])
        dist = np.hypot(delta[..., 0], delta[..., 1])
        relative = np.arctan2(delta[..., 1], delta[..., 0]) - headings[:, None]
        relative = (relative + math.pi) % (2.0 * math.pi) - math.pi
        half = math.radians(config.DOME_HALF_ANGLE if half_angle is None else half_angle)
        limit = config.VISION_RADIUS if radius is None else float(radius)
        visible = (dist > 1e-9) & (dist <= limit) & (np.abs(relative) <= half)
        dist = np.where(visible, dist, np.inf)
        choice = np.argmin(dist, axis=1)
        best = dist[np.arange(count), choice]
        found_ids = []
        found_dist = []
        for index, value in enumerate(best):
            if not np.isfinite(value):
                found_ids.append(None)
                found_dist.append(None)
            else:
                found_ids.append(idents[int(choice[index])])
                found_dist.append(float(value))
        return found_ids, found_dist

    def _nearest_n_batch(self, positions, idents, tank_pos, headings, n, half_angle=None, radius=None):
        """Return up to n nearest visible objects for each tank."""
        count = len(tank_pos)
        if count == 0 or len(positions) == 0 or n <= 0:
            return [[] for _ in range(count)]
        delta = wrap_delta(positions[None, :, :] - tank_pos[:, None, :])
        dist = np.hypot(delta[..., 0], delta[..., 1])
        relative = np.arctan2(delta[..., 1], delta[..., 0]) - headings[:, None]
        relative = (relative + math.pi) % (2.0 * math.pi) - math.pi
        half = math.radians(config.DOME_HALF_ANGLE if half_angle is None else half_angle)
        limit = config.VISION_RADIUS if radius is None else float(radius)
        visible = (dist > 1e-9) & (dist <= limit) & (np.abs(relative) <= half)
        results = []
        for tank_idx in range(count):
            tank_visible = []
            visible_indices = np.flatnonzero(visible[tank_idx])
            if len(visible_indices) == 0:
                results.append([])
                continue
            tank_dist = dist[tank_idx, visible_indices]
            sorted_indices = visible_indices[np.argsort(tank_dist)]
            for obj_idx in sorted_indices[:n]:
                tank_visible.append((idents[int(obj_idx)], float(dist[tank_idx, obj_idx])))
            results.append(tank_visible)
        return results

    def _channel_offset(self, kind: str) -> int:
        """Type position inside a slot, matching policy_obs wire order.
        Ring: ore 0, ally 1, foe 2, material 3, bullet 4, tank 5, far 6, right 7, nose 8.
        Dome: ore 0, ally 1, foe 2, material 3, tank 4, far 5, angle 6 (no bullet).
        """
        return {"ore": 0, "material": 3, "bullet": 4}.get(kind, 3)

    def _type_sensors(self, species: int, kind: str) -> tuple[bool, bool]:
        """Whether this species wired the ring and the dome for this channel.
        The dome carries no bullet wire, so bullet dome is always off.
        """
        if species < 0 or species >= len(self.specs):
            return False, False
        enabled = {int(index) for index in self.specs[species].input_index()}
        offset = self._channel_offset(kind)
        dome = False if kind == "bullet" else any(
            (slot * 7 + offset) in enabled for slot in range(3))
        ring = any((60 + slot * 9 + offset) in enabled for slot in range(3))
        return ring, dome

    def _sensor_slot_counts(self, species: int, kind: str) -> tuple[int, int]:
        """How many ring and dome slots are wired for this ore/material/bullet channel."""
        if species < 0 or species >= len(self.specs):
            return 0, 0
        enabled = {int(index) for index in self.specs[species].input_index()}
        offset = self._channel_offset(kind)
        dome_count = 0 if kind == "bullet" else sum(
            1 for slot in range(3) if (slot * 7 + offset) in enabled)
        ring_count = sum(1 for slot in range(3) if (60 + slot * 9 + offset) in enabled)
        return ring_count, dome_count

    def _ring_blocks(self, tank: Tank) -> list:
        """Three nearest objects of the close disc, same order as policy_obs._fill_ring.
        One vein counts once, by its nearest bead. Own body is skipped.
        Every bullet takes a slot, including own and ally shots, exactly as the eye does.
        Rows: (distance, wire offset, unit direction, bullet velocity or None, hostile).
        """
        origin = np.asarray(tank.pos, dtype=np.float64)
        radius = self.sensor_reach("ring")
        items = []
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            delta = wrap_delta(ore.chunks - origin)
            dist = np.hypot(delta[:, 0], delta[:, 1])
            near = int(np.argmin(dist))
            gap = float(dist[near])
            if 1e-6 < gap <= radius:
                items.append((gap, 0, delta[near] / gap, None, False))
        for item in self.loot:
            if not item.alive or item.kind != "material":
                continue
            delta = wrap_delta(np.asarray(item.pos, dtype=np.float64) - origin)
            gap = float(np.hypot(delta[0], delta[1]))
            if 1e-6 < gap <= radius:
                items.append((gap, 3, delta / gap, None, False))
        for other in self.tanks:
            if not other.alive or other.ident == tank.ident:
                continue
            delta = wrap_delta(np.asarray(other.pos, dtype=np.float64) - origin)
            gap = float(np.hypot(delta[0], delta[1]))
            if 1e-6 < gap <= radius:
                offset = 1 if other.species == tank.species else 2
                items.append((gap, offset, delta / gap, None, False))
        size = float(config.ARENA_SIZE)
        for bullet in self.bullets:
            if not bullet.alive:
                continue
            point = np.asarray(bullet.pos, dtype=np.float64)
            if bullet.owner_id < 0 and (
                point[0] < 0.0 or point[1] < 0.0 or point[0] > size or point[1] > size
            ):
                continue
            delta = wrap_delta(point - origin)
            gap = float(np.hypot(delta[0], delta[1]))
            if 1e-6 < gap <= radius:
                hostile = (bullet.owner_id != tank.ident
                           and bullet.owner_species != tank.species)
                items.append((gap, 4, delta / gap,
                              np.asarray(bullet.vel, dtype=np.float64), hostile))
        items.sort(key=lambda row: row[0])
        return items[:3]

    def _dome_blocks(self, tank: Tank) -> list:
        """Three nearest objects of the forward cone. Bullets never enter the dome."""
        origin = np.asarray(tank.pos, dtype=np.float64)
        radius = self.sensor_reach("dome")
        half = math.radians(config.SENSOR_DOME_HALF)
        items = []

        def push(point, offset):
            delta = wrap_delta(np.asarray(point, dtype=np.float64) - origin)
            gap = float(np.hypot(delta[0], delta[1]))
            if gap <= 1e-6 or gap > radius:
                return
            bearing = math.atan2(float(delta[1]), float(delta[0])) - float(tank.angle)
            bearing = (bearing + math.pi) % (2.0 * math.pi) - math.pi
            if abs(bearing) > half:
                return
            items.append((gap, offset, delta / gap, None, False))

        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            delta = wrap_delta(ore.chunks - origin)
            dist = np.hypot(delta[:, 0], delta[:, 1])
            push(ore.chunks[int(np.argmin(dist))], 0)
        for item in self.loot:
            if item.alive and item.kind == "material":
                push(item.pos, 3)
        for other in self.tanks:
            if other.alive and other.ident != tank.ident:
                push(other.pos, 1 if other.species == tank.species else 2)
        items.sort(key=lambda row: row[0])
        return items[:3]

    @staticmethod
    def _repack(blocks: list, enabled: set, base: int, width: int,
                type_offsets: tuple, tank_flag: int) -> list:
        """Each wired slot keeps the nearest object of a type that slot reads.
        Mirrors policy_obs._repack_enabled so the reward follows what the net sees.
        """
        chosen = []
        used = [False] * len(blocks)
        for slot in range(3):
            start = base + slot * width
            wanted = {offset for offset in type_offsets if (start + offset) in enabled}
            if not wanted:
                continue
            for index, block in enumerate(blocks):
                if used[index]:
                    continue
                active = {block[1]}
                if block[1] in (1, 2):
                    active.add(tank_flag)
                if active & wanted:
                    used[index] = True
                    chosen.append(block)
                    break
        return chosen

    def _sensed_targets(self, tank: Tank) -> list:
        """Objects that actually landed in this species' wired ring and dome slots."""
        if tank.species < 0 or tank.species >= len(self.specs):
            return []
        enabled = {int(index) for index in self.specs[tank.species].input_index()}
        found = self._repack(self._ring_blocks(tank), enabled, 60, 9, (0, 1, 2, 3, 4, 5), 5)
        found += self._repack(self._dome_blocks(tank), enabled, 0, 7, (0, 1, 2, 3, 4), 4)
        return found

    def _approach_rewards(self) -> None:
        """Pay for closing on pieces that wired sensors can see.
        The number of tracked pieces equals the number of wired slots for that type.
        """
        from .reward import approach_reward
        tanks = [tank for tank in self.tanks if tank.alive]
        if not tanks:
            return
        material_pos, material_ids = [], []
        for item in self.loot:
            if item.alive and item.kind == "material":
                material_pos.append(item.pos)
                material_ids.append(item.ident)
        ore_pos, ore_ids = [], []
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            for piece in ore.chunks:
                ore_pos.append(np.asarray(piece, dtype=np.float64))
                ore_ids.append(ore.ident)
        tank_pos = np.stack([tank.pos for tank in tanks]) if tanks else np.zeros((0, 2))
        headings = np.array([tank.angle for tank in tanks], dtype=np.float64)
        empty = np.zeros((0, 2))
        scales = {
            "material": (self.pay("approachMaterial"), "подход_материал", "mat"),
            "ore": (self.pay("approachOre"), "подход_руда", "ore"),
        }
        radii = {
            "ring": self.sensor_reach("ring"),
            "dome": self.sensor_reach("dome"),
        }
        for index, tank in enumerate(tanks):
            for kind, (gain, reason, slot) in scales.items():
                ring_count, dome_count = self._sensor_slot_counts(tank.species, kind)
                if ring_count == 0 and dome_count == 0:
                    continue
                positions = material_pos if kind == "material" else ore_pos
                idents = material_ids if kind == "material" else ore_ids
                spots = np.stack(positions) if positions else empty
                ring_visible = []
                dome_visible = []
                if ring_count > 0 and len(spots) > 0:
                    ring_visible = self._nearest_n_batch(
                        spots, idents, tank_pos[index:index + 1], headings[index:index + 1],
                        ring_count, half_angle=180.0, radius=radii["ring"],
                    )[0]
                if dome_count > 0 and len(spots) > 0:
                    dome_visible = self._nearest_n_batch(
                        spots, idents, tank_pos[index:index + 1], headings[index:index + 1],
                        dome_count, half_angle=config.SENSOR_DOME_HALF, radius=radii["dome"],
                    )[0]
                all_visible = {}
                for found_id, found_dist in ring_visible:
                    if found_id not in all_visible or found_dist < all_visible[found_id][0]:
                        all_visible[found_id] = (found_dist, radii["ring"])
                for found_id, found_dist in dome_visible:
                    if found_id not in all_visible or found_dist < all_visible[found_id][0]:
                        all_visible[found_id] = (found_dist, radii["dome"])
                prev_dists = getattr(tank, f"_all_near_{slot}", {})
                new_dists = {}
                total_reward = 0.0
                for ident, (dist, radius) in all_visible.items():
                    prev = prev_dists.get(ident)
                    if prev is not None and dist < prev:
                        amount = approach_reward(prev - dist, dist, radius, gain)
                        if amount > 0.0:
                            total_reward += amount
                    new_dists[ident] = dist
                if total_reward > 0.0:
                    self.add_reward(tank, total_reward, popup=False, reason=reason)
                    pending = getattr(tank, "_approach_popup", 0.0) + total_reward
                    popup = self.sheet.rewards["approachPopup"]
                    if popup.on and pending >= popup.amount():
                        self._push_popup(tank.ident, pending, reason)
                        pending = 0.0
                    tank._approach_popup = pending
                setattr(tank, f"_all_near_{slot}", new_dists)

    def _drip(self, tank: Tank, slot: str, amount: float, reason: str) -> None:
        """Add a per-frame shaping term and show one labeled popup about twice a second."""
        if amount == 0.0:
            return
        self.add_reward(tank, amount, popup=False, reason=reason)
        pending = getattr(tank, f"_drip_{slot}", 0.0) + amount
        stamp = getattr(tank, f"_drip_{slot}_at", 0.0)
        if self.time - stamp >= 0.45 and abs(pending) >= 1e-4:
            self._push_popup(tank.ident, pending, reason)
            pending = 0.0
            setattr(tank, f"_drip_{slot}_at", self.time)
        setattr(tank, f"_drip_{slot}", pending)

    def _material_spots(self):
        places = []
        idents = []
        for item in self.loot:
            if item.alive and item.kind == "material":
                places.append(np.asarray(item.pos, dtype=np.float64))
                idents.append(int(item.ident))
        if not places:
            return None, []
        return np.stack(places), idents

    def _material_visible_mask(self, tank: Tank, spots: np.ndarray):
        """Pieces inside a material sensor this species actually wired."""
        ring_on, dome_on = self._type_sensors(tank.species, "material")
        if spots is None or (not ring_on and not dome_on):
            return None
        delta = wrap_delta(spots - np.asarray(tank.pos, dtype=np.float64))
        dist = np.hypot(delta[:, 0], delta[:, 1])
        relative = np.arctan2(delta[:, 1], delta[:, 0]) - float(tank.angle)
        relative = (relative + np.pi) % (2.0 * np.pi) - np.pi
        visible = np.zeros(len(dist), dtype=bool)
        if ring_on:
            visible |= (dist > 1e-6) & (dist <= self.sensor_reach("ring"))
        if dome_on:
            half = math.radians(config.SENSOR_DOME_HALF)
            visible |= (dist > 1e-6) & (dist <= self.sensor_reach("dome")) & (np.abs(relative) <= half)
        return delta, dist, visible

    def _nearest_visible_material(self, tank: Tank, spots):
        packed = self._material_visible_mask(tank, spots)
        if packed is None:
            return None
        delta, dist, visible = packed
        if not np.any(visible):
            return None
        index = int(np.argmin(np.where(visible, dist, np.inf)))
        return index, delta[index] / dist[index]

    def _all_visible_material(self, tank: Tank, spots):
        """All visible material pieces for this tank, sorted by distance."""
        packed = self._material_visible_mask(tank, spots)
        if packed is None:
            return []
        delta, dist, visible = packed
        if not np.any(visible):
            return []
        visible_indices = np.flatnonzero(visible)
        sorted_indices = visible_indices[np.argsort(dist[visible_indices])]
        return [(int(idx), delta[idx] / dist[idx]) for idx in sorted_indices]

    def _dome_material_bearing(self, tank: Tank, spots, idents):
        """Nearest material inside the dome cone, and its signed angle from the nose."""
        _ring, dome_on = self._type_sensors(tank.species, "material")
        if not dome_on or spots is None:
            return None
        delta = wrap_delta(spots - np.asarray(tank.pos, dtype=np.float64))
        dist = np.hypot(delta[:, 0], delta[:, 1])
        relative = np.arctan2(delta[:, 1], delta[:, 0]) - float(tank.angle)
        relative = (relative + np.pi) % (2.0 * np.pi) - np.pi
        half = math.radians(config.SENSOR_DOME_HALF)
        visible = (dist > 1e-6) & (dist <= self.sensor_reach("dome")) & (np.abs(relative) <= half)
        if not np.any(visible):
            return None
        index = int(np.argmin(np.where(visible, dist, np.inf)))
        return idents[index], float(relative[index])

    def _all_dome_material_bearings(self, tank: Tank, spots, idents):
        """All material pieces inside the dome cone, with their signed angles."""
        _ring, dome_on = self._type_sensors(tank.species, "material")
        if not dome_on or spots is None:
            return []
        delta = wrap_delta(spots - np.asarray(tank.pos, dtype=np.float64))
        dist = np.hypot(delta[:, 0], delta[:, 1])
        relative = np.arctan2(delta[:, 1], delta[:, 0]) - float(tank.angle)
        relative = (relative + np.pi) % (2.0 * np.pi) - np.pi
        half = math.radians(config.SENSOR_DOME_HALF)
        visible = (dist > 1e-6) & (dist <= self.sensor_reach("dome")) & (np.abs(relative) <= half)
        if not np.any(visible):
            return []
        visible_indices = np.flatnonzero(visible)
        sorted_indices = visible_indices[np.argsort(dist[visible_indices])]
        return [(idents[int(idx)], float(relative[idx])) for idx in sorted_indices]

    def _dome_axis(self) -> None:
        """Pay for closing the nearest dome material onto the nose, charge for opening it.
        The number of tracked pieces equals the number of wired dome slots for material.
        """
        center_rate = self.pay("domeCenter")
        off_rate = self.pay("domeOff")
        if center_rate <= 0.0 and off_rate <= 0.0:
            return
        spots, idents = self._material_spots()
        turn = math.radians(config.TURN_RATE) * config.DT
        for tank in self.tanks:
            if not tank.alive:
                continue
            _ring, dome_count = self._sensor_slot_counts(tank.species, "material")
            if dome_count == 0:
                tank._dome_bearings = None
                continue
            bearings = self._all_dome_material_bearings(tank, spots, idents)
            targets = bearings[:dome_count] if bearings else []
            if not targets:
                tank._dome_bearings = None
                continue
            previous = getattr(tank, "_dome_bearings", None) or {}
            new_bearings = {}
            for ident, relative in targets:
                prev = previous.get(ident)
                if prev is not None and turn > 0.0:
                    closed = abs(prev) - abs(relative)
                    if closed > 0.0 and center_rate > 0.0:
                        toward = min(closed / turn, 1.0)
                        self._drip(tank, "domeCenter", center_rate * toward * config.DT, "к_центру")
                    elif closed < 0.0 and off_rate > 0.0:
                        away = min(-closed / turn, 1.0)
                        self._drip(tank, "domeOff", -off_rate * away * config.DT, "от_центра")
                new_bearings[ident] = relative
            tank._dome_bearings = new_bearings

    def _hp_price(self, hp: float) -> float:
        """Score per health point. A full bar is the base price; a low bar costs more."""
        floor = float(config.HP_PRICE_FLOOR)
        return float(config.HP_PRICE_AT_FULL) * (config.TANK_CAPACITY_HP / max(float(hp), floor))

    def _spend_motion_hp(self, tank: Tank, fraction: float, rate: float, reason: str) -> None:
        """Turn motion that is not closing on material into a little health, then a score hit.
        `rate` is the score per second at full speed and a full bar. The health
        actually removed is that rate divided by the full-bar price, so 0.04/s
        spends 0.1 HP/s. The same loss then costs more when the bar is already low.
        """
        if fraction <= 0.0 or rate <= 0.0 or tank.hp <= 0.0:
            return
        per_second = rate / float(config.HP_PRICE_AT_FULL)
        lost = min(float(tank.hp), per_second * fraction * config.DT)
        if lost <= 0.0:
            return
        price = self._hp_price(tank.hp)
        tank.hp -= lost
        self._drip(tank, reason, -price * lost, reason)

    def _steer_material(self) -> None:
        """Motion off a sensed piece spends health. Motion toward it pays the aim reward.
        Targets are the pieces that landed in wired slots, shared with bullets.
        """
        cruise = self.pay("cruise")
        toward_rate = self.pay("aim")
        away_rate = self.pay("aimAway")
        if cruise <= 0.0 and toward_rate <= 0.0 and away_rate <= 0.0:
            return
        free = float(config.CRUISE_FREE_SPEED)
        for tank in self.tanks:
            if not tank.alive:
                continue
            ring_count, dome_count = self._sensor_slot_counts(tank.species, "material")
            if ring_count + dome_count == 0:
                continue
            speed = float(np.linalg.norm(tank.vel))
            targets = [row for row in self._sensed_targets(tank) if row[1] == 3]
            if not targets:
                if cruise > 0.0 and speed >= free:
                    self._spend_motion_hp(tank, speed / config.MAX_SPEED, cruise, "ход_без_куска")
                continue
            total_toward = 0.0
            total_away = 0.0
            for _gap, _offset, direction, _vel, _hostile in targets:
                closing = float(np.dot(tank.vel, direction))
                total_toward += max(closing, 0.0) / config.MAX_SPEED
                total_away += max(-closing, 0.0) / config.MAX_SPEED
            avg_toward = total_toward / len(targets)
            avg_away = total_away / len(targets)
            if toward_rate > 0.0 and avg_toward > 0.0:
                self._drip(tank, "aim", toward_rate * avg_toward * config.DT, "к_материалу")
            if avg_away > 0.0:
                if away_rate > 0.0:
                    self._drip(tank, "away", -away_rate * avg_away * config.DT, "от_материала")
                if cruise > 0.0:
                    self._spend_motion_hp(tank, avg_away, cruise, "ход_от_куска")

    def _steer_bullets(self) -> None:
        """Dynamic dodge reward and chase penalty for hostile bullets.
        The gap closes or opens at (bullet.vel - tank.vel) projected on the line
        between the two bodies, so a shot aimed at a standing tank costs the same
        as a tank flying into a standing bullet. The share is normalized by
        MAX_SPEED + BULLET_SPEED and weighted by closeness inside the ring.
        Only bullets that landed in a wired ring slot count, and own or ally
        shots take a slot without paying or charging.
        """
        dodge_rate = self.pay("dodgeBullet")
        chase_rate = self.pay("chaseBullet")
        if dodge_rate <= 0.0 and chase_rate <= 0.0:
            return
        max_rel_speed = float(config.MAX_SPEED + config.BULLET_SPEED)
        if max_rel_speed <= 0.0:
            return
        ring_radius = self.sensor_reach("ring")
        if ring_radius <= 0.0:
            return
        for tank in self.tanks:
            if not tank.alive:
                continue
            ring_b, _dome_b = self._sensor_slot_counts(tank.species, "bullet")
            if ring_b == 0:
                continue
            targets = [row for row in self._sensed_targets(tank)
                       if row[1] == 4 and row[4]]
            if not targets:
                continue
            total_dodge = 0.0
            total_chase = 0.0
            for gap, _offset, direction, bullet_vel, _hostile in targets:
                closing = float(np.dot(bullet_vel - tank.vel, direction))
                closeness = 1.0 - min(gap / ring_radius, 1.0)
                weight = 0.35 + 1.65 * closeness
                total_dodge += max(closing, 0.0) / max_rel_speed * weight
                total_chase += max(-closing, 0.0) / max_rel_speed * weight
            avg_dodge = total_dodge / len(targets)
            avg_chase = total_chase / len(targets)
            if dodge_rate > 0.0 and avg_dodge > 0.0:
                self._drip(tank, "dodgeBullet", dodge_rate * avg_dodge * config.DT, "уклонение")
            if chase_rate > 0.0 and avg_chase > 0.0:
                self._drip(tank, "chaseBullet", -chase_rate * avg_chase * config.DT, "на_пулю")

    def lure_enabled(self) -> bool:
        """The cursor brush switches this factor on while the pointer is on the field."""
        knob = self.sheet.factors.get("lure")
        return bool(knob is not None and knob.on)

    def lure_pay(self) -> float:
        knob = self.sheet.factors.get("lure")
        if knob is None or not knob.on:
            return 0.0
        return max(0.0, float(knob.value))

    def _move_lure(self, point: np.ndarray) -> int:
        """One phantom mote that rides the pointer. It is never consumed."""
        self._lure_at = self.time
        item = self._lure
        if item is None or not item.alive or item not in self.loot:
            item = Loot(
                self._obj_id(), "material", point.copy(), 1.0,
                lifetime=math.inf, pinned=True, lure=True,
            )
            self.loot.append(item)
            self._lure = item
        else:
            item.pos[:] = point
            item.vel[:] = 0.0
            item.age = 0.0
        return int(item.ident)

    def _drop_lure(self) -> None:
        item = self._lure
        if item is None:
            return
        item.alive = False
        self.loot = [row for row in self.loot if row is not item]
        self._lure = None

    def _step_lure(self) -> None:
        if not self.lure_enabled():
            self._drop_lure()
            return
        if self._lure is None:
            return
        if self.time - self._lure_at > LURE_FEED_TIMEOUT:
            self._drop_lure()
            return
        self._lure.vel[:] = 0.0
        self._lure.pos[:] = wrap_pos(self._lure.pos)

    def _push_out_of_ore(self, pos: np.ndarray, direction: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Keep a mote outside every living vein and aim it away from that vein."""
        direction = np.asarray(direction, dtype=np.float64)
        scale = float(np.linalg.norm(direction))
        direction = direction / scale if scale > 1e-9 else _unit(0.0)
        need = config.ORE_RADIUS + config.ORE_DROP_RADIUS + 4.0
        for _ in range(5):
            moved = False
            for ore in self.ores:
                if not ore.alive or len(ore.chunks) == 0:
                    continue
                delta = wrap_delta(pos - ore.chunks)
                dist = np.linalg.norm(delta, axis=1)
                close = np.flatnonzero(dist < need)
                for index in close:
                    piece = float(dist[index])
                    normal = delta[index] / piece if piece > 1e-6 else direction
                    pos = ore.chunks[index] + normal * need
                    direction = normal
                    moved = True
            if not moved:
                break
        return pos, direction

    def _launch_material(self, origin: np.ndarray, direction: np.ndarray, source_species: int | None,
                         gap: float) -> None:
        direction = np.asarray(direction, dtype=np.float64)
        scale = float(np.linalg.norm(direction))
        direction = direction / scale if scale > 1e-9 else _unit(self.rng.random() * math.tau)
        spread = self.rng.uniform(-0.65, 0.65)
        cosine, sine = math.cos(spread), math.sin(spread)
        direction = np.array(
            (cosine * direction[0] - sine * direction[1], sine * direction[0] + cosine * direction[1]),
            dtype=np.float64,
        )
        pos = np.asarray(origin, dtype=np.float64) + direction * gap
        pos, direction = self._push_out_of_ore(pos, direction)
        pos = wrap_pos(pos)
        pos, direction = self._push_out_of_ore(pos, direction)
        vel = direction * config.ORE_DROP_SPEED
        # If the mote is still aimed at a nearby vein, turn it around.
        clearance = config.ORE_RADIUS + config.ORE_DROP_RADIUS + 18.0
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            into = wrap_delta(ore.chunks - pos)
            dist = np.linalg.norm(into, axis=1)
            nearest = int(np.argmin(dist))
            piece = float(dist[nearest])
            if piece <= 1e-6 or piece >= clearance:
                continue
            if float(np.dot(vel, into[nearest])) > 0.0:
                vel = (-into[nearest] / piece) * config.ORE_DROP_SPEED
                break
        self.loot.append(Loot(
            self._obj_id(), "material", pos, 1.0, vel,
            lifetime=math.inf, source_species=source_species,
        ))

    def _drop_death_loot(self, tank: Tank, cause: str) -> None:
        count = int(self.sheet.factor("deathDrop").amount())
        for index in range(count):
            angle = (2 * math.pi * index / count) + self.rng.uniform(-0.2, 0.2)
            self._launch_material(
                tank.pos, _unit(angle), tank.species,
                config.TANK_RADIUS + config.ORE_DROP_RADIUS + 2.0,
            )
        self.events.append({"type": "death_drop", "tank": tank, "cause": cause})

    def kill(self, tank: Tank, cause: str) -> None:
        if not tank.alive:
            return
        self.add_reward(tank, -self.pay("death"), reason="смерть")
        if self.events:
            self.events[-1]["cause"] = cause
        tank.alive = False
        self._drop_death_loot(tank, cause)
        self.stats[tank.species]["deaths"] += 1
        self.stats[tank.species]["completed_lives"] += 1
        self.stats[tank.species]["empty_deaths"] = int(cause == "fuel")
        rec = {"id": tank.ident, "species": tank.species, "cause": cause,
               "age": tank.age, "return": tank.episode_return, "origin": tank.origin,
               "tank": tank, "time": self.time}
        self.stats[tank.species]["last_death"] = rec
        self.death_records.append(rec)
        self.events.append({"type": "death", **rec})
        alive = sum(other.alive and other.species == tank.species for other in self.tanks)
        if alive < int(self.quota[tank.species]):
            self.spawn_queue[tank.species] = self.time + config.RESPAWN_DELAY
            self._respawn_target[tank.species] = int(self.quota[tank.species])

    def _fire(self, tank: Tank) -> bool:
        if tank.shot_cd > 0 or not tank.alive:
            return False
        tank.shot_cd = config.SHOT_COOLDOWN
        tank.shots += 1
        self.stats[tank.species]["shots"] += 1
        forward = _unit(tank.angle)
        start = tank.pos + forward * (config.TANK_RADIUS + config.BULLET_RADIUS + 1)
        vel = tank.vel + forward * config.BULLET_SPEED
        bullet = Bullet(
            self._obj_id(), tank.ident, tank.species, wrap_pos(start), vel,
            origin=tank.pos.copy(), max_range=config.VISION_RADIUS,
            flight=wrap_delta(start - tank.pos),
            decision=getattr(tank, "pending_action", None),
        )
        self.bullets.append(bullet)
        tank.vel -= forward * config.SHOT_RECOIL
        tank.hp -= config.SHOT_HP
        self.add_reward(
            tank,
            -self.pay("hurt") * config.SHOT_HP,
            reason="отдача",
        )
        return True

    def _bolt_targets(self, tank: Tank) -> list:
        """Up to two nearest tanks or veins inside the lightning circle."""
        origin = np.asarray(tank.pos, dtype=np.float64)
        limit = float(config.BOLT_RADIUS)
        found = []
        for other in self.tanks:
            if not other.alive or other.ident == tank.ident:
                continue
            delta = wrap_delta(other.pos - origin)
            dist = float(np.hypot(delta[0], delta[1]))
            if dist <= limit and dist > 1e-6:
                found.append((dist, origin + delta))
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            delta = wrap_delta(ore.chunks - origin)
            dist = np.hypot(delta[:, 0], delta[:, 1])
            nearest = int(np.argmin(dist))
            gap = float(dist[nearest])
            if gap <= limit and gap > 1e-6:
                found.append((gap, origin + delta[nearest]))
        found.sort(key=lambda item: item[0])
        return found[:2]

    def _bolt(self, tank: Tank) -> bool:
        """Spend two material and loose up to two short bolts. An empty circle still spends."""
        if tank.bolt_cd > 0 or not tank.alive:
            return False
        if tank.material < config.BOLT_MATERIAL:
            return False
        tank.material -= config.BOLT_MATERIAL
        tank.bolt_cd = config.BOLT_COOLDOWN
        origin = np.asarray(tank.pos, dtype=np.float64).copy()
        decision = getattr(tank, "pending_action", None)
        for _gap, aim in self._bolt_targets(tank):
            delta = aim - origin
            length = float(np.hypot(delta[0], delta[1]))
            if length < 1e-6:
                continue
            self.bolts.append(Bolt(
                self._obj_id(), tank.ident, tank.species,
                origin.copy(), delta / length * config.BOLT_SPEED, origin.copy(),
                decision=decision,
            ))
        return True

    def _heal(self, tank: Tank) -> bool:
        if tank.hp >= config.TANK_CAPACITY_HP or tank.material < config.HEAL_MATERIAL_COST or tank.heal_cd > 0:
            return False
        tank.material -= config.HEAL_MATERIAL_COST
        tank.hp = min(config.TANK_CAPACITY_HP, tank.hp + config.HEAL_AMOUNT)
        tank.heal_cd = config.HEAL_COOLDOWN
        tank.heals += 1
        self.stats[tank.species]["heals"] += 1
        return True

    def _divide(self, tank: Tank) -> bool:
        if tank.split_cd > 0:
            return False
        if tank.material < config.TANK_CAPACITY_MATERIAL - 1e-6:
            return False
        child_brain = tank.brain.clone() if tank.brain is not None and hasattr(tank.brain, "clone") else None
        child = self.spawn_tank(tank.species, "split", parent=tank, brain=child_brain)
        if child is None:
            return False
        tank.material = 0.0
        tank.split_cd = config.SPLIT_COOLDOWN
        child.split_cd = config.SPLIT_COOLDOWN
        self.stats[tank.species]["splits"] += 1
        self.add_reward(tank, self.pay("split"), reason="деление")
        return True

    def execute_action(self, tank: Tank, action: np.ndarray) -> None:
        if not tank.alive:
            return
        a = np.asarray(action, dtype=np.float64).reshape(-1)
        if a.shape[0] < 3:
            raise ValueError("action must contain movement and the command slots")
        wx, wy, turn = np.clip(a[:3], -1.0, 1.0)
        force = np.array((wx, wy), dtype=np.float64)
        norm = float(np.linalg.norm(force))
        if norm > 1.0:
            force /= norm
        tank._world_force = force
        tank._thrust = force.copy()
        tank._turn = float(turn)
        if a.shape[0] > 3 and a[3] >= 0.5:
            self._fire(tank)
        if a.shape[0] > 4 and a[4] >= 0.5:
            self._divide(tank)
        if a.shape[0] > 5 and a[5] >= 0.5:
            self._bolt(tank)

    def apply_manual(self, tank: Tank, world_force: np.ndarray, aim_angle: float, fire: bool,
                     heal: bool, divide: bool) -> None:
        if not tank.alive:
            return
        delta = (aim_angle - tank.angle + math.pi) % (2 * math.pi) - math.pi
        tank._world_force = np.clip(np.asarray(world_force, dtype=np.float64), -1, 1)
        tank._thrust = np.zeros(2, dtype=np.float64)
        tank._turn = float(np.clip(delta / (config.TURN_RATE * config.DT), -1, 1))
        if fire:
            self._fire(tank)
        if heal:
            self._heal(tank)
        if divide:
            self._divide(tank)

    def place_tank(self, species: int, pos) -> Tank | None:
        species = int(species)
        if species < 0 or species >= len(self.specs):
            return None
        tank = self.spawn_tank(species, origin="brush", use_start=True, pos=pos)
        if tank is None:
            return None
        self.quota[species] = min(int(self.caps[species]), int(self.quota[species]) + 1)
        return tank

    def place_material(self, pos) -> int:
        """A click drops a mote. With the lure factor on, the pointer drives one phantom."""
        point = wrap_pos(np.asarray(pos, dtype=np.float64))
        if self.lure_enabled():
            return self._move_lure(point)
        item = Loot(
            self._obj_id(), "material", point, 1.0,
            lifetime=math.inf, pinned=True,
        )
        self.loot.append(item)
        return int(item.ident)

    def paint_ore(self, pos) -> int:
        """Drop one bead. A bead that touches a vein joins it."""
        point = wrap_pos(np.asarray(pos, dtype=np.float64))
        touch = 2.0 * config.ORE_RADIUS + 0.75
        best = None
        best_gap = touch
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            gap = float(np.min(np.linalg.norm(wrap_delta(ore.chunks - point), axis=1)))
            if gap <= best_gap:
                best = ore
                best_gap = gap
        if best is not None:
            best.chunks = np.vstack((best.chunks, point))
            self._recenter(best)
            self._merge_touching()
            return int(best.ident)
        ore = self._install_ore(np.asarray(point, dtype=np.float64).reshape(1, 2), 0)
        return int(ore.ident)

    def erase_at(self, pos) -> dict | None:
        """Lift whatever is under the brush. A tank leaves without a death penalty or a drop."""
        point = np.asarray(pos, dtype=np.float64)
        tank_hit = None
        tank_gap = config.TANK_RADIUS + 8.0
        for tank in self.tanks:
            if not tank.alive:
                continue
            gap = _span(tank.pos, point)
            if gap <= tank_gap:
                tank_hit = tank
                tank_gap = gap
        if tank_hit is not None:
            species = int(tank_hit.species)
            ident = int(tank_hit.ident)
            alive = sum(other.alive and other.species == species and other.ident != ident for other in self.tanks)
            if alive < int(self.quota[species]):
                self.quota[species] = alive
            self._respawn_target[species] = 0
            self.spawn_queue[species] = math.inf
            self.tanks = [other for other in self.tanks if other.ident != ident]
            return {"kind": "tank", "id": ident}
        mote_hit = None
        mote_gap = config.ORE_DROP_RADIUS + 8.0
        for item in self.loot:
            if not item.alive or item.kind != "material" or item.lure:
                continue
            gap = _span(item.pos, point)
            if gap <= mote_gap:
                mote_hit = item
                mote_gap = gap
        if mote_hit is not None:
            ident = int(mote_hit.ident)
            self.loot = [item for item in self.loot if item.ident != ident]
            return {"kind": "material", "id": ident}
        if self._erase_ore_bead(point):
            return {"kind": "ore", "id": 0}
        return None

    def _erase_ore_bead(self, point: np.ndarray) -> bool:
        best = None
        best_index = 0
        best_gap = config.ORE_RADIUS + 4.0
        for ore in self.ores:
            if not ore.alive or len(ore.chunks) == 0:
                continue
            dist = np.linalg.norm(wrap_delta(ore.chunks - point), axis=1)
            index = int(np.argmin(dist))
            gap = float(dist[index])
            if gap <= best_gap:
                best = ore
                best_index = index
                best_gap = gap
        if best is None:
            return False
        kept = [row for index, row in enumerate(best.chunks) if index != best_index]
        if not kept:
            best.chunks = np.zeros((0, 2), dtype=np.float64)
            best.alive = False
            best.charges = 0
            best.reach = 0.0
            return True
        best.chunks = np.stack(kept)
        self._recenter(best)
        return True

    def _spawn_ambient_mote(self) -> None:
        pos = None
        for _ in range(24):
            candidate = np.array((
                self.rng.uniform(0.0, config.ARENA_SIZE),
                self.rng.uniform(0.0, config.ARENA_SIZE),
            ), dtype=np.float64)
            if any(tank.alive and _span(tank.pos, candidate) < 80.0 for tank in self.tanks):
                continue
            pos = candidate
            break
        if pos is None:
            pos = np.array((config.ARENA_SIZE * 0.5, config.ARENA_SIZE * 0.25), dtype=np.float64)
        direction = _unit(self.rng.random() * math.tau)
        speed = self.rng.uniform(8.0, 36.0)
        self.loot.append(Loot(
            self._obj_id(), "material", pos, 1.0, direction * speed,
            lifetime=math.inf, ambient=True,
        ))

    def _fill_material(self) -> None:
        """Top the field up to the slider. Pieces stay until a tank picks them up."""
        floor = int(self.sheet.factor("matFloor").amount())
        self.material_floor = floor
        if floor <= 0:
            return
        ambient = sum(
            1 for item in self.loot
            if item.alive and item.kind == "material" and item.ambient
        )
        for _ in range(floor - ambient):
            self._spawn_ambient_mote()

    def step(self) -> None:
        self.time += config.DT
        self.ticks += 1
        self._step_lure()
        for tank in list(self.tanks):
            if not tank.alive:
                continue
            thrust = getattr(tank, "_thrust", np.zeros(2))
            turn = getattr(tank, "_turn", 0.0)
            world_force = getattr(tank, "_world_force", None)
            if world_force is None:
                fwd = _unit(tank.angle)
                right = np.array((-fwd[1], fwd[0]))
                accel = config.THRUST_ACCEL * (fwd * thrust[0] + right * thrust[1])
            else:
                accel = config.THRUST_ACCEL * world_force
            tank.vel += (accel - config.LINEAR_DRAG * tank.vel) * config.DT
            speed = np.linalg.norm(tank.vel)
            if speed > config.MAX_SPEED:
                tank.vel *= config.MAX_SPEED / speed
            tank.pos += tank.vel * config.DT
            tank.angle = (tank.angle + turn * math.radians(config.TURN_RATE) * config.DT) % (2 * math.pi)
            tank.age += config.DT
            self._hunger(tank)
            tank.shot_cd = max(0.0, tank.shot_cd - config.DT)
            tank.bolt_cd = max(0.0, tank.bolt_cd - config.DT)
            tank.heal_cd = max(0.0, tank.heal_cd - config.DT)
            tank.split_cd = max(0.0, tank.split_cd - config.DT)
            tank._lure_cd = max(0.0, getattr(tank, "_lure_cd", 0.0) - config.DT)
            tank.pos[:] = wrap_pos(tank.pos)
        self._tank_collisions()
        self._ore_collisions()
        self._approach_rewards()
        self._steer_material()
        self._steer_bullets()
        self._dome_axis()
        self._step_ambient_bullets()
        self._step_bullets()
        self._step_bolts()
        self._note_sensed_material()
        self._step_loot()
        self.auto_ore = bool(self.sheet.factor("autoOre").on)
        if self.auto_ore:
            self._tend_ores()
        self._fill_material()
        self._step_respawns()
        for tank in list(self.tanks):
            if tank.alive and tank.hp <= 0:
                self.kill(tank, "hp")
        self._forget_dead()

    def _forget_dead(self) -> None:
        """Drop spent shots and motes. A long run otherwise walks every old bullet each step."""
        if len(self.bullets) > 24:
            self.bullets = [bullet for bullet in self.bullets if bullet.alive]
        if len(self.bolts) > 24:
            now = self.time
            self.bolts = [
                bolt for bolt in self.bolts
                if bolt.alive or now < bolt.show_until
            ]
        if len(self.loot) > 96:
            self.loot = [
                item for item in self.loot
                if item.alive or (item.world_spawn and item.respawn_at < math.inf)
            ]

    def _hunger(self, tank: Tank) -> None:
        """Drop health on the environment's cadence. Off leaves the body alone."""
        hunger = self.sheet.factor("hunger")
        if not hunger.on:
            return
        ticks = getattr(tank, "_hunger_ticks", 0) + 1
        every = max(1, int(round(hunger.amount() / config.DT)))
        if ticks < every:
            tank._hunger_ticks = ticks
            return
        tank._hunger_ticks = 0
        loss = hunger.extra_amount()
        tank.hp -= loss
        self.add_reward(
            tank,
            -self.pay("hurt") * loss,
            reason="голод",
        )

    def _tank_collisions(self) -> None:
        living = [t for t in self.tanks if t.alive]
        for i, a in enumerate(living):
            for b in living[i + 1:]:
                delta = wrap_delta(b.pos - a.pos)
                dist = float(np.linalg.norm(delta))
                minimum = config.TANK_RADIUS * 2
                if dist >= minimum:
                    continue
                normal = delta / dist if dist > 1e-9 else _unit(self.rng.random() * 2 * math.pi)
                overlap = minimum - dist
                a.pos -= normal * (overlap * 0.5)
                b.pos += normal * (overlap * 0.5)
                rel = float(np.dot(b.vel - a.vel, normal))
                if rel < 0:
                    # Slow contact rests instead of buzzing back and forth.
                    bounce = 0.0 if rel > -40.0 else config.TANK_RESTITUTION
                    impulse = -(1 + bounce) * rel / 2
                    a.vel -= impulse * normal
                    b.vel += impulse * normal
                a.pos[:] = wrap_pos(a.pos)
                b.pos[:] = wrap_pos(b.pos)

    def _ores_near_segment(self, old: np.ndarray, new: np.ndarray, extra: float, *, wrapped: bool = True) -> list[Ore]:
        """Veins whose beads can meet this segment. Far veins are not opened."""
        ores = [ore for ore in self.ores if ore.alive and len(ore.chunks)]
        if not ores:
            return []
        anchor = (old + new) * 0.5
        raw = np.stack([ore.pos for ore in ores])
        centers = anchor + wrap_delta(raw - anchor) if wrapped else raw
        reaches = np.array([ore.reach + extra for ore in ores], dtype=np.float64)
        step = new - old
        denom = float(step[0] * step[0] + step[1] * step[1])
        if denom < 1e-12:
            delta = centers - old
        else:
            offset = centers - old
            tee = np.clip((offset[:, 0] * step[0] + offset[:, 1] * step[1]) / denom, 0.0, 1.0)
            delta = old + tee[:, None] * step - centers
        dist2 = delta[:, 0] * delta[:, 0] + delta[:, 1] * delta[:, 1]
        return [ores[int(index)] for index in np.flatnonzero(dist2 <= reaches * reaches)]

    def _ore_collisions(self) -> None:
        if not any(ore.alive and len(ore.chunks) for ore in self.ores):
            return
        minimum = config.TANK_RADIUS + config.ORE_RADIUS
        for tank in self.tanks:
            if not tank.alive:
                continue
            ores = self._ores_near_segment(tank.pos, tank.pos, minimum + 1.0)
            for ore in ores:
                delta = wrap_delta(tank.pos - ore.chunks)
                dist = np.linalg.norm(delta, axis=1)
                nearest = int(np.argmin(dist))
                piece = float(dist[nearest])
                if piece >= minimum:
                    continue
                normal = delta[nearest] / piece if piece > 1e-9 else _unit(self.rng.random() * 2 * math.pi)
                tank.pos = wrap_pos(ore.chunks[nearest] + normal * minimum)
                vn = float(np.dot(tank.vel, normal))
                if vn < 0:
                    bounce = 0.0 if vn > -40.0 else config.ORE_RESTITUTION
                    tank.vel -= (1 + bounce) * vn * normal

    def _penalize_miss(self, bullet: Bullet) -> None:
        shooter = next((tank for tank in self.tanks if tank.ident == bullet.owner_id), None)
        if shooter is not None and shooter.alive:
            self.add_reward(shooter, -self.pay("miss"), reason="промах", decision=bullet.decision, shot=True)

    def _first_on_segment(self, old, new, points, radius: float):
        if len(points) == 0:
            return None
        ab = new - old
        denom = float(ab[0] * ab[0] + ab[1] * ab[1])
        if denom < 1e-12:
            closest = np.repeat(old[None, :], len(points), axis=0)
        else:
            offset = points - old
            tee = np.clip((offset[:, 0] * ab[0] + offset[:, 1] * ab[1]) / denom, 0.0, 1.0)
            closest = old + tee[:, None] * ab
        delta = closest - points
        dist2 = delta[:, 0] * delta[:, 0] + delta[:, 1] * delta[:, 1]
        hits = np.flatnonzero(dist2 <= radius * radius)
        if len(hits) == 0:
            return None
        if denom < 1e-12:
            return int(hits[0]), 0.0, old.copy()
        choice = min(hits, key=lambda index: float(tee[index]))
        return int(choice), float(tee[choice]), closest[choice].copy()

    def _clip_to_dome(self, bullet: Bullet, old: np.ndarray, new: np.ndarray) -> tuple[np.ndarray, bool]:
        """Stop the shot on the dome arc around the place it was fired."""
        origin = bullet.origin
        limit = float(bullet.max_range)
        if origin is None or limit <= 0.0:
            return new, False
        limit2 = limit * limit
        rel = new - origin
        if float(rel[0] * rel[0] + rel[1] * rel[1]) <= limit2:
            return new, False
        step = new - old
        base = old - origin
        a = float(step[0] * step[0] + step[1] * step[1])
        if a < 1e-12:
            return old, True
        b = 2.0 * float(base[0] * step[0] + base[1] * step[1])
        c = float(base[0] * base[0] + base[1] * base[1]) - limit2
        disc = b * b - 4.0 * a * c
        if disc < 0.0:
            return old, True
        root = math.sqrt(disc)
        tee = None
        for candidate in ((-b - root) / (2.0 * a), (-b + root) / (2.0 * a)):
            if 0.0 <= candidate <= 1.0 and (tee is None or candidate < tee):
                tee = candidate
        if tee is None:
            return old, True
        return old + step * tee, True

    def _bite_target(self, old, new, anchor, *, wrapped: bool = True):
        best = None
        radius = config.ORE_RADIUS + config.BULLET_RADIUS
        for ore in self._ores_near_segment(old, new, radius + 1.0, wrapped=wrapped):
            points = anchor + wrap_delta(ore.chunks - anchor) if wrapped else ore.chunks
            hit = self._first_on_segment(old, new, points, radius)
            if hit is None:
                continue
            _index, tee, impact = hit
            if best is None or tee < best[0]:
                best = (tee, ore, impact)
        return best

    def _bite(self, ore: Ore, impact: np.ndarray) -> list[np.ndarray]:
        if len(ore.chunks) == 0:
            return []
        dist = np.linalg.norm(wrap_delta(ore.chunks - impact), axis=1)
        removed = [row.copy() for row in ore.chunks[dist <= config.ORE_BITE_RADIUS]]
        ore.chunks = ore.chunks[dist > config.ORE_BITE_RADIUS]
        self._recenter(ore)
        return removed

    def _in_tank_overview(self, pos: np.ndarray) -> bool:
        """True when a point already sits in some living tank's ring or dome."""
        point = np.asarray(pos, dtype=np.float64)
        ring = self.sensor_reach("ring")
        dome = self.sensor_reach("dome")
        half = math.radians(config.SENSOR_DOME_HALF)
        for tank in self.tanks:
            if not tank.alive:
                continue
            delta = wrap_delta(point - np.asarray(tank.pos, dtype=np.float64))
            dist = float(np.hypot(delta[0], delta[1]))
            if dist <= ring:
                return True
            if dist > dome:
                continue
            bearing = math.atan2(float(delta[1]), float(delta[0])) - float(tank.angle)
            bearing = (bearing + math.pi) % (2.0 * math.pi) - math.pi
            if abs(bearing) <= half:
                return True
        return False

    def _past_arena(self, pos: np.ndarray) -> bool:
        margin = float(config.AMBIENT_BULLET_PAST)
        size = float(config.ARENA_SIZE)
        x = float(pos[0])
        y = float(pos[1])
        return x < -margin or y < -margin or x > size + margin or y > size + margin

    def _spawn_ambient_bullet(self, speed: float) -> Bullet:
        """One stray shot. It flies straight, may leave the field once, and does not return."""
        pos = np.array((
            self.rng.uniform(0.0, config.ARENA_SIZE),
            self.rng.uniform(0.0, config.ARENA_SIZE),
        ), dtype=np.float64)
        direction = _unit(self.rng.random() * math.tau)
        speed = max(1.0, float(speed))
        for _ in range(8):
            if not self._in_tank_overview(pos):
                break
            pos = np.array((
                self.rng.uniform(0.0, config.ARENA_SIZE),
                self.rng.uniform(0.0, config.ARENA_SIZE),
            ), dtype=np.float64)
        bullet = Bullet(
            self._obj_id(), -1, -1, pos, direction * speed,
            origin=pos.copy(),
            max_range=0.0,
            flight=np.zeros(2, dtype=np.float64),
            lifetime=0.0,
        )
        self.bullets.append(bullet)
        return bullet

    def _clear_ambient_bullets(self) -> None:
        for bullet in self.bullets:
            if bullet.alive and bullet.owner_id < 0:
                bullet.alive = False

    def _match_ambient_speed(self) -> None:
        """Stray shots already in the air follow the speed knob, not only the next spawn."""
        knob = self.sheet.factor("bulletSpeed")
        speed = max(1.0, knob.amount() if knob.on else config.AMBIENT_BULLET_SPEED)
        for bullet in self.bullets:
            if not bullet.alive or bullet.owner_id >= 0:
                continue
            current = float(np.linalg.norm(bullet.vel))
            if current < 1e-3 or abs(current - speed) < 0.5:
                continue
            bullet.vel *= speed / current

    def _step_ambient_bullets(self) -> None:
        every = self.sheet.factor("bulletEvery")
        gap = every.amount() if every.on else 0.0
        if gap <= 0.0:
            self._clear_ambient_bullets()
            return
        self._match_ambient_speed()
        if self.time + 1e-9 < self._ambient_bullet_at:
            return
        self._ambient_bullet_at = self.time + gap
        speed = self.sheet.factor("bulletSpeed")
        self._spawn_ambient_bullet(speed.amount() if speed.on else config.AMBIENT_BULLET_SPEED)

    def _step_bullets(self) -> None:
        tanks = [tank for tank in self.tanks if tank.alive]
        for bullet in self.bullets:
            if not bullet.alive:
                continue
            stray = bullet.owner_id < 0
            origin = bullet.origin if bullet.origin is not None else bullet.pos
            flight = bullet.flight if bullet.flight is not None else wrap_delta(bullet.pos - origin)
            old = origin + flight
            new, at_dome = self._clip_to_dome(bullet, old, old + bullet.vel * config.DT)
            bullet.flight = new - origin
            bullet.pos[:] = new if stray else wrap_pos(new)
            bullet.age += config.DT
            if stray:
                expired = self._past_arena(new)
            else:
                life = bullet.lifetime if bullet.lifetime > 0.0 else config.BULLET_LIFETIME
                expired = bullet.age >= life or at_dome
            hit_kind = None
            hit_target = None
            hit_at = None
            anchor = (old + new) * 0.5
            ore_hit = self._bite_target(old, new, anchor, wrapped=not stray)
            tank_hit = None
            if tanks:
                candidates = [tank for tank in tanks if tank.ident != bullet.owner_id]
                if candidates:
                    tank_pos = np.stack([tank.pos for tank in candidates])
                    points = tank_pos if stray else anchor + wrap_delta(tank_pos - anchor)
                    tank_hit = self._first_on_segment(
                        old, new, points,
                        config.TANK_RADIUS + config.BULLET_RADIUS,
                    )
                    if tank_hit is not None:
                        tank_hit = (tank_hit[0], tank_hit[1], candidates[tank_hit[0]])
            ore_first = ore_hit is not None and (tank_hit is None or ore_hit[0] <= tank_hit[1])
            if ore_first:
                hit_kind, hit_target, hit_at = "ore", ore_hit[1], ore_hit[2]
            elif tank_hit is not None:
                hit_kind, hit_target = "tank", tank_hit[2]
            if hit_target is None:
                if expired:
                    bullet.alive = False
                    self._penalize_miss(bullet)
                continue
            bullet.alive = False
            if hit_kind == "ore":
                impact = hit_at if hit_at is not None else hit_target.pos
                outward = -bullet.vel if float(np.linalg.norm(bullet.vel)) > 1.0 else wrap_delta(old - impact)
            else:
                impact = hit_target.pos
                outward = -bullet.vel
            self._apply_strike(
                bullet.owner_id, bullet.owner_species, bullet.decision,
                hit_kind, hit_target, impact, outward,
            )

    def _apply_strike(self, owner_id, owner_species, decision, kind, target, impact, outward) -> None:
        """One bullet or lightning hit. The score rules are the same for both."""
        if kind == "ore":
            ore = target
            removed = self._bite(ore, impact)
            owner = next((t for t in self.tanks if t.ident == owner_id), None)
            if owner is not None and owner.alive:
                owner.ore_hits += 1
                self.stats[owner.species]["ore_hits"] += 1
                self.stats[owner.species]["ore_material_own"] += 1.0
                self.add_reward(owner, self.pay("ore"), reason="руда", decision=decision, shot=True)
                owner.total_material_collected += 0.0
            spots = removed or [impact]
            for index in range(self.rng.randint(*config.ORE_HIT_DROP)):
                self._launch_material(
                    spots[index % len(spots)], outward, owner_species,
                    config.ORE_RADIUS + config.ORE_DROP_RADIUS + 2.0,
                )
            if len(ore.chunks) == 0:
                ore.alive = False
                ore.respawn_at = math.inf
            return
        before = float(target.hp)
        lost = min(before, config.TANK_CAPACITY_HP * config.BULLET_HP_FRACTION)
        target.hp = before - lost
        shooter = next((t for t in self.tanks if t.ident == owner_id), None)
        if shooter is not None:
            shooter.damage_dealt += lost
            if target.species == shooter.species:
                shooter.friendly_hits += 1
                self.stats[shooter.species]["friendly_hits"] += 1
                self.stats[shooter.species]["damage_own"] += lost
                self.add_reward(shooter, -self.pay("friendly") * lost, reason="свой", decision=decision, shot=True)
            else:
                shooter.enemy_hits += 1
                self.stats[shooter.species]["enemy_hits"] += 1
                self.stats[shooter.species]["damage_enemy"] += lost
                self.add_reward(shooter, self.pay("enemy"), reason="враг", decision=decision, shot=True)
        self.stats[target.species]["damage_taken"] = self.stats[target.species].get("damage_taken", 0.0) + lost
        if lost > 0.0:
            self.add_reward(target, -self._hp_price(before) * lost, reason="урон")

    def _clip_radius(self, origin, old, new, limit: float):
        """Stop a bolt on the circle around the place it was fired."""
        step = new - old
        base = old - origin
        limit2 = limit * limit
        if float(np.dot(base, base)) > limit2:
            return old, True
        if float(np.dot(new - origin, new - origin)) <= limit2:
            return new, False
        a = float(np.dot(step, step))
        if a < 1e-12:
            return old, True
        b = 2.0 * float(np.dot(base, step))
        c = float(np.dot(base, base)) - limit2
        disc = b * b - 4.0 * a * c
        if disc < 0.0:
            return old, True
        root = math.sqrt(disc)
        tee = None
        for candidate in ((-b - root) / (2.0 * a), (-b + root) / (2.0 * a)):
            if 0.0 <= candidate <= 1.0 and (tee is None or candidate < tee):
                tee = candidate
        if tee is None:
            return old, True
        return old + step * tee, True

    def _end_bolt(self, bolt: Bolt, tip) -> None:
        """Stop the strike and leave the picture up long enough to see."""
        bolt.alive = False
        bolt.pos[:] = np.asarray(tip, dtype=np.float64)
        bolt.show_until = self.time + config.BOLT_FLASH

    def _step_bolts(self) -> None:
        """Straight sparks. They die on a body or on the rim of their own circle."""
        if not self.bolts:
            return
        limit = float(config.BOLT_RADIUS)
        tanks = [tank for tank in self.tanks if tank.alive]
        touch = config.TANK_RADIUS + config.BULLET_RADIUS
        for bolt in self.bolts:
            if not bolt.alive:
                continue
            origin = bolt.origin
            old = bolt.pos.copy()
            new, expired = self._clip_radius(origin, old, old + bolt.vel * config.DT, limit)
            bolt.pos[:] = new
            ore_hit = self._bite_target(old, new, origin, wrapped=True)
            tank_hit = None
            candidates = [tank for tank in tanks if tank.ident != bolt.owner_id]
            if candidates:
                tank_pos = np.stack([tank.pos for tank in candidates])
                points = origin + wrap_delta(tank_pos - origin)
                tank_hit = self._first_on_segment(old, new, points, touch)
                if tank_hit is not None:
                    tank_hit = (tank_hit[0], tank_hit[1], candidates[tank_hit[0]])
            ore_first = ore_hit is not None and (tank_hit is None or ore_hit[0] <= tank_hit[1])
            if ore_first:
                impact = ore_hit[2]
                self._end_bolt(bolt, impact)
                outward = -bolt.vel if float(np.linalg.norm(bolt.vel)) > 1.0 else wrap_delta(old - impact)
                self._apply_strike(
                    bolt.owner_id, bolt.owner_species, bolt.decision,
                    "ore", ore_hit[1], impact, outward,
                )
            elif tank_hit is not None:
                self._end_bolt(bolt, tank_hit[2].pos)
                self._apply_strike(
                    bolt.owner_id, bolt.owner_species, bolt.decision,
                    "tank", tank_hit[2], tank_hit[2].pos, -bolt.vel,
                )
            elif expired:
                self._end_bolt(bolt, new)

    @staticmethod
    def _segment_circle(a: np.ndarray, b: np.ndarray, center: np.ndarray, radius: float) -> bool:
        ab = b - a
        denom = float(np.dot(ab, ab))
        t = 0.0 if denom < 1e-12 else float(np.clip(np.dot(center - a, ab) / denom, 0.0, 1.0))
        closest = a + t * ab
        return float(np.dot(closest - center, closest - center)) <= radius * radius

    def _pull_material(self, tanks: list[Tank]) -> None:
        """Drift a material mote toward the nearest tank when the magnet is on."""
        radius = float(self.sheet.factor("matPull").amount())
        if radius <= 0.0:
            return
        motes = [item for item in self.loot if item.alive and item.kind == "material" and not item.lure]
        if not tanks or not motes:
            return
        mote_pos = np.stack([item.pos for item in motes])
        tank_pos = np.stack([tank.pos for tank in tanks])
        delta = wrap_delta(tank_pos[None, :, :] - mote_pos[:, None, :])
        dist = np.hypot(delta[..., 0], delta[..., 1])
        nearest = np.argmin(dist, axis=1)
        for index, item in enumerate(motes):
            tank_index = int(nearest[index])
            gap = float(dist[index, tank_index])
            if gap > radius or gap < 1e-6:
                continue
            item.vel[:] = item.vel + (delta[index, tank_index] / gap) * config.MATERIAL_PULL_ACCEL * config.DT

    def _note_sensed_material(self) -> None:
        """Count a mote once when it first enters this species' material sensor."""
        motes = [item for item in self.loot if item.alive and item.kind == "material"]
        if not motes:
            return
        ring_r = self.sensor_reach("ring")
        dome_r = self.sensor_reach("dome")
        half = math.radians(config.SENSOR_DOME_HALF)
        for tank in self.tanks:
            if not tank.alive:
                continue
            ring, dome = self._type_sensors(tank.species, "material")
            if not ring and not dome:
                continue
            species = int(tank.species)
            bag = self._material_seen.setdefault(species, set())
            for item in motes:
                ident = int(item.ident)
                if ident in bag:
                    continue
                dist = _span(tank.pos, item.pos)
                if dist <= 1e-6:
                    continue
                seen = ring and dist <= ring_r
                if not seen and dome and dist <= dome_r:
                    delta = wrap_delta(np.asarray(item.pos, dtype=np.float64) - np.asarray(tank.pos, dtype=np.float64))
                    bearing = math.atan2(float(delta[1]), float(delta[0])) - float(tank.angle)
                    bearing = (bearing + math.pi) % (2.0 * math.pi) - math.pi
                    seen = abs(bearing) <= half
                if not seen:
                    continue
                bag.add(ident)
                self.stats[species]["sensor_seen"] = int(self.stats[species].get("sensor_seen", 0)) + 1

    def _credit_sensed_pickup(self, tank: Tank, item: Loot) -> None:
        species = int(tank.species)
        ident = int(item.ident)
        if ident not in self._material_seen.get(species, ()):
            return
        taken = self._material_taken.setdefault(species, set())
        if ident in taken:
            return
        taken.add(ident)
        self.stats[species]["sensor_taken"] = int(self.stats[species].get("sensor_taken", 0)) + 1

    def _touch_lure(self, tank: Tank, item: Loot) -> None:
        """The phantom pays on contact and stays. No resources change hands."""
        if getattr(tank, "_lure_cd", 0.0) > 0.0:
            return
        tank._lure_cd = LURE_TOUCH_GAP
        amount = self.lure_pay()
        self.events.append({"type": "lure_touch", "tank": tank, "time": self.time})
        self._credit_sensed_pickup(tank, item)
        if amount > 0.0:
            self.add_reward(tank, amount, reason="приманка")

    def _step_loot(self) -> None:
        tanks = [tank for tank in self.tanks if tank.alive]
        tank_pos = np.stack([tank.pos for tank in tanks]) if tanks else None
        self._pull_material(tanks)
        moving = [item for item in self.loot if item.alive]
        if moving:
            pos = np.stack([item.pos for item in moving])
            vel = np.stack([item.vel for item in moving])
            pos = pos + vel * config.DT
            drag = np.array(
                [config.ORE_DROP_DRAG if item.kind == "material" else 0.0 for item in moving],
                dtype=np.float64,
            )
            vel = vel * np.maximum(0.0, 1.0 - drag * config.DT)[:, None]
            pos = wrap_pos(pos)
            for item, place, speed in zip(moving, pos, vel):
                if item.lure:
                    item.vel[:] = 0.0
                    continue
                item.pos[:] = place
                item.vel[:] = speed
        active = []
        for item in moving:
            if item.lure:
                active.append(item)
                continue
            item.age += config.DT
            if (
                item.kind != "material"
                and not item.world_spawn
                and not item.pinned
                and item.age >= item.lifetime
            ):
                item.alive = False
                if item.respawn_at < math.inf:
                    item.respawn_at = self.time + config.FUEL_BUBBLE_RESPAWN
            if item.kind == "fuel" and item.world_spawn and item.respawn_at < math.inf and self.time >= item.respawn_at:
                item.alive = True
                item.amount = config.FUEL_BUBBLE_AMOUNT
                item.age = 0.0
                item.pos = self._random_free_position(config.FUEL_BUBBLE_RADIUS)
                item.respawn_at = math.inf
            if item.alive and item.kind in ("fuel", "material"):
                active.append(item)
        if tank_pos is None or not active:
            return
        loot_pos = np.stack([item.pos for item in active])
        reach = np.array([
            config.TANK_RADIUS + (
                config.FUEL_BUBBLE_RADIUS if item.kind == "fuel" else config.ORE_DROP_RADIUS
            )
            for item in active
        ], dtype=np.float64)
        delta = wrap_delta(loot_pos[:, None, :] - tank_pos[None, :, :])
        dist = np.hypot(delta[..., 0], delta[..., 1])
        loot_index, tank_index = np.nonzero(dist <= reach[:, None])
        for raw_loot, raw_tank in zip(loot_index, tank_index):
            item = active[int(raw_loot)]
            if not item.alive:
                continue
            tank = tanks[int(raw_tank)]
            if item.lure:
                self._touch_lure(tank, item)
                continue
            if item.kind == "fuel":
                room = config.TANK_CAPACITY_FUEL - tank.fuel
                picked = min(max(0.0, room), item.amount)
                if picked <= 0:
                    continue
                tank.fuel += picked
                tank.total_fuel_collected += picked
                self.stats[tank.species]["fuel_collected"] += picked
                self.add_reward(tank, self.pay("fuel") * picked, reason="бензин")
                if item.world_spawn:
                    item.alive = False
                    item.respawn_at = self.time + config.FUEL_BUBBLE_RESPAWN
                    item.age = 0
                else:
                    item.amount -= picked
                    if item.amount <= 1e-9:
                        item.alive = False
            else:
                amount = float(item.amount)
                healed = 0.0
                hp_before = float(tank.hp)
                if tank.hp < config.TANK_CAPACITY_HP and amount > 0.0:
                    missing = config.TANK_CAPACITY_HP - tank.hp
                    used = min(amount, missing / config.HEAL_AMOUNT)
                    tank.hp = min(config.TANK_CAPACITY_HP, tank.hp + used * config.HEAL_AMOUNT)
                    amount -= used
                    healed = used
                gained = float(tank.hp) - hp_before
                if gained > 0.0:
                    bonus = self._hp_price(hp_before) * gained * config.HEAL_HP_BONUS_SCALE
                    self.add_reward(tank, bonus, reason="лечение")
                room = config.TANK_CAPACITY_MATERIAL - tank.material
                stored = min(max(0.0, room), amount)
                tank.material += stored
                picked = healed + stored
                if picked > 0.0:
                    tank.total_material_collected += picked
                    self.stats[tank.species]["picked_material_own" if item.source_species == tank.species
                                              else "picked_material_enemy"] += picked
                # A full tank still swallows the piece, so it cannot fall through the hull.
                granted = picked if picked > 0.0 else amount
                self.add_reward(tank, self.pay("material") * granted, reason="материал")
                item.amount = 0.0
                item.alive = False
                self._credit_sensed_pickup(tank, item)

    def _sprout_local(self, count: int) -> np.ndarray:
        """A new vein starts as one to twelve touching discs, around the origin."""
        points = [np.zeros(2, dtype=np.float64)]
        tries = 0
        while len(points) < count and tries < 60:
            tries += 1
            base = points[self.rng.randrange(len(points))]
            angle = self.rng.random() * math.tau
            reach = config.ORE_RADIUS * self.rng.uniform(0.8, 1.05)
            point = base + np.array((math.cos(angle) * reach, math.sin(angle) * reach))
            stacked = np.stack(points)
            if float(np.min(np.linalg.norm(stacked - point, axis=1))) < config.ORE_RADIUS * 0.7:
                continue
            points.append(point)
        return np.stack(points)

    def _grow_vein(self, ore: Ore) -> None:
        if not ore.alive or len(ore.chunks) == 0 or len(ore.chunks) >= config.ORE_GROW_MAX:
            return
        extra = min(self.rng.randint(1, 12), config.ORE_GROW_MAX - len(ore.chunks))
        added = 0
        tries = 0
        while added < extra and tries < 60:
            tries += 1
            base = ore.chunks[self.rng.randrange(len(ore.chunks))]
            angle = self.rng.random() * math.tau
            reach = config.ORE_RADIUS * self.rng.uniform(0.75, 1.1)
            point = wrap_pos(base + np.array((math.cos(angle) * reach, math.sin(angle) * reach)))
            gap = float(np.min(np.linalg.norm(wrap_delta(ore.chunks - point), axis=1)))
            if gap < config.ORE_RADIUS * 0.7 or _span(point, ore.pos) > config.ORE_GROW_REACH:
                continue
            ore.chunks = np.vstack((ore.chunks, point))
            added += 1
        if added:
            self._recenter(ore)
            self._merge_touching()

    def _sprout_ore(self) -> None:
        def room() -> bool:
            cap = self.sheet.factor("oreCap")
            if not cap.on:
                return True
            return sum(ore.alive for ore in self.ores) < int(cap.amount())
        if not room():
            return
        living = [ore for ore in self.ores if ore.alive and len(ore.chunks)]
        beside = None
        hue = self._fresh_hue()
        cluster = self.sheet.factor("cluster")
        chance = cluster.amount() if cluster.on else 0.0
        if living and self.rng.random() < chance:
            beside = self.rng.choice(living)
            hue = int(beside.hue)
        planted = self._place_chunks(self._sprout_local(self.rng.randint(1, 12)), hue, beside)
        if planted is None and beside is not None:
            planted = self._place_chunks(self._sprout_local(self.rng.randint(1, 12)), self._fresh_hue(), None)
        if planted is not None and beside is not None and room() and self.rng.random() < 0.7:
            self._place_chunks(self._sprout_local(self.rng.randint(1, 12)), int(beside.hue), planted)
        self._merge_touching()

    def _tend_ores(self) -> None:
        grow = self.sheet.factor("growEvery")
        if grow.on and self.time + 1e-9 >= self._ore_grow_at:
            self._ore_grow_at = self.time + grow.amount()
            living = [ore for ore in self.ores if ore.alive and len(ore.chunks)]
            if living:
                self._grow_vein(self.rng.choice(living))
        fresh = self.sheet.factor("newEvery")
        if fresh.on and self.time + 1e-9 >= self._ore_new_at:
            self._ore_new_at = self.time + fresh.amount()
            self._sprout_ore()

    def _step_respawns(self) -> None:
        for item in self.loot:
            if item.world_spawn and not item.alive and self.time >= item.respawn_at:
                item.alive = True
                item.amount = config.FUEL_BUBBLE_AMOUNT
                item.age = 0.0
                item.pos = self._random_free_position(config.FUEL_BUBBLE_RADIUS)
                item.respawn_at = math.inf
        for species in range(len(self.quota)):
            if self.time < self.spawn_queue[species]:
                continue
            target = self._respawn_target[species]
            if target <= 0:
                self.spawn_queue[species] = math.inf
                continue
            while sum(tank.alive and tank.species == species for tank in self.tanks) < target:
                spawned = self.spawn_tank(species, "seedling", use_start=False)
                if spawned is None:
                    self.spawn_queue[species] = self.time + config.RESPAWN_DELAY
                    break
            else:
                self._respawn_target[species] = 0
                self.spawn_queue[species] = math.inf

    def step_many(self, count: int) -> None:
        for _ in range(count):
            self.step()

    def alive_tanks(self, species: int | None = None) -> list[Tank]:
        return [t for t in self.tanks if t.alive and (species is None or t.species == species)]

    def ore_alive_count(self) -> int:
        return sum(o.alive for o in self.ores)

    def fuel_alive_count(self) -> int:
        return sum(i.alive and i.kind == "fuel" for i in self.loot)

    def floating_material(self) -> float:
        return sum(i.amount for i in self.loot if i.alive and i.kind == "material" and not i.lure)