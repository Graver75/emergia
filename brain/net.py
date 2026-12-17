from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

torch.set_num_threads(1)
from torch.distributions import Bernoulli, Normal

from .spec import ACTIVATION_NAMES, INPUT_GROUPS, SpeciesSpec, command_map, default_spec

INPUT_SIZE = 87
ACTION_SIZE = 6
CONTINUOUS_SIZE = 3
BINARY_SIZE = 3
HIDDEN_SIZE = 8


def activate_torch(name: str, value: torch.Tensor) -> torch.Tensor:
    if name == "tanh":
        return torch.tanh(value)
    if name == "relu":
        return torch.relu(value)
    if name == "leaky_relu":
        return F.leaky_relu(value, 0.01)
    if name == "sigmoid":
        return torch.sigmoid(value)
    if name == "silu":
        return F.silu(value)
    return value


def activate_numpy(name: str, value: np.ndarray) -> np.ndarray:
    if name == "tanh":
        return np.tanh(value)
    if name == "relu":
        return np.maximum(value, 0.0)
    if name == "leaky_relu":
        return np.where(value >= 0.0, value, 0.01 * value).astype(np.float32, copy=False)
    if name == "sigmoid":
        return (1.0 / (1.0 + np.exp(-np.clip(value, -40.0, 40.0)))).astype(np.float32)
    if name == "silu":
        clipped = np.clip(value, -40.0, 40.0)
        return (value * (1.0 / (1.0 + np.exp(-clipped)))).astype(np.float32)
    return value.astype(np.float32, copy=False)


