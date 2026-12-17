from __future__ import annotations

import copy
from collections import deque
from typing import Iterable

import numpy as np
import torch

import config
from .net import Brain


def _clone_brain(brain: Brain) -> Brain:
    return brain.clone()


def make_species_groups() -> list[SpeciesGroup]:
    """Three dome starters: widths 2, 4, and 8, material cone, two forces and a turn."""
    from .spec import arena_specs
    return [SpeciesGroup(brain=Brain(spec=spec)) for spec in arena_specs()]


class SpeciesGroup:
    """Population-level policy, conservative Lamarckian merging, and evaluation state."""

    def __init__(self, brain: Brain | None = None, *, origin: str = "seed",
                 merge_kl: float = 0.01) -> None:
        self.brain = brain or Brain()
        self.merge_kl = float(merge_kl)
        self.death_returns: dict[str, deque[float]] = {}
        self.observations: deque[np.ndarray] = deque(maxlen=512)
        self.evaluations: deque[float] = deque(maxlen=2)
        self.baseline_return: float | None = None
        self.completed_lives = 0
        self.origin = origin
        self.last_merge_accepted = False
        self.continuations: list[dict] = []

    def clone_for_child(self, parent_brain: Brain | None = None) -> tuple[Brain, dict[str, torch.Tensor]]:
        parent = parent_brain or self.brain
        child = _clone_brain(parent)
        # A fresh optimizer is created by the child's PPOTrainer.
        return child, copy.deepcopy(child.state_dict())

    def remember_observation(self, observation) -> None:
        array = np.asarray(observation, dtype=np.float32)
        if array.shape == (config.OBSERVATION_SIZE,):
            self.observations.append(array.copy())

    def _mean_kl(self, source: Brain, candidate: Brain) -> float:
        if not self.observations:
            return 0.0
        device = next(source.parameters()).device
        data = torch.as_tensor(np.stack(self.observations), dtype=torch.float32, device=device)
        with torch.no_grad():
            old_mean, old_logits, _ = source(data)
            new_mean, new_logits, _ = candidate(data)
            return float(
                Brain.kl_divergence(
                    old_mean, source.log_std, old_logits,
                    new_mean, candidate.log_std, new_logits,
                ).mean().cpu()
            )

    def consider_death(self, origin: str, total_return: float, theta0,
                       death_brain: Brain, ppo_updates: int) -> bool:
        history = self.death_returns.setdefault(origin, deque(maxlen=32))
        median = float(np.median(history)) if len(history) >= 8 else None
        accepted = False
        self.last_merge_kl = None
        if ppo_updates > 0 and (median is None or float(total_return) > median):
            source_state = copy.deepcopy(self.brain.state_dict())
            base_state = theta0 or source_state
            candidate_state = {}
            alpha = 0.1
            while alpha >= 0.001:
                for key, current in source_state.items():
                    base = base_state[key].to(current.device)
                    died = death_brain.state_dict()[key].to(current.device)
                    if current.is_floating_point():
                        candidate_state[key] = current + alpha * (died - base)
                    else:
                        candidate_state[key] = current.clone()
                candidate = _clone_brain(self.brain)
                candidate.load_state_dict(candidate_state)
                kl = self._mean_kl(self.brain, candidate)
                self.last_merge_kl = kl
                if kl <= self.merge_kl:
                    self.brain.load_state_dict(candidate_state)
                    accepted = True
                    break
                alpha *= 0.5
        history.append(float(total_return))
        self.completed_lives += 1
        self.last_merge_accepted = accepted
        return accepted

    def hold_life(self, brain, trainer, rollout, theta0) -> None:
        """Keep a dead life so the next body of this species can continue its advantage tail."""
        self.continuations.append({
            "brain": brain,
            "trainer": trainer,
            "rollout": rollout,
            "theta0": theta0,
        })

    def take_life(self):
        if not self.continuations:
            return None
        return self.continuations.pop(0)

    def evaluate(self, average_return: float) -> bool:
        value = float(average_return)
        accepted = self.baseline_return is None or value >= self.baseline_return
        if accepted:
            self.baseline_return = value
        self.evaluations.append(value)
        return accepted

    def reset_fresh(self) -> None:
        """Replace the species network with a new random one and drop merge history."""
        self.brain = Brain(spec=self.brain.spec.copy())
        self.death_returns.clear()
        self.observations.clear()
        self.evaluations.clear()
        self.baseline_return = None
        self.completed_lives = 0
        self.last_merge_accepted = False
        self.continuations.clear()

    def snapshot(self):
        return copy.deepcopy(self.brain.state_dict())

    def restore(self, state) -> None:
        self.brain.load_state_dict(copy.deepcopy(state))
