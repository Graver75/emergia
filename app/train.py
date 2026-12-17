from __future__ import annotations

import argparse
import math
from collections import defaultdict

import numpy as np

import config
from brain.net import ActionRecord, Brain, act_batch, decision_story, wiring_story
from brain.ppo import PPOTrainer, RolloutBuffer
from sim.policy_obs import observe_policy, observe_tanks
from sim.sensors import observe, stack_observations
from brain.species import make_species_groups
from sim.world import World


def _spawn(world, species: int, origin: str, *, parent=None, brain=None):
    tank = world.spawn_tank(
        species, origin=origin, use_start=False, parent=parent, brain=brain
    )
    if tank is not None:
        tank.hp, tank.fuel, tank.material = 100.0, 80.0, 0.0
    return tank


def _new_brain(group: SpeciesGroup, parent=None):
    return group.clone_for_child(parent)[0]


def _assign_brains(world, groups) -> None:
    for tank in world.tanks:
        if not tank.alive:
            continue
        tank.hp, tank.fuel, tank.material = 100.0, 80.0, 0.0
        group = groups[tank.species]
        tank.brain = _new_brain(group)
        tank.theta0 = group.snapshot()


def _make_world(seed: int, mode: str, groups):
    world = World(seed=seed, mode=mode, species_brains=[None, None, None])
    _assign_brains(world, groups)
    return world


def open_environment(seed: int, mode: str, environment, specs=None, groups=None):
    """A fresh world for one environment, with its own species groups.

    `specs` and `groups` copy a roster already released in the session.
    Omitted, the world starts from the three arena species.
    """
    if groups is None and specs is None:
        groups = make_species_groups()
    elif groups is None:
        from brain.net import Brain
        from brain.species import SpeciesGroup

        groups = [SpeciesGroup(brain=Brain(spec=spec)) for spec in specs]
    else:
        groups = list(groups)
    width = len(specs) if specs is not None else len(groups)
    world = World(
        seed=seed,
        mode=mode,
        species_brains=[None] * width,
        environment=environment,
        specs=specs,
    )
    while len(groups) < len(world.specs):
        from brain.net import Brain
        from brain.species import SpeciesGroup

        groups.append(SpeciesGroup(brain=Brain(spec=world.specs[len(groups)])))
    _assign_brains(world, groups)
    return world, groups


def _resolved_cut(world, tank) -> int:
    """Train only decisions whose shots have already landed. Keep the open tail."""
    open_ids = set()
    for bullet in getattr(world, "bullets", ()):
        if bullet.alive and bullet.owner_id == tank.ident and bullet.decision is not None:
            open_ids.add(id(bullet.decision))
    cut = len(tank.rollout)
    for index, record in enumerate(tank.rollout):
        if id(record) in open_ids:
            cut = index
            break
    if cut == len(tank.rollout) and cut > 0 and tank.pending_action is tank.rollout[-1]:
        cut -= 1
    return cut


def _prepare_update(world, tank):
    cut = _resolved_cut(world, tank)
    if cut <= 0:
        return None
    done = list(tank.rollout[:cut])
    tank.rollout = tank.rollout[cut:]
    buffer = RolloutBuffer()
    buffer.records = done
    return buffer


def _learn(trainer, tank, *, terminal: bool, train_log=None, world=None):
    if terminal or world is None:
        buffer = _buffer_from_tank(tank)
        next_value = 0.0
    else:
        buffer = _prepare_update(world, tank)
        if buffer is None:
            return None
        # The kept tail starts at the next state. Its stored value is the bootstrap.
        next_value = float(tank.rollout[0].value) if tank.rollout else 0.0
    stats = trainer.update(buffer, terminal=terminal, next_value=next_value)
    tank.ppo_updates += 1
    if train_log is not None and stats and world is not None:
        train_log.ppo(world, tank, stats, terminal=terminal)
    return stats


def _record_deaths(world, processed, groups, trainers, mode, train_log=None):
    for record in world.death_records:
        ident = record["id"]
        if ident in processed:
            continue
        processed.add(ident)
        tank = record["tank"]
        if mode != "train":
            continue

        species = record["species"]
        group = groups[species]
        pending = tank.pending_action
        if isinstance(pending, _Lesson):
            _teach_step(group, pending.observation, pending.action, pending.reward)
            tank._teach_lesson = None
        elif pending is not None:
            pending.done = True
            if pending.time <= 0.0:
                pending.time = float(record.get("time", 0.0))
        trainer = trainers.get(ident)
        others_alive = any(
            other.alive and other.species == species and other.ident != tank.ident
            for other in world.tanks
        )
        if trainer is not None and tank.rollout and not others_alive:
            group.hold_life(tank.brain, trainer, tank.rollout, tank.theta0)
        elif trainer is not None and tank.rollout:
            _learn(trainer, tank, terminal=True, train_log=train_log, world=world)

        accepted = group.consider_death(
            tank.origin,
            tank.episode_return,
            tank.theta0,
            tank.brain if isinstance(tank.brain, Brain) else group.brain,
            tank.ppo_updates,
        )
        world.stats[species][
            "merges_accepted" if accepted else "merges_rejected"
        ] += 1
        if train_log is not None:
            train_log.flush_moment(world, tank)
            train_log.death(world, record, group)
            if accepted:
                train_log.neuron_merged(world, species, group.brain)
        tank.pending_action = None


def _buffer_from_tank(tank):
    buffer = RolloutBuffer()
    buffer.records = tank.rollout
    return buffer


class _Lesson:
    """One interval of a human teacher. Reward is filled by the world, not by PPO."""

    def __init__(self, observation, action):
        self.observation = observation
        self.action = action
        self.reward = 0.0


def _teacher_target(brain, force) -> np.ndarray | None:
    target = []
    for key in brain.spec.outputs:
        if key == "fx":
            target.append(float(force[0]))
        elif key == "fy":
            target.append(float(force[1]))
        elif key == "turn":
            target.append(0.0)
    if not target or brain.policy_mean is None:
        return None
    return np.asarray(target, dtype=np.float32)


def _teach_step(group, observation, action, reward: float) -> None:
    """Nudge the species net toward a rewarded action and away from a punished one."""
    weight = float(np.clip(reward, -1.0, 1.0))
    if abs(weight) < 1e-3:
        return
    brain = group.brain
    target = _teacher_target(brain, action)
    if target is None:
        return
    import torch
    opt = getattr(group, "_teach_opt", None)
    if opt is None:
        opt = torch.optim.Adam(brain.parameters(), lr=1e-3)
        group._teach_opt = opt
    device = next(brain.parameters()).device
    obs = torch.as_tensor(observation, dtype=torch.float32, device=device).unsqueeze(0)
    goal = torch.as_tensor(target, dtype=torch.float32, device=device)
    mean, _, _ = brain(obs)
    pred = torch.tanh(mean).reshape(-1)[: goal.shape[0]]
    loss = weight * (pred - goal).pow(2).mean()
    opt.zero_grad()
    loss.backward()
    torch.nn.utils.clip_grad_norm_(brain.parameters(), 1.0)
    opt.step()
    brain._np_version = int(getattr(brain, "_np_version", 0)) + 1