class Brain(nn.Module):
    """Tank net. Depth alone keeps the full-sensor tanh recipe. A spec chooses the rest."""

    def __init__(self, depth: int = 1, spec: SpeciesSpec | None = None) -> None:
        super().__init__()
        self.spec = spec if spec is not None else default_spec(depth)
        self.depth = len(self.spec.hidden)
        self.activations = tuple(self.spec.activations)
        self.input_index = self.spec.input_index()
        self.input_size = len(self.input_index)
        self.input_names = self.spec.input_names()
        self.continuous_slots = self.spec.continuous_slots()
        self.binary_slots = self.spec.binary_slots()
        self.hidden_widths = tuple(self.spec.hidden)
        layers = []
        in_features = self.input_size
        for width in self.hidden_widths:
            layers.append(nn.Linear(in_features, int(width)))
            in_features = int(width)
        self.hidden = nn.ModuleList(layers)
        last = int(self.hidden_widths[-1])
        self.policy_mean = nn.Linear(last, len(self.continuous_slots)) if self.continuous_slots else None
        self.policy_binary = nn.Linear(last, len(self.binary_slots)) if self.binary_slots else None
        self.value_head = nn.Linear(last, 1)
        self.log_std = (
            nn.Parameter(torch.full((len(self.continuous_slots),), -0.3))
            if self.continuous_slots else None
        )
        self.reset_parameters()

    def recipe(self) -> tuple:
        return self.spec.recipe()

    def clone(self) -> "Brain":
        import copy
        child = Brain(spec=self.spec.copy()).to(next(self.parameters()).device)
        child.load_state_dict(copy.deepcopy(self.state_dict()))
        return child

    def load_state_dict(self, state_dict, *args, **kwargs):
        result = super().load_state_dict(state_dict, *args, **kwargs)
        self._np_version = int(getattr(self, "_np_version", 0)) + 1
        return result

    def reset_parameters(self) -> None:
        for layer in self.hidden:
            nn.init.orthogonal_(layer.weight, gain=np.sqrt(2.0))
            nn.init.zeros_(layer.bias)
        if self.policy_mean is not None:
            nn.init.orthogonal_(self.policy_mean.weight, gain=0.01)
            nn.init.zeros_(self.policy_mean.bias)
        if self.policy_binary is not None:
            nn.init.orthogonal_(self.policy_binary.weight, gain=0.01)
            nn.init.zeros_(self.policy_binary.bias)
        nn.init.orthogonal_(self.value_head.weight, gain=1.0)
        nn.init.zeros_(self.value_head.bias)
        if self.log_std is not None:
            with torch.no_grad():
                self.log_std.fill_(-0.3)
        self._np_version = int(getattr(self, "_np_version", 0)) + 1

    def prepare(self, observations: torch.Tensor) -> torch.Tensor:
        if observations.shape[-1] == self.input_size:
            return observations
        index = torch.as_tensor(self.input_index, device=observations.device)
        return observations.index_select(-1, index)

    def forward(self, observations: torch.Tensor):
        hidden = self.prepare(observations)
        for layer, name in zip(self.hidden, self.activations):
            hidden = activate_torch(name, layer(hidden))
        if self.policy_mean is None:
            mean = hidden.new_zeros(hidden.shape[:-1] + (0,))
        else:
            mean = self.policy_mean(hidden)
        if self.policy_binary is None:
            logits = hidden.new_zeros(hidden.shape[:-1] + (0,))
        else:
            logits = self.policy_binary(hidden)
        value = self.value_head(hidden).squeeze(-1)
        return mean, logits, value

    def _log_prob(self, mean, log_std, logits, continuous_pre_tanh, binary):
        total = mean.new_zeros(mean.shape[:-1])
        if mean.shape[-1] > 0 and log_std is not None:
            std = log_std.exp()
            normal = Normal(mean, std)
            total = total + normal.log_prob(continuous_pre_tanh).sum(-1)
            total = total - torch.log(1.0 - torch.tanh(continuous_pre_tanh).pow(2) + 1e-6).sum(-1)
        if logits.shape[-1] > 0:
            total = total + Bernoulli(logits=logits).log_prob(binary).sum(-1)
        return total

    @torch.no_grad()
    def act(self, observation, deterministic: bool = False, rng=None):
        device = next(self.parameters()).device
        obs = torch.as_tensor(observation, dtype=torch.float32, device=device)
        mean, logits, value = self(obs)
        if deterministic:
            pre_tanh = mean
            binary = (logits >= 0).to(dtype=torch.float32) if logits.shape[-1] else logits
        else:
            if self.log_std is None:
                pre_tanh = mean
            elif rng is None:
                pre_tanh = mean + self.log_std.exp() * torch.randn_like(mean)
            else:
                noise = torch.as_tensor(
                    rng.normal(size=tuple(mean.shape)), dtype=mean.dtype, device=device
                )
                pre_tanh = mean + self.log_std.exp() * noise
            if logits.shape[-1] == 0:
                binary = logits
            elif rng is None:
                uniform = torch.rand_like(logits).clamp_(1e-7, 1 - 1e-7)
                binary = (uniform < torch.sigmoid(logits)).to(dtype=torch.float32)
            else:
                uniform = torch.as_tensor(
                    rng.random(size=tuple(logits.shape)), dtype=logits.dtype, device=device
                ).clamp_(1e-7, 1 - 1e-7)
                binary = (uniform < torch.sigmoid(logits)).to(dtype=torch.float32)
        log_prob = self._log_prob(mean, self.log_std, logits, pre_tanh, binary)
        action = scatter_action(
            self,
            pre_tanh.detach().cpu().numpy().astype(np.float32, copy=False),
            binary.detach().cpu().numpy().astype(np.float32, copy=False),
        )
        return (
            action,
            float(log_prob.reshape(-1)[0].item()) if log_prob.ndim else float(log_prob.item()),
            float(value.reshape(-1)[0].item()) if value.ndim else float(value.item()),
            pre_tanh.detach().cpu().numpy().astype(np.float32, copy=True).reshape(-1),
            binary.detach().cpu().numpy().astype(np.float32, copy=True).reshape(-1),
        )

    def evaluate_actions(self, observations, continuous_pre_tanh, binary):
        mean, logits, values = self(observations)
        log_prob = self._log_prob(mean, self.log_std, logits, continuous_pre_tanh, binary)
        entropy = values.new_zeros(values.shape)
        if mean.shape[-1] > 0 and self.log_std is not None:
            entropy = entropy + Normal(mean, self.log_std.exp()).entropy().sum(-1)
        if logits.shape[-1] > 0:
            entropy = entropy + Bernoulli(logits=logits).entropy().sum(-1)
        return log_prob, entropy, values

    @staticmethod
    def kl_divergence(old_mean, old_log_std, old_logits, new_mean, new_log_std, new_logits):
        if old_mean.shape[-1] > 0:
            old_std = old_log_std.exp()
            new_std = new_log_std.exp()
            gaussian = (
                new_log_std - old_log_std
                + (old_std.square() + (old_mean - new_mean).square()) / (2.0 * new_std.square())
                - 0.5
            ).sum(-1)
        else:
            gaussian = old_mean.new_zeros(old_mean.shape[:-1])
        if old_logits.shape[-1] > 0:
            old_p = torch.sigmoid(old_logits).clamp(1e-7, 1 - 1e-7)
            new_p = torch.sigmoid(new_logits).clamp(1e-7, 1 - 1e-7)
            bernoulli = (
                old_p * torch.log(old_p / new_p)
                + (1 - old_p) * torch.log((1 - old_p) / (1 - new_p))
            ).sum(-1)
        else:
            bernoulli = old_logits.new_zeros(old_logits.shape[:-1])
        return gaussian + bernoulli


