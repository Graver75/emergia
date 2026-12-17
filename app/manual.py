from __future__ import annotations

import math

import numpy as np
import pygame

import config


def run_manual(world, tank, viewer=None):
    if viewer is None:
        from .viewer import Viewer

        viewer = Viewer(world)

    from sim.world import World

    def manual_step():
        current = viewer.world
        pilot = viewer.manual_tank
        if pilot is not None and pilot.alive:
            keys = pygame.key.get_pressed()
            world_force = np.array(
                (
                    float(keys[pygame.K_d]) - float(keys[pygame.K_a]),
                    float(keys[pygame.K_s]) - float(keys[pygame.K_w]),
                ),
                dtype=np.float64,
            )
            magnitude = float(np.linalg.norm(world_force))
            if magnitude > 1.0:
                world_force /= magnitude

            scale = min(
                viewer.screen.get_width() / config.WINDOW_W,
                viewer.screen.get_height() / config.WINDOW_H,
            )
            origin_x = (viewer.screen.get_width() - round(config.WINDOW_W * scale)) // 2
            origin_y = (viewer.screen.get_height() - round(config.WINDOW_H * scale)) // 2
            arena_x, arena_y, arena_w, arena_h = config.ARENA_RECT
            arena_rect = pygame.Rect(
                origin_x + round(arena_x * scale),
                origin_y + round(arena_y * scale),
                round(arena_w * scale),
                round(arena_h * scale),
            )

            mouse_x, mouse_y = pygame.mouse.get_pos()
            world_x = (mouse_x - arena_rect.left) * config.ARENA_SIZE / max(1, arena_rect.width)
            world_y = (mouse_y - arena_rect.top) * config.ARENA_SIZE / max(1, arena_rect.height)
            aim_angle = math.atan2(world_y - float(pilot.pos[1]), world_x - float(pilot.pos[0]))

            mouse_buttons = pygame.mouse.get_pressed(3)
            current.apply_manual(
                pilot,
                world_force,
                aim_angle,
                fire=bool(mouse_buttons[0]),
                heal=bool(keys[pygame.K_f]),
                divide=bool(keys[pygame.K_r]),
            )
        World.step(current)

    viewer.manual_tank = tank
    viewer._manual_step = manual_step
    world.step = manual_step
    try:
        viewer.run(manual_tank=tank)
    finally:
        if viewer.world is world:
            world.step = World.step.__get__(world, World)