def _hold_teacher(tank) -> None:
    force = getattr(tank, "_teach_force", None)
    if force is None:
        force = np.zeros(2, dtype=np.float64)
    tank._world_force = np.clip(np.asarray(force, dtype=np.float64), -1.0, 1.0)
    tank._thrust = np.zeros(2, dtype=np.float64)


def _teacher_decide(world, group, tank) -> None:
    previous = getattr(tank, "_teach_lesson", None)
    if previous is not None:
        _teach_step(group, previous.observation, previous.action, previous.reward)
    observation = observe_policy(world, tank)
    force = np.clip(np.asarray(getattr(tank, "_teach_force", np.zeros(2)), dtype=np.float32), -1.0, 1.0)
    lesson = _Lesson(observation.copy(), force.copy())
    tank._teach_lesson = lesson
    tank.pending_action = lesson
    group.remember_observation(observation)
    action = np.zeros(5, dtype=np.float64)
    action[0] = float(force[0])
    action[1] = float(force[1])
    world.execute_action(tank, action)


def _mark_teachers(world, teacher_id, drive) -> bool:
    force = np.clip(np.asarray(drive if drive is not None else (0.0, 0.0), dtype=np.float64), -1.0, 1.0)
    alive = False
    for tank in world.tanks:
        teaching = teacher_id is not None and tank.alive and int(tank.ident) == int(teacher_id)
        tank._teaching = teaching
        if teaching:
            alive = True
            tank._teach_force = force
    return alive


def _remember_action(tank, group, observation, result, time: float):
    action, log_prob, value, pre_tanh, binary = result
    record = ActionRecord(
        observation=observation.copy(),
        pre_tanh=pre_tanh,
        binary=binary,
        log_prob=log_prob,
        value=value,
        time=float(time),
    )
    tank.rollout.append(record)
    tank.pending_action = record
    tank.last_obs = observation.copy()
    tank.decisions += 1
    group.remember_observation(observation)
    return action


def _policy_tick(world, groups, trainers, sector_shift, mode, rng, updates=None, train_log=None,
                 teacher_id=None, teacher_drive=(0.0, 0.0)):
    teacher_alive = _mark_teachers(world, teacher_id, teacher_drive)
    if world.ticks % config.DECISION_TICKS == 0:
        tanks = list(world.alive_tanks())
        if mode == "random":
            for tank in tanks:
                observe_policy(world, tank)
                action = np.asarray(rng.uniform(-1.0, 1.0, 6), dtype=np.float32)
                action[3:] = rng.integers(0, 2, 3)
                world.execute_action(tank, action)
        else:
            ready = [
                tank for tank in tanks
                if not getattr(tank, "_teaching", False)
                and tank.brain is not None and tank.ident in trainers
            ]
            for tank in tanks:
                if getattr(tank, "_teaching", False):
                    _teacher_decide(world, groups[tank.species], tank)
            observations = observe_tanks(world, ready)
            results = act_batch(
                [tank.brain for tank in ready],
                observations,
                [trainers[tank.ident].rng for tank in ready],
            )
            for tank, observation, result in zip(ready, observations, results):
                action = _remember_action(
                    tank, groups[tank.species], observation, result, world.time
                )
                world.execute_action(tank, action)
                if train_log is not None:
                    train_log.neuron_step(world, tank, observation, action, float(result[2]))
    else:
        for tank in world.alive_tanks():
            if getattr(tank, "_teaching", False):
                _hold_teacher(tank)

    world.step()
    world.teacher_alive = teacher_alive

    if mode == "train":
        rewards_by_id: dict[int, float] = {}
        for event in world.events:
            if event.get("type") != "reward":
                continue
            event_tank = event.get("tank")
            if event_tank is None:
                continue
            ident = event_tank.ident
            amount = float(event.get("amount", 0.0))
            if train_log is not None:
                reason = event.get("reason", "награда")
                train_log.note_reward(event_tank.species, reason, amount)
                train_log.note_moment_reward(event_tank, reason, amount)
            decision = event.get("decision")
            if event.get("shot") or decision is not None:
                if decision is not None:
                    decision.reward += amount
                continue
            rewards_by_id[ident] = rewards_by_id.get(ident, 0.0) + amount
        world.events = [event for event in world.events if event.get("type") != "reward"]
        tanks_by_id = {tank.ident: tank for tank in world.tanks}
        for ident, reward in rewards_by_id.items():
            tank = tanks_by_id.get(ident)
            if tank is not None and tank.pending_action is not None:
                tank.pending_action.reward += reward

        for tank in list(world.alive_tanks()):
            if getattr(tank, "_teaching", False):
                continue
            if tank.pending_action is None or len(tank.rollout) < config.PPO_ROLLOUT:
                continue
            if updates is not None:
                if tank.ident not in updates:
                    updates.append(tank.ident)
                continue
            _learn(
                trainers[tank.ident], tank,
                terminal=False, train_log=train_log, world=world,
            )


def apply_pending_update(world, trainers, updates, train_log=None) -> bool:
    """Train one queued tank. Shots still in the air stay in the rollout."""
    if not updates:
        return False
    ident = updates[0]
    tank = next((item for item in world.tanks if item.ident == ident), None)
    trainer = trainers.get(ident)
    if tank is None or trainer is None or not tank.rollout:
        updates.pop(0)
        return False
    stats = _learn(trainer, tank, terminal=False, train_log=train_log, world=world)
    if stats is None:
        return False
    updates.pop(0)
    return True


def _run_headless(mode: str, sector_shift: int, seed: int = 1):
    groups = make_species_groups()
    world = _make_world(seed, mode, groups)
    trainers = {
        tank.ident: PPOTrainer(
            tank.brain, rng=np.random.default_rng(seed + tank.ident)
        )
        for tank in world.tanks
    }
    processed_deaths: set[int] = set()
    rng = np.random.default_rng(seed)
    train_log = None
    if mode == "train":
        from .train_log import TrainLog

        train_log = TrainLog(mode, seed, groups)
    totals = [
        {"lives": 0, "fuel": 0, "ore": 0, "material": 0}
        for _ in range(len(groups))
    ]
    world.death_records.clear()

    try:
        _run_until(world, groups, trainers, processed_deaths, rng, mode, sector_shift, seed, totals, train_log)
    finally:
        if train_log is not None:
            train_log.close(world)