def scatter_action(brain: Brain, pre_tanh, binary) -> np.ndarray:
    action = np.zeros(ACTION_SIZE, dtype=np.float32)
    squashed = np.tanh(np.asarray(pre_tanh, dtype=np.float32).reshape(-1))
    fired = np.asarray(binary, dtype=np.float32).reshape(-1)
    for column, slot in enumerate(brain.continuous_slots):
        action[slot] = squashed[column]
    for column, slot in enumerate(brain.binary_slots):
        action[slot] = fired[column]
    return action


def act_batch(brains, observations, rngs, deterministic: bool = False):
    """One forward for every tank that shares a recipe. Same tuple as Brain.act."""
    if not brains:
        return []
    noises = [None] * len(brains)
    uniforms = [None] * len(brains)
    if not deterministic:
        for index, (brain, rng) in enumerate(zip(brains, rngs)):
            if rng is None:
                continue
            continuous = len(brain.continuous_slots)
            binary = len(brain.binary_slots)
            noises[index] = rng.normal(size=(continuous,)) if continuous else np.zeros((0,), np.float32)
            uniforms[index] = (
                np.clip(rng.random(size=(binary,)), 1e-7, 1 - 1e-7)
                if binary else np.zeros((0,), np.float32)
            )
    grouped: dict[tuple, list[int]] = {}
    for index, brain in enumerate(brains):
        grouped.setdefault(brain.recipe(), []).append(index)
    results = [None] * len(brains)
    for indices in grouped.values():
        noise = None if noises[indices[0]] is None else np.stack([noises[index] for index in indices])
        uniform = None if uniforms[indices[0]] is None else np.stack([uniforms[index] for index in indices])
        packed = _act_recipe(
            [brains[index] for index in indices],
            np.stack([observations[index] for index in indices]).astype(np.float32, copy=False),
            noise,
            uniform,
            deterministic,
        )
        for index, item in zip(indices, packed):
            results[index] = item
    return results


def _cached_arrays(brain):
    version = int(getattr(brain, "_np_version", 0))
    cached = getattr(brain, "_np_cache", None)
    if cached is not None and cached[0] == version:
        return cached[1]

    def pair(layer):
        return (
            layer.weight.detach().cpu().numpy().astype(np.float32, copy=True),
            layer.bias.detach().cpu().numpy().astype(np.float32, copy=True),
        )

    arrays = {
        "hidden": [pair(layer) for layer in brain.hidden],
        "mean": None if brain.policy_mean is None else pair(brain.policy_mean),
        "binary": None if brain.policy_binary is None else pair(brain.policy_binary),
        "value": pair(brain.value_head),
        "log_std": None if brain.log_std is None else brain.log_std.detach().cpu().numpy().astype(np.float32, copy=True),
        "activations": tuple(brain.activations),
        "input_index": np.asarray(brain.input_index, dtype=np.int32),
    }
    brain._np_cache = (version, arrays)
    return arrays


def _numpy_log_prob(mean, log_std, logits, pre_tanh, binary):
    if mean.shape[-1] == 0:
        continuous = np.zeros(mean.shape[:-1], dtype=np.float32)
    else:
        continuous = -0.5 * ((pre_tanh - mean) * np.exp(-log_std)) ** 2 - log_std - 0.5 * np.log(2.0 * np.pi)
        continuous = continuous.sum(axis=-1)
        squashed = np.tanh(pre_tanh)
        continuous -= np.log(1.0 - squashed * squashed + 1e-6).sum(axis=-1)

    def log_sigmoid(value):
        return -np.logaddexp(0.0, -value)

    if logits.shape[-1] == 0:
        binary_sum = np.zeros(logits.shape[:-1], dtype=np.float32)
    else:
        binary_log = binary * log_sigmoid(logits) + (1.0 - binary) * log_sigmoid(-logits)
        binary_sum = binary_log.sum(axis=-1)
    return continuous + binary_sum


