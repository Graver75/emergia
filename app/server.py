from __future__ import annotations

import asyncio
import json
import os
import queue
import subprocess
import threading
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path

import numpy as np

import config
from brain.ppo import PPOTrainer

from .snapshot import build_snapshot

HOST = "127.0.0.1"
PORT = 8765
_SEND_EVERY = 0.05
_SLICE = 0.012
_HISTORY_SECONDS = 10.0
_HISTORY_EVERY = 0.1
_HISTORY_CAP = 128
_WEB = Path(__file__).resolve().parent.parent / "web"
_LOCK = _WEB.parent / ".diep-server.lock"
_PORT_SPAN = 20
_FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/tank.js": ("tank.js", "text/javascript; charset=utf-8"),
    "/client.js": ("client.js", "text/javascript; charset=utf-8"),
    "/studio.js": ("studio.js", "text/javascript; charset=utf-8"),
}


class EnvRun:
    """One environment: its world, its species, its trainers."""

    def __init__(self, spec, seed: int, mode: str, specs=None, groups=None) -> None:
        from .train import open_environment

        self.spec = spec
        self.key = spec.key
        self.name = spec.name
        saved = None
        if specs is None and groups is None:
            from .roster import load_roster

            saved = load_roster()
            if saved is not None:
                specs = saved[0]
                print(
                    "популяция "
                    + ", ".join(
                        f"{item.name} {int(item.seeded or 0)}/{int(item.population)}"
                        for item in specs
                    ),
                    flush=True,
                )
        self.world, self.groups = open_environment(
            seed, mode, spec, specs=specs, groups=groups,
        )
        if saved is not None:
            from .train import _assign_brains

            for index, state in enumerate(saved[1]):
                if state and index < len(self.groups):
                    self.groups[index].brain.load_state_dict(state)
            _assign_brains(self.world, self.groups)
        self.trainers = {
            tank.ident: PPOTrainer(
                tank.brain, rng=np.random.default_rng(seed + tank.ident)
            )
            for tank in self.world.tanks
            if tank.brain is not None
        }
        self.processed: set[int] = set()
        self.pending_updates = []
        self.rng = np.random.default_rng(seed)
        self.train_log = None
        self.enabled = True
        if mode == "train":
            from .train_log import TrainLog

            self.train_log = TrainLog(mode, seed, self.groups)
        self.world.death_records.clear()


class Session:
    def __init__(self, mode: str, sector_shift: int, seed: int) -> None:
        from sim.environment import material_environment

        self.mode = mode
        self.sector_shift = sector_shift
        self.seed = seed
        self.runs = [EnvRun(material_environment(), seed, mode)]
        self.active = 0
        self.speed = 1
        self.paused = False
        self.commands: queue.Queue = queue.Queue()
        self.clients: set = set()
        self.lock = threading.Lock()
        self.latest = ""
        self.stop = threading.Event()
        self.watch = None
        self.notice = None
        self.teacher = None
        self.drive = (0.0, 0.0)
        self.publish()

    def run(self) -> EnvRun:
        return self.runs[self.active]

    def publish(self) -> None:
        run = self.run()
        payload = json.dumps(
            build_snapshot(
                run.world,
                speed=self.speed,
                paused=self.paused,
                groups=run.groups,
                env={
                    "id": run.key,
                    "name": run.name,
                    "autoOre": bool(run.world.auto_ore),
                    "materialFloor": int(run.world.material_floor),
                },
                envs=[
                    {"id": item.key, "name": item.name, "on": bool(item.enabled)}
                    for item in self.runs
                ],
                inspect=_watch_trace(self, run),
                notice=self.notice,
                teacher=self.teacher,
            ),
            ensure_ascii=False,
            separators=(",", ":"),
        )
        with self.lock:
            self.latest = payload
        self.notice = None


def _current_obs(world, tank):
    """Wires the policy would see now, without advancing the decision memory."""
    from sim.policy_obs import observe_policy

    return np.asarray(observe_policy(world, tank, commit=False), dtype=np.float32)