def _run_until(world, groups, trainers, processed_deaths, rng, mode, sector_shift, seed, totals, train_log):
    deaths = 0
    while deaths < 1000:
        if mode == "train":
            for tank in world.alive_tanks():
                if tank.ident not in trainers:
                    held = groups[tank.species].take_life()
                    if held is not None:
                        tank.brain = held["brain"]
                        tank.rollout = held["rollout"]
                        tank.theta0 = held["theta0"]
                        tank.pending_action = tank.rollout[-1] if tank.rollout else None
                        trainers[tank.ident] = held["trainer"]
                    else:
                        if tank.brain is None:
                            tank.brain = _new_brain(groups[tank.species])
                            tank.theta0 = groups[tank.species].snapshot()
                        trainers[tank.ident] = PPOTrainer(
                            tank.brain,
                            rng=np.random.default_rng(seed + tank.ident),
                        )

        _policy_tick(world, groups, trainers, sector_shift, mode, rng, train_log=train_log)

        if mode == "train":
            _record_deaths(world, processed_deaths, groups, trainers, mode, train_log=train_log)
            if train_log is not None:
                train_log.poll(world)

        while world.death_records and deaths < 1000:
            record = world.death_records.pop(0)
            deaths += 1
            if mode == "random":
                tank = record["tank"]
                values = totals[record["species"]]
                values["lives"] += 1
                values["fuel"] += tank.total_fuel_collected > 0
                values["ore"] += tank.ore_hits > 0
                values["material"] += tank.total_material_collected > 0
            if deaths % 100 == 0:
                print(f"{mode}: {deaths}/1000 смертей")

    if mode == "random":
        for species, values in enumerate(totals):
            lives = values["lives"]
            denominator = max(1, lives)
            print(
                f"{config.SPECIES_NAMES[species]}: "
                f"топливо {values['fuel'] / denominator:.1%}, "
                f"попадание по руде {values['ore'] / denominator:.1%}, "
                f"подбор материала {values['material'] / denominator:.1%} "
                f"({lives} жизней)"
            )


def _check_species_net() -> None:
    from brain.spec import make_spec
    from brain.net import act_batch, trace_brain

    spec = make_spec(
        name="узкий",
        color=(232, 188, 62),
        inputs=("body",),
        hidden=(4,),
        activations=("relu",),
        outputs=("fire",),
        population=3,
        seeded=3,
    )
    brain = Brain(spec=spec)
    observation = np.zeros(config.OBSERVATION_SIZE, dtype=np.float32)
    observation[54] = 1.0
    action, _log_prob, _value, pre, binary = brain.act(observation, deterministic=True)
    assert action.shape == (6,)
    assert action[0] == 0.0 and action[1] == 0.0 and action[2] == 0.0 and action[4] == 0.0 and action[5] == 0.0
    assert action[3] in (0.0, 1.0)
    batched = act_batch([brain], [observation], [None], deterministic=True)[0]
    assert np.allclose(batched[0], action)
    import torch
    prepared = torch.as_tensor(observation[list(brain.input_index)], dtype=torch.float32)
    with torch.no_grad():
        fired = torch.relu(brain.hidden[0](prepared))
    numpy_trace = trace_brain(brain, observation)
    assert numpy_trace["layers"][0]["label"] == "ReLU"
    assert numpy_trace["layers"][0]["activation"] == "relu"
    assert numpy_trace["inputs"] and all(item["group"] == "body" for item in numpy_trace["inputs"])
    assert numpy_trace["inputs"][0]["value"] == 1.0
    assert numpy_trace["commands"][0]["key"] == "fire"
    assert numpy_trace["commands"][0]["kind"] == "binary"
    numpy_outs = [unit["out"] for unit in numpy_trace["layers"][0]["units"]]
    assert np.allclose(numpy_outs, fired.numpy(), atol=1e-4)
    hidden = numpy_trace["layers"][0]["units"][0]
    products = [abs(part["product"]) for part in hidden["top"]]
    assert products == sorted(products, reverse=True)
    box = World(seed=21, mode="random", species_brains=[None, None, None])
    before = len(box.specs)
    index = box.add_species(spec)
    assert index == before
    assert sum(tank.alive and tank.species == index for tank in box.tanks) == 3
    box.sheet.set_knob("rewards", "split", on=False)
    assert box.pay("split") == 0.0
    box.sheet.set_knob("rewards", "split", on=True)
    assert box.pay("split") == config.REWARD_SPLIT
    stopped = World(seed=22, mode="random", species_brains=[None, None, None])
    stopped.sheet.set_knob("factors", "hunger", on=False)
    body = stopped.alive_tanks(0)[0]
    before_hp = body.hp
    for _ in range(int(round(config.HUNGER_INTERVAL / config.DT)) + 2):
        stopped._hunger(body)
    assert body.hp == before_hp


