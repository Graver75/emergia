from __future__ import annotations

import math

import numpy as np

import config

_ORE = (
    (3, -math.pi / 2, (252, 118, 119)),
    (4, math.pi / 4, (255, 232, 105)),
    (5, -math.pi / 2, (118, 141, 252)),
)
_POPUP_LIFE = 1.05
_LETTERS = ("R", "B", "G")


def _num(value, digits: int = 2) -> float:
    return round(float(value), digits)


def _hex(color) -> str:
    return "#{:02x}{:02x}{:02x}".format(*(int(channel) for channel in color))


def _birth(origin: str) -> str:
    return "Деление" if origin == "split" else "Подсев"


def _age(age: float) -> str:
    age = float(age)
    return f"{age:.0f}" if age >= 1000 else f"{age:.1f}"


def _ret(value: float) -> str:
    value = float(value)
    if abs(value) >= 1000:
        return f"{value:+.0f}"
    if abs(value) >= 100:
        return f"{value:+.1f}"
    return f"{value:+.2f}"


def _per_hundred(value, seconds: float) -> str:
    if seconds < 1e-3:
        return "—"
    return f"{float(value) / seconds * 100:.1f}"


def _activity(tank) -> str:
    speed = float(np.linalg.norm(tank.vel)) if hasattr(tank, "vel") else 0.0
    turning = abs(float(getattr(tank, "_turn", 0.0))) > 0.35
    shooting = float(getattr(tank, "shot_cd", 0.0)) > config.SHOT_COOLDOWN * 0.55
    splitting = float(getattr(tank, "split_cd", 0.0)) > config.SPLIT_COOLDOWN - 0.4
    if splitting:
        return "делится"
    bits = []
    if shooting:
        bits.append("стреляет")
    if turning:
        bits.append("крутит ствол")
    if speed > 18.0:
        bits.append("едет")
    if not bits:
        return "стоит"
    return " · ".join(bits[:2])


def _mark(index: int) -> str:
    if 0 <= index < len(_LETTERS):
        return _LETTERS[index]
    return str(index + 1)


def _species_lines(world, index: int, stats: dict, alive: int, group, cap: int) -> list[str]:
    born = int(stats.get("born", 0))
    deaths = int(stats.get("deaths", 0))
    merges = (
        f"{int(stats.get('merges_accepted', 0))}/"
        f"{int(stats.get('merges_rejected', 0))}"
    )
    seconds = sum(float(tank.age) for tank in world.tanks if tank.species == index)
    shots = int(stats.get("shots", 0))
    ore_hits = int(stats.get("ore_hits", 0))
    ore_acc = "—" if shots <= 0 else f"{100.0 * ore_hits / shots:.0f}%"
    empty = int(stats.get("empty_deaths", 0))
    empty_p = "—" if deaths <= 0 else f"{100.0 * empty / deaths:.0f}%"
    lives = int(stats.get("completed_lives", 0))
    splits = int(stats.get("splits", 0))
    split_rate = "—" if lives <= 0 else f"{100.0 * splits / lives:.1f}"
    last = stats.get("last_death")
    if not last:
        death_line = "смерть —"
    else:
        cause = last.get("cause")
        cause_text = "HP" if cause == "hp" else "бак" if cause == "fuel" else str(cause)
        letter = _LETTERS[int(last.get("species", index)) % 3]
        death_line = (
            f"смерть {letter}{last.get('id')} · {cause_text} · "
            f"{float(last.get('age', 0.0)):.0f}с · {_ret(last.get('return', 0.0))}"
        )
    evaluations = getattr(group, "evaluations", None) if group is not None else None
    if not evaluations:
        eval_status = "оценка ждёт"
        eval_return = "снимок —"
    else:
        latest = float(evaluations[-1])
        baseline = getattr(group, "baseline_return", None)
        eval_status = f"оценка {latest:.2f}"
        eval_return = "снимок —" if baseline is None else f"снимок {latest - float(baseline):+.2f}"
    return [
        f"{alive}/{cap} · рожд {born} · см {deaths} · сл {merges}",
        f"выстр {shots} · руда {ore_acc} · св {int(stats.get('friendly_hits', 0))} · "
        f"чуж {int(stats.get('enemy_hits', 0))} · леч {int(stats.get('heals', 0))}",
        f"мат/100с выб {_per_hundred(stats.get('ore_material_own', 0.0), seconds)}·"
        f"{_per_hundred(stats.get('ore_material_enemy', 0.0), seconds)} под "
        f"{_per_hundred(stats.get('picked_material_own', 0.0), seconds)}·"
        f"{_per_hundred(stats.get('picked_material_enemy', 0.0), seconds)} · дел {split_rate}",
        death_line,
        eval_status,
        eval_return,
    ]


def _catalog() -> dict:
    from brain.spec import catalog
    return catalog()


