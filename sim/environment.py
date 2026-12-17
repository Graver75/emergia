"""A place with its own tanks. One screen shows one environment; the others keep living."""

from __future__ import annotations

from dataclasses import dataclass

import config


@dataclass(frozen=True)
class Environment:
    key: str
    name: str
    auto_ore: bool
    material_floor: int
    roster: tuple[tuple[int, int], ...]


def material_environment() -> Environment:
    """Four tanks of each dome width, and a few pieces of material."""
    return Environment(
        key="material",
        name="материал",
        auto_ore=False,
        material_floor=6,
        roster=((0, 4), (1, 4), (2, 4)),
    )


def arena_environment() -> Environment:
    """The shared arena: the same small species, with veins that sprout on their own."""
    return Environment(
        key="arena",
        name="арена",
        auto_ore=True,
        material_floor=0,
        roster=((0, 4), (1, 4), (2, 4)),
    )


def empty_environment(name: str = "пустая", key: str = "empty") -> Environment:
    """A blank arena. Same field and rules, with no veins, tanks, or floating material."""
    title = " ".join(str(name or "").split())[:24] or "пустая"
    ident = str(key or "").strip() or "empty"
    return Environment(
        key=ident,
        name=title,
        auto_ore=False,
        material_floor=0,
        roster=(),
    )
