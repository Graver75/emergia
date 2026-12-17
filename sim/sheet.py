"""Per-environment switches. Off pays nothing and keeps the number for the next time it is on."""
from __future__ import annotations
from dataclasses import dataclass
import config


@dataclass
class Knob:
    on: bool
    value: float
    low: float
    high: float
    step: float
    kind: str = "float"
    extra: float | None = None
    extra_low: float | None = None
    extra_high: float | None = None
    extra_step: float | None = None

    def copy(self) -> "Knob":
        return Knob(
            self.on, self.value, self.low, self.high, self.step, self.kind,
            self.extra, self.extra_low, self.extra_high, self.extra_step,
        )

    def clamp(self) -> None:
        self.value = float(max(self.low, min(self.high, float(self.value))))
        if self.kind == "int":
            self.value = float(int(round(self.value)))
        if self.extra is not None and self.extra_low is not None and self.extra_high is not None:
            self.extra = float(max(self.extra_low, min(self.extra_high, float(self.extra))))

    def amount(self) -> float:
        if not self.on:
            return 0.0
        self.clamp()
        return float(self.value)

    def extra_amount(self) -> float:
        if not self.on or self.extra is None:
            return 0.0
        self.clamp()
        return float(self.extra)


class FieldSheet:
    def __init__(self, factors: dict[str, Knob], rewards: dict[str, Knob], penalties: dict[str, Knob]) -> None:
        self.factors = factors
        self.rewards = rewards
        self.penalties = penalties

    def copy(self) -> "FieldSheet":
        return FieldSheet(
            {key: knob.copy() for key, knob in self.factors.items()},
            {key: knob.copy() for key, knob in self.rewards.items()},
            {key: knob.copy() for key, knob in self.penalties.items()},
        )

    def pay(self, key: str) -> float:
        knob = self.rewards.get(key) or self.penalties.get(key)
        if knob is None:
            return 0.0
        return knob.amount()

    def factor(self, key: str) -> Knob:
        return self.factors[key]

    def set_knob(self, group: str, key: str, *, on: bool | None = None, value=None, extra=None) -> None:
        table = {"factors": self.factors, "rewards": self.rewards, "penalties": self.penalties}.get(group)
        if table is None or key not in table:
            return
        knob = table[key]
        if on is not None:
            knob.on = bool(on)
        if value is not None:
            knob.value = float(value)
        if extra is not None and knob.extra is not None:
            knob.extra = float(extra)
        knob.clamp()

    def public(self) -> dict:
        return {
            "factors": [_public("factors", key, label, knob) for key, label, knob in _FACTOR_ROWS(self)],
            "rewards": [_public("rewards", key, label, knob) for key, label, knob in _REWARD_ROWS(self)],
            "penalties": [_public("penalties", key, label, knob) for key, label, knob in _PENALTY_ROWS(self)],
        }


def _public(group: str, key: str, label: str, knob: Knob) -> dict:
    row = {
        "group": group,
        "key": key,
        "label": label,
        "on": bool(knob.on),
        "value": knob.value,
        "min": knob.low,
        "max": knob.high,
        "step": knob.step,
        "kind": knob.kind,
    }
    if knob.extra is not None:
        row["extra"] = knob.extra
        row["extraMin"] = knob.extra_low
        row["extraMax"] = knob.extra_high
        row["extraStep"] = knob.extra_step
        row["extraLabel"] = "здоровье"
    return row


def _FACTOR_ROWS(sheet: FieldSheet):
    factors = sheet.factors
    return (
        ("hunger", "Голод, секунды", factors["hunger"]),
        ("autoOre", "Свои жилы", factors["autoOre"]),
        ("newEvery", "Новые жилы, секунды", factors["newEvery"]),
        ("growEvery", "Рост старой, секунды", factors["growEvery"]),
        ("cluster", "Шанс грозди", factors["cluster"]),
        ("oreCap", "Потолок жил", factors["oreCap"]),
        ("matFloor", "Случайный материал", factors["matFloor"]),
        ("matPull", "Магнит материала", factors["matPull"]),
        ("lure", "Приманка-курсор", factors["lure"]),
        ("sense", "Мощность сенсоров", factors["sense"]),
        ("deathDrop", "Материал после смерти", factors["deathDrop"]),
        ("bulletEvery", "Чужие пули, секунды", factors["bulletEvery"]),
        ("bulletSpeed", "Скорость чужих пуль", factors["bulletSpeed"]),
    )


def _REWARD_ROWS(sheet: FieldSheet):
    rewards = sheet.rewards
    return (
        ("fuel", "Бензин", rewards["fuel"]),
        ("material", "Материал", rewards["material"]),
        ("approachMaterial", "Подход к материалу", rewards["approachMaterial"]),
        ("aim", "К материалу", rewards["aim"]),
        ("domeCenter", "К центру", rewards["domeCenter"]),
        ("dodgeBullet", "Уклонение от пули", rewards["dodgeBullet"]),
        ("approachOre", "Подход к руде", rewards["approachOre"]),
        ("approachPopup", "Порог отметки подхода", rewards["approachPopup"]),
        ("ore", "Своя руда", rewards["ore"]),
        ("enemy", "Враг", rewards["enemy"]),
        ("split", "Деление", rewards["split"]),
    )