def _history_sample(trace: dict, stamp: float) -> dict:
    commands = trace.get("commands") or []
    sample = {
        "t": stamp,
        "outs": [
            [unit["out"] for unit in layer["units"]]
            for layer in trace.get("layers") or []
        ],
        "cmd": [command["value"] for command in commands],
    }
    for command in commands:
        if command.get("key") == "fire":
            sample["fire"] = command["value"]
            break
    return sample


def _push_history(watch, world, trace, live: bool) -> None:
    """About ten seconds of compact samples. Only the inspect object carries them."""
    ring = watch.setdefault("history", [])
    now = float(world.time)
    if ring and now + 1e-9 < float(ring[-1]["t"]):
        ring.clear()
    if live:
        stamp = round(now, 3)
        if not ring or stamp - float(ring[-1]["t"]) >= _HISTORY_EVERY - 1e-6:
            ring.append(_history_sample(trace, stamp))
        horizon = now - _HISTORY_SECONDS
        while ring and float(ring[0]["t"]) < horizon - 1e-6:
            ring.pop(0)
        extra = len(ring) - _HISTORY_CAP
        if extra > 0:
            del ring[:extra]
    trace["history"] = list(ring)


def _watch_trace(session: Session, run: EnvRun):
    watch = session.watch
    if not watch:
        return None

    from brain.net import trace_brain

    kind = watch.get("kind")
    world = run.world
    if kind == "tank":
        try:
            ident = int(watch.get("id"))
        except (TypeError, ValueError):
            return None
        tank = next((item for item in world.tanks if item.ident == ident and item.alive), None)
        if tank is None or getattr(tank, "brain", None) is None:
            return {"title": "Личная сеть", "empty": "Этот юнит уже покинул мир."}
        trace = trace_brain(tank.brain, _current_obs(world, tank), live=True)
        trace["title"] = "Личная сеть"
        trace["who"] = str(tank.ident)
        trace["note"] = "Это веса этого тела. В общую сеть вида они попадают только после удачной смерти."
        _push_history(watch, world, trace, True)
        return trace
    if kind == "species":
        try:
            index = int(watch.get("id"))
        except (TypeError, ValueError):
            return None
        if index < 0 or index >= len(run.groups):
            return {"title": "Сеть вида", "empty": "Такого вида нет."}
        group = run.groups[index]
        tank = next((
            item for item in world.tanks
            if item.alive and item.species == index
        ), None)
        live = tank is not None
        obs = _current_obs(world, tank) if live else np.zeros(config.OBSERVATION_SIZE, np.float32)
        trace = trace_brain(group.brain, obs, live=live)
        spec = world.specs[index]
        trace["title"] = "Сеть вида"
        trace["who"] = spec.name
        trace["note"] = "Общая память вида, не копия тела. Личные веса расходятся, пока удачная смерть не вернёт кусок сюда."
        if not live:
            trace["empty"] = "Выберите активного юнита этого вида, чтобы увидеть его сенсоры."
        _push_history(watch, world, trace, live)
        return trace
    return None


def _ensure_trainers(session: Session, run: EnvRun) -> None:
    from .train import _new_brain

    for tank in run.world.alive_tanks():
        if tank.brain is not None and (session.mode != "train" or tank.ident in run.trainers):
            continue
        if session.mode == "train" and tank.ident not in run.trainers and tank.origin != "brush":
            held = run.groups[tank.species].take_life()
            if held is not None:
                tank.brain = held["brain"]
                tank.rollout = held["rollout"]
                tank.theta0 = held["theta0"]
                tank.pending_action = tank.rollout[-1] if tank.rollout else None
                run.trainers[tank.ident] = held["trainer"]
                continue
        if tank.brain is None:
            tank.brain = _new_brain(run.groups[tank.species])
            tank.theta0 = run.groups[tank.species].snapshot()
        if session.mode == "train" and tank.ident not in run.trainers:
            run.trainers[tank.ident] = PPOTrainer(
                tank.brain, rng=np.random.default_rng(session.seed + tank.ident)
            )


