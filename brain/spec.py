"""What a species is allowed to see, how thick each hidden layer is, and which commands it owns."""

from __future__ import annotations

from dataclasses import dataclass, replace

import config

ACTIVATIONS = ("tanh", "relu", "leaky_relu", "sigmoid", "silu", "linear")
ACTIVATION_NAMES = {
    "tanh": "tanh",
    "relu": "ReLU",
    "leaky_relu": "leaky ReLU",
    "sigmoid": "sigmoid",
    "silu": "SiLU",
    "linear": "линейная",
}

INPUT_GROUPS = (
    ("dome", "купол сейчас", 0, 21),
    ("memory", "память купола", 21, 21),
    ("touch", "касания", 42, 12),
    ("body", "тело", 54, 6),
    ("ring", "ближний круг", 60, 27),
)

COMMANDS = (
    ("fx", "сила X", "continuous", 0),
    ("fy", "сила Y", "continuous", 1),
    ("turn", "поворот", "continuous", 2),
    ("fire", "выстрел", "binary", 3),
    ("divide", "деление", "binary", 4),
    ("bolt", "молния", "binary", 5),
)

_DOME = ("руда", "свой", "чужой", "материал", "юнит", "даль", "угол")
_RING = ("руда", "свой", "чужой", "материал", "пуля", "юнит", "даль", "право", "нос")
_TOUCH = ("руда", "материал", "юнит", "пуля")
_BODY = ("здоровье", "мешок", "нос x", "нос y", "ход x", "ход y")
PALETTE = (
    (241, 78, 84),
    (0, 178, 225),
    (86, 214, 92),
    (232, 188, 62),
    (201, 139, 219),
    (255, 140, 66),
    (120, 170, 255),
    (240, 120, 160),
)


def wire_catalog() -> tuple[str, ...]:
    names = []
    for slot in range(3):
        for label in _DOME:
            names.append(f"купол {slot + 1} {label}")
    for slot in range(3):
        for label in _DOME:
            names.append(f"было {slot + 1} {label}")
    for slot in range(3):
        for label in _TOUCH:
            names.append(f"касание {slot + 1} {label}")
    names.extend(_BODY)
    for slot in range(3):
        for label in _RING:
            names.append(f"круг {slot + 1} {label}")
    return tuple(names)


WIRES = wire_catalog()


def group_map() -> dict[str, tuple[str, int, int]]:
    return {key: (label, start, count) for key, label, start, count in INPUT_GROUPS}


def command_map() -> dict[str, tuple[str, str, int]]:
    return {key: (label, kind, slot) for key, label, kind, slot in COMMANDS}


@dataclass
class SpeciesSpec:
    name: str
    color: tuple[int, int, int]
    inputs: tuple[str, ...]
    hidden: tuple[int, ...]
    activations: tuple[str, ...]
    outputs: tuple[str, ...]
    population: int
    seeded: int | None = None
    wires: tuple[int, ...] | None = None
    removed: bool = False

    def copy(self) -> "SpeciesSpec":
        return replace(self)

    def input_index(self) -> tuple[int, ...]:
        if self.wires is not None:
            return self.wires
        groups = group_map()
        index = []
        for key in self.inputs:
            _, start, count = groups[key]
            index.extend(range(start, start + count))
        return tuple(index)

    def input_names(self) -> tuple[str, ...]:
        return tuple(WIRES[item] for item in self.input_index())

    def continuous_slots(self) -> tuple[int, ...]:
        commands = command_map()
        return tuple(commands[key][2] for key in self.outputs if commands[key][1] == "continuous")

    def binary_slots(self) -> tuple[int, ...]:
        commands = command_map()
        return tuple(commands[key][2] for key in self.outputs if commands[key][1] == "binary")

    def recipe(self) -> tuple:
        return (
            self.input_index(),
            self.hidden,
            self.activations,
            self.continuous_slots(),
            self.binary_slots(),
        )


def _clean_groups(raw) -> tuple[str, ...]:
    allowed = group_map()
    chosen = []
    for item in raw or ():
        key = str(item)
        if key in allowed and key not in chosen:
            chosen.append(key)
    if not chosen:
        raise ValueError("Включите хотя бы один вход.")
    return tuple(chosen)


def _clean_outputs(raw) -> tuple[str, ...]:
    allowed = command_map()
    chosen = []
    for item in raw or ():
        key = str(item)
        if key in allowed and key not in chosen:
            chosen.append(key)
    if not chosen:
        raise ValueError("Включите хотя бы одну команду.")
    return tuple(chosen)


def _clean_hidden(raw) -> tuple[int, ...]:
    widths = [int(item) for item in (raw or ())]
    if not widths:
        widths = [8]
    if len(widths) > 6:
        raise ValueError("Скрытых слоёв не больше шести.")
    cleaned = []
    for width in widths:
        if width < 1 or width > 32:
            raise ValueError("В скрытом слое от 1 до 32 нейронов.")
        cleaned.append(width)
    return tuple(cleaned)


def _clean_activations(raw, count: int) -> tuple[str, ...]:
    values = [str(item) for item in (raw or ())]
    if len(values) < count:
        values.extend(["tanh"] * (count - len(values)))
    values = values[:count]
    for name in values:
        if name not in ACTIVATIONS:
            raise ValueError("Неизвестная функция слоя.")
    return tuple(values)