def _act_recipe(brains, observations, noise, uniform, deterministic: bool):
    arrays = [_cached_arrays(brain) for brain in brains]
    hidden = np.asarray(observations, dtype=np.float32)
    index = arrays[0]["input_index"]
    if hidden.shape[-1] != len(index):
        hidden = hidden[:, index]
    activations = arrays[0]["activations"]
    for layer_index in range(len(arrays[0]["hidden"])):
        weight = np.stack([item["hidden"][layer_index][0] for item in arrays])
        bias = np.stack([item["hidden"][layer_index][1] for item in arrays])
        hidden = activate_numpy(activations[layer_index], np.einsum("bi,boi->bo", hidden, weight) + bias)
    if arrays[0]["mean"] is None:
        mean = np.zeros((len(brains), 0), dtype=np.float32)
    else:
        mean = np.einsum("bi,boi->bo", hidden, np.stack([item["mean"][0] for item in arrays])) + np.stack([item["mean"][1] for item in arrays])
    if arrays[0]["binary"] is None:
        logits = np.zeros((len(brains), 0), dtype=np.float32)
    else:
        logits = np.einsum("bi,boi->bo", hidden, np.stack([item["binary"][0] for item in arrays])) + np.stack([item["binary"][1] for item in arrays])
    value = (
        np.einsum("bi,boi->bo", hidden, np.stack([item["value"][0] for item in arrays]))
        + np.stack([item["value"][1] for item in arrays])
    ).reshape(-1)
    log_std = None if arrays[0]["log_std"] is None else np.stack([item["log_std"] for item in arrays])
    if deterministic or mean.shape[-1] == 0:
        pre_tanh = mean
        binary = (logits >= 0).astype(np.float32) if logits.shape[-1] else logits
    else:
        if noise is None:
            noise = np.random.standard_normal(mean.shape).astype(np.float32)
            uniform = np.clip(np.random.random(logits.shape).astype(np.float32), 1e-7, 1.0 - 1e-7)
        else:
            noise = np.asarray(noise, dtype=np.float32)
            uniform = np.asarray(uniform, dtype=np.float32)
        pre_tanh = mean + np.exp(log_std) * noise
        binary = (uniform < 1.0 / (1.0 + np.exp(-logits))).astype(np.float32) if logits.shape[-1] else logits
    log_prob = _numpy_log_prob(
        mean,
        log_std if log_std is not None else np.zeros(mean.shape, dtype=np.float32),
        logits,
        pre_tanh,
        binary,
    )
    return [
        (
            scatter_action(brains[index], pre_tanh[index], binary[index]),
            float(log_prob[index]),
            float(value[index]),
            pre_tanh[index].astype(np.float32, copy=True),
            binary[index].astype(np.float32, copy=True),
        )
        for index in range(len(brains))
    ]


def _group_for_wire(wire: int) -> str | None:
    for key, _label, start, count in INPUT_GROUPS:
        if start <= int(wire) < start + count:
            return key
    return None


def _top_parts(weight_row, incoming, names, limit: int = 4) -> list[dict]:
    products = weight_row * incoming
    order = np.argsort(-np.abs(products))[:limit]
    parts = []
    for src in order:
        parts.append({
            "name": names[int(src)],
            "weight": round(float(weight_row[src]), 4),
            "input": round(float(incoming[src]), 4),
            "product": round(float(products[src]), 4),
        })
    return parts


def trace_brain(brain: Brain, observation, *, live: bool = True) -> dict:
    """Weights, layer outputs, and the four strongest pushes into each selected unit."""
    arrays = _cached_arrays(brain)
    full = np.asarray(observation, dtype=np.float32).reshape(-1)
    wires = [int(item) for item in arrays["input_index"]]
    if full.shape[0] == brain.input_size:
        incoming = full
    else:
        incoming = full[wires]
    hidden = incoming
    names = list(brain.input_names)
    layers = []
    layer_values = []
    for layer_index, (weight, bias) in enumerate(arrays["hidden"]):
        pre = weight @ hidden + bias
        name = arrays["activations"][layer_index]
        fired = activate_numpy(name, pre)
        units = []
        for neuron in range(pre.shape[0]):
            units.append({
                "out": round(float(fired[neuron]), 4),
                "pre": round(float(pre[neuron]), 4),
                "bias": round(float(bias[neuron]), 4),
                "top": _top_parts(weight[neuron], hidden, names),
            })
        layers.append({
            "activation": name,
            "label": ACTIVATION_NAMES.get(name, name),
            "units": units,
            "weights": np.round(weight, 3).tolist(),
        })
        layer_values.append(fired)
        hidden = fired
        names = [f"слой {layer_index + 1} · {neuron + 1}" for neuron in range(fired.shape[0])]
    commands = []
    labels = command_map()
    continuous_keys = [key for key in brain.spec.outputs if labels[key][1] == "continuous"]
    binary_keys = [key for key in brain.spec.outputs if labels[key][1] == "binary"]
    if arrays["mean"] is not None:
        weight, bias = arrays["mean"]
        pre = weight @ hidden + bias
        squashed = np.tanh(pre)
        for column, key in enumerate(continuous_keys):
            commands.append({
                "key": key,
                "name": labels[key][0],
                "kind": "continuous",
                "value": round(float(squashed[column]), 4),
                "pre": round(float(pre[column]), 4),
                "bias": round(float(bias[column]), 4),
                "weights": np.round(weight[column], 3).tolist(),
                "top": _top_parts(weight[column], hidden, names),
            })
    if arrays["binary"] is not None:
        weight, bias = arrays["binary"]
        pre = weight @ hidden + bias
        chance = 1.0 / (1.0 + np.exp(-np.clip(pre, -40.0, 40.0)))
        for column, key in enumerate(binary_keys):
            commands.append({
                "key": key,
                "name": labels[key][0],
                "kind": "binary",
                "value": round(float(chance[column]), 4),
                "pre": round(float(pre[column]), 4),
                "bias": round(float(bias[column]), 4),
                "on": bool(pre[column] >= 0.0),
                "weights": np.round(weight[column], 3).tolist(),
                "top": _top_parts(weight[column], hidden, names),
            })
    commands.sort(key=lambda item: labels[item["key"]][2])
    inputs = []
    for slot, value in enumerate(incoming):
        wire = wires[slot] if slot < len(wires) else slot
        row = {
            "name": brain.input_names[slot] if slot < len(brain.input_names) else f"вход {slot + 1}",
            "value": round(float(value), 4),
        }
        group = _group_for_wire(wire)
        if group is not None:
            row["group"] = group
        inputs.append(row)
    return {
        "live": bool(live),
        "inputs": inputs,
        "layers": layers,
        "commands": commands,
    }


def _wired(brain: Brain, observation) -> np.ndarray:
    full = np.asarray(observation, dtype=np.float32).reshape(-1)
    if full.shape[0] == brain.input_size:
        return full
    return full[np.asarray(brain.input_index, dtype=np.int32)]


def _keep_weights(names, row, floor: float = 0.02, atleast: int = 4) -> list:
    """Named weights, strongest first. Tiny ones stay out once four are kept."""
    order = np.argsort(-np.abs(np.asarray(row, dtype=np.float32)))
    kept = []
    for rank, src in enumerate(order):
        weight = float(row[int(src)])
        if abs(weight) < 1e-4:
            break
        if rank >= atleast and abs(weight) < floor:
            break
        kept.append([names[int(src)], round(weight, 3)])
    return kept


def _products(names, row, incoming, limit: int) -> list:
    """[wire, weight, signal, push] for the strongest weight×signal terms."""
    products = np.asarray(row, dtype=np.float32) * np.asarray(incoming, dtype=np.float32)
    order = np.argsort(-np.abs(products))
    kept = []
    for src in order[:limit]:
        push = float(products[int(src)])
        if kept and abs(push) < 0.02:
            break
        kept.append([
            names[int(src)],
            round(float(row[int(src)]), 3),
            round(float(incoming[int(src)]), 3),
            round(push, 3),
        ])
    return kept


def _strongest(names, row, incoming) -> list:
    products = np.asarray(row, dtype=np.float32) * np.asarray(incoming, dtype=np.float32)
    src = int(np.argmax(np.abs(products))) if products.size else 0
    if not products.size:
        return ["", 0.0]
    return [names[src], round(float(products[src]), 3)]


