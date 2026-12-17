import cProfile
import pstats
import time

import numpy as np

from app.train import _make_world, _policy_tick
from brain.ppo import PPOTrainer
from brain.species import make_species_groups

groups = make_species_groups()
world = _make_world(1, "train", groups)
trainers = {
    tank.ident: PPOTrainer(tank.brain, rng=np.random.default_rng(tank.ident))
    for tank in world.tanks
}
rng = np.random.default_rng(1)
updates = []
for _ in range(30):
    _policy_tick(world, groups, trainers, 0, "train", rng, updates=updates)
profiler = cProfile.Profile()
profiler.enable()
for _ in range(120):
    _policy_tick(world, groups, trainers, 0, "train", rng, updates=updates)
profiler.disable()
stats = pstats.Stats(profiler)
stats.sort_stats("cumtime")
stats.print_stats(25)