def _clean_wires(raw, groups: tuple[str, ...]) -> tuple[int, ...]:
    allowed = set()
    mapped = group_map()
    for key in groups:
        _label, start, count = mapped[key]
        allowed.update(range(start, start + count))
    chosen = []
    for item in raw or ():
        try:
            index = int(item)
        except (TypeError, ValueError):
            continue
        if index in allowed and index not in chosen:
            chosen.append(index)
    if not chosen:
        raise ValueError("Включите хотя бы один провод.")
    return tuple(chosen)


def make_spec(
    *,
    name: str,
    color: tuple[int, int, int],
    inputs,
    hidden,
    activations,
    outputs,
    population: int,
    seeded: int | None = None,
    wires=None,
) -> SpeciesSpec:
    hidden_widths = _clean_hidden(hidden)
    people = int(population)
    if people < 1 or people > 24:
        raise ValueError("Население от 1 до 24.")
    title = str(name).strip() or "вид"
    groups = _clean_groups(inputs)
    chosen = _clean_wires(wires, groups) if wires is not None else None
    if chosen is not None:
        mapped = group_map()
        groups = tuple(
            key for key in groups
            if any(mapped[key][1] <= item < mapped[key][1] + mapped[key][2] for item in chosen)
        )
        if not groups:
            raise ValueError("Включите хотя бы один вход.")
    return SpeciesSpec(
        name=title[:32],
        color=tuple(int(channel) for channel in color),
        inputs=groups,
        hidden=hidden_widths,
        activations=_clean_activations(activations, len(hidden_widths)),
        outputs=_clean_outputs(outputs),
        population=people,
        seeded=None if seeded is None else int(seeded),
        wires=chosen,
    )


def starter_wires() -> tuple[int, ...]:
    """Nearest circle slot: material is there, how far, and which way."""
    return (63, 66, 67, 68)


def dome_material_wires() -> tuple[int, ...]:
    """Nearest dome slot: material is there, how far, and which way."""
    return (3, 5, 6)


def default_spec(depth: int, *, name: str | None = None, color: tuple[int, int, int] | None = None,
                 population: int | None = None) -> SpeciesSpec:
    layers = max(1, int(depth))
    title = name or (config.SPECIES_NAMES[layers - 1] if layers <= len(config.SPECIES_NAMES) else f"{layers} слоя")
    paint = color or PALETTE[(layers - 1) % len(PALETTE)]
    return make_spec(
        name=title,
        color=paint,
        inputs=("ring",),
        hidden=tuple(4 for _ in range(layers)),
        activations=tuple("tanh" for _ in range(layers)),
        outputs=("fx", "fy"),
        population=config.POPULATION_PER_SPECIES if population is None else population,
        wires=starter_wires(),
    )


def starter_specs() -> list[SpeciesSpec]:
    """Three dome hunters: the same material cone, two forces, a turn, different widths."""
    widths = (2, 4, 8)
    return [
        make_spec(
            name=f"купол {width}",
            color=PALETTE[index],
            inputs=("dome",),
            hidden=(width,),
            activations=("tanh",),
            outputs=("fx", "fy", "turn"),
            population=4,
            wires=dome_material_wires(),
        )
        for index, width in enumerate(widths)
    ]


def arena_specs() -> list[SpeciesSpec]:
    return starter_specs()


def parse_color(raw, index: int) -> tuple[int, int, int]:
    if isinstance(raw, str) and len(raw) == 7 and raw.startswith("#"):
        try:
            value = int(raw[1:], 16)
        except ValueError:
            value = None
        if value is not None:
            return ((value >> 16) & 255, (value >> 8) & 255, value & 255)
    if isinstance(raw, (list, tuple)) and len(raw) >= 3:
        try:
            return tuple(max(0, min(255, int(channel))) for channel in list(raw)[:3])
        except (TypeError, ValueError):
            pass
    return PALETTE[index % len(PALETTE)]


def parse_spec(payload: dict, index: int) -> SpeciesSpec:
    hidden = payload.get("hidden") or [8]
    activations = payload.get("activations") or []
    return make_spec(
        name=str(payload.get("name") or f"вид {index + 1}"),
        color=parse_color(payload.get("color"), index),
        inputs=payload.get("inputs") or [],
        hidden=hidden,
        activations=activations,
        outputs=payload.get("outputs") or [],
        population=int(payload.get("population") or 2),
        seeded=int(payload.get("population") or 2),
        wires=payload.get("wires"),
    )


def catalog() -> dict:
    return {
        "inputs": [
            {"key": key, "label": label, "count": count, "start": start}
            for key, label, start, count in INPUT_GROUPS
        ],
        "wires": [
            {"index": index, "group": key, "label": WIRES[index]}
            for key, _label, start, count in INPUT_GROUPS
            for index in range(start, start + count)
        ],
        "outputs": [
            {"key": key, "label": label, "kind": kind}
            for key, label, kind, _slot in COMMANDS
        ],
        "activations": [
            {"key": key, "label": ACTIVATION_NAMES[key]}
            for key in ACTIVATIONS
        ],
        "palette": ["#{:02x}{:02x}{:02x}".format(*color) for color in PALETTE],
    }
