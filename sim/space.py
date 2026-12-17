from __future__ import annotations

import numpy as np

import config


def wrap_delta(delta: np.ndarray) -> np.ndarray:
    """Shortest step on the looped arena. Half a side maps to the near edge."""
    size = float(config.ARENA_SIZE)
    return np.mod(np.asarray(delta, dtype=np.float64) + size * 0.5, size) - size * 0.5


def wrap_pos(pos: np.ndarray) -> np.ndarray:
    return np.mod(np.asarray(pos, dtype=np.float64), float(config.ARENA_SIZE))
