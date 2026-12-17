from __future__ import annotations

BALANCE_VERSION = 1

FPS = 60
DECISION_HZ = 10
DECISION_TICKS = 6
DT = 1.0 / FPS

ARENA_SIZE = 1600

TANK_RADIUS = 16.0
TANK_MASS = 1.0
BARREL_LENGTH = 25.0
BARREL_WIDTH = 10.0

THRUST_ACCEL = 300.0
LINEAR_DRAG = 2.0
MAX_SPEED = 150.0
TURN_RATE = 240.0

TANK_RESTITUTION = 0.25
ORE_RESTITUTION = 0.25

BULLET_RADIUS = 3.0
BULLET_SPEED = 400.0
BULLET_LIFETIME = 1.2
BULLET_DAMAGE = 12.0
# A hit takes a fifth of a full bar. The score is that loss at the health price,
# not a separate collision fee. Stray shots use the two knobs below.
BULLET_HP_FRACTION = 0.2
AMBIENT_BULLET_INTERVAL = 2.0
AMBIENT_BULLET_SPEED = 200.0
# How far past the arena edge a stray bullet stays drawn before it is gone.
AMBIENT_BULLET_PAST = 48.0

SHOT_COOLDOWN = 1.5
SHOT_FUEL_COST = 0.45
SHOT_RECOIL = 12.0
SHOT_HP = 1.0

# Lightning stays inside three body radii. The ring still sees one radius farther.
# One press spends two material and may strike the two nearest bodies.
BOLT_RADIUS = 3.0 * TANK_RADIUS
BOLT_COOLDOWN = 1.0
BOLT_SPEED = 600.0
BOLT_MATERIAL = 2.0
# The strike lands quickly. The picture stays this long so the bolt can be seen.
BOLT_FLASH = 0.45

START_HP = 100.0
# Idle health drain. One point every 5 seconds, priced as ordinary damage.
HUNGER_INTERVAL = 5.0
HUNGER_HP = 1.0

START_FUEL = 80.0
START_MATERIAL = 0.0

RESPAWN_HP = 100.0
RESPAWN_FUEL = 80.0
RESPAWN_MATERIAL = 0.0

TANK_CAPACITY_HP = 100.0
TANK_CAPACITY_FUEL = 100.0
TANK_CAPACITY_MATERIAL = 12.0

BASE_FUEL_RATE = 0.25
THRUST_FUEL_RATE = 0.75
TURN_FUEL_RATE = 0.04

HEAL_MATERIAL_COST = 1.0
HEAL_AMOUNT = 15.0
HEAL_COOLDOWN = 1.0

SPLIT_MATERIAL_COST = 4.0
SPLIT_MIN_FUEL = 31.0
SPLIT_MIN_HP = 26.0
SPLIT_PARENT_HP_COST = 25.0
SPLIT_PARENT_FUEL_COST = 20.0
SPLIT_EXTRA_FUEL_COST = 10.0
SPLIT_CHILD_HP = 25.0
SPLIT_CHILD_FUEL = 20.0
SPLIT_COOLDOWN = 8.0

ORE_VEINS = 7
ORE_FIELD_COUNT = 3
# A bead is about 1.6 times smaller than the tank (radius 16).
ORE_RADIUS = 10.0
ORE_BITE_RADIUS = 16.0
ORE_BLOB_MIN = 40
ORE_BLOB_MAX = 64
ORE_BLOB_SPAN = (48.0, 90.0)
ORE_CHARGES = 4
ORE_RESPAWN_TIME = 12.0
# Clear gap between silhouettes of one colored group. Growth can close it.
ORE_CLUSTER_GAP = (18.0, 56.0)
ORE_CLUSTER_CHANCE = 0.8
# Living veins gain discs on this cadence. A brand-new vein is 1-12 discs.
ORE_GROW_INTERVAL = 12.0
ORE_GROW_MAX = 80
ORE_GROW_REACH = 200.0
ORE_NEW_INTERVAL = 30.0
ORE_NEW_CAP = 16
ORE_DROP_RADIUS = 6.0
ORE_DROP_SPEED = 30.0
ORE_DROP_DRAG = 1.5
ORE_DROP_LIFETIME = 12.0
# One ore hit throws this many material motes. An empty death throws the same range.
ORE_HIT_DROP = (1, 3)
DEATH_EMPTY_DROP = (1, 3)
# Material inside this radius of a tank drifts inward and is then picked up on contact.
MATERIAL_PULL_RADIUS = 32.0
MATERIAL_PULL_ACCEL = 150.0

FUEL_BUBBLES = 64
FUEL_BUBBLE_RADIUS = 10.0
FUEL_BUBBLE_AMOUNT = 18.0
FUEL_BUBBLE_RESPAWN = 5.0
FUEL_LOOT_LIFETIME = 12.0

VISION_RADIUS = 320.0

# Network eye and the drawn cone. +-33.5 deg, radius 288.
SENSOR_DOME_HALF = 33.5
SENSOR_DOME_RADIUS = 18.0 * TANK_RADIUS
# Close disc around the hull. Four body radii, every direction.
SENSOR_RING_RADIUS = 4.0 * TANK_RADIUS
# Older forward wedge. Approach no longer uses it; it follows the wired sensor.
DOME_HALF_ANGLE = 60.0