def _tick_run(session: Session, run: EnvRun) -> None:
    from .train import _policy_tick, _record_deaths

    _ensure_trainers(session, run)
    _policy_tick(
        run.world,
        run.groups,
        run.trainers,
        session.sector_shift,
        session.mode,
        run.rng,
        updates=run.pending_updates,
        train_log=run.train_log,
        teacher_id=session.teacher,
        teacher_drive=session.drive,
    )
    if session.teacher is not None and not getattr(run.world, "teacher_alive", False):
        session.teacher = None
        session.drive = (0.0, 0.0)
    if session.mode == "train":
        _record_deaths(
            run.world,
            run.processed,
            run.groups,
            run.trainers,
            session.mode,
            train_log=run.train_log,
        )
    run.world.death_records.clear()


def _restart(session: Session) -> None:
    from sim.world import World
    from .train import _assign_brains

    run = session.run()
    world = run.world
    seed = int(getattr(world, "seed", session.seed)) + 1 + int(world.ticks)
    fresh = World(
        seed=seed,
        mode=session.mode,
        species_brains=[None] * len(world.specs),
        environment=run.spec,
        specs=world.specs,
        sheet=world.sheet,
    )
    _assign_brains(fresh, run.groups)
    run.world = fresh
    run.trainers = {
        tank.ident: PPOTrainer(
            tank.brain, rng=np.random.default_rng(session.seed + tank.ident)
        )
        for tank in run.world.tanks
        if tank.brain is not None
    }
    run.processed.clear()
    run.pending_updates.clear()
    run.world.death_records.clear()
    if run.train_log is not None:
        run.train_log.mark(run.world, "заново")
    _remember_roster(session)


def _reset_networks(session: Session) -> None:
    run = session.run()
    for species, group in enumerate(run.groups):
        group.reset_fresh()
        stats = run.world.stats[species]
        stats["merges_accepted"] = 0
        stats["merges_rejected"] = 0
        for tank in run.world.tanks:
            if not tank.alive or tank.species != species or tank.brain is None:
                continue
            tank.brain.load_state_dict(group.brain.state_dict())
            tank.theta0 = group.snapshot()
            tank.rollout.clear()
            tank.pending_action = None
            tank.prev_obs = None
            tank.ppo_updates = 0
            previous = run.trainers.get(tank.ident)
            trainer_rng = (
                previous.rng
                if previous is not None
                else np.random.default_rng(session.seed + tank.ident)
            )
            run.trainers[tank.ident] = PPOTrainer(tank.brain, rng=trainer_rng)
    run.pending_updates.clear()
    if run.train_log is not None:
        run.train_log.mark(run.world, "сброс сетей")


_WORLD_KNOBS = {
    "newEvery": ("ORE_NEW_INTERVAL", 2.0, 120.0, float),
    "cluster": ("ORE_CLUSTER_CHANCE", 0.0, 1.0, float),
    "growEvery": ("ORE_GROW_INTERVAL", 2.0, 60.0, float),
    "oreCap": ("ORE_NEW_CAP", 7, 32, int),
}


def _apply_world(session: Session, message: dict) -> None:
    spec = _WORLD_KNOBS.get(message.get("key"))
    if spec is None:
        return
    name, low, high, cast = spec
    try:
        value = cast(message.get("value"))
    except (TypeError, ValueError):
        return
    value = cast(max(low, min(high, value)))
    world = session.run().world
    key = {"ORE_NEW_INTERVAL": "newEvery", "ORE_CLUSTER_CHANCE": "cluster",
           "ORE_GROW_INTERVAL": "growEvery", "ORE_NEW_CAP": "oreCap"}[name]
    old = world.sheet.factor(key).value
    world.sheet.set_knob("factors", key, value=value)
    if name == "ORE_NEW_INTERVAL":
        world._ore_new_at = world.time + value
        if value < old - 0.4 and time.perf_counter() - getattr(session, "_ore_nudge", 0.0) >= 0.4:
            world._sprout_ore()
            session._ore_nudge = time.perf_counter()
            world._ore_new_at = world.time + value
    elif name == "ORE_GROW_INTERVAL":
        world._ore_grow_at = world.time if value < old - 0.4 else world.time + value


def _apply_knob(session: Session, message: dict) -> None:
    world = session.run().world
    group = str(message.get("group") or "")
    key = str(message.get("key") or "")
    on = message.get("on")
    value = message.get("value")
    extra = message.get("extra")
    world.sheet.set_knob(
        group, key,
        on=None if on is None else bool(on),
        value=value, extra=extra,
    )
    if group == "factors" and key == "matFloor":
        world._fill_material()
    if group == "factors" and key == "autoOre":
        world.auto_ore = bool(world.sheet.factor("autoOre").on)


def _retitle(session: Session, message: dict) -> None:
    from dataclasses import replace

    from brain.spec import parse_color

    run = session.run()
    try:
        index = int(message.get("index"))
    except (TypeError, ValueError):
        return
    specs = run.world.specs
    if index < 0 or index >= len(specs):
        return
    spec = specs[index]
    name = str(message.get("name") or spec.name).strip()[:32] or spec.name
    specs[index] = replace(spec, name=name, color=parse_color(message.get("color"), index))


def _remove_species(session: Session, message: dict) -> None:
    run = session.run()
    try:
        index = int(message.get("index"))
    except (TypeError, ValueError):
        return
    if not run.world.remove_species(index):
        return
    watch = session.watch
    if watch and watch.get("kind") == "species" and int(watch.get("id") or -1) == index:
        session.watch = None
    if watch and watch.get("kind") == "tank":
        try:
            ident = int(watch.get("id"))
        except (TypeError, ValueError):
            ident = -1
        tank = next((item for item in run.world.tanks if item.ident == ident), None)
        if tank is not None and tank.species == index:
            session.watch = None
    _remember_roster(session)


def _apply_roster(session: Session, message: dict, *, maximum: bool) -> None:
    run = session.run()
    try:
        index = int(message.get("index"))
        count = int(message.get("value"))
    except (TypeError, ValueError):
        return
    before = {int(tank.ident) for tank in run.world.tanks if tank.alive}
    if maximum:
        run.world.set_maximum(index, count)
    else:
        run.world.set_population(index, count)
    after = {int(tank.ident) for tank in run.world.tanks if tank.alive}
    watch = session.watch
    if watch and watch.get("kind") == "tank":
        try:
            ident = int(watch.get("id"))
        except (TypeError, ValueError):
            ident = -1
        if ident in before and ident not in after:
            session.watch = None
    _remember_roster(session)


def _reference(session: Session, message: dict) -> None:
    from brain.net import Brain
    from brain.species import SpeciesGroup

    from .reference import apply_world, load_spec, load_weights, save_weights

    run = session.run()
    action = str(message.get("action") or "")
    ident = str(message.get("id") or "")
    try:
        if action == "pin":
            index = int(message.get("index"))
            save_weights(ident, run.groups[index].brain)
            return
        if action == "world":
            apply_world(run.world, ident)
            return
        if action == "weights":
            index = int(message.get("index"))
            group = run.groups[index]
            load_weights(ident, group.brain)
            group._teach_opt = None
            return
        if action == "release":
            spec = load_spec(ident)
            index = run.world.add_species(spec)
            group = SpeciesGroup(brain=Brain(spec=spec))
            if message.get("weights"):
                load_weights(ident, group.brain)
            while len(run.groups) <= index:
                run.groups.append(group)
            run.groups[index] = group
            _ensure_trainers(session, run)
            if run.train_log is not None:
                run.train_log.grow(len(run.world.specs), run.world)
            return
    except (OSError, FileNotFoundError, ValueError, TypeError, RuntimeError) as exc:
        session.notice = str(exc)
        return
    session.notice = "Неизвестная команда эталона."


def _release(session: Session, message: dict) -> None:
    from brain.net import Brain
    from brain.spec import parse_spec
    from brain.species import SpeciesGroup

    run = session.run()
    try:
        spec = parse_spec(message.get("spec") or {}, len(run.world.specs))
    except (TypeError, ValueError) as exc:
        session.notice = str(exc)
        return
    index = run.world.add_species(spec)
    group = SpeciesGroup(brain=Brain(spec=spec))
    weights_id = message.get("weights")
    if weights_id:
        try:
            from .reference import load_weights
            load_weights(str(weights_id), group.brain)
        except (OSError, FileNotFoundError, RuntimeError, ValueError) as exc:
            session.notice = "Вид выпущен без весов: " + str(exc)
    while len(run.groups) <= index:
        run.groups.append(group)
    run.groups[index] = group
    _ensure_trainers(session, run)
    if run.train_log is not None:
        run.train_log.grow(len(run.world.specs), run.world)
    _remember_roster(session)


def _set_enabled(session: Session, message: dict) -> None:
    key = message.get("key")
    enabled = bool(message.get("enabled"))
    for run in session.runs:
        if run.key == key:
            run.enabled = enabled
            return


def _watch(session: Session, message: dict) -> None:
    kind = message.get("kind")
    if kind in (None, "close"):
        session.watch = None
        return
    ident = message.get("id")
    current = session.watch
    if current and current.get("kind") == str(kind) and current.get("id") == ident:
        return
    session.watch = {"kind": str(kind), "id": ident, "history": []}


def _apply_floor(session: Session, message: dict) -> None:
    try:
        value = int(message.get("value"))
    except (TypeError, ValueError):
        return
    world = session.run().world
    world.sheet.set_knob("factors", "matFloor", value=max(0, min(24, value)))
    world.material_floor = int(world.sheet.factor("matFloor").amount())


def _place(session: Session, message: dict) -> None:
    try:
        point = (float(message.get("x")), float(message.get("y")))
    except (TypeError, ValueError):
        return
    world = session.run().world
    kind = message.get("kind")
    if kind == "tank":
        try:
            species = int(message.get("species", 0))
        except (TypeError, ValueError):
            return
        world.place_tank(species, point)
    elif kind == "material":
        world.place_material(point)
    elif kind == "ore":
        world.paint_ore(point)


def _teach(session: Session, message: dict) -> None:
    run = session.run()
    on = message.get("on", True)
    if not on or message.get("id") is None:
        session.teacher = None
        session.drive = (0.0, 0.0)
        return
    try:
        ident = int(message.get("id"))
    except (TypeError, ValueError):
        return
    tank = next((item for item in run.world.tanks if int(item.ident) == ident and item.alive), None)
    if tank is None:
        return
    session.teacher = ident
    session.drive = (0.0, 0.0)
    tank.rollout.clear()
    tank.pending_action = None
    tank._teach_lesson = None
    run.pending_updates = [item for item in run.pending_updates if item != ident]


def _kill_tank(session: Session, message: dict) -> None:
    try:
        ident = int(message.get("id"))
    except (TypeError, ValueError):
        return
    run = session.run()
    tank = next((item for item in run.world.tanks if int(item.ident) == ident and item.alive), None)
    if tank is None:
        return
    run.world.kill(tank, "hp")


def _erase(session: Session, message: dict) -> None:
    try:
        point = (float(message.get("x")), float(message.get("y")))
    except (TypeError, ValueError):
        return
    run = session.run()
    removed = run.world.erase_at(point)
    if not removed or removed.get("kind") != "tank":
        return
    ident = removed["id"]
    run.trainers.pop(ident, None)
    run.pending_updates = [item for item in run.pending_updates if item != ident]


def _env_name(raw) -> str:
    title = " ".join(str(raw or "").split())
    return title[:24] or "пустая"


def _fresh_key(session: Session, stem: str) -> str:
    taken = {run.key for run in session.runs}
    if stem not in taken:
        return stem
    number = 2
    while f"{stem}-{number}" in taken:
        number += 1
    return f"{stem}-{number}"


def _session_species(session: Session):
    """Species already released anywhere in the session, without their bodies."""
    from brain.net import Brain
    from brain.species import SpeciesGroup

    active = session.run()
    count = max(len(run.world.specs) for run in session.runs)
    specs = []
    groups = []
    for index in range(count):
        donor = active if index < len(active.world.specs) else next(
            run for run in session.runs if index < len(run.world.specs)
        )
        spec = donor.world.specs[index].copy()
        spec.seeded = None
        specs.append(spec)
        group = donor.groups[index] if index < len(donor.groups) else None
        if group is not None and getattr(group, "brain", None) is not None:
            groups.append(SpeciesGroup(
                brain=group.brain.clone(),
                origin=getattr(group, "origin", "seed"),
                merge_kl=getattr(group, "merge_kl", 0.01),
            ))
        else:
            groups.append(SpeciesGroup(brain=Brain(spec=spec)))
    return specs, groups


def _switch_env(session: Session, message: dict) -> None:
    from sim.environment import arena_environment, empty_environment

    if message.get("add") == "arena":
        for index, run in enumerate(session.runs):
            if run.key == "arena":
                session.active = index
                return
        session.runs.append(EnvRun(
            arena_environment(),
            session.seed + 17 + len(session.runs),
            session.mode,
        ))
        session.active = len(session.runs) - 1
        return
    if message.get("add") == "empty":
        specs, groups = _session_species(session)
        session.runs.append(EnvRun(
            empty_environment(_env_name(message.get("name")), _fresh_key(session, "empty")),
            session.seed + 17 + len(session.runs),
            session.mode,
            specs=specs,
            groups=groups,
        ))
        session.active = len(session.runs) - 1
        return
    key = message.get("key")
    for index, run in enumerate(session.runs):
        if run.key == key:
            session.active = index
            return


def _drain(session: Session) -> None:
    world_knobs = {}
    quotas = {}
    caps = {}
    while True:
        try:
            message = session.commands.get_nowait()
        except queue.Empty:
            break
        op = message.get("op")
        if op == "restart":
            _restart(session)
        elif op == "networks":
            _reset_networks(session)
        elif op == "place":
            _place(session, message)
        elif op == "erase":
            _erase(session, message)
        elif op == "kill":
            _kill_tank(session, message)
        elif op == "teach":
            _teach(session, message)
        elif op == "reference":
            _reference(session, message)
        elif op == "env":
            if "enabled" in message:
                _set_enabled(session, message)
            else:
                _switch_env(session, message)
        elif op == "knob":
            _apply_knob(session, message)
        elif op == "release":
            _release(session, message)
        elif op == "retitle":
            _retitle(session, message)
        elif op == "remove":
            _remove_species(session, message)
        elif op == "quota":
            try:
                quotas[int(message.get("index"))] = message
            except (TypeError, ValueError):
                pass
        elif op == "cap":
            try:
                caps[int(message.get("index"))] = message
            except (TypeError, ValueError):
                pass
        elif op == "inspect":
            _watch(session, message)
        elif op == "world":
            if message.get("key") == "matFloor":
                _apply_floor(session, message)
            else:
                world_knobs[message.get("key")] = message
    for message in world_knobs.values():
        _apply_world(session, message)
    for message in quotas.values():
        _apply_roster(session, message, maximum=False)
    for message in caps.values():
        _apply_roster(session, message, maximum=True)


def _remember_roster(session: Session) -> None:
    from .roster import save_roster

    run = session.run()
    save_roster(run.world, run.groups)


