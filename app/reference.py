"""Saved species that already learned a job. The recipe, the world, and the weights stay apart."""

from __future__ import annotations

import json
from pathlib import Path

import torch

from brain.net import Brain
from brain.spec import SpeciesSpec, parse_spec

ROOT = Path(__file__).resolve().parent.parent / "catalog"


def _dir(ident: str) -> Path:
    folder = ROOT / str(ident)
    if not folder.is_dir() or not (folder / "spec.json").is_file():
        raise FileNotFoundError(ident)
    return folder


def list_references() -> list[dict]:
    if not ROOT.is_dir():
        return []
    found = []
    for folder in sorted(ROOT.iterdir()):
        spec_path = folder / "spec.json"
        if not folder.is_dir() or not spec_path.is_file():
            continue
        try:
            spec = json.loads(spec_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        found.append({
            "id": folder.name,
            "name": str(spec.get("name") or folder.name),
            "blurb": str(spec.get("blurb") or ""),
            "hasWeights": (folder / "weights.pt").is_file(),
            "hasWorld": (folder / "world.json").is_file(),
            "spec": {
                "name": spec.get("name") or folder.name,
                "color": spec.get("color"),
                "inputs": spec.get("inputs") or [],
                "hidden": spec.get("hidden") or [4],
                "activations": spec.get("activations") or ["tanh"],
                "outputs": spec.get("outputs") or ["fx", "fy"],
                "wires": spec.get("wires") or [],
                "population": spec.get("population") or 4,
            },
        })
    return found


def load_spec(ident: str) -> SpeciesSpec:
    payload = json.loads((_dir(ident) / "spec.json").read_text(encoding="utf-8"))
    return parse_spec(payload, 0)


def load_world(ident: str) -> dict:
    return json.loads((_dir(ident) / "world.json").read_text(encoding="utf-8"))


def save_weights(ident: str, brain: Brain) -> None:
    folder = _dir(ident)
    state = {key: value.detach().cpu() for key, value in brain.state_dict().items()}
    torch.save({"state": state}, folder / "weights.pt")


def load_weights(ident: str, brain: Brain) -> None:
    blob = torch.load(_dir(ident) / "weights.pt", map_location="cpu", weights_only=True)
    brain.load_state_dict(blob["state"])
    brain._np_version = int(getattr(brain, "_np_version", 0)) + 1


def apply_world(world, ident: str) -> None:
    """Copy the saved knobs. Sensor power is left alone."""
    payload = load_world(ident)
    sheet = world.sheet
    for group in ("factors", "rewards", "penalties"):
        for key, row in (payload.get(group) or {}).items():
            if key == "sense":
                continue
            if not isinstance(row, dict):
                continue
            sheet.set_knob(
                group, key,
                on=row.get("on"),
                value=row.get("value"),
            )
    world.auto_ore = bool(sheet.factor("autoOre").on)
    world.material_floor = int(sheet.factor("matFloor").amount())