def wiring_story(brain: Brain) -> dict:
    """The weight card. Same generation number is written on later decision lines."""
    arrays = _cached_arrays(brain)
    names = list(brain.input_names)
    layers = []
    for layer_index, (weight, bias) in enumerate(arrays["hidden"]):
        neurons = []
        for neuron in range(weight.shape[0]):
            neurons.append({
                "н": neuron + 1,
                "порог": round(float(bias[neuron]), 3),
                "слушает": _keep_weights(names, weight[neuron]),
            })
        layers.append({
            "акт": arrays["activations"][layer_index],
            "нейроны": neurons,
        })
        names = [f"слой {layer_index + 1} · {neuron + 1}" for neuron in range(weight.shape[0])]
    labels = command_map()
    commands = []

    def add_commands(pair, keys):
        if pair is None:
            return
        weight, bias = pair
        for column, key in enumerate(keys):
            commands.append({
                "имя": labels[key][0],
                "порог": round(float(bias[column]), 3),
                "от": _keep_weights(names, weight[column], atleast=3),
            })

    continuous = [key for key in brain.spec.outputs if labels[key][1] == "continuous"]
    binary = [key for key in brain.spec.outputs if labels[key][1] == "binary"]
    add_commands(arrays["mean"], continuous)
    add_commands(arrays["binary"], binary)
    return {"слои": layers, "команды": commands}


def decision_story(brain: Brain, observation, action) -> dict:
    """One decision, readable later without the weight matrix.

    Loud inputs only. Every hidden output. The strongest push into each neuron.
    Louder neurons also keep their next pushes. Commands show the executed
    value and the network's pull before action noise.
    """
    arrays = _cached_arrays(brain)
    incoming = _wired(brain, observation)
    names = list(brain.input_names)
    heard = {}
    for name, value in zip(names, incoming):
        number = float(value)
        if abs(number) >= 0.02:
            heard[name] = round(number, 3)
    hidden_layers = []
    lead = []
    why = []
    fired = incoming
    for layer_index, (weight, bias) in enumerate(arrays["hidden"]):
        pre = weight @ fired + bias
        name = arrays["activations"][layer_index]
        activated = activate_numpy(name, pre)
        hidden_layers.append([round(float(item), 3) for item in activated])
        layer_lead = []
        for neuron in range(pre.shape[0]):
            layer_lead.append(_strongest(names, weight[neuron], fired))
            output = float(activated[neuron])
            pushes = _products(names, weight[neuron], fired, 3)
            loud = abs(output) >= 0.2 or (pushes and abs(pushes[0][3]) >= 0.1)
            if loud and pushes:
                why.append({
                    "слой": layer_index + 1,
                    "н": neuron + 1,
                    "вых": round(output, 3),
                    "порог": round(float(bias[neuron]), 3),
                    "от": pushes,
                })
        lead.append(layer_lead)
        fired = activated
        names = [f"слой {layer_index + 1} · {neuron + 1}" for neuron in range(activated.shape[0])]
    labels = command_map()
    done = np.asarray(action, dtype=np.float32).reshape(-1)
    commands = []

    def add_commands(pair, keys, squashed):
        if pair is None:
            return
        weight, bias = pair
        pre = weight @ fired + bias
        for column, key in enumerate(keys):
            label, _kind, slot = labels[key]
            row = {
                "имя": label,
                "тяга": round(float(squashed(pre[column])), 3),
                "порог": round(float(bias[column]), 3),
                "от": _products(names, weight[column], fired, 3),
            }
            if slot < done.shape[0]:
                row["значение"] = round(float(done[slot]), 3)
            commands.append(row)

    continuous = [key for key in brain.spec.outputs if labels[key][1] == "continuous"]
    binary = [key for key in brain.spec.outputs if labels[key][1] == "binary"]
    add_commands(arrays["mean"], continuous, np.tanh)
    add_commands(
        arrays["binary"],
        binary,
        lambda value: 1.0 / (1.0 + np.exp(-np.clip(value, -40.0, 40.0))),
    )
    story = {
        "скрытые": hidden_layers,
        "главное": lead,
        "команды": commands,
    }
    if heard:
        story["входы"] = heard
    if why:
        story["почему"] = why
    return story


@dataclass
class ActionRecord:
    observation: np.ndarray
    pre_tanh: np.ndarray
    binary: np.ndarray
    log_prob: float
    value: float
    reward: float = 0.0
    done: bool = False
    time: float = 0.0
