from __future__ import annotations

import math

import pygame

import config

SPEEDS = (0, 1, 5, 20)
FONT_NAME = "Segoe UI"
# A paint never chews through a long catch-up. Leftover time is dropped so
# 20× stays a moving picture instead of a burst of physics and one jump.
MAX_STEPS_PER_FRAME = 8
ARENA_BG = (205, 205, 205)
GRID_COLOR = (176, 176, 176)
ARENA_EDGE = (154, 154, 154)
HUD_TEXT = (32, 36, 40)
HUD_HALO = (255, 255, 255)
BAR_HP = (129, 199, 132)
BAR_FUEL = (230, 184, 92)
BAR_MATERIAL = (121, 184, 216)
BAR_TRACK = (46, 50, 54)
ORE_KINDS = (
    (3, -math.pi / 2, (252, 118, 119)),
    (4, math.pi / 4, (255, 232, 105)),
    (5, -math.pi / 2, (118, 141, 252)),
)
FUEL_FILL = (255, 168, 46)
FUEL_EDGE = (186, 104, 16)
FUEL_SHINE = (255, 220, 150)
MATERIAL_FILL = (232, 188, 62)
MATERIAL_EDGE = (148, 108, 24)
SPECIES_LETTERS = ("R", "B", "G")
COLUMNS = (
    (0, 64, "ID"),
    (64, 136, "Рождение"),
    (136, 200, "Возраст"),
    (200, 260, "HP"),
    (260, 320, "Бензин"),
    (320, 380, "Материал"),
    (380, 460, "Возврат"),
    (460, 530, "Выстрелы"),
    (530, 630, "В руду"),
    (630, 730, "Свой · чужой"),
    (730, 780, "Деления"),
    (780, 840, "Шаги PPO"),
)
STOCK_COLUMNS = {3, 4, 5}
TITLE_BG = (32, 37, 42)
ROW_SELECT = (64, 76, 86)
DASH_COLOR = (154, 162, 168)
LABEL_MUTED = (176, 186, 194)


def _shade(color, factor):
    return tuple(max(0, min(255, int(round(channel * factor)))) for channel in color)


def _polygon(cx, cy, radius, sides, rotation):
    step = math.tau / sides
    return [
        (cx + radius * math.cos(rotation + i * step), cy + radius * math.sin(rotation + i * step))
        for i in range(sides)
    ]


def _birth_label(origin):
    if origin == "split":
        return "Деление"
    return "Подсев"


def _fmt_return(value):
    value = float(value)
    if abs(value) >= 1000:
        return f"{value:+.0f}"
    if abs(value) >= 100:
        return f"{value:+.1f}"
    return f"{value:+.2f}"


def _fmt_age(age):
    age = float(age)
    if age >= 1000:
        return f"{age:.0f}"
    return f"{age:.1f}"


def _per_hundred(value, seconds):
    if seconds < 1e-3:
        return "—"
    return f"{float(value) / seconds * 100:.1f}"


