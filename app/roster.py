"""The species on the field, so a process restart continues them instead of the starters."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import torch

_PATH = Path(__file__).resolve().parent.parent / "logs" / "live-roster.pt"


def roster_path() -> Path:
    return _PATH


def save_roster(world, groups, path: Path | None = None) -> None:
    """Write every species still in the world, with its generated count, ceiling, and shared brain."""
    destination = path or _PATH
    species = []
    states = []
    for index, spec in enumerate(getattr(world, "specs", ())):
        if getattr(spec, "removed", False):
            continue
        quota = int(world.quota[index]) if index < len(world.quota) else int(spec.population)
        cap = int(world.caps[index]) if index < len(world.caps) else int(spec.population)
        species.append({
            "name": spec.name,
            "color": [int(channel) for channel in spec.color],
            "inputs": list(spec.inputs),
            "hidden": [int(width) for width in spec.hidden],
            "activations": list(spec.activations),
            "outputs": list(spec.outputs),
            "wires": None if spec.wires is None else [int(wire) for wire in spec.wires],
            "population": max(1, cap),
            "seeded": max(0, min(quota, max(1, cap))),
        })
        brain = groups[index].brain if index < len(groups) else None
        if brain is None:
            states.append(None)
        else:
            states.append({key: value.detach().cpu() for key, value in brain.state_dict().items()})
    destination.parent.mkdir(exist_ok=True)
    temporary = destination.with_suffix(".pt.tmp")
    torch.save({"species": species, "states": states}, temporary)
    temporary.replace(destination)


def load_roster(path: Path | None = None):
    """Specs and brain weights from the last live field. None when nothing was saved."""
    from brain.spec import parse_spec

    source = path or _PATH
    if not source.is_file():
        return None
    try:
        payload = torch.load(source, map_location="cpu", weights_only=False)
    except (OSError, RuntimeError, ValueError):
        return None
    rows = payload.get("species") if isinstance(payload, dict) else None
    if not rows:
        return None
    specs = []
    for index, row in enumerate(rows):
        spec = parse_spec(row, index)
        specs.append(replace(
            spec,
            population=max(1, int(row.get("population") or spec.population)),
            seeded=max(0, int(row.get("seeded") if row.get("seeded") is not None else spec.population)),
        ))
    states = list(payload.get("states") or [])
    return specs, states