def _species_body(spec, index: int) -> dict:
    """Costume recipe. Missing spec keeps the original full body and width-8 rings."""
    if spec is None:
        depth = index + 1 if index < len(config.SPECIES_NAMES) else 1
        return {
            "inputs": ["dome", "memory", "touch", "body"],
            "hidden": [8] * depth,
            "activations": ["tanh"] * depth,
            "outputs": ["fx", "fy", "turn", "fire", "divide"],
        }
    return {
        "inputs": list(spec.inputs),
        "hidden": [int(width) for width in spec.hidden],
        "activations": list(spec.activations),
        "outputs": list(spec.outputs),
        "wires": None if getattr(spec, "wires", None) is None else list(spec.wires),
    }


def _gen_block(world) -> dict:
    sheet = getattr(world, "sheet", None)
    if sheet is None:
        return {
            "newEvery": _num(config.ORE_NEW_INTERVAL, 1),
            "cluster": _num(config.ORE_CLUSTER_CHANCE, 2),
            "growEvery": _num(config.ORE_GROW_INTERVAL, 1),
            "oreCap": int(config.ORE_NEW_CAP),
            "matFloor": int(getattr(world, "material_floor", 0)),
        }
    return {
        "newEvery": _num(sheet.factor("newEvery").amount() or sheet.factor("newEvery").value, 1),
        "cluster": _num(sheet.factor("cluster").value, 2),
        "growEvery": _num(sheet.factor("growEvery").amount() or sheet.factor("growEvery").value, 1),
        "oreCap": int(sheet.factor("oreCap").value),
        "matFloor": int(sheet.factor("matFloor").amount()),
    }


def build_snapshot(world, *, speed: int, paused: bool, groups=None, env=None, envs=None,
                   inspect=None, notice: str | None = None, teacher=None) -> dict:
    """JSON-ready view of the arena. Weights and trainers stay on the server."""
    from .reference import list_references
    children = {}
    for tank in world.tanks:
        if tank.parent_id is not None:
            children[tank.parent_id] = children.get(tank.parent_id, 0) + 1
    tanks = []
    count = len(world.stats)
    alive = [0] * count
    rows = [[] for _ in range(count)]
    for tank in world.tanks:
        if not tank.alive:
            continue
        species = int(tank.species)
        if species < 0 or species >= count:
            continue
        alive[species] += 1
        name = f"{_mark(species)}{int(tank.ident)}"
        shots = int(tank.shots)
        ore_text = "0 · —" if shots <= 0 else f"{tank.ore_hits} · {100.0 * tank.ore_hits / shots:.0f}%"
        activity = _activity(tank)
        tanks.append({
            "id": int(tank.ident),
            "species": species,
            "x": _num(tank.pos[0]),
            "y": _num(tank.pos[1]),
            "vx": _num(tank.vel[0]),
            "vy": _num(tank.vel[1]),
            "angle": _num(tank.angle, 3),
            "hp": _num(tank.hp, 1),
            "fuel": _num(tank.fuel, 1),
            "material": _num(tank.material, 2),
            "name": name,
            "activity": activity,
        })
        rows[species].append({
            "id": name,
            "birth": _birth(tank.origin),
            "age": _age(tank.age),
            "hp": f"{tank.hp:.0f}",
            "fuel": f"{tank.fuel:.0f}",
            "material": f"{tank.material:.1f}",
            "hpFrac": _num(max(0.0, min(1.0, tank.hp / config.TANK_CAPACITY_HP))),
            "fuelFrac": _num(max(0.0, min(1.0, tank.fuel / config.TANK_CAPACITY_FUEL))),
            "matFrac": _num(max(0.0, min(1.0, tank.material / config.TANK_CAPACITY_MATERIAL))),
            "ret": _ret(tank.episode_return),
            "shots": str(shots),
            "ore": ore_text,
            "hits": f"{tank.friendly_hits} · {tank.enemy_hits}",
            "splits": str(children.get(tank.ident, 0)),
            "ppo": str(int(tank.ppo_updates)),
            "activity": activity,
        })

    bullets = [
        {
            "id": int(bullet.ident),
            "species": int(bullet.owner_species),
            "x": _num(bullet.pos[0]),
            "y": _num(bullet.pos[1]),
            "vx": _num(bullet.vel[0]),
            "vy": _num(bullet.vel[1]),
        }
        for bullet in world.bullets
        if bullet.alive
    ]

    bolts = []
    now = float(world.time)
    for bolt in getattr(world, "bolts", ()):
        showing = bolt.alive or now < float(getattr(bolt, "show_until", 0.0))
        if not showing:
            continue
        if bolt.alive:
            left = 1.0
        else:
            left = max(0.0, (float(bolt.show_until) - now) / config.BOLT_FLASH)
        bolts.append({
            "id": int(bolt.ident),
            "species": int(bolt.owner_species),
            "straight": True,
            "x": _num(bolt.pos[0]),
            "y": _num(bolt.pos[1]),
            "x0": _num(bolt.origin[0]),
            "y0": _num(bolt.origin[1]),
            "left": _num(left, 3),
        })

    ore_color = "#e8bc3e"
    ores = []
    for ore in world.ores:
        if not ore.alive or len(ore.chunks) == 0:
            continue
        ores.append({
            "id": int(ore.ident),
            "x": _num(ore.pos[0]),
            "y": _num(ore.pos[1]),
            "r": _num(config.ORE_RADIUS),
            "chunks": [[_num(piece[0]), _num(piece[1])] for piece in ore.chunks],
            "color": ore_color,
        })

    loot = [
        {
            "id": int(item.ident),
            "kind": item.kind,
            "x": _num(item.pos[0]),
            "y": _num(item.pos[1]),
            "vx": _num(item.vel[0]),
            "vy": _num(item.vel[1]),
        }
        for item in world.loot
        if item.alive and item.kind in ("fuel", "material")
    ]

    now = float(world.time)
    popups = [
        {
            "id": int(item["id"]),
            "amount": _num(item["amount"], 3),
            "time": _num(item["time"], 3),
            "reason": str(item.get("reason") or ""),
        }
        for item in world.reward_popups
        if 0.0 <= now - float(item["time"]) <= _POPUP_LIFE
    ]

    species = []
    for index, stats in enumerate(world.stats):
        ledger = sum(
            float(tank.episode_return)
            for tank in world.tanks
            if tank.species == index
        )
        group = groups[index] if groups is not None and index < len(groups) else None
        spec = world.specs[index] if index < len(getattr(world, "specs", ())) else None
        cap = int(world.caps[index]) if index < len(getattr(world, "caps", ())) else config.POPULATION_PER_SPECIES
        species.append({
            "index": index,
            "name": spec.name if spec is not None else config.SPECIES_NAMES[min(index, len(config.SPECIES_NAMES) - 1)],
            "color": _hex(spec.color) if spec is not None else _hex(config.SPECIES_COLORS[index % len(config.SPECIES_COLORS)]),
            "alive": alive[index],
            "cap": cap,
            "quota": int(world.quota[index]) if index < len(getattr(world, "quota", ())) else alive[index],
            "score": _num(ledger, 1),
            "deaths": int(stats.get("deaths", 0)),
            "merges": (
                f"{int(stats.get('merges_accepted', 0))}/"
                f"{int(stats.get('merges_rejected', 0))}"
            ),
            "lines": _species_lines(world, index, stats, alive[index], group, cap),
            "rows": rows[index],
            "body": _species_body(spec, index),
            "gone": bool(spec is not None and getattr(spec, "removed", False)),
            "sensor": {
                "seen": int(stats.get("sensor_seen", 0)),
                "taken": int(stats.get("sensor_taken", 0)),
            },
        })

    return {
        "time": _num(now, 3),
        "speed": int(speed),
        "paused": bool(paused),
        "mode": world.mode,
        "teacher": None if teacher is None else int(teacher),
        "references": list_references(),
        "arena": config.ARENA_SIZE,
        "grid": 40,
        "vision": world.sensor_reach("dome") if hasattr(world, "sensor_reach") else config.SENSOR_DOME_RADIUS,
        "dome": config.SENSOR_DOME_HALF,
        "ring": world.sensor_reach("ring") if hasattr(world, "sensor_reach") else config.SENSOR_RING_RADIUS,
        "tankR": config.TANK_RADIUS,
        "barrelL": config.BARREL_LENGTH,
        "barrelW": config.BARREL_WIDTH,
        "bulletR": config.BULLET_RADIUS,
        "oreR": config.ORE_RADIUS,
        "fuelR": config.FUEL_BUBBLE_RADIUS,
        "matR": config.ORE_DROP_RADIUS,
        "oreMax": config.ORE_CHARGES,
        "hpMax": config.TANK_CAPACITY_HP,
        "fuelMax": config.TANK_CAPACITY_FUEL,
        "matMax": config.TANK_CAPACITY_MATERIAL,
        "colors": [
            _hex(spec.color) if spec is not None else _hex(config.SPECIES_COLORS[index % len(config.SPECIES_COLORS)])
            for index, spec in enumerate(getattr(world, "specs", ()))
        ] or [_hex(color) for color in config.SPECIES_COLORS],
        "tanks": tanks,
        "bullets": bullets,
        "bolts": bolts,
        "ores": ores,
        "gen": _gen_block(world),
        "sheet": world.sheet.public() if getattr(world, "sheet", None) is not None else None,
        "catalog": _catalog(),
        "inspect": inspect,
        "notice": notice,
        "env": env or {
            "id": getattr(world, "env_key", "arena"),
            "name": getattr(world, "env_name", "арена"),
            "autoOre": bool(getattr(world, "auto_ore", True)),
            "materialFloor": int(getattr(world, "material_floor", 0)),
        },
        "envs": envs or [],
        "loot": loot,
        "popups": popups,
        "species": species,
    }