def _selfcheck():
    _check_species_net()
    world = World(seed=11, mode="random", species_brains=[None, None, None])
    tank = world.alive_tanks(0)[0]
    frame = observe(world, tank)
    stacked = stack_observations(frame, frame)
    assert frame.shape == (162,)
    assert stacked.shape == (324,)

    # Isolate the speed test from ore/tank collisions and run long enough to
    # reach the drag-limited terminal velocity.
    tank.pos[:] = (800.0, 800.0)
    world.ores.clear()
    world.loot.clear()
    world.bullets.clear()
    for other in world.tanks:
        if other is not tank:
            other.alive = False
    world.sheet.set_knob("factors", "bulletEvery", on=False)
    tank.vel[:] = 0.0
    tank.angle = 0.0
    tank._world_force = np.array((1.0, 0.0))
    tank._thrust = np.zeros(2)
    tank._turn = 0.0
    for _ in range(5 * config.FPS):
        world.step()
    assert 140.0 <= float(np.linalg.norm(tank.vel)) <= 160.0

    hungry = World(seed=13, mode="random", species_brains=[None, None, None])
    body = hungry.alive_tanks(0)[0]
    for other in hungry.tanks:
        if other is not body:
            other.alive = False
    hungry.sheet.set_knob("factors", "bulletEvery", on=False)
    hungry.bullets.clear()
    before_hp = body.hp
    before_return = body.episode_return
    for _ in range(int(round(config.HUNGER_INTERVAL / config.DT))):
        hungry.step()
    assert math.isclose(body.hp, before_hp - config.HUNGER_HP, abs_tol=1e-9)
    assert math.isclose(
        body.episode_return - before_return,
        -config.PENALTY_DAMAGE_TAKEN * config.HUNGER_HP,
        abs_tol=1e-9,
    )

    assert world._fire(tank)
    bullet = world.bullets[-1]

    shooter = tank
    from brain.spec import default_spec
    enemy_index = world.add_species(default_spec(1, name="чужой", color=(0, 178, 225), population=1))
    friendly = _spawn(world, shooter.species, "selfcheck")
    enemy = world.alive_tanks(enemy_index)[0]
    assert friendly is not None and enemy is not None

    shooter.alive = True
    friendly.hp = enemy.hp = 100.0
    bullet.owner_id = shooter.ident
    bullet.owner_species = shooter.species
    bullet.origin = friendly.pos.copy()
    bullet.flight = np.zeros(2)
    bullet.pos = friendly.pos.copy()
    bullet.vel = np.array((0.0, 0.0))
    bullet.age = 0.0
    bullet.alive = True
    shooter_reward = shooter.episode_return
    friendly_reward = friendly.episode_return
    lost = config.TANK_CAPACITY_HP * config.BULLET_HP_FRACTION
    world._step_bullets()
    assert math.isclose(
        shooter.episode_return - shooter_reward,
        -config.PENALTY_FRIENDLY_DAMAGE * lost,
        abs_tol=1e-9,
    )
    assert math.isclose(friendly.episode_return - friendly_reward, -world._hp_price(100.0) * lost, abs_tol=1e-9)
    assert math.isclose(friendly.hp, 100.0 - lost, abs_tol=1e-9)

    bullet = world.bullets[-1]
    bullet.alive = True
    bullet.owner_id = shooter.ident
    bullet.owner_species = shooter.species
    bullet.origin = enemy.pos.copy()
    bullet.flight = np.zeros(2)
    bullet.pos = enemy.pos.copy()
    bullet.vel = np.array((0.0, 0.0))
    enemy_reward = enemy.episode_return
    shooter_reward = shooter.episode_return
    world._step_bullets()
    assert math.isclose(shooter.episode_return - shooter_reward, 1.0, abs_tol=1e-9)
    assert math.isclose(enemy.episode_return - enemy_reward, -world._hp_price(100.0) * lost, abs_tol=1e-9)

    drop_world = World(seed=12, mode="random", species_brains=[None, None, None])
    doomed = drop_world.alive_tanks(0)[0]
    doomed.material = 5.0
    doomed.hp = 20.0
    drop_world.kill(doomed, "hp")
    material_drops = [
        item for item in drop_world.loot
        if item.kind == "material" and item.source_species == doomed.species
    ]
    assert len(material_drops) == 0
    assert not any(item.kind == "fuel" for item in drop_world.loot)
    drop_world.sheet.set_knob("factors", "deathDrop", on=True, value=4)
    bare = drop_world.alive_tanks(0)[0]
    before_drops = sum(item.kind == "material" for item in drop_world.loot)
    drop_world.kill(bare, "hp")
    empty_drops = sum(item.kind == "material" for item in drop_world.loot) - before_drops
    assert empty_drops == 4

    from sim.world import Bullet, Loot, Ore
    vein = World(seed=4, mode="random", species_brains=[None, None, None])
    for tank in vein.tanks:
        tank.alive = False
    vein.ores.clear()
    vein.loot.clear()
    vein.ores.append(Ore(1, np.array((500.0, 500.0)), chunks=np.array([[500.0, 500.0]])))
    vein.bullets.append(Bullet(
        9, -1, 0, np.array((490.0, 500.0)), np.array((400.0, 0.0)),
        origin=np.array((490.0, 500.0)), max_range=320.0, flight=np.zeros(2),
    ))
    vein._step_bullets()
    ore_drops = [item for item in vein.loot if item.kind == "material"]
    assert config.ORE_HIT_DROP[0] <= len(ore_drops) <= config.ORE_HIT_DROP[1]

    eye = World(
        seed=5, mode="random",
        specs=[default_spec(1, name="tanh", population=1)],
        species_brains=[None],
    )
    body = eye.alive_tanks(0)[0]
    for other in eye.tanks:
        if other is not body:
            other.alive = False
    eye.loot.clear()
    eye.ores.clear()
    body.pos[:] = (800.0, 800.0)
    body.angle = 0.0
    body.episode_return = 0.0
    body._near_mat = None
    body._near_mat_id = None
    eye.loot.append(Loot(70, "material", np.array((840.0, 800.0)), 1.0))
    body.vel[:] = (config.MAX_SPEED, 0.0)
    eye._steer_material()
    assert body.episode_return > 0.0
    body.episode_return = 0.0
    body.vel[:] = (-config.MAX_SPEED, 0.0)
    eye._steer_material()
    assert body.episode_return < 0.0
    body.episode_return = 0.0
    eye.loot.clear()
    eye.loot.append(Loot(71, "material", np.array((1000.0, 800.0)), 1.0))
    body.vel[:] = (config.MAX_SPEED, 0.0)
    eye._steer_material()
    assert body.episode_return < 0.0
    blind = body.episode_return
    body.episode_return = 0.0
    body.vel[:] = (config.CRUISE_FREE_SPEED * 0.5, 0.0)
    eye._steer_material()
    assert body.episode_return == 0.0
    assert blind < 0.0
    body.hp = 100.0
    body.episode_return = 0.0
    body.vel[:] = (config.MAX_SPEED, 0.0)
    eye._steer_material()
    full_loss = 100.0 - body.hp
    full_score = body.episode_return
    assert abs(full_loss - (config.PENALTY_CRUISE / config.HP_PRICE_AT_FULL) * config.DT) < 1e-6
    assert abs(full_score + config.PENALTY_CRUISE * config.DT) < 1e-6
    body.hp = 50.0
    body.episode_return = 0.0
    eye._steer_material()
    assert abs((50.0 - body.hp) - full_loss) < 1e-6
    assert abs(body.episode_return - 2.0 * full_score) < 1e-6
    held = 80.0
    body.hp = held
    body.angle = 0.0
    body.pos[:] = (800.0, 800.0)
    eye.loot.clear()
    eye.loot.append(Loot(73, "material", np.array((840.0, 800.0)), 1.0))
    body.vel[:] = (config.MAX_SPEED, 0.0)
    eye._steer_material()
    assert body.hp == held

    def heal_return(hp: float) -> float:
        body.hp = hp
        body.material = 0.0
        body.episode_return = 0.0
        body.pos[:] = (800.0, 800.0)
        eye.loot.clear()
        eye.loot.append(Loot(90, "material", body.pos.copy(), 1.0))
        eye._step_loot()
        return body.episode_return

    assert heal_return(50.0) > heal_return(90.0)

    def fly_into(hp: float) -> float:
        body.hp = hp
        body.episode_return = 0.0
        body.pos[:] = (800.0, 800.0)
        eye.bullets.clear()
        shot = eye._spawn_ambient_bullet(400.0)
        shot.pos[:] = (785.0, 800.0)
        shot.vel[:] = (400.0, 0.0)
        shot.origin = shot.pos.copy()
        shot.flight = np.zeros(2)
        shot.max_range = config.ARENA_SIZE
        eye._step_bullets()
        return body.episode_return

    assert abs(fly_into(100.0) + eye._hp_price(100.0) * 20.0) < 1e-6
    assert abs(body.hp - 80.0) < 1e-6
    assert abs(fly_into(50.0) + eye._hp_price(50.0) * 20.0) < 1e-6
    assert abs(body.hp - 30.0) < 1e-6
    stray = World(
        seed=9, mode="random",
        specs=[default_spec(1, name="tanh", population=1)],
        species_brains=[None],
    )
    stray.bullets.clear()
    stray._ambient_bullet_at = 0.0
    stray.time = 3.0
    stray._step_ambient_bullets()
    born = [item for item in stray.bullets if item.alive]
    assert len(born) == 1
    assert abs(float(np.linalg.norm(born[0].vel)) - config.AMBIENT_BULLET_SPEED) < 1e-6
    stray.sheet.set_knob("factors", "bulletSpeed", value=80)
    stray._match_ambient_speed()
    assert abs(float(np.linalg.norm(born[0].vel)) - 80.0) < 1e-3
    shot = born[0]
    shot.pos[:] = (config.ARENA_SIZE - 5.0, 800.0)
    shot.vel[:] = (config.AMBIENT_BULLET_SPEED, 0.0)
    shot.origin = shot.pos.copy()
    shot.flight = np.zeros(2)
    for _ in range(8):
        stray._step_bullets()
    assert shot.alive and float(shot.pos[0]) > config.ARENA_SIZE
    for _ in range(24):
        stray._step_bullets()
    assert not shot.alive
    assert float(shot.pos[0]) > config.ARENA_SIZE

    from brain.spec import make_spec
    from sim.environment import empty_environment
    dome_spec = make_spec(
        name="купол",
        color=(0, 178, 225),
        inputs=("dome",),
        hidden=(4,),
        activations=("tanh",),
        outputs=("fx", "fy"),
        population=1,
        seeded=1,
        wires=(3,),
    )
    dome = World(
        seed=6, mode="random",
        environment=empty_environment("купол", "dome-steer"),
        specs=[dome_spec], species_brains=[None],
    )
    nose = dome.alive_tanks(0)[0]
    dome.loot.clear()
    dome.ores.clear()
    nose.pos[:] = (800.0, 800.0)
    nose.angle = 0.0
    nose.episode_return = 0.0
    dome.loot.append(Loot(80, "material", np.array((1000.0, 800.0)), 1.0))
    nose.vel[:] = (config.MAX_SPEED, 0.0)
    dome._steer_material()
    assert nose.episode_return > 0.0
    nose.episode_return = 0.0
    nose.vel[:] = (-config.MAX_SPEED, 0.0)
    dome._steer_material()
    assert nose.episode_return < 0.0
    nose.episode_return = 0.0
    dome.loot.clear()
    dome.loot.append(Loot(81, "material", np.array((800.0, 840.0)), 1.0))
    nose.vel[:] = (config.MAX_SPEED, 0.0)
    dome._steer_material()
    assert nose.episode_return < 0.0
    nose.episode_return = 0.0
    nose._dome_bearing = None
    nose.angle = 0.0
    dome.loot.clear()
    dome.loot.append(Loot(82, "material", np.array((1000.0, 800.0)), 1.0))
    dome._dome_axis()
    assert nose.episode_return == 0.0
    skew = math.radians(config.SENSOR_DOME_HALF * 0.5)
    dome.loot[0].pos[:] = (800.0 + 100.0 * math.cos(skew), 800.0 + 100.0 * math.sin(skew))
    dome._dome_axis()
    parked = nose.episode_return
    assert parked < 0.0
    assert abs(parked + config.PENALTY_DOME_OFF * config.DT) < 1e-6
    dome._dome_axis()
    assert nose.episode_return == parked
    nose.angle = skew * 0.5
    dome._dome_axis()
    assert nose.episode_return > parked
    body.episode_return = 0.0
    eye._dome_axis()
    assert body.episode_return == 0.0
    body._near_ore = None
    body._near_ore_id = None
    body.pos[:] = (800.0, 800.0)
    eye.ores.append(Ore(72, np.array((840.0, 800.0)), chunks=np.array([[840.0, 800.0]])))
    eye._approach_rewards()
    body.pos[:] = (820.0, 800.0)
    eye._approach_rewards()
    assert body.episode_return == 0.0

    brain = Brain()
    observation = np.zeros(config.OBSERVATION_SIZE, dtype=np.float32)
    result = brain.act(observation, deterministic=True)
    assert config.OBSERVATION_SIZE == 87
    assert len(result) == 5

    loop = World(
        seed=14, mode="random",
        specs=[default_spec(1, name="tanh", population=1)],
        species_brains=[None],
    )
    mover = loop.alive_tanks(0)[0]
    for other in loop.tanks:
        if other is not mover:
            other.alive = False
    loop.ores.clear()
    loop.loot.clear()
    loop.bullets.clear()
    mover.pos[:] = (config.ARENA_SIZE - 5.0, 800.0)
    mover.vel[:] = (config.MAX_SPEED, 0.0)
    mover._world_force = np.zeros(2)
    mover._thrust = np.zeros(2)
    mover._turn = 0.0
    for _ in range(8):
        loop.step()
    assert 0.0 <= float(mover.pos[0]) < config.ARENA_SIZE
    assert float(mover.pos[0]) < 40.0

    from sim.policy_obs import observe_policy, observe_tanks
    from sim.world import Loot, Ore, _span
    loop.ores.clear()
    mover.pos[:] = (800.0, 800.0)
    mover.angle = 0.0
    loop.ores.append(Ore(1, np.array((830.0, 800.0))))
    loop._sense_tables = None
    seen = observe_policy(loop, mover)
    assert seen.shape == (config.OBSERVATION_SIZE,)
    assert 0.4 < seen[0] < 0.8
    assert seen[4] == 0.0
    assert seen[5] < 0.4
    assert seen[60] == 0.0
    assert seen[66] == 0.0
    assert seen[68] == 0.0
    loop.loot.append(Loot(90, "material", np.array((832.0, 800.0)), 1.0))
    loop._sense_tables = None
    material = observe_policy(loop, mover)
    assert material[63] == 1.0
    assert abs(float(material[66]) - 32.0 / 64.0) < 0.02
    assert abs(float(material[68]) - 1.0) < 0.05
    from brain.spec import make_spec
    gaze = make_spec(
        name="глаз",
        color=(241, 78, 84),
        inputs=("dome", "ring"),
        hidden=(2,),
        activations=("tanh",),
        outputs=("fx", "fy"),
        population=1,
        wires=(1, 2, 4, 5, 6, 61, 62, 65, 66, 67, 68),
    )
    rival = make_spec(
        name="чужой",
        color=(0, 178, 225),
        inputs=("dome",),
        hidden=(2,),
        activations=("tanh",),
        outputs=("fx", "fy"),
        population=1,
        wires=(3, 5, 6),
    )
    pair = World(seed=31, mode="random", specs=[gaze, rival], species_brains=[None, None])
    pair.ores.clear()
    pair.loot.clear()
    pair.bullets.clear()
    host = pair.alive_tanks(0)[0]
    guest = pair.alive_tanks(1)[0]
    host.pos[:] = (800.0, 800.0)
    host.angle = 0.0
    guest.pos[:] = (840.0, 800.0)
    guest.angle = 0.0
    pair._sense_tables = None
    foe = observe_policy(pair, host, commit=False)
    assert foe[1] == 0.0 and foe[2] == 1.0 and foe[4] == 1.0
    assert abs(float(foe[5]) - 40.0 / config.SENSOR_DOME_RADIUS) < 0.02
    assert abs(float(foe[6])) < 0.05
    assert foe[61] == 0.0 and foe[62] == 1.0 and foe[65] == 1.0
    assert abs(float(foe[66]) - 40.0 / config.SENSOR_RING_RADIUS) < 0.02
    assert abs(float(foe[67])) < 0.05
    assert abs(float(foe[68]) - 1.0) < 0.05
    guest.species = 0
    pair._sense_tables = None
    friend = observe_policy(pair, host, commit=False)
    assert friend[1] == 1.0 and friend[2] == 0.0 and friend[4] == 1.0
    assert friend[61] == 1.0 and friend[62] == 0.0 and friend[65] == 1.0
    guest.alive = False
    pair._sense_tables = None
    solo = observe_policy(pair, host, commit=False)
    assert solo[1] == 0.0 and solo[2] == 0.0 and solo[4] == 0.0
    assert solo[61] == 0.0 and solo[62] == 0.0 and solo[65] == 0.0
    loop.loot.clear()
    loop.ores.clear()
    loop.ores.append(Ore(
        2, np.array((830.0, 800.0)),
        chunks=np.array([[830.0, 800.0], [830.0, 818.0]]),
    ))
    loop._sense_tables = None
    broad = observe_policy(loop, mover)
    assert broad[0] > seen[0]
    batch = observe_tanks(loop, [mover])[0]
    assert np.allclose(batch[:21], broad[:21])

    from collections import Counter
    fields = World(seed=3, mode="random", species_brains=[None, None, None])
    alive = [ore for ore in fields.ores if ore.alive and len(ore.chunks)]
    counts = Counter(int(ore.hue) for ore in alive)
    assert set(counts) == {0}
    assert max(counts.values()) >= 2
    for hue, group in counts.items():
        if group < 2:
            continue
        members = [ore for ore in alive if int(ore.hue) == hue]
        near = min(
            _span(left.pos, right.pos)
            for index, left in enumerate(members)
            for right in members[index + 1:]
        )
        assert near < 520.0
    loop.ores = [
        Ore(10, np.array((100.0, 100.0)), chunks=np.array([[100.0, 100.0]]), hue=1),
        Ore(11, np.array((119.0, 100.0)), chunks=np.array([[119.0, 100.0]]), hue=2),
    ]
    loop._merge_touching()
    merged = [ore for ore in loop.ores if ore.alive]
    assert len(merged) == 1 and len(merged[0].chunks) == 2 and int(merged[0].hue) == 1
    loop._sense_tables = None
    mover.pos[:] = (100.0, 100.0)
    mover.angle = 0.0
    one = observe_policy(loop, mover)
    loop.ores.append(Ore(12, np.array((100.0, 160.0)), chunks=np.array([[100.0, 160.0]]), hue=3))
    loop._merge_touching()
    assert sum(ore.alive for ore in loop.ores) == 2

    mover.pos[:] = (800.0, 800.0)
    mover.hp = config.TANK_CAPACITY_HP
    mover.material = 0.0
    loop.loot = [
        Loot(20, "material", np.array((818.0, 800.0)), 1.0),
        Loot(21, "material", np.array((1000.0, 800.0)), 1.0),
    ]
    for _ in range(90):
        loop._step_loot()
    assert not loop.loot[0].alive and mover.material >= 1.0 - 1e-6
    assert loop.loot[1].alive and abs(float(loop.loot[1].pos[0]) - 1000.0) < 1.0

    from sim.environment import empty_environment, material_environment

    box = World(seed=21, mode="random", environment=material_environment())
    assert sum(tank.alive for tank in box.tanks) == 12
    assert len(box.specs) == 3
    assert [spec.hidden for spec in box.specs] == [(2,), (4,), (8,)]
    assert all(
        spec.activations == ("tanh",)
        and spec.wires == (3, 5, 6)
        and spec.outputs == ("fx", "fy", "turn")
        for spec in box.specs
    )
    assert not box.sheet.rewards["approachMaterial"].on
    assert box.pay("aim") == config.REWARD_AIM
    assert box.pay("aimAway") == config.PENALTY_AIM_AWAY
    assert box.pay("cruise") == config.PENALTY_CRUISE
    assert not any(ore.alive and len(ore.chunks) for ore in box.ores)
    assert sum(
        item.alive and item.kind == "material" and not item.pinned for item in box.loot
    ) == 6
    box.place_material((400.0, 400.0))
    assert any(item.pinned and item.alive for item in box.loot)
    box.paint_ore((500.0, 500.0))
    box.paint_ore((510.0, 500.0))
    veins = [ore for ore in box.ores if ore.alive and len(ore.chunks)]
    assert len(veins) == 1 and len(veins[0].chunks) == 2
    before = len(veins[0].chunks)
    box.erase_at((500.0, 500.0))
    assert len(veins[0].chunks) == before - 1
    for _ in range(30):
        box.step()
    assert len(veins[0].chunks) == before - 1
    seated = box.alive_tanks(0)[0]
    box.erase_at(seated.pos)
    assert box.quota[0] == 3
    placed = box.place_tank(0, (200.0, 200.0))
    assert placed is not None and int(placed.species) == 0 and box.quota[0] == 4
    box.set_population(0, 1)
    assert box.quota[0] == 1
    assert sum(tank.alive and tank.species == 0 for tank in box.tanks) == 4
    box.set_maximum(0, 2)
    assert box.caps[0] == 2 and box.quota[0] == 1
    assert sum(tank.alive and tank.species == 0 for tank in box.tanks) == 2
    box.set_population(0, 2)
    assert sum(tank.alive and tank.species == 0 for tank in box.tanks) == 2
    box.set_maximum(0, 10)
    assert box.caps[0] == 10 and box.quota[0] == 2
    watcher = box.alive_tanks(0)[0]
    watcher.pos[:] = (800.0, 800.0)
    watcher.angle = 0.0
    box.loot.clear()
    box._material_seen.clear()
    box.stats[0]["sensor_seen"] = 0
    box.loot.append(Loot(90, "material", np.array((830.0, 800.0)), 1.0, lifetime=math.inf))
    box._note_sensed_material()
    assert box.stats[0]["sensor_seen"] == 1
    box.sheet.set_knob("factors", "sense", value=2)
    assert abs(box.sensor_reach("ring") - config.SENSOR_RING_RADIUS * 2) < 1e-6
    assert abs(box.sensor_reach("dome") - config.SENSOR_DOME_RADIUS * 2) < 1e-6
    seen = observe_policy(box, watcher, commit=False)
    assert abs(float(seen[5]) - 30.0 / (config.SENSOR_DOME_RADIUS * 2)) < 0.02
    box.sheet.set_knob("factors", "sense", value=1)

    blank = World(seed=23, mode="random", environment=empty_environment("пустая", "empty"))
    assert blank.env_name == "пустая" and not blank.auto_ore and blank.material_floor == 0
    assert not any(tank.alive for tank in blank.tanks)
    assert not any(ore.alive and len(ore.chunks) for ore in blank.ores)
    assert not any(item.alive and item.kind == "material" for item in blank.loot)
    blank._ore_new_at = 0.0
    blank._ore_grow_at = 0.0
    blank.time = 100.0
    blank.step()
    assert not any(ore.alive and len(ore.chunks) for ore in blank.ores)
    assert not any(
        item.alive and item.kind == "material" and not item.pinned for item in blank.loot
    )
    assert blank.place_tank(0, (300.0, 300.0)) is not None
    blank.paint_ore((120.0, 120.0))
    assert any(ore.alive and len(ore.chunks) for ore in blank.ores)
    import torch
    from brain.species import SpeciesGroup
    pupil = SpeciesGroup(brain=Brain(spec=default_spec(1)))
    lesson_obs = np.zeros(config.OBSERVATION_SIZE, dtype=np.float32)
    lesson_obs[57] = 1.0
    lesson_obs[61] = 1.0
    shown = torch.tanh(pupil.brain(torch.as_tensor(lesson_obs).unsqueeze(0))[0]).detach().reshape(-1)
    before = float(shown[0])
    for _ in range(25):
        _teach_step(pupil, lesson_obs, np.array([1.0, 0.0], dtype=np.float32), 1.0)
    after = float(torch.tanh(pupil.brain(torch.as_tensor(lesson_obs).unsqueeze(0))[0]).detach().reshape(-1)[0])
    assert after > before
    _teach_step(pupil, lesson_obs, np.array([1.0, 0.0], dtype=np.float32), 0.0)
    parked = float(torch.tanh(pupil.brain(torch.as_tensor(lesson_obs).unsqueeze(0))[0]).detach().reshape(-1)[0])
    assert abs(parked - after) < 1e-6
    for _ in range(25):
        _teach_step(pupil, lesson_obs, np.array([1.0, 0.0], dtype=np.float32), -1.0)
    away = float(torch.tanh(pupil.brain(torch.as_tensor(lesson_obs).unsqueeze(0))[0]).detach().reshape(-1)[0])
    assert away < after

    taught = box.alive_tanks(0)[0]
    taught.pending_action = _Lesson(
        np.zeros(config.OBSERVATION_SIZE, dtype=np.float32),
        np.zeros(2, dtype=np.float32),
    )
    taught.rollout = []
    box.death_records.clear()
    box.kill(taught, "hp")
    _record_deaths(box, set(), {0: pupil}, {}, "train")

    from app.reference import load_weights, save_weights
    from pathlib import Path
    weight_path = Path(__file__).resolve().parent.parent / "catalog" / "material-hunter" / "weights.pt"
    kept = weight_path.read_bytes() if weight_path.is_file() else None
    probe = Brain(spec=default_spec(1, name="добытчик"))
    save_weights("material-hunter", probe)
    clone = Brain(spec=default_spec(1, name="добытчик"))
    load_weights("material-hunter", clone)
    for left, right in zip(probe.state_dict().values(), clone.state_dict().values()):
        assert torch.equal(left, right)
    if kept is None:
        weight_path.unlink()
    else:
        weight_path.write_bytes(kept)

    _check_decision_story()
    _check_bolt()
    _check_roster()
    print("selfcheck: OK")