def _PENALTY_ROWS(sheet: FieldSheet):
    penalties = sheet.penalties
    return (
        ("friendly", "Свой, за единицу урона", penalties["friendly"]),
        ("hurt", "Урон, за единицу", penalties["hurt"]),
        ("death", "Смерть", penalties["death"]),
        ("miss", "Промах", penalties["miss"]),
        ("cruise", "Ход без материала", penalties["cruise"]),
        ("aimAway", "От материала", penalties["aimAway"]),
        ("domeOff", "От центра", penalties["domeOff"]),
        ("chaseBullet", "На пулю", penalties["chaseBullet"]),
    )


def _knob(on: bool, value: float, low: float, high: float, step: float, kind: str = "float",
          extra: float | None = None, extra_low: float | None = None,
          extra_high: float | None = None, extra_step: float | None = None) -> Knob:
    item = Knob(on, float(value), low, high, step, kind, extra, extra_low, extra_high, extra_step)
    item.clamp()
    return item


def sheet_from_config(*, auto_ore: bool, material_floor: int) -> FieldSheet:
    factors = {
        "hunger": _knob(True, config.HUNGER_INTERVAL, 1.0, 30.0, 0.5, extra=config.HUNGER_HP,
                        extra_low=0.1, extra_high=10.0, extra_step=0.1),
        "autoOre": _knob(bool(auto_ore), 1.0, 0.0, 1.0, 1.0),
        "newEvery": _knob(True, config.ORE_NEW_INTERVAL, 2.0, 120.0, 1.0),
        "growEvery": _knob(True, config.ORE_GROW_INTERVAL, 2.0, 60.0, 1.0),
        "cluster": _knob(True, config.ORE_CLUSTER_CHANCE, 0.0, 1.0, 0.05),
        "oreCap": _knob(True, config.ORE_NEW_CAP, 7.0, 32.0, 1.0, "int"),
        "matFloor": _knob(True, material_floor, 0.0, 24.0, 1.0, "int"),
        "matPull": _knob(False, config.MATERIAL_PULL_RADIUS, 0.0, 128.0, 1.0, "int"),
        # The cursor brush turns this on. The number is the score paid per touch.
        "lure": _knob(False, getattr(config, "LURE_TOUCH", 1.0), 0.0, 5.0, 0.05),
        "sense": _knob(True, 1.0, 0.25, 4.0, 0.05),
        "deathDrop": _knob(False, 3.0, 0.0, 24.0, 1.0, "int"),
        "bulletEvery": _knob(True, config.AMBIENT_BULLET_INTERVAL, 0.0, 20.0, 0.25),
        "bulletSpeed": _knob(True, config.AMBIENT_BULLET_SPEED, 40.0, 800.0, 10.0),
    }
    rewards = {
        "fuel": _knob(True, config.REWARD_FUEL, 0.0, 5.0, 0.05),
        "material": _knob(True, config.REWARD_MATERIAL, 0.0, 5.0, 0.05),
        "approachMaterial": _knob(False, config.REWARD_APPROACH_MATERIAL, 0.0, 0.01, 0.000025),
        "aim": _knob(True, config.REWARD_AIM, 0.0, 1.0, 0.01),
        "domeCenter": _knob(True, config.REWARD_DOME_CENTER, 0.0, 1.0, 0.01),
        "dodgeBullet": _knob(True, getattr(config, "REWARD_DODGE_BULLET", 0.15), 0.0, 1.0, 0.01),
        "approachOre": _knob(True, config.REWARD_APPROACH_ORE, 0.0, 0.01, 0.000025),
        "approachPopup": _knob(True, config.REWARD_APPROACH_POPUP, 0.0, 0.2, 0.005),
        "ore": _knob(True, config.REWARD_ORE_OWN, 0.0, 5.0, 0.05),
        "enemy": _knob(True, config.REWARD_ENEMY_HIT, 0.0, 5.0, 0.05),
        "split": _knob(True, config.REWARD_SPLIT, 0.0, 8.0, 0.1),
    }
    penalties = {
        "friendly": _knob(True, config.PENALTY_FRIENDLY_DAMAGE, 0.0, 1.0, 0.005),
        "hurt": _knob(True, config.PENALTY_DAMAGE_TAKEN, 0.0, 1.0, 0.005),
        "death": _knob(False, config.PENALTY_DEATH, 0.0, 8.0, 0.1),
        "miss": _knob(True, config.PENALTY_MISS, 0.0, 1.0, 0.01),
        "cruise": _knob(True, config.PENALTY_CRUISE, 0.0, 0.2, 0.005),
        "aimAway": _knob(True, config.PENALTY_AIM_AWAY, 0.0, 1.0, 0.01),
        "domeOff": _knob(True, config.PENALTY_DOME_OFF, 0.0, 1.0, 0.01),
        "chaseBullet": _knob(True, getattr(config, "PENALTY_CHASE_BULLET", 0.20), 0.0, 1.0, 0.01),
    }
    return FieldSheet(factors, rewards, penalties)