"""Training log. One JSON object per line, so a crash still leaves a readable file.

The sibling neurons file is the readable brain journal: a full wiring card
whenever weights change, and one line per decision with the live pushes.
"""

from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import config
from brain.net import decision_story, wiring_story

_LETTERS = ("R", "B", "G")


def _mark(species: int) -> str:
    if 0 <= species < len(_LETTERS):
        return _LETTERS[species]
    return str(species + 1)


def _species_name(groups, index: int) -> str:
    group = groups[index]
    spec = getattr(getattr(group, "brain", None), "spec", None)
    if spec is not None:
        return spec.name
    if index < len(config.SPECIES_NAMES):
        return config.SPECIES_NAMES[index]
    return f"вид {index + 1}"


def _world_name(world, species: int) -> str:
    specs = getattr(world, "specs", None)
    if specs is not None and 0 <= species < len(specs):
        return specs[species].name
    if species < len(config.SPECIES_NAMES):
        return config.SPECIES_NAMES[species]
    return f"вид {species + 1}"
_SUMMARY_EVERY = 10.0


def _round(value) -> float:
    return round(float(value), 4)


class TrainLog:
    def __init__(self, mode: str, seed: int, groups) -> None:
        folder = Path(__file__).resolve().parent.parent / "logs"
        folder.mkdir(exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        self.path = folder / f"train-{stamp}.jsonl"
        self.neuron_path = folder / f"neurons-{stamp}.jsonl"
        self._file = self.path.open("a", encoding="utf-8")
        self._neuron_file = self.neuron_path.open("a", encoding="utf-8")
        self._neuron_buf: list[str] = []
        self._moment_rewards: dict[int, dict[str, float]] = defaultdict(dict)
        self._moment_at: dict[int, float] = {}
        width = max(3, len(groups))
        self._rewards = [defaultdict(float) for _ in range(width)]
        self._losses: list[list[float]] = [[] for _ in range(width)]
        self._ppo = [0 for _ in range(width)]
        self._next = _SUMMARY_EVERY
        depths = [int(getattr(group.brain, "depth", 1)) for group in groups]
        self.write({
            "вид": "старт",
            "режим": mode,
            "seed": int(seed),
            "слои": [
                {"имя": _species_name(groups, index), "глубина": depth}
                for index, depth in enumerate(depths)
            ],
            "счётчики": "с начала жизни мира",
            "награды_в_сводке": "сумма за последние 10 секунд",
            "разбор": self.neuron_path.name,
            "награды": {
                "материал": config.REWARD_MATERIAL,
                "руда": config.REWARD_ORE_OWN,
                "враг": config.REWARD_ENEMY_HIT,
                "свой": round(config.PENALTY_FRIENDLY_DAMAGE * config.BULLET_DAMAGE, 4),
                "урон": round(config.PENALTY_DAMAGE_TAKEN * config.BULLET_DAMAGE, 4),
                "деление": config.REWARD_SPLIT,
                "деление_мимо": config.PENALTY_SPLIT_FAIL,
                "смерть": config.PENALTY_DEATH,
                "промах": config.PENALTY_MISS,
                "слепой_ход": config.PENALTY_CRUISE,
                "к_материалу": config.REWARD_AIM,
                "от_материала": config.PENALTY_AIM_AWAY,
                "к_центру": config.REWARD_DOME_CENTER,
                "от_центра": config.PENALTY_DOME_OFF,
            },
        })
        print(f"лог {self.path}", flush=True)
        self._neuron({
            "вид": "как читать",
            "обучение": self.path.name,
            "такт": "10 раз в секунду для каждого юнита. Записываются входы с амплитудой больше 0.02.",
            "скрытые": "список слоёв, в каждом выход нейрона по порядку, от -1 до 1 у tanh",
            "главное": "сильнейший толчок в этот нейрон: [провод, вес×сигнал]",
            "почему": "у заметного нейрона до трёх толчков: [провод, вес, сигнал, толчок]",
            "команды": "значение — действие юнита, тяга — вывод сети до добавления шума",
            "связи": "карта весов, когда они изменились. пок на такте указывает сюда",
            "слушает": "[провод, вес]. вес тише 0.02 отбрасывается после четырёх самых сильных",
            "итог": "награды прошлого такта, уже сложенные по причине",
        })
        self._flush_neuron()
        print(f"разбор {self.neuron_path}", flush=True)

    def write(self, row: dict) -> None:
        self._file.write(json.dumps(row, ensure_ascii=False) + "\n")
        self._file.flush()

    def grow(self, count: int, world=None) -> None:
        while len(self._rewards) < int(count):
            self._rewards.append(defaultdict(float))
            self._losses.append([])
            self._ppo.append(0)

    def note_reward(self, species: int, reason: str, amount: float) -> None:
        self.grow(int(species) + 1)
        self._rewards[int(species)][reason] += float(amount)

    def note_moment_reward(self, tank, reason: str, amount: float) -> None:
        bucket = self._moment_rewards[int(tank.ident)]
        key = str(reason or "награда")
        bucket[key] = bucket.get(key, 0.0) + float(amount)

    def _neuron(self, row: dict) -> None:
        self._neuron_buf.append(json.dumps(row, ensure_ascii=False))
        if len(self._neuron_buf) >= 40:
            self._flush_neuron()

    def _flush_neuron(self) -> None:
        if not self._neuron_buf:
            return
        self._neuron_file.write("\n".join(self._neuron_buf) + "\n")
        self._neuron_file.flush()
        self._neuron_buf.clear()

    def _tank_name(self, world, tank) -> str:
        return f"{_mark(int(tank.species))}{int(tank.ident)}"

    def _generation(self, brain) -> tuple[int, bool]:
        version = int(getattr(brain, "_np_version", 0))
        if getattr(brain, "_journal_version", None) == version and getattr(brain, "_journal_gen", None):
            return int(brain._journal_gen), False
        generation = int(getattr(brain, "_journal_gen", 0)) + 1
        brain._journal_gen = generation
        brain._journal_version = version
        return generation, True

    def _write_wiring(self, world, brain, *, who: str, tank=None, species: int) -> int:
        generation, changed = self._generation(brain)
        if not changed:
            return generation
        card = wiring_story(brain)
        card["вид"] = "связи"
        card["t"] = _round(world.time)
        card["слой"] = _world_name(world, species)
        card["мозг"] = who
        card["пок"] = generation
        if tank is not None:
            card["танк"] = self._tank_name(world, tank)
        self._neuron(card)
        return generation

    def flush_moment(self, world, tank) -> None:
        """Rewards gathered since this tank's previous decision."""
        ident = int(tank.ident)
        bucket = self._moment_rewards.pop(ident, None)
        if not bucket:
            return
        rewards = {
            key: _round(value)
            for key, value in bucket.items()
            if abs(value) >= 5e-4
        }
        if not rewards:
            return
        row = {
            "вид": "итог",
            "t": _round(world.time),
            "танк": self._tank_name(world, tank),
            "слой": _world_name(world, int(tank.species)),
            "награды": rewards,
        }
        opened = self._moment_at.get(ident)
        if opened is not None:
            row["за"] = _round(opened)
        self._neuron(row)

    def neuron_step(self, world, tank, observation, action, value: float) -> None:
        brain = getattr(tank, "brain", None)
        if brain is None:
            return
        self.flush_moment(world, tank)
        generation = self._write_wiring(
            world, brain, who="личный", tank=tank, species=int(tank.species),
        )
        moment = decision_story(brain, observation, action)
        moment["вид"] = "такт"
        moment["t"] = _round(world.time)
        moment["танк"] = self._tank_name(world, tank)
        moment["слой"] = _world_name(world, int(tank.species))
        moment["пок"] = generation
        moment["оценка"] = _round(value)
        moment["где"] = [round(float(tank.pos[0]), 1), round(float(tank.pos[1]), 1)]
        moment["курс"] = round(math.degrees(float(tank.angle)) % 360.0, 1)
        self._neuron(moment)
        self._moment_at[int(tank.ident)] = float(world.time)

    def neuron_merged(self, world, species: int, brain) -> None:
        self._write_wiring(world, brain, who="вид", species=int(species))

    def ppo(self, world, tank, stats: dict, *, terminal: bool) -> None:
        species = int(tank.species)
        self.grow(species + 1)
        self._ppo[species] += 1
        self._losses[species].append(float(stats["loss"]))
        self.write({
            "вид": "ppo",
            "t": _round(world.time),
            "танк": f"{_mark(species)}{int(tank.ident)}",
            "слой": _world_name(world, species),
            "шаги": int(stats["steps"]),
            "конец": bool(terminal),
            "loss": _round(stats["loss"]),
            "policy": _round(stats["policy"]),
            "value": _round(stats["value"]),
            "entropy": _round(stats["entropy"]),
            "kl": _round(stats["kl"]),
            "clip": _round(stats["clip"]),
            "шаг": _round(stats.get("gap_step", 0.0)),
            "adv": _round(stats["adv_mean"]),
            "награда": _round(stats["reward_sum"]),
            "x": _round(stats["act_x"]),
            "y": _round(stats["act_y"]),
            "поворот": _round(stats["act_turn"]),
            "выстрел": _round(stats["shoot_rate"]),
            "деление": _round(stats["divide_rate"]),
            "молния": _round(stats.get("bolt_rate", 0.0)),
        })

    def death(self, world, record: dict, group) -> None:
        species = int(record["species"])
        kl = getattr(group, "last_merge_kl", None)
        self.write({
            "вид": "смерть",
            "t": _round(record.get("time", world.time)),
            "танк": f"{_mark(species)}{int(record['id'])}",
            "слой": _world_name(world, species),
            "причина": record.get("cause"),
            "возраст": _round(record.get("age", 0.0)),
            "возврат": _round(record.get("return", 0.0)),
            "рождение": record.get("origin"),
            "ppo": int(record["tank"].ppo_updates),
            "слияние": bool(group.last_merge_accepted),
            "kl": None if kl is None else _round(kl),
        })

    def mark(self, world, kind: str) -> None:
        self.write({"вид": kind, "t": _round(world.time)})
        self._neuron({"вид": kind, "t": _round(world.time)})
        self._flush_neuron()

    def error(self, text: str) -> None:
        self.write({"вид": "ошибка", "текст": text[-4000:]})

    def poll(self, world) -> None:
        while world.time + 1e-6 >= self._next:
            self.summary(world, at=self._next)
            self._next += _SUMMARY_EVERY
        self._flush_neuron()

    def summary(self, world, at: float | None = None) -> None:
        moment = float(world.time if at is None else at)
        for species in range(len(world.stats)):
            self.grow(species + 1)
            rewards = {
                key: _round(value)
                for key, value in self._rewards[species].items()
                if abs(value) > 1e-6
            }
            losses = self._losses[species]
            alive = sum(tank.alive and tank.species == species for tank in world.tanks)
            stats = world.stats[species]
            self.write({
                "вид": "сводка",
                "t": _round(moment),
                "слой": _world_name(world, species),
                "живые": alive,
                "ppo": self._ppo[species],
                "loss": None if not losses else _round(sum(losses) / len(losses)),
                "смерти": int(stats.get("deaths", 0)),
                "слияния": (
                    f"{int(stats.get('merges_accepted', 0))}/"
                    f"{int(stats.get('merges_rejected', 0))}"
                ),
                "выстр": int(stats.get("shots", 0)),
                "руда": int(stats.get("ore_hits", 0)),
                "враги": int(stats.get("enemy_hits", 0)),
                "свои": int(stats.get("friendly_hits", 0)),
                "награды": rewards,
            })
            self._rewards[species].clear()
            self._losses[species].clear()
            self._ppo[species] = 0

    def close(self, world) -> None:
        self.summary(world)
        self.write({"вид": "конец", "t": _round(world.time)})
        self._file.close()
        self._neuron({"вид": "конец", "t": _round(world.time)})
        self._flush_neuron()
        self._neuron_file.close()