def _check_bolt() -> None:
    """Two nearest bodies inside 48, a third and a 49-point stay dark, and the bag pays 2."""
    from sim.world import Ore

    box = World(seed=21, mode="random", species_brains=[None, None, None])
    box.sheet.set_knob("factors", "bulletEvery", on=False)
    box.sheet.set_knob("factors", "autoOre", on=False)
    host = box.alive_tanks(0)[0]
    for other in box.tanks:
        if other is not host:
            other.alive = False
    box.bullets.clear()
    box.loot.clear()
    box.ores.clear()
    host.pos[:] = (800.0, 800.0)
    host.vel[:] = 0.0
    host.material = 1.0
    host.bolt_cd = 0.0
    box.caps[host.species] = 8
    assert box._bolt(host) is False
    assert host.material == 1.0 and host.bolt_cd == 0.0

    near = _spawn(box, host.species, "selfcheck")
    mid = _spawn(box, host.species, "selfcheck")
    third = _spawn(box, host.species, "selfcheck")
    outer = _spawn(box, host.species, "selfcheck")
    near.pos[:] = (820.0, 800.0)
    mid.pos[:] = (800.0, 830.0)
    third.pos[:] = (828.0, 821.0)
    outer.pos[:] = (849.0, 820.0)
    for tank in (near, mid, third, outer):
        tank.vel[:] = 0.0
        tank.hp = config.TANK_CAPACITY_HP
    host.material = 4.0
    assert box._bolt(host)
    assert host.material == 2.0
    assert host.bolt_cd == config.BOLT_COOLDOWN
    live = [bolt for bolt in box.bolts if bolt.alive]
    assert len(live) == 2

    def heading(point):
        delta = np.asarray(point, dtype=np.float64) - host.pos
        return delta / np.linalg.norm(delta)

    def chosen(bolt) -> str:
        vel = bolt.vel / np.linalg.norm(bolt.vel)
        scores = {
            "near": float(np.dot(vel, heading(near.pos))),
            "mid": float(np.dot(vel, heading(mid.pos))),
            "third": float(np.dot(vel, heading(third.pos))),
            "outer": float(np.dot(vel, heading(outer.pos))),
        }
        return max(scores, key=scores.get)

    assert sorted(chosen(bolt) for bolt in live) == ["mid", "near"]
    held = host.material
    assert box._bolt(host) is False
    assert host.material == held

    for tank in (near, mid, third):
        tank.alive = False
    host.bolt_cd = 0.0
    host.material = 2.0
    before = len(box.bolts)
    assert box._bolt(host)
    assert host.material == 0.0
    assert len(box.bolts) == before

    host.bolt_cd = 0.0
    host.material = 2.0
    host.friendly_hits = 0
    outer.alive = True
    outer.pos[:] = (824.0, 800.0)
    outer.hp = config.TANK_CAPACITY_HP
    outer.vel[:] = 0.0
    box.bolts.clear()
    assert box._bolt(host)
    for _ in range(8):
        box.step()
    lost = config.TANK_CAPACITY_HP * config.BULLET_HP_FRACTION
    assert math.isclose(outer.hp, config.TANK_CAPACITY_HP - lost, abs_tol=1e-6)
    assert host.friendly_hits == 1

    outer.alive = False
    host.bolt_cd = 0.0
    host.material = 2.0
    host.ore_hits = 0
    box.bolts.clear()
    box.ores.append(Ore(1, np.array((832.0, 800.0)), chunks=np.array([[832.0, 800.0]])))
    assert box._bolt(host)
    for _ in range(8):
        box.step()
    assert host.ore_hits == 1
    assert len(box.ores[0].chunks) == 0

    host.bolt_cd = 0.0
    host.material = 2.0
    box.bolts.clear()
    box.execute_action(host, np.array([0.0, 0.0, 0.0, 0.0, 0.0, 1.0]))
    assert host.material == 0.0