def _sim_loop(session: Session) -> None:
    from .train import apply_pending_update

    last = time.perf_counter()
    next_send = last
    next_roster = last + 2.0
    accum = 0.0
    try:
        while not session.stop.is_set():
            now = time.perf_counter()
            elapsed = min(max(now - last, 0.0), 0.05)
            last = now
            try:
                _drain(session)
                if time.perf_counter() >= next_roster:
                    _remember_roster(session)
                    next_roster = time.perf_counter() + 2.0
                if session.paused or session.speed <= 0:
                    accum = 0.0
                else:
                    accum += elapsed * session.speed
                    deadline = time.perf_counter() + _SLICE
                    while accum >= config.DT and time.perf_counter() < deadline:
                        accum -= config.DT
                        for run in session.runs:
                            if run.enabled:
                                _tick_run(session, run)
                    ceiling = config.DT * session.speed * 2
                    if accum > ceiling:
                        accum = ceiling
                for run in session.runs:
                    if not run.enabled:
                        continue
                    if run.train_log is not None:
                        run.train_log.poll(run.world)
                    if run.pending_updates:
                        apply_pending_update(
                            run.world, run.trainers, run.pending_updates,
                            train_log=run.train_log,
                        )
                if time.perf_counter() >= next_send:
                    session.publish()
                    next_send = time.perf_counter() + _SEND_EVERY
            except Exception:
                traceback.print_exc()
                for run in session.runs:
                    if run.train_log is not None:
                        run.train_log.error(traceback.format_exc())
                session.stop.set()
                return
            if not session.paused and session.speed > 0 and accum >= config.DT:
                time.sleep(0)
                continue
            delay = next_send - time.perf_counter()
            step_wait = config.DT / max(session.speed, 1)
            pause = delay if delay > 0 else step_wait
            pause = min(pause, step_wait)
            if pause > 0.001:
                session.stop.wait(min(pause, 0.01))
    finally:
        try:
            _remember_roster(session)
        except Exception:
            traceback.print_exc()
        for run in session.runs:
            if run.train_log is not None:
                run.train_log.close(run.world)


def _page_file(path: str):
    """The arena, the species editor, and the monitor are separate pages."""
    if path in ("/create", "/edit", "/monitor"):
        return _FILES["/"]
    for prefix in ("/edit/", "/monitor/tank/", "/monitor/species/"):
        if path.startswith(prefix) and path[len(prefix):].isdigit():
            return _FILES["/"]
    return None


def _http(connection, request):
    path = request.path.split("?", 1)[0]
    if path == "/ws":
        return None
    item = _FILES.get(path) or _page_file(path)
    if item is None:
        return connection.respond(404, "not found")
    name, mime = item
    try:
        body = (_WEB / name).read_text(encoding="utf-8")
    except OSError:
        return connection.respond(404, "not found")
    response = connection.respond(200, body)
    del response.headers["Content-Type"]
    response.headers["Content-Type"] = mime
    response.headers["Cache-Control"] = "no-store"
    return response


async def _handler(websocket, session: Session) -> None:
    session.clients.add(websocket)
    try:
        with session.lock:
            latest = session.latest
        if latest:
            await websocket.send(latest)
        async for raw in websocket:
            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                continue
            op = message.get("op")
            if op == "pause":
                session.paused = not session.paused
            elif op == "speed":
                try:
                    speed = float(message.get("speed", 0))
                except (TypeError, ValueError):
                    continue
                if speed != speed:
                    continue
                speed = max(0.0, min(40.0, speed))
                session.speed = speed
                if speed > 0:
                    session.paused = False
            elif op == "drive":
                try:
                    fx = max(-1.0, min(1.0, float(message.get("fx", 0))))
                    fy = max(-1.0, min(1.0, float(message.get("fy", 0))))
                except (TypeError, ValueError):
                    continue
                session.drive = (fx, fy)
            elif op in ("restart", "networks", "place", "erase", "kill", "teach", "reference", "env", "knob", "release", "retitle", "remove", "quota", "cap", "inspect"):
                session.commands.put(message)
            elif op == "world":
                session.commands.put(message)
    finally:
        session.clients.discard(websocket)


async def _broadcast(session: Session) -> None:
    last = None
    while not session.stop.is_set():
        with session.lock:
            payload = session.latest
        if payload and payload != last:
            last = payload
            dead = []
            for client in list(session.clients):
                try:
                    await client.send(payload)
                except Exception:
                    dead.append(client)
            for client in dead:
                session.clients.discard(client)
        await asyncio.sleep(_SEND_EVERY)


async def _main(session: Session, port: int) -> None:
    from websockets.asyncio.server import serve

    def process_request(connection, request):
        return _http(connection, request)

    async with serve(
        lambda websocket: _handler(websocket, session),
        HOST,
        port,
        process_request=process_request,
    ):
        url = f"http://{HOST}:{port}"
        print(url, flush=True)
        webbrowser.open(url)
        await asyncio.gather(_broadcast(session), _until_stopped(session))


