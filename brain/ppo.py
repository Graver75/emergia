from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable, Optional

import numpy as np
import torch
from torch.nn.utils import clip_grad_norm_

from .net import Brain, ActionRecord

GAMMA = 0.995
GAE_LAMBDA = 0.99
CLIP_EPSILON = 0.15
VALUE_COEF = 0.5
ENTROPY_COEF = 0.005
# Action gradient was about 75× smaller than the value gradient on a game-like batch.
POLICY_COEF = 75.0
MAX_GRAD_NORM = 0.5
UPDATE_STEPS = 128
MIN_DEATH_TAIL = 16
EPOCHS = 3
MINIBATCH_SIZE = 32
# Value head and shared hidden layers. Adam cancels a loss multiplier, so the
# action head needs its own, higher rate to actually move log-probabilities.
LEARNING_RATE = 3e-4
POLICY_LEARNING_RATE = 3e-3


def _policy_parameters(brain: Brain):
    if brain.policy_mean is not None:
        yield from brain.policy_mean.parameters()
    if brain.policy_binary is not None:
        yield from brain.policy_binary.parameters()
    if brain.log_std is not None:
        yield brain.log_std


def _value_parameters(brain: Brain):
    for layer in brain.hidden:
        yield from layer.parameters()
    yield from brain.value_head.parameters()


class RolloutBuffer:
    def __init__(self) -> None:
        self.records: list[ActionRecord] = []

    def __len__(self) -> int:
        return len(self.records)

    def append(self, record: ActionRecord) -> None:
        self.records.append(record)

    def add_reward(self, reward: float) -> None:
        if self.records:
            self.records[-1].reward += float(reward)

    def clear(self) -> None:
        self.records.clear()


class PPOTrainer:
    def __init__(self, brain: Brain, optimizer=None, rng=None) -> None:
        self.brain = brain
        if optimizer is not None:
            self.policy_optimizer = optimizer
            self.value_optimizer = None
        else:
            self.policy_optimizer = torch.optim.Adam(
                list(_policy_parameters(brain)), lr=POLICY_LEARNING_RATE
            )
            self.value_optimizer = torch.optim.Adam(
                list(_value_parameters(brain)), lr=LEARNING_RATE
            )
        self.optimizer = self.policy_optimizer
        self.rng = rng if rng is not None else np.random.default_rng()

    def act(self, observation, deterministic: bool = False):
        return self.brain.act(observation, deterministic=deterministic, rng=self.rng)

    def update(self, buffer: RolloutBuffer, *, terminal: bool,
               next_value: float = 0.0) -> dict[str, float] | None:
        count = len(buffer)
        if count == 0:
            return None
        records = buffer.records
        rewards = np.asarray([r.reward for r in records], dtype=np.float32)
        values = np.asarray([r.value for r in records], dtype=np.float32)
        dones = np.asarray([r.done for r in records], dtype=np.float32)
        advantages = np.zeros(count, dtype=np.float32)
        gae = 0.0
        bootstrap = 0.0 if terminal else float(next_value)
        for index in range(count - 1, -1, -1):
            done = bool(dones[index])
            if done:
                bootstrap = 0.0
            delta = rewards[index] + (0.0 if done else GAMMA * bootstrap) - values[index]
            if done and index + 1 < count:
                gap = records[index + 1].time - records[index].time
                steps = max(1.0, gap / 0.1)
                gae = delta + (GAMMA * GAE_LAMBDA) ** steps * gae
            elif done:
                gae = delta
            else:
                gae = delta + GAMMA * GAE_LAMBDA * gae
            advantages[index] = gae
            bootstrap = values[index]

        returns = advantages + values
        pre = np.stack([np.asarray(record.pre_tanh, dtype=np.float32).reshape(-1) for record in records])
        fired = np.stack([np.asarray(record.binary, dtype=np.float32).reshape(-1) for record in records])
        command = np.tanh(pre)
        device = next(self.brain.parameters()).device
        obs = torch.as_tensor(np.stack([r.observation for r in records]),
                              dtype=torch.float32, device=device)
        pre_tanh = torch.as_tensor(np.stack([r.pre_tanh for r in records]),
                                   dtype=torch.float32, device=device)
        binary = torch.as_tensor(np.stack([r.binary for r in records]),
                                 dtype=torch.float32, device=device)
        old_log_probs = torch.as_tensor([r.log_prob for r in records],
                                        dtype=torch.float32, device=device)
        adv = torch.as_tensor(advantages, dtype=torch.float32, device=device)
        # Scale inside this rollout only. The critic still trains on raw returns.
        adv = (adv - adv.mean()) / (adv.std(unbiased=False) + 1e-8)
        target = torch.as_tensor(returns, dtype=torch.float32, device=device)

        losses = []
        policy_losses = []
        value_losses = []
        entropies = []
        kls = []
        clips = []
        before_gaps = []
        step_gaps = []
        indices = np.arange(count)
        for _ in range(EPOCHS):
            self.rng.shuffle(indices)
            for start in range(0, count, MINIBATCH_SIZE):
                batch = indices[start:start + MINIBATCH_SIZE]
                log_prob, entropy, predicted = self.brain.evaluate_actions(
                    obs[batch], pre_tanh[batch], binary[batch]
                )
                ratio = torch.exp(log_prob - old_log_probs[batch])
                policy_loss = -torch.minimum(
                    ratio * adv[batch],
                    torch.clamp(ratio, 1 - CLIP_EPSILON, 1 + CLIP_EPSILON) * adv[batch],
                ).mean()
                value_loss = 0.5 * (predicted - target[batch]).square().mean()
                entropy_mean = entropy.mean()
                loss = POLICY_COEF * policy_loss + VALUE_COEF * value_loss - ENTROPY_COEF * entropy_mean
                self.policy_optimizer.zero_grad(set_to_none=True)
                if self.value_optimizer is not None:
                    self.value_optimizer.zero_grad(set_to_none=True)
                loss.backward()
                clip_grad_norm_(self.brain.parameters(), MAX_GRAD_NORM)
                with torch.no_grad():
                    before_log_prob, _, _ = self.brain.evaluate_actions(
                        obs[batch], pre_tanh[batch], binary[batch]
                    )
                self.policy_optimizer.step()
                if self.value_optimizer is not None:
                    self.value_optimizer.step()
                with torch.no_grad():
                    updated_log_prob, _, _ = self.brain.evaluate_actions(
                        obs[batch], pre_tanh[batch], binary[batch]
                    )
                    updated_ratio = torch.exp(updated_log_prob - old_log_probs[batch])
                losses.append(float(loss.detach()))
                policy_losses.append(float(policy_loss.detach()))
                value_losses.append(float(value_loss.detach()))
                entropies.append(float(entropy_mean.detach()))
                kls.append(float((old_log_probs[batch] - updated_log_prob).mean()))
                clips.append(float(((updated_ratio - 1.0).abs() > CLIP_EPSILON).float().mean()))
                before_gaps.append(float((old_log_probs[batch] - before_log_prob).abs().mean()))
                step_gaps.append(float((before_log_prob - updated_log_prob).abs().mean()))
        buffer.clear()
        self.brain._np_version = int(getattr(self.brain, "_np_version", 0)) + 1
        return {
            "loss": float(np.mean(losses)) if losses else 0.0,
            "policy": float(np.mean(policy_losses)) if policy_losses else 0.0,
            "value": float(np.mean(value_losses)) if value_losses else 0.0,
            "entropy": float(np.mean(entropies)) if entropies else 0.0,
            "kl": float(np.mean(kls)) if kls else 0.0,
            "clip": float(np.mean(clips)) if clips else 0.0,
            "gap_before": float(np.mean(before_gaps)) if before_gaps else 0.0,
            "gap_step": float(np.mean(step_gaps)) if step_gaps else 0.0,
            "steps": count,
            "adv_mean": float(advantages.mean()),
            "reward_sum": float(rewards.sum()),
            "act_x": _column(command, 0),
            "act_y": _column(command, 1),
            "act_turn": _column(command, 2),
            "shoot_rate": _binary_rate(self.brain, fired, "fire"),
            "divide_rate": _binary_rate(self.brain, fired, "divide"),
            "bolt_rate": _binary_rate(self.brain, fired, "bolt"),
        }


def _column(array: np.ndarray, index: int) -> float:
    if array.ndim < 2 or array.shape[1] <= index:
        return 0.0
    return float(array[:, index].mean())


def _binary_rate(brain: Brain, fired: np.ndarray, key: str) -> float:
    """Mean of one command. Column order follows the species, so lightning does not move the gun."""
    from .spec import command_map

    labels = command_map()
    binary = [item for item in brain.spec.outputs if labels[item][1] == "binary"]
    if key not in binary:
        return 0.0
    return _column(fired, binary.index(key))