def _check_roster() -> None:
    """A saved field comes back with its generated count, ceiling, and shared brain."""
    import tempfile
    from dataclasses import replace
    from pathlib import Path

    import torch
    from brain.net import Brain
    from brain.species import SpeciesGroup
    from brain.spec import make_spec
    from app.roster import load_roster, save_roster

    spec = replace(make_spec(
        name="проверка",
        color=(1, 2, 3),
        inputs=("ring",),
        hidden=(4,),
        activations=("tanh",),
        outputs=("fx", "fy"),
        population=10,
        wires=(63, 66, 67, 68),
    ), seeded=2)
    world = World(seed=4, mode="random", specs=[spec])
    assert world.quota[0] == 2 and world.caps[0] == 10
    assert sum(tank.alive and tank.species == 0 for tank in world.tanks) == 2
    group = SpeciesGroup(brain=Brain(spec=world.specs[0]))
    with torch.no_grad():
        group.brain.hidden[0].bias[0] = 0.5
    target = Path(tempfile.mkdtemp()) / "live-roster.pt"
    save_roster(world, [group], target)
    specs, states = load_roster(target)
    assert specs[0].name == "проверка"
    assert specs[0].seeded == 2 and specs[0].population == 10
    restored = Brain(spec=specs[0])
    restored.load_state_dict(states[0])
    assert abs(float(restored.hidden[0].bias[0].detach()) - 0.5) < 1e-6
    target.unlink()