class Viewer:
    def __init__(self, world, groups=None, *, screen=None, font_name=FONT_NAME):
        pygame.init()
        self.world = world
        self.groups = groups or {}
        self.font_name = font_name
        self._owns_display = screen is None
        if screen is None:
            pygame.display.set_mode((1, 1))
            screen = pygame.display.set_mode(self._fitted_window(), pygame.RESIZABLE)
            pygame.display.set_caption("Diep Species")
        self.screen = screen
        self.clock = pygame.time.Clock()
        self._speed = 1
        self._resume_speed = 1
        self._accum = 0.0
        self._paced = False
        self.running = True
        self.selected_id = None
        self.manual_tank = None
        self._fonts = {}
        self._shown = {}
        self._slots = [[None] * config.POPULATION_PER_SPECIES for _ in range(3)]
        self._buttons = []
        self._command_buttons = []
        self._row_hits = []
        self._tank_hits = []
        self._ui_scale = 1.0
        self._restart_pending = False
        self._networks_pending = False
        self._step_once = False
        self.on_networks_reset = None
        self.on_world_restart = None
        self._manual_step = None
        self._floaters: list[dict] = []
        self._layout()

    @staticmethod
    def _fitted_window():
        sizes = pygame.display.get_desktop_sizes()
        if sizes:
            desktop_w, desktop_h = sizes[0]
        else:
            info = pygame.display.Info()
            desktop_w, desktop_h = info.current_w, info.current_h
        fit = min(1.0, desktop_w / config.WINDOW_W, desktop_h / config.WINDOW_H)
        return (
            max(1, int(round(config.WINDOW_W * fit))),
            max(1, int(round(config.WINDOW_H * fit))),
        )

    @property
    def speed(self):
        return self._speed

    @speed.setter
    def speed(self, value):
        self._assign_speed(value)

    @property
    def paused(self):
        return self._speed == 0

    @paused.setter
    def paused(self, value):
        if value:
            self._assign_speed(0)
        elif self._speed == 0:
            self._assign_speed(self._resume_speed or 1)

    def _assign_speed(self, value):
        speed = int(value)
        if speed <= 0:
            if self._speed > 0:
                self._resume_speed = self._speed
            self._speed = 0
            self._accum = 0.0
        else:
            self._speed = speed
            self._resume_speed = speed

    def _font(self, px, bold=False):
        size = max(8, int(px))
        key = (size, bold)
        font = self._fonts.get(key)
        if font is None:
            font = pygame.font.SysFont(self.font_name, size, bold=bold)
            self._fonts[key] = font
        return font

    def _font_fitting_width(self, text, design_px, max_width, max_height, bold=False):
        px = max(8, int(round(design_px * self._ui_scale)))
        font = self._font(px, bold=bold)
        limit_w = max(1, int(max_width))
        limit_h = max(1, int(max_height))
        while px > 8 and (font.size(str(text))[0] > limit_w or font.get_height() > limit_h):
            px -= 1
            font = self._font(px, bold=bold)
        return font

    def _font_fitting(self, design_px, max_height, bold=False):
        px = max(8, int(round(design_px * self._ui_scale)))
        font = self._font(px, bold=bold)
        while font.get_height() > max(1, int(max_height)) and px > 8:
            px -= 1
            font = self._font(px, bold=bold)
        return font

    def _layout(self):
        width, height = self.screen.get_size()
        scale = min(width / config.WINDOW_W, height / config.WINDOW_H)
        self._ui_scale = scale
        ox = (width - config.WINDOW_W * scale) * 0.5
        oy = (height - config.WINDOW_H * scale) * 0.5

        def scaled_rect(rect):
            x, y, w, h = rect
            left = round(ox + x * scale)
            top = round(oy + y * scale)
            right = round(ox + (x + w) * scale)
            bottom = round(oy + (y + h) * scale)
            return pygame.Rect(left, top, max(1, right - left), max(1, bottom - top))

        self._arena_rect = scaled_rect(config.ARENA_RECT)
        self._panel_rects = tuple(scaled_rect(rect) for rect in config.SPECIES_PANEL_RECTS)
        self._button_rects = tuple(scaled_rect(rect) for rect in config.BUTTON_RECTS)
        self._header_rect = scaled_rect(config.WORLD_HEADER_RECT)
        self._buttons = list(zip(self._button_rects, SPEEDS))
        self._layout_commands(scale)
        return scale

    def _layout_commands(self, scale):
        """Пауза, Заново, Шаг, and network reset sit just left of the speed buttons."""
        if not self._button_rects:
            self._command_buttons = []
            return
        font = self._font(max(8, round(13 * scale)), bold=True)
        pad_x = max(8, round(10 * scale))
        gap = max(4, round(6 * scale))
        anchor = self._button_rects[0]
        cursor = anchor.left - gap
        built = []
        for key, label in reversed((
            ("pause", "Пауза"),
            ("restart", "Заново"),
            ("step", "Шаг"),
            ("networks", "Обнулить сети"),
        )):
            width = font.size(label)[0] + pad_x * 2
            cursor -= width
            built.append((pygame.Rect(cursor, anchor.top, width, anchor.height), key, label))
            cursor -= gap
        built.reverse()
        self._command_buttons = built

    def _handle_events(self):
        for event in pygame.event.get():
            if event.type == pygame.QUIT:
                self.running = False
            elif event.type == pygame.VIDEORESIZE:
                self.screen = pygame.display.set_mode(event.size, pygame.RESIZABLE)
                self._layout()
            elif event.type == pygame.KEYDOWN and event.key == pygame.K_SPACE:
                self.paused = not self.paused
            elif event.type == pygame.MOUSEBUTTONDOWN and event.button == 1:
                self._on_click(event.pos)

    def _on_click(self, pos):
        for rect, key, _label in self._command_buttons:
            if rect.collidepoint(pos):
                self._command(key)
                return
        for rect, speed in self._buttons:
            if rect.collidepoint(pos):
                self._assign_speed(speed)
                return
        for rect, ident in self._row_hits:
            if ident is not None and rect.collidepoint(pos):
                self.selected_id = ident
                return
        if self._arena_rect.collidepoint(pos):
            px, py = pos
            for cx, cy, radius, ident in self._tank_hits:
                dx = px - cx
                dy = py - cy
                if dx * dx + dy * dy <= radius * radius:
                    self.selected_id = ident
                    return
            self.selected_id = None

    def _command(self, key):
        if key == "pause":
            self.paused = not self.paused
        elif key == "restart":
            self._restart_pending = True
        elif key == "step":
            self._step_once = True
        elif key == "networks":
            self._networks_pending = True

    def apply_commands(self):
        """Map restart and network reset. Neither implies the other."""
        if self._restart_pending:
            self._restart_pending = False
            self.restart_arena()
        if self._networks_pending:
            self._networks_pending = False
            self.reset_networks()

    def restart_arena(self):
        """New world: 2 fresh tanks per species. Species networks stay."""
        old = self.world
        seed = int(getattr(old, "seed", 1)) + 1 + int(getattr(old, "ticks", 0))
        new_world = type(old)(
            seed=seed,
            mode=getattr(old, "mode", "train"),
            species_brains=getattr(old, "species_brains", None),
        )
        groups = self.groups if isinstance(self.groups, dict) else {}
        for tank in new_world.tanks:
            tank.hp, tank.fuel, tank.material = 100.0, 80.0, 0.0
            group = groups.get(tank.species)
            if group is not None and hasattr(group, "clone_for_child"):
                tank.brain = group.clone_for_child()[0]
                if hasattr(group, "snapshot"):
                    tank.theta0 = group.snapshot()
        self.world = new_world
        self._shown.clear()
        self._slots = [[None] * config.POPULATION_PER_SPECIES for _ in range(3)]
        self._floaters.clear()
        self.selected_id = None
        if getattr(old, "mode", "") == "manual" or self.manual_tank is not None:
            humans = new_world.alive_tanks(0)
            if humans:
                human = humans[0]
                human.hp, human.fuel, human.material = 100.0, 80.0, 0.0
                self.manual_tank = human
                self.selected_id = human.ident
            if self._manual_step is not None:
                new_world.step = self._manual_step
        hook = self.on_world_restart
        if hook is not None:
            hook(new_world)

    def reset_networks(self):
        """Fresh species nets. The map, ore, fuel, and positions stay."""
        groups = self.groups if isinstance(self.groups, dict) else {}
        for species in range(3):
            group = groups.get(species)
            if group is None or not hasattr(group, "reset_fresh"):
                continue
            group.reset_fresh()
            if species < len(self.world.stats):
                self.world.stats[species]["merges_accepted"] = 0
                self.world.stats[species]["merges_rejected"] = 0
            for tank in self.world.tanks:
                if not tank.alive or tank.species != species or getattr(tank, "brain", None) is None:
                    continue
                tank.brain.load_state_dict(group.brain.state_dict())
                if hasattr(group, "snapshot"):
                    tank.theta0 = group.snapshot()
                tank.rollout.clear()
                tank.pending_action = None
                tank.prev_obs = None
                tank.ppo_updates = 0
        hook = self.on_networks_reset
        if hook is not None:
            hook()

    def frame_steps(self):
        """Real time × speed, fixed 1/60 steps, capped so one paint cannot hitch."""
        elapsed = self.clock.tick(config.FPS)
        self._handle_events()
        step_once = self._step_once
        self._step_once = False
        if not self._paced:
            self._paced = True
            self._accum = 0.0
            return 1 if step_once else 0
        if not self.running or self._speed <= 0:
            self._accum = 0.0
            return 1 if step_once else 0
        real_dt = min(max(elapsed, 0) / 1000.0, 0.05)
        self._accum += real_dt * self._speed
        steps = 0
        while self._accum >= config.DT and steps < MAX_STEPS_PER_FRAME:
            self._accum -= config.DT
            steps += 1
        if steps >= MAX_STEPS_PER_FRAME:
            self._accum = 0.0
        return steps

    def _sync_slots(self):
        living = {species: {} for species in range(3)}
        for tank in self.world.tanks:
            if tank.alive:
                living[tank.species][tank.ident] = tank
        if self.selected_id is not None and not any(
            self.selected_id in living[species] for species in range(3)
        ):
            self.selected_id = None
        self._tanks_by_id = {}
        for species in range(3):
            slots = self._slots[species]
            alive = living[species]
            for index, ident in enumerate(slots):
                if ident not in alive:
                    slots[index] = None
            taken = {ident for ident in slots if ident is not None}
            for ident in alive:
                if ident in taken:
                    continue
                for index in range(config.POPULATION_PER_SPECIES):
                    if slots[index] is None:
                        slots[index] = ident
                        taken.add(ident)
                        break
            self._tanks_by_id.update(alive)

    def _track(self, kind, ident, pos):
        key = (kind, int(ident))
        target = (float(pos[0]), float(pos[1]))
        prev = self._shown.get(key)
        if prev is None or self._speed <= 1:
            shown = target
        else:
            dx = target[0] - prev[0]
            dy = target[1] - prev[1]
            if dx * dx + dy * dy > 180.0 * 180.0:
                shown = target
            else:
                if kind == "bullet":
                    alpha = 0.62 if self._speed >= 20 else 0.85
                else:
                    alpha = 0.40 if self._speed >= 20 else 0.62
                shown = (prev[0] + dx * alpha, prev[1] + dy * alpha)
        self._shown[key] = shown
        self._shown_live.add(key)
        return shown, prev

    def _to_screen(self, arena, pos):
        sx = arena.width / config.ARENA_SIZE
        sy = arena.height / config.ARENA_SIZE
        return arena.left + float(pos[0]) * sx, arena.top + float(pos[1]) * sy

    def _blit(self, surface, font, text, color, x, y, clip):
        image = font.render(str(text), True, color)
        previous = surface.get_clip()
        surface.set_clip(clip)
        surface.blit(image, (int(round(x)), int(round(y))))
        surface.set_clip(previous)
        return image

    def _cell(self, panel, x0, x1, y, height):
        sx = panel.width / 840.0
        sy = panel.height / 360.0
        left = round(panel.left + x0 * sx)
        top = round(panel.top + y * sy)
        right = round(panel.left + x1 * sx)
        bottom = round(panel.top + (y + height) * sy)
        return pygame.Rect(left, top, max(1, right - left), max(1, bottom - top))

    def _split_count(self, tank):
        return sum(other.parent_id == tank.ident for other in self.world.tanks)

    def _header_lines(self, species, stats):
        alive = sum(tank.alive and tank.species == species for tank in self.world.tanks)
        specs = getattr(self.world, "specs", None)
        if specs is not None and 0 <= species < len(specs):
            name = specs[species].name
        elif 0 <= species < len(config.SPECIES_NAMES):
            name = config.SPECIES_NAMES[species]
        else:
            name = f"вид {species + 1}"
        born = int(stats.get("born", 0))
        deaths = int(stats.get("deaths", 0))
        manual = self.world.mode == "manual"
        if manual:
            merges = "—"
        else:
            merges = f"{int(stats.get('merges_accepted', 0))}/{int(stats.get('merges_rejected', 0))}"
        seconds = sum(tank.age for tank in self.world.tanks if tank.species == species)
        shots = int(stats.get("shots", 0))
        ore_hits = int(stats.get("ore_hits", 0))
        ore_acc = "—" if shots <= 0 else f"{100.0 * ore_hits / shots:.0f}%"
        empty = int(stats.get("empty_deaths", 0))
        empty_p = "—" if deaths <= 0 else f"{100.0 * empty / deaths:.0f}%"
        lives = int(stats.get("completed_lives", 0))
        splits = int(stats.get("splits", 0))
        split_rate = "—" if lives <= 0 else f"{100.0 * splits / lives:.1f}"
        last = stats.get("last_death")
        group = self.groups.get(species)
        evaluations = getattr(group, "evaluations", None) if group is not None else None
        if not last:
            death_line = "смерть —"
        else:
            cause = last.get("cause")
            if cause == "hp":
                cause_text = "HP"
            elif cause == "fuel":
                cause_text = "бак"
            else:
                cause_text = str(cause)
            letter = SPECIES_LETTERS[int(last.get("species", species)) % 3]
            death_line = (
                f"смерть {letter}{last.get('id')} · {cause_text} · "
                f"{float(last.get('age', 0.0)):.0f}с · {_fmt_return(last.get('return', 0.0))}"
            )
        if manual:
            eval_status = "оценка выкл"
            eval_return = "снимок —"
        elif not evaluations:
            eval_status = "оценка ждёт №100"
            eval_return = "снимок —"
        else:
            latest = float(evaluations[-1])
            baseline = getattr(group, "baseline_return", None)
            if baseline is None:
                eval_status = f"оценка {latest:.2f}"
                eval_return = "снимок —"
            else:
                baseline = float(baseline)
                eval_status = f"оценка {latest:.2f}"
                eval_return = f"снимок {latest - baseline:+.2f}"
        return name, (
            f"{alive}/12 · рожд {born} · см {deaths} · сл {merges}",
            f"выстр {shots} · руда {ore_acc} · св {int(stats.get('friendly_hits', 0))} · "
            f"чуж {int(stats.get('enemy_hits', 0))} · леч {int(stats.get('heals', 0))}",
            f"мат/100с выб {_per_hundred(stats.get('ore_material_own', 0.0), seconds)}·"
            f"{_per_hundred(stats.get('ore_material_enemy', 0.0), seconds)} под "
            f"{_per_hundred(stats.get('picked_material_own', 0.0), seconds)}·"
            f"{_per_hundred(stats.get('picked_material_enemy', 0.0), seconds)}",
            f"бенз/100с {_per_hundred(stats.get('fuel_collected', 0.0), seconds)} · "
            f"бак {empty} ({empty_p}) · дел {split_rate}",
            death_line,
            eval_status,
            eval_return,
        )

    def _row_values(self, tank):
        if tank.shots <= 0:
            ore_text = "0 · —"
        else:
            ore_text = f"{tank.ore_hits} · {100.0 * tank.ore_hits / tank.shots:.0f}%"
        ppo = "—" if self.world.mode == "manual" else str(tank.ppo_updates)
        stocks = (
            max(0.0, min(1.0, tank.hp / config.TANK_CAPACITY_HP)),
            max(0.0, min(1.0, tank.fuel / config.TANK_CAPACITY_FUEL)),
            max(0.0, min(1.0, tank.material / config.TANK_CAPACITY_MATERIAL)),
        )
        values = (
            f"{SPECIES_LETTERS[int(tank.species) % len(SPECIES_LETTERS)]}{tank.ident}",
            _birth_label(tank.origin),
            _fmt_age(tank.age),
            f"{tank.hp:.0f}",
            f"{tank.fuel:.0f}",
            f"{tank.material:.1f}",
            _fmt_return(tank.episode_return),
            str(tank.shots),
            ore_text,
            f"{tank.friendly_hits} · {tank.enemy_hits}",
            str(self._split_count(tank)),
            ppo,
        )
        return values, stocks

    def _panel(self, surface, rect, species):
        specs = getattr(self.world, "specs", None)
        if specs is not None and 0 <= int(species) < len(specs):
            color = specs[int(species)].color
        else:
            color = config.SPECIES_COLORS[int(species) % len(config.SPECIES_COLORS)]
        stats = self.world.stats[species] if species < len(self.world.stats) else {}
        pygame.draw.rect(surface, config.PANEL_BG, rect)
        name, lines = self._header_lines(species, stats)
        for index in range(5, 7):
            band = self._cell(rect, 0, 840, 18 * index, 18)
            pygame.draw.rect(surface, config.PANEL_EVAL_BG, band)
        title_band = self._cell(rect, 0, 840, config.PANEL_HEADER_HEIGHT, config.PANEL_COLUMN_HEIGHT)
        pygame.draw.rect(surface, TITLE_BG, title_band)
        for row in range(config.POPULATION_PER_SPECIES):
            band = self._cell(rect, 0, 840, config.PANEL_ROW_TOP + config.PANEL_ROW_HEIGHT * row, config.PANEL_ROW_HEIGHT)
            ident = self._slots[species][row]
            if ident is not None and ident == self.selected_id:
                fill = ROW_SELECT
            elif row % 2:
                fill = config.PANEL_ALT_BG
            else:
                fill = config.PANEL_BG
            pygame.draw.rect(surface, fill, band)
            self._row_hits.append((band, ident))

        header_font = self._font_fitting(13, self._cell(rect, 0, 840, 0, 18).height)
        name_font = self._font_fitting(13, self._cell(rect, 0, 840, 0, 18).height, bold=True)
        for index, line in enumerate(lines):
            band = self._cell(rect, 0, 840, 18 * index, 18)
            inset = 8 * (rect.width / 840.0)
            y = band.top + (band.height - header_font.get_height()) * 0.5
            x = band.left + inset
            if index == 0:
                name_image = self._blit(surface, name_font, name, color, x, y, band)
                x += name_image.get_width() + max(4, round(8 * self._ui_scale))
                room = max(8, band.right - x - 4)
                line_font = self._font_fitting_width(line, 13, room, band.height)
                y = band.top + (band.height - line_font.get_height()) * 0.5
                self._blit(surface, line_font, line, config.PANEL_TEXT, x, y, band)
            else:
                room = max(8, band.width - inset * 2)
                line_font = self._font_fitting_width(line, 13, room, band.height)
                y = band.top + (band.height - line_font.get_height()) * 0.5
                self._blit(surface, line_font, line, config.PANEL_TEXT, x, y, band)

        title_font = self._font_fitting(12, title_band.height)
        title_y = title_band.top + (title_band.height - title_font.get_height()) * 0.5
        # 4px clears the 3px species stripe, so the ID title is not eaten.
        title_inset = 4 * (rect.width / 840.0)
        for x0, x1, title in COLUMNS:
            cell = self._cell(rect, x0, x1, config.PANEL_HEADER_HEIGHT, config.PANEL_COLUMN_HEIGHT)
            self._blit(surface, title_font, title, LABEL_MUTED, cell.left + title_inset, title_y, cell)

        row_font = self._font_fitting(13, self._cell(rect, 0, 64, config.PANEL_ROW_TOP, config.PANEL_ROW_HEIGHT).height)
        for row in range(config.POPULATION_PER_SPECIES):
            ident = self._slots[species][row]
            y = config.PANEL_ROW_TOP + config.PANEL_ROW_HEIGHT * row
            if ident is None:
                cell = self._cell(rect, 0, 64, y, config.PANEL_ROW_HEIGHT)
                dash = row_font.render("—", True, DASH_COLOR)
                self._blit(
                    surface, row_font, "—", DASH_COLOR,
                    cell.left + 4 * (rect.width / 840.0),
                    cell.top + (cell.height - dash.get_height()) * 0.5,
                    cell,
                )
                continue
            tank = self._tanks_by_id.get(ident)
            if tank is None:
                continue
            values, stocks = self._row_values(tank)
            for column, (x0, x1, _title) in enumerate(COLUMNS):
                cell = self._cell(rect, x0, x1, y, config.PANEL_ROW_HEIGHT)
                text_clip = cell
                font = row_font
                if column in STOCK_COLUMNS:
                    bar_h = max(2, round(3 * self._ui_scale))
                    text_clip = pygame.Rect(cell.left, cell.top, cell.width, max(1, cell.height - bar_h))
                    font = self._font_fitting(12, text_clip.height)
                    fraction = stocks[column - 3]
                    track = pygame.Rect(cell.left + 3, cell.bottom - bar_h, max(1, cell.width - 6), bar_h)
                    pygame.draw.rect(surface, BAR_TRACK, track)
                    fill_w = max(0, int(round(track.width * fraction)))
                    if fill_w:
                        tone = (BAR_HP, BAR_FUEL, BAR_MATERIAL)[column - 3]
                        pygame.draw.rect(surface, tone, pygame.Rect(track.left, track.top, fill_w, track.height))
                image_h = font.get_height()
                text_y = text_clip.top + max(0, (text_clip.height - image_h) * 0.5)
                self._blit(
                    surface, font, values[column], config.PANEL_TEXT,
                    cell.left + 4 * (rect.width / 840.0), text_y, text_clip,
                )

        stripe_w = max(2, round(rect.width * 3 / 840.0))
        pygame.draw.rect(surface, color, pygame.Rect(rect.left, rect.top, stripe_w, rect.height))

    def _draw_shape(self, surface, center, radius, sides, rotation, fill, edge):
        if radius < 1.0:
            return
        stroke = max(1.35, 2.2 * self._ui_scale)
        cx, cy = center
        pygame.draw.polygon(surface, edge, _polygon(cx, cy, radius, sides, rotation))
        inner = max(0.5, radius - stroke)
        pygame.draw.polygon(surface, fill, _polygon(cx, cy, inner, sides, rotation))

    def _draw_domes(self, surface, arena):
        alive = [tank for tank in self.world.tanks if tank.alive]
        if not alive:
            return
        overlay = pygame.Surface((arena.width, arena.height), pygame.SRCALPHA)
        sx = arena.width / config.ARENA_SIZE
        sy = arena.height / config.ARENA_SIZE
        world_scale = (sx + sy) * 0.5
        radius = config.VISION_RADIUS * world_scale
        half = math.radians(config.DOME_HALF_ANGLE)
        steps = 16
        for tank in alive:
            origin = (float(tank.pos[0]), float(tank.pos[1]))
            cx = float(origin[0]) * sx
            cy = float(origin[1]) * sy
            selected = tank.ident == self.selected_id
            color = config.SPECIES_COLORS[tank.species % len(config.SPECIES_COLORS)]
            fill_alpha = 54 if selected else 22
            edge_alpha = 150 if selected else 48
            points = [(cx, cy)]
            for index in range(steps + 1):
                angle = tank.angle - half + (2.0 * half) * index / steps
                points.append((cx + math.cos(angle) * radius, cy + math.sin(angle) * radius))
            pygame.draw.polygon(overlay, (*color, fill_alpha), points)
            pygame.draw.lines(overlay, (*color, edge_alpha), False, points[1:], 2 if selected else 1)
        surface.blit(overlay, arena.topleft)

    def _draw_arena(self, surface, arena):
        pygame.draw.rect(surface, ARENA_BG, arena)
        sx = arena.width / config.ARENA_SIZE
        sy = arena.height / config.ARENA_SIZE
        x = 0.0
        while x <= config.ARENA_SIZE + 1e-6:
            px = arena.left + x * sx
            pygame.draw.line(surface, GRID_COLOR, (px, arena.top), (px, arena.bottom))
            x += 40.0
        y = 0.0
        while y <= config.ARENA_SIZE + 1e-6:
            py = arena.top + y * sy
            pygame.draw.line(surface, GRID_COLOR, (arena.left, py), (arena.right, py))
            y += 40.0

        self._draw_domes(surface, arena)

        world_scale = (sx + sy) * 0.5
        self._ore_labels = []
        for ore in self.world.ores:
            if not ore.alive:
                continue
            sides, rotation, base = ORE_KINDS[ore.ident % 3]
            health = max(0.0, min(1.0, ore.charges / max(1, config.ORE_CHARGES)))
            radius = config.ORE_RADIUS * world_scale * (0.50 + 0.50 * health)
            fill = _shade(base, 0.40 + 0.60 * health)
            if health < 1.0:
                dull = int(round((1.0 - health) * 70))
                fill = tuple(max(0, channel - dull) for channel in fill)
            edge = _shade(fill, 0.38 + 0.22 * health)
            center = self._to_screen(arena, ore.pos)
            self._draw_shape(surface, center, radius, sides, rotation, fill, edge)
            if ore.charges < config.ORE_CHARGES:
                crack = _shade(edge, 0.55)
                angle = (ore.ident % 5) * 0.9
                span = radius * (0.85 if ore.charges <= 1 else 0.55)
                pygame.draw.line(
                    surface, crack,
                    (center[0] - math.cos(angle) * span, center[1] - math.sin(angle) * span),
                    (center[0] + math.cos(angle) * span * 0.35, center[1] + math.sin(angle) * span * 0.35),
                    max(1, round(self._ui_scale)),
                )
            self._ore_labels.append((center, radius, ore.charges, fill))

        for loot in self.world.loot:
            if not loot.alive:
                continue
            shown, _prev = self._track("loot", loot.ident, loot.pos)
            center = self._to_screen(arena, shown)
            if loot.kind == "fuel":
                radius = max(2.0, config.FUEL_BUBBLE_RADIUS * world_scale)
                pygame.draw.circle(surface, FUEL_EDGE, center, radius)
                pygame.draw.circle(surface, FUEL_FILL, center, max(0.8, radius - max(1.0, self._ui_scale)))
                pygame.draw.circle(
                    surface, FUEL_SHINE,
                    (center[0] - radius * 0.28, center[1] - radius * 0.32),
                    radius * 0.34,
                )
            elif loot.kind == "material":
                half = max(2.0, config.ORE_DROP_RADIUS * world_scale * 0.92)
                self._draw_shape(surface, center, half, 4, math.pi / 4, MATERIAL_FILL, MATERIAL_EDGE)
            else:
                continue

        for bullet in self.world.bullets:
            if not bullet.alive:
                continue
            shown, prev = self._track("bullet", bullet.ident, bullet.pos)
            center = self._to_screen(arena, shown)
            color = config.SPECIES_COLORS[bullet.owner_species % len(config.SPECIES_COLORS)]
            if prev is not None and self._speed >= 5:
                pygame.draw.line(surface, color, self._to_screen(arena, prev), center, max(1, round(self._ui_scale)))
            radius = max(1.7, config.BULLET_RADIUS * world_scale)
            pygame.draw.circle(surface, _shade(color, 0.35), center, radius)
            pygame.draw.circle(surface, color, center, max(0.8, radius - max(1.0, self._ui_scale)))

        bodies = []
        stroke = max(1.25, 2.0 * self._ui_scale)
        for tank in self.world.tanks:
            if not tank.alive:
                continue
            shown, _prev = self._track("tank", tank.ident, tank.pos)
            cx, cy = self._to_screen(arena, shown)
            body_r = max(3.0, config.TANK_RADIUS * world_scale)
            color = config.SPECIES_COLORS[tank.species % len(config.SPECIES_COLORS)]
            outline = _shade(color, 0.55)
            self._draw_barrel(surface, cx, cy, body_r, tank.angle, color, outline)
            pygame.draw.circle(surface, outline, (cx, cy), body_r)
            pygame.draw.circle(surface, color, (cx, cy), max(1.0, body_r - stroke))
            pygame.draw.circle(
                surface, _shade(color, 1.28),
                (cx - body_r * 0.28, cy - body_r * 0.34),
                body_r * 0.34,
            )
            pygame.draw.circle(surface, outline, (cx, cy), body_r, max(1, round(stroke)))
            bodies.append((tank, cx, cy, body_r))
            self._tank_hits.append((cx, cy, body_r + 4.0 * self._ui_scale, tank.ident))

        bar_h = max(2, round(3 * self._ui_scale))
        bar_w = max(12.0, 28.0 * self._ui_scale)
        bar_gap = max(1.0, self._ui_scale)
        for tank, cx, cy, body_r in bodies:
            if tank.ident == self.selected_id:
                ring_r = body_r + (3.0 + 2.0) * self._ui_scale
                pygame.draw.circle(surface, (255, 255, 255), (cx, cy), ring_r, max(1, round(2 * self._ui_scale)))
            reach = body_r * (1.0 + config.BARREL_LENGTH / config.TANK_RADIUS)
            tip_y = cy + math.sin(tank.angle) * reach
            above = min(cy - body_r, tip_y)
            below = max(cy + body_r, tip_y)
            self._draw_bars(surface, arena, tank, cx, below, bar_w, bar_h, bar_gap)
            label = f"{SPECIES_LETTERS[int(tank.species) % len(SPECIES_LETTERS)]}{tank.ident}"
            self._draw_label(surface, arena, label, cx, above)

        self._draw_ore_health(surface)
        self._draw_floaters(surface, arena)
        pygame.draw.rect(surface, ARENA_EDGE, arena, max(1, round(self._ui_scale)))

    def _draw_barrel(self, surface, cx, cy, body_r, angle, color, outline):
        length = config.BARREL_LENGTH / config.TANK_RADIUS * body_r
        half_w = config.BARREL_WIDTH / config.TANK_RADIUS * body_r * 0.5
        fx, fy = math.cos(angle), math.sin(angle)
        rx, ry = -fy, fx
        stroke = max(1.0, 1.4 * self._ui_scale)
        base = body_r - max(1.2, body_r * 0.16)
        tip = body_r + length

        def corner(along, side):
            return (cx + fx * along + rx * side, cy + fy * along + ry * side)

        pygame.draw.polygon(surface, outline, (
            corner(base, half_w + stroke),
            corner(base, -(half_w + stroke)),
            corner(tip + stroke * 0.6, -(half_w + stroke)),
            corner(tip + stroke * 0.6, half_w + stroke),
        ))
        pygame.draw.polygon(surface, color, (
            corner(base, half_w),
            corner(base, -half_w),
            corner(tip, -half_w),
            corner(tip, half_w),
        ))

    def _draw_bars(self, surface, arena, tank, cx, below, bar_w, bar_h, bar_gap):
        fractions = (
            max(0.0, min(1.0, tank.hp / config.TANK_CAPACITY_HP)),
            max(0.0, min(1.0, tank.fuel / config.TANK_CAPACITY_FUEL)),
            max(0.0, min(1.0, tank.material / config.TANK_CAPACITY_MATERIAL)),
        )
        colors = (BAR_HP, BAR_FUEL, BAR_MATERIAL)
        stack_h = bar_h * 3 + bar_gap * 2
        left = cx - bar_w * 0.5
        top = below + (3.0 + 2.0) * self._ui_scale
        left = min(max(left, arena.left + 2), arena.right - bar_w - 2)
        top = min(max(top, arena.top + 2), arena.bottom - stack_h - 2)
        for index, (fraction, color) in enumerate(zip(fractions, colors)):
            y = top + index * (bar_h + bar_gap)
            pygame.draw.rect(surface, BAR_TRACK, pygame.Rect(round(left), round(y), round(bar_w), bar_h))
            fill_w = int(round(bar_w * fraction))
            if fill_w > 0:
                pygame.draw.rect(surface, color, pygame.Rect(round(left), round(y), fill_w, bar_h))

    def _label_image(self, text):
        key = (text, round(self._ui_scale * 100))
        cached = getattr(self, "_label_cache", None)
        if cached is None:
            cached = {}
            self._label_cache = cached
        image = cached.get(key)
        if image is not None:
            return image
        # Draw the outline at 2× and scale it down so a 12px id stays a letter,
        # not a filled blob.
        font = self._font(max(16, round(24 * self._ui_scale)), bold=True)
        fill = font.render(text, True, (255, 255, 255))
        edge = font.render(text, True, (18, 20, 22))
        pad = 2
        plate = pygame.Surface((fill.get_width() + pad * 2, fill.get_height() + pad * 2), pygame.SRCALPHA)
        for dx, dy in ((0, 1), (2, 1), (1, 0), (1, 2), (0, 0), (2, 0), (0, 2), (2, 2)):
            plate.blit(edge, (dx, dy))
        plate.blit(fill, (1, 1))
        image = pygame.transform.smoothscale(plate, (max(1, plate.get_width() // 2), max(1, plate.get_height() // 2)))
        cached[key] = image
        return image

    def _collect_rewards(self):
        popups = getattr(self.world, "reward_popups", None)
        if not popups:
            self._floaters = [
                item for item in self._floaters
                if self.world.time - item["born"] <= 1.05
            ]
            return
        now = float(self.world.time)
        pending = list(popups)
        popups.clear()
        for item in pending:
            born = float(item.get("time", now))
            if now - born > 1.05:
                continue
            ident = int(item["id"])
            slot = sum(1 for floater in self._floaters if floater["id"] == ident)
            self._floaters.append({
                "id": ident,
                "amount": float(item["amount"]),
                "born": born,
                "slot": slot,
                "anchor": None,
            })
        self._floaters = [item for item in self._floaters if now - item["born"] <= 1.05]

    def _draw_ore_health(self, surface):
        if not getattr(self, "_ore_labels", None):
            return
        font = self._font(max(9, round(12 * self._ui_scale)), bold=True)
        pip_r = max(1.4, 2.1 * self._ui_scale)
        gap = pip_r * 2.4
        for center, radius, charges, fill in self._ore_labels:
            shown = max(0, min(config.ORE_CHARGES, int(charges)))
            total = config.ORE_CHARGES
            row_w = gap * (total - 1)
            top = center[1] - radius - pip_r * 2.2 - font.get_height() - 5
            text = font.render(str(shown), True, (255, 255, 255))
            shade = font.render(str(shown), True, (20, 22, 24))
            tx = center[0] - text.get_width() * 0.5
            ty = top
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                surface.blit(shade, (int(round(tx + dx)), int(round(ty + dy))))
            surface.blit(text, (int(round(tx)), int(round(ty))))
            pip_y = ty + text.get_height() + pip_r + 1
            left = center[0] - row_w * 0.5
            for index in range(total):
                px = left + index * gap
                color = fill if index < shown else (90, 90, 90)
                pygame.draw.circle(surface, (30, 30, 30), (px, pip_y), pip_r + 0.6)
                pygame.draw.circle(surface, color, (px, pip_y), pip_r)

    def _draw_floaters(self, surface, arena):
        if not self._floaters:
            return
        now = float(self.world.time)
        font = self._font(max(11, round(15 * self._ui_scale)), bold=True)
        tanks = {tank.ident: tank for tank in self.world.tanks if tank.alive}
        for floater in self._floaters:
            age = now - floater["born"]
            if age < 0.0 or age > 1.0:
                continue
            shown = self._shown.get(("tank", floater["id"]))
            if shown is None and floater["id"] in tanks:
                shown = (float(tanks[floater["id"]].pos[0]), float(tanks[floater["id"]].pos[1]))
            if shown is not None:
                floater["anchor"] = shown
            anchor = floater["anchor"]
            if anchor is None:
                continue
            sx, sy = self._to_screen(arena, anchor)
            rise = (40.0 + age * 36.0) * self._ui_scale + floater["slot"] * (font.get_height() + 3)
            amount = floater["amount"]
            if amount > 0:
                label = f"+{amount:.2f}"
                color = (102, 187, 106)
            else:
                label = f"−{abs(amount):.2f}"
                color = (229, 80, 74)
            plate = font.render(label, True, color)
            shade = font.render(label, True, (20, 22, 24))
            ghost = pygame.Surface(
                (plate.get_width() + 2, plate.get_height() + 2), pygame.SRCALPHA,
            )
            for dx, dy in ((0, 0), (2, 0), (0, 2), (2, 2), (1, 0), (0, 1)):
                ghost.blit(shade, (dx, dy))
            ghost.blit(plate, (1, 0))
            ghost.set_alpha(max(0, min(255, int(255 * (1.0 - age)))))
            x = sx - ghost.get_width() * 0.5
            y = sy - rise - ghost.get_height()
            x = min(max(x, arena.left + 2), arena.right - ghost.get_width() - 2)
            y = min(max(y, arena.top + 2), arena.bottom - ghost.get_height() - 2)
            surface.blit(ghost, (int(round(x)), int(round(y))))

    def _draw_label(self, surface, arena, text, cx, above):
        image = self._label_image(text)
        width, height = image.get_size()
        x = cx - width * 0.5
        y = above - (2.0 + 2.0) * self._ui_scale - height
        x = min(max(x, arena.left + 2), arena.right - width - 2)
        y = min(max(y, arena.top + 2), arena.bottom - height - 2)
        surface.blit(image, (int(round(x)), int(round(y))))

    def _draw_hud(self, surface):
        if self.world.mode == "manual":
            species = self.manual_tank.species if self.manual_tank is not None else 0
            alive = sum(tank.alive and tank.species == species for tank in self.world.tanks)
            alive_text = f"{alive}/12"
            mode = "Ручной · обучение выкл."
        else:
            alive_text = f"{len(self.world.alive_tanks())}/{config.POPULATION_PER_SPECIES * 3}"
            mode = {"train": "Обучение", "random": "Случайные"}.get(self.world.mode, self.world.mode)
        text = (
            f"{mode}  {self.world.time:.0f} с  живые {alive_text}  "
            f"жилы {self.world.ore_alive_count()}  "
            f"пузыри {self.world.fuel_alive_count()}  "
            f"мат {self.world.floating_material():.0f}"
        )
        bar = self._header_rect.clip(self._arena_rect)
        pygame.draw.rect(surface, (236, 236, 236), bar)
        pygame.draw.line(surface, ARENA_EDGE, (bar.left, bar.bottom - 1), (bar.right, bar.bottom - 1))
        clip_edges = [rect.left for rect, _key, _label in self._command_buttons]
        clip_edges.extend(rect.left for rect in self._button_rects)
        clip_right = (
            min(clip_edges) - max(4, round(6 * self._ui_scale))
            if clip_edges else self._header_rect.right
        )
        clip = pygame.Rect(
            self._header_rect.left,
            self._header_rect.top,
            max(1, clip_right - self._header_rect.left),
            self._header_rect.height,
        )
        font = self._font_fitting_width(text, 15, max(8, clip.width - 8), max(12, bar.height - 4), bold=True)
        image = font.render(text, True, HUD_TEXT)
        halo = font.render(text, True, HUD_HALO)
        x = self._header_rect.left + max(4, round(6 * self._ui_scale))
        y = self._header_rect.top + (self._header_rect.height - image.get_height()) * 0.5
        previous = surface.get_clip()
        surface.set_clip(clip)
        ix, iy = int(round(x)), int(round(y))
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            surface.blit(halo, (ix + dx, iy + dy))
        surface.blit(image, (ix, iy))
        surface.set_clip(previous)

        label_font = self._font_fitting(13, max(10, self._button_rects[0].height - 4), bold=True)
        for rect, key, label in self._command_buttons:
            if key == "networks":
                fill, ink, border = (118, 92, 176), (255, 255, 255), (72, 52, 120)
            elif key == "pause" and self.paused:
                fill, ink, border = (255, 255, 255), (24, 28, 32), (24, 28, 32)
            else:
                fill, ink, border = (58, 64, 70), (236, 240, 242), (24, 28, 32)
            radius = max(2, round(3 * self._ui_scale))
            pygame.draw.rect(surface, fill, rect, border_radius=radius)
            pygame.draw.rect(surface, border, rect, max(1, round(self._ui_scale)), border_radius=radius)
            text = label_font.render(label, True, ink)
            surface.blit(text, text.get_rect(center=rect.center))
        for rect, speed in self._buttons:
            active = speed == self._speed
            if active:
                fill, ink, border = (255, 255, 255), (24, 28, 32), (24, 28, 32)
            else:
                fill, ink, border = (58, 64, 70), (236, 240, 242), (24, 28, 32)
            pygame.draw.rect(surface, fill, rect, border_radius=max(2, round(3 * self._ui_scale)))
            pygame.draw.rect(
                surface, border, rect,
                max(2, round(2 * self._ui_scale)) if active else max(1, round(self._ui_scale)),
                border_radius=max(2, round(3 * self._ui_scale)),
            )
            label = label_font.render(f"{speed}×", True, ink)
            surface.blit(label, label.get_rect(center=rect.center))

    def draw(self):
        self._layout()
        self._collect_rewards()
        self._sync_slots()
        self._shown_live = set()
        self._tank_hits = []
        self._row_hits = []
        self.screen.fill((16, 18, 20))
        panels = self._panel_rects
        if self.world.mode == "manual":
            species = self.manual_tank.species if self.manual_tank is not None else 0
            self._panel(self.screen, panels[0], species)
            for rect in panels[1:]:
                pygame.draw.rect(self.screen, config.PANEL_BG, rect)
        else:
            for species, rect in enumerate(panels):
                self._panel(self.screen, rect, species)
        self._draw_arena(self.screen, self._arena_rect)
        self._draw_hud(self.screen)
        self._shown = {key: pos for key, pos in self._shown.items() if key in self._shown_live}
        if self._owns_display and pygame.display.get_surface() is self.screen:
            pygame.display.flip()

    def run(self, *, manual_tank=None):
        self.manual_tank = manual_tank
        if manual_tank is not None:
            self.selected_id = manual_tank.ident
        while self.running:
            steps = self.frame_steps()
            self.apply_commands()
            for _ in range(steps):
                self.world.step()
            self.draw()
        if self._owns_display:
            pygame.quit()