async def _until_stopped(session: Session) -> None:
    while not session.stop.is_set():
        await asyncio.sleep(0.2)


def _port_busy(exc: BaseException) -> bool:
    if isinstance(exc, OSError) and exc.errno in (48, 98, 10048):
        return True
    cause = exc.__cause__ or exc.__context__
    return isinstance(cause, OSError) and _port_busy(cause)


def _pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)
        if not handle:
            return False
        ctypes.windll.kernel32.CloseHandle(handle)
        return True
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def _stop_pid(pid: int) -> None:
    if pid <= 0 or pid == os.getpid() or not _pid_alive(pid):
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/F"],
            capture_output=True,
            text=True,
            timeout=8,
        )
        return
    os.kill(pid, 15)


def _listeners() -> dict[int, list[int]]:
    try:
        listed = subprocess.run(
            ["netstat", "-ano", "-p", "tcp"],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.TimeoutExpired):
        return {}
    found: dict[int, list[int]] = {}
    for line in listed.stdout.splitlines():
        if "LISTENING" not in line.upper():
            continue
        parts = line.split()
        if len(parts) < 5:
            continue
        _host, _sep, local_port = parts[1].rpartition(":")
        try:
            port = int(local_port)
            pid = int(parts[-1])
        except ValueError:
            continue
        if pid <= 0 or not (PORT <= port < PORT + _PORT_SPAN):
            continue
        bucket = found.setdefault(port, [])
        if pid not in bucket:
            bucket.append(pid)
    return found


def _listening_pids(port: int) -> list[int]:
    return _listeners().get(port, [])


def _is_our_page(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{HOST}:{port}/", timeout=0.6) as response:
            body = response.read(500).decode("utf-8", "replace")
    except (OSError, TimeoutError, ValueError):
        return False
    return "Diep Species" in body


def _read_lock() -> tuple[int, int] | None:
    try:
        text = _LOCK.read_text(encoding="utf-8").split()
    except OSError:
        return None
    if len(text) < 2:
        return None
    try:
        return int(text[0]), int(text[1])
    except ValueError:
        return None


def _write_lock(port: int) -> None:
    _LOCK.write_text(f"{os.getpid()} {port}\n", encoding="utf-8")


def _drop_lock() -> None:
    held = _read_lock()
    if held is None or held[0] != os.getpid():
        return
    try:
        _LOCK.unlink()
    except OSError:
        return


def _reuse(port: int) -> None:
    url = f"http://{HOST}:{port}"
    print(f"{url} уже запущен", flush=True)
    webbrowser.open(url)


def _drop_stale_lock() -> None:
    held = _read_lock()
    if held is None or _pid_alive(held[0]):
        return
    try:
        _LOCK.unlink()
    except OSError:
        return


def _one_server() -> int | None:
    """Keep a single copy on PORT. Return that port when the caller should reuse it."""
    _drop_stale_lock()
    listening = _listeners()
    ours = [port for port in listening if _is_our_page(port)]
    keep = PORT if PORT in ours else None
    for port in ours:
        if port == keep:
            continue
        for pid in _listening_pids(port):
            _stop_pid(pid)
    if keep is not None and _is_our_page(keep):
        return keep
    return None


def serve(mode: str, sector_shift: int, seed: int = 1) -> None:
    already = _one_server()
    if already is not None:
        _reuse(already)
        return
    session = Session(mode, sector_shift, seed)
    thread = threading.Thread(target=_sim_loop, args=(session,), name="sim", daemon=True)
    thread.start()
    try:
        _write_lock(PORT)
        asyncio.run(_main(session, PORT))
    except KeyboardInterrupt:
        return
    except Exception as exc:
        if _port_busy(exc) and _is_our_page(PORT):
            _reuse(PORT)
            return
        if _port_busy(exc):
            raise SystemExit(f"{HOST}:{PORT} занят другим процессом") from exc
        raise
    finally:
        _drop_lock()
        session.stop.set()