def _check_decision_story() -> None:
    """A single wired input must show up as the push, the output, and the command pull."""
    import torch
    from brain.spec import make_spec

    spec = make_spec(
        name="проба",
        color=(1, 2, 3),
        inputs=("ring",),
        hidden=(1,),
        activations=("tanh",),
        outputs=("fx",),
        population=1,
        wires=(63,),
    )
    brain = Brain(spec=spec)
    with torch.no_grad():
        brain.hidden[0].weight.zero_()
        brain.hidden[0].weight[0, 0] = 2.0
        brain.hidden[0].bias.zero_()
        brain.policy_mean.weight.zero_()
        brain.policy_mean.weight[0, 0] = -3.0
        brain.policy_mean.bias.zero_()
    brain._np_version = int(getattr(brain, "_np_version", 0)) + 1
    observed = np.zeros(config.OBSERVATION_SIZE, dtype=np.float32)
    observed[63] = 1.0
    fired = float(np.tanh(2.0))
    story = decision_story(brain, observed, np.array([-0.5, 0, 0, 0, 0], dtype=np.float32))
    assert story["входы"]["круг 1 материал"] == 1.0
    assert abs(story["скрытые"][0][0] - round(fired, 3)) < 1e-6
    assert story["главное"][0][0] == ["круг 1 материал", 2.0]
    why = story["почему"][0]
    assert why["н"] == 1 and why["от"][0][0] == "круг 1 материал"
    assert abs(why["от"][0][3] - 2.0) < 1e-6
    command = story["команды"][0]
    assert command["имя"] == "сила X" and command["значение"] == -0.5
    assert abs(command["тяга"] - round(float(np.tanh(-3.0 * fired)), 3)) < 1e-6
    assert command["от"][0][0] == "слой 1 · 1"
    card = wiring_story(brain)
    assert card["слои"][0]["нейроны"][0]["слушает"][0] == ["круг 1 материал", 2.0]
    assert card["команды"][0]["от"][0] == ["слой 1 · 1", -3.0]


def _run_windowed(mode: str, sector_shift: int, seed: int = 1):
    from .server import serve

    serve(mode, sector_shift, seed)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=("manual", "random", "train"), default="train")
    parser.add_argument("--headless", action="store_true")
    parser.add_argument("--sector-shift", type=int, default=0)
    parser.add_argument("--selfcheck", action="store_true")
    args = parser.parse_args(argv)

    if args.selfcheck:
        _selfcheck()
        return 0

    if args.mode == "manual":
        if args.headless:
            raise SystemExit("manual mode requires a window")
        from .manual import run_manual
        from .viewer import Viewer

        world = World(seed=1, mode="manual", species_brains=[None, None, None])
        tank = world.alive_tanks(0)[0]
        tank.hp, tank.fuel, tank.material = 100.0, 80.0, 0.0
        run_manual(world, tank, Viewer(world))
        return 0

    if args.headless:
        _run_headless(args.mode, args.sector_shift)
    else:
        _run_windowed(args.mode, args.sector_shift)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