SECTOR_COUNT = 24
SECTOR_FRONT_COUNT = 12
SECTOR_FRONT_WIDTH = 10.0
SECTOR_REAR_WIDTH = 20.0

OBSERVATION_FRAME = 162
OBSERVATION_SIZE = 87

REWARD_FUEL = 0.25
REWARD_MATERIAL = 1.0

# Shaping for closing on a piece the species can actually sense.
# Ring wire: the full disc of radius 64. Dome wire: +-33.5 deg out to 288.
# No wire for that type means no approach reward.
REWARD_APPROACH_FUEL = 0.00032
REWARD_APPROACH_MATERIAL = 0.000825

# Full speed straight at the piece the ring can see, per second.
# The away penalty uses the same default so a fly-through cancels.
REWARD_AIM = 0.15
PENALTY_AIM_AWAY = 0.15

# Full speed while no material sensor sees a piece, as score per second at full HP.
# The motion spends HP; the score is that loss times the health price.
# Below CRUISE_FREE_SPEED the blind run is free.
PENALTY_CRUISE = 0.04
CRUISE_FREE_SPEED = 20.0

# Score per HP at a full bar. Blind full speed therefore spends
# PENALTY_CRUISE / HP_PRICE_AT_FULL health per second (0.1).
# The price rises as HP falls, and stops rising at HP_PRICE_FLOOR.
HP_PRICE_AT_FULL = 0.4
HP_PRICE_FLOOR = 15.0

# Share of the health price paid back when a piece restores HP.
HEAL_HP_BONUS_SCALE = 0.1

# Dome axis, same shape as aim / aim-away. A piece sitting off the nose is free.
# Full rate is one second of turning at TURN_RATE toward the nose, or away from it.
REWARD_DOME_CENTER = 0.15
PENALTY_DOME_OFF = 0.15

# Bullet steering. Bullets live only in the close ring (wire 4 of a ring slot),
# so the shaping uses the same slots the network actually reads.
# The gap closes or opens at (bullet.vel - tank.vel) projected on the line between
# the tank and the shot, normalized by MAX_SPEED + BULLET_SPEED, and weighted by
# closeness inside the ring, exactly like approach_reward.
# dodgeBullet pays for opening the gap, chaseBullet charges for closing it.
# Own and ally shots occupy a slot but never pay or charge.
REWARD_DODGE_BULLET = 0.15
PENALTY_CHASE_BULLET = 0.20

REWARD_APPROACH_ORE = 0.00055
REWARD_APPROACH_POPUP = 0.02

REWARD_ORE_OWN = 0.5
REWARD_ENEMY_HIT = 1.0

PENALTY_FRIENDLY_DAMAGE = 1.0 / BULLET_DAMAGE
PENALTY_DAMAGE_TAKEN = 0.04

REWARD_SPLIT = 2.0
PENALTY_SPLIT_FAIL = 0.5
PENALTY_DEATH = 2.0
PENALTY_MISS = 0.05

# Old fly-by penalty. The live knobs are cruise, aim, and aimAway.
PENALTY_DRIFT = 0.005

PPO_ROLLOUT = 128
PPO_MIN_DEATH_TAIL = 16
PPO_LR = 3e-4
PPO_EPOCHS = 3
PPO_BATCH_SIZE = 32
PPO_CLIP = 0.15
PPO_GAMMA = 0.995
PPO_GAE_LAMBDA = 0.95
PPO_VALUE_COEF = 0.5
PPO_ENTROPY_COEF = 0.005
PPO_MAX_GRAD_NORM = 0.5

POPULATION_PER_SPECIES = 12
INITIAL_PER_SPECIES = 2
RESPAWN_DELAY = 3.0

MERGE_HISTORY = 32
MERGE_MIN_HISTORY = 8
MERGE_EVAL_OBSERVATIONS = 512
MERGE_MAX_KL = 0.01
MERGE_ALPHA_START = 0.1
MERGE_ALPHA_MIN = 0.001

EVALUATION_INTERVAL = 100
EVALUATION_SEEDS = 64
EVALUATION_EPISODE_LIMIT = 120.0

WINDOW_W = 1920
WINDOW_H = 1080
ARENA_RECT = (0, 0, 1080, 1080)
WORLD_HEADER_RECT = (8, 8, 1064, 32)
SPECIES_PANEL_RECTS = ((1080, 0, 840, 360), (1080, 360, 840, 360), (1080, 720, 840, 360))
PANEL_HEADER_HEIGHT = 126
PANEL_COLUMN_HEIGHT = 18
PANEL_ROW_TOP = 144
PANEL_ROW_HEIGHT = 18
BUTTON_RECTS = ((912, 8, 40, 32), (952, 8, 40, 32), (992, 8, 40, 32), (1032, 8, 40, 32))

ARENA_SCALE = 0.675

PANEL_BG = (37, 43, 48)
PANEL_ALT_BG = (41, 47, 52)
PANEL_TEXT = (237, 241, 243)
PANEL_EVAL_BG = (48, 55, 61)

SPECIES_COLORS = ((241, 78, 84), (0, 178, 225), (86, 214, 92))
SPECIES_NAMES = ("1 слой", "2 слоя", "3 слоя")