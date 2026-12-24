const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
let ink = ctx;

const FUEL_FILL = "#ffa82e";
const FUEL_EDGE = "#ba6810";
const FUEL_SHINE = "#ffdc96";
const MATERIAL_FILL = "#e8bc3e";
const MATERIAL_EDGE = "#946c18";
const LURE_INK = "#38d6f2";
const LURE_DEEP = "#0b3d4a";
const BAR_HP = "#81c784";
const BAR_FUEL = "#e6b85c";
const BAR_MAT = "#79b8d8";
const BAR_TRACK = "#2e3236";

let fov = 1.8;
let followFov = 1.8;
let camX = 800;
let camY = 800;
let goalX = 800;
let goalY = 800;
let followId = null;
let teachingId = null;
const driveKeys = new Set();
let freeLook = false;
const panKeys = new Set();
let curr = null;
const scoreHistory = new Map();
let scoreSampleAt = 0;
let ledgerBottom = 100;
let brushPanelLatched = false;
const RATE_WINDOW = 120;
let prev = null;
let arrived = 0;
let gap = 50;

let connected = false;
let lastFrame = performance.now();
let gridPattern = null;
let gridSize = 0;

const hits = { buttons: [], rows: [], tanks: [], map: null, cards: [], sliders: [], panels: [], brushes: [], envs: [], nets: [] };

const GEN_SLIDERS = [
  { key: "newEvery", label: "Новые жилы", min: 2, max: 120, step: 1, invert: true, text: (value) => "раз в " + value + " с" },
  { key: "cluster", label: "Рядом с жилой", min: 0, max: 1, step: 0.05, invert: false, text: (value) => Math.round(value * 100) + "%" },
  { key: "growEvery", label: "Рост старой", min: 2, max: 60, step: 1, invert: true, text: (value) => "раз в " + value + " с" },
  { key: "oreCap", label: "Потолок жил", min: 7, max: 32, step: 1, invert: false, text: (value) => String(value) },
];
const GEN_FALLBACK = { newEvery: 30, cluster: 0.8, growEvery: 12, oreCap: 16, matFloor: 8 };

let tool = "look";
let toolSpecies = 0;
let brushDrag = null;
let painting = false;
let lastPaint = null;
let swallowClick = false;
let pointerX = -1;
let pointerY = -1;
let pointerOn = false;
let sliderDrag = null;

// The cursor lure: one phantom mote the tanks read as material.
const lure = { on: false, knob: false, x: 0, y: 0, sent: 0, trail: [], seers: [] };

function resize() {
  const dpr = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(window.innerWidth * dpr));
  const height = Math.max(1, Math.round(window.innerHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    gridPattern = null;
    if (curr && freeLook && goalX === curr.arena/2 && goalY === curr.arena/2) fov = fitFov(curr.arena);
  }
}

function windowScaling() {
  const height = canvas.clientHeight / 1080;
  const width = canvas.clientWidth / 1920;
  return width < height ? height : width;
}

function driving(snap) {
  return window.localArena && followId != null &&
    (snap?.teacher === followId || (snap?.mode === "manual" && snap.tanks[0]?.id === followId));
}

// Limit repeated copies at extreme zoom-out. The overview keeps its own zoom.
function minZoom() {
  return driving(curr) ? Math.max(canvas.clientWidth, canvas.clientHeight) / (2 * curr.arena * windowScaling()) : .15;
}

function scalingFactor() {
  return cssScale() * (window.devicePixelRatio || 1);
}

function cssScale() {
  return Math.max(minZoom(), fov) * windowScaling();
}

// Offset only the current drawing pass, never the simulation or pointer.
let tileX = 0, tileY = 0;
function worldToDevice(x, y) {
  const scale = scalingFactor();
  return [
    canvas.width / 2 + (x + tileX - camX) * scale,
    canvas.height / 2 + (y + tileY - camY) * scale,
  ];
}

function worldToCss(x, y) {
  const dpr = window.devicePixelRatio || 1;
  const point = worldToDevice(x, y);
  return [point[0] / dpr, point[1] / dpr];
}

function screenPoint(x, y) {
  const dpr = window.devicePixelRatio || 1;
  const scale = scalingFactor();
  return [
    camX + (x * dpr - canvas.width / 2) / scale,
    camY + (y * dpr - canvas.height / 2) / scale,
  ];
}

function cssToWorld(x, y) {
  const point = screenPoint(x, y);
  return driving(curr) ? point.map(v => wrapCoord(v, curr.arena)) : point;
}

function lerpAngle(a, b, t) {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}

function wrapDelta(delta, arena) {
  const size = arena || 1600;
  return ((delta + size / 2) % size + size) % size - size / 2;
}

function wrapCoord(value, arena) {
  const size = arena || 1600;
  return ((value % size) + size) % size;
}

function mixList(list, previous, t, arena) {
  const prior = new Map();
  for (const item of previous || []) prior.set(item.id, item);
  return (list || []).map((item) => {
    const old = prior.get(item.id);
    if (!old) return item;
    const copy = Object.assign({}, item);
    if (item.species < 0 || item.straight) {
      copy.x = old.x + (item.x - old.x) * t;
      copy.y = old.y + (item.y - old.y) * t;
      if (item.x0 != null && old.x0 != null) {
        copy.x0 = old.x0 + (item.x0 - old.x0) * t;
        copy.y0 = old.y0 + (item.y0 - old.y0) * t;
      }
    } else {
      copy.x = wrapCoord(old.x + wrapDelta(item.x - old.x, arena) * t, arena);
      copy.y = wrapCoord(old.y + wrapDelta(item.y - old.y, arena) * t, arena);
    }
    if (item.angle != null && old.angle != null) {
      copy.angle = lerpAngle(old.angle, item.angle, t);
    }
    if (item.sawPower && item.sawAngle != null && old.sawAngle != null)
      copy.sawAngle = lerpAngle(old.sawAngle, item.sawAngle, t);
    return copy;
  });
}

function blend(t) {
  if (!curr) return null;
  return {
    snap: curr,
    effectTick: curr.ticks + (curr.paused ? 0 : t * Math.min(4, Math.max(0, curr.ticks - (prev?.snap.ticks ?? curr.ticks)))),
    tanks: mixList(curr.tanks, prev && prev.tanks, t, curr.arena),
    bullets: mixList(curr.bullets, prev && prev.bullets, t, curr.arena),
    bolts: mixList(curr.bolts, prev && prev.bolts, t, curr.arena),
    ores: mixList(curr.ores, prev && prev.ores, t, curr.arena),
    loot: mixList(curr.loot, prev && prev.loot, t, curr.arena),
  };
}

function displayedBlend() {
  const t = Math.min(1, (performance.now() - arrived) / (gap || 50));
  return blend(curr && prev ? t : 1);
}

function ingest(snap) {
  if (!snap || !Array.isArray(snap.tanks)) return;
  if (curr && curr.arena===snap.arena && curr.env?.id === snap.env?.id && snap.time >= curr.time) {
    const t = Math.min(1, (performance.now() - arrived) / (gap || 50));
    const shown = blend(t);
    prev = shown;
    gap = Math.min(250, Math.max(16, performance.now() - arrived));
  } else {
    prev = null;
    gap = 50;
    // On a partial survey the map centre is often completely dark. Open at the launch site.
    const launch = snap.env?.id?.startsWith("chart-") && snap.tanks[0];
    camX = goalX = launch?.x ?? snap.arena / 2;
    camY = goalY = launch?.y ?? snap.arena / 2;
  }
  arrived = performance.now();
  const newWorld = !curr || curr.arena!==snap.arena || curr.env?.id !== snap.env?.id;
  const manualStart = snap.mode === "manual" && curr?.mode !== "manual";
  curr = snap;
  if (window.localArena && newWorld) showWholeWorld();
  if (window.localArena && snap.tanks.length && (manualStart || (newWorld && snap.mode === "manual"))) followTank(snap.tanks[0].id);
  const store = (location.origin==="http://localhost:4181"?"terrain-v2-":"")+"diep-score-history-" + (snap.env?.id || "arena");
  if (store !== SCORE_STORE) {
    SCORE_STORE = store;
    scoreHistory.clear();
    loadScoreHistory();
  }
  noteScores(snap);
  const teacher = snap.teacher ?? null;
  if (teacher !== teachingId) {
    driveKeys.clear();
    if (teacher != null) followTank(teacher);
  }
  teachingId = teacher;
  if (window.studio) window.studio.sync(snap);
  if (!freeLook) {
    const alive = snap.tanks.some((tank) => tank.id === followId);
    if (!alive && window.localArena && snap.mode !== "manual") showWholeWorld();
    else if (!alive) followId = snap.tanks.length ? snap.tanks[0].id : null;
  }
  window.followedTankId = freeLook ? null : followId;
}

function send(message) {
  window.arena.send(message);
}
window.arena = {
  speciesFacts,
  paintUnit,
  followTank, showWholeWorld,
  camera(saved){
    if(saved && [saved.x,saved.y,saved.zoom].every(Number.isFinite)&&saved.zoom>0){

      if(curr?.tanks.some(t=>t.id===saved.id))followTank(saved.id)
      else showWholeWorld()
      camX=goalX=saved.x;camY=goalY=saved.y;fov=saved.zoom;
    }
    return {x:goalX,y:goalY,zoom:fov,id:window.followedTankId};
  },
  brushState() {return {tool,index:toolSpecies}},
  pickBrush(kind,index) {
    this.clearBrush();
    tool = kind;
    toolSpecies = index;
  },
  dropBrush(x,y) {
    if (tool !== "look" && tool !== "lure" && !overChrome(x,y)) {
      lastPaint = null;
      paintAt(tool, toolSpecies, x, y, true);
      lastPaint = null;
    }
  },
  clearBrush() {
    tool = "look";
    painting = false;
    brushDrag = null;
  },
  series(index, rate) {
    const points = (scoreHistory.get(index) || []).slice(-180);
    return points.map((p,i) => rate ? scoreSpeed(points,i) : p.score).filter(Number.isFinite);
  },
  ingest, cssToWorld, overChrome, send() {}, ready() { connected = true; } };
window.worldSend = send;

function lureKnob(on) {
  const rows = (curr && curr.sheet && curr.sheet.factors) || [];
  const row = rows.find((item) => item.key === "lure");
  send({
    op: "knob",
    group: "factors",
    key: "lure",
    on: on,
    value: row ? Number(row.value) : 1,
  });
}

function lureSeers(snap, tanks, point) {
  const arena = snap.arena || 1600;
  const ringR = snap.ring || 0;
  const domeR = snap.vision || 0;
  const half = (snap.dome || 0) * Math.PI / 180;
  const found = [];
  tanks.forEach((tank) => {
    const kit=tankRecipe(snap,tank.species).kit,ringR=kit?.ring??snap.ring,domeR=kit?.dome??snap.vision,half=(kit?.arc/2||snap.dome)*Math.PI/180;
    const sense = materialSense(snap, tank.species, 3, 3);
    if (!sense.ring && !sense.dome) return;
    const dx = wrapDelta(point.x - tank.x, arena);
    const dy = wrapDelta(point.y - tank.y, arena);
    const dist = Math.hypot(dx, dy);
    let mode = null;
    if (sense.ring && dist <= ringR) mode = "круг";
    else if (sense.dome && dist <= domeR) {
      const bearing = Math.atan2(dy, dx) - (tank.angle || 0);
      const wrapped = Math.atan2(Math.sin(bearing), Math.cos(bearing));
      if (Math.abs(wrapped) <= half + 1e-4) mode = "купол";
    }
    if (!mode) return;
    found.push({ tank, dist, mode });
  });
  found.sort((a, b) => a.dist - b.dist);
  return found;
}

function updateLure(now) {
  const active = tool === "lure" && pointerOn && !!curr && !overChrome(pointerX, pointerY);
  if (!active) {
    if (lure.knob) {
      lureKnob(false);
      lure.knob = false;
    }
    lure.on = false;
    lure.seers = [];
    lure.trail.length = 0;
    return;
  }
  const world = cssToWorld(pointerX, pointerY);
  lure.x = world[0];
  lure.y = world[1];
  lure.on = true;
  if (!lure.knob) {
    lureKnob(true);
    lure.knob = true;
  }
  if (now - lure.sent >= 40) {
    lure.sent = now;
    send({ op: "place", kind: "material", x: lure.x, y: lure.y });
    lure.trail.push({ x: lure.x, y: lure.y, t: now });
  }
  while (lure.trail.length && now - lure.trail[0].t > 700) lure.trail.shift();
  while (lure.trail.length > 48) lure.trail.shift();
}

function materialSense(snap, species, ringOffset, domeOffset) {
  if (ringOffset == null) ringOffset = 3;
  if (domeOffset === undefined) domeOffset = 3;
  const recipe = tankRecipe(snap, species);
  const wires = recipe.wires;
  if (!Array.isArray(wires)) {
    return {
      ring: recipeHas(recipe.inputs, "ring"),
      dome: domeOffset != null && recipeHas(recipe.inputs, "dome"),
    };
  }
  let ring = false;
  let dome = false;
  wires.forEach((index) => {
    if (index >= 60 && index < 87 && (index - 60) % 9 === ringOffset) ring = true;
    if (domeOffset != null && index >= 0 && index < 21 && index % 7 === domeOffset) dome = true;
  });
  return { ring, dome };
}

function materialSeers(item, tanks, snap, ringOffset, domeOffset) {
  const arena = snap.arena || 1600;
  const ringR = snap.ring || 0;
  const domeR = snap.vision || 0;
  const half = (snap.dome || 0) * Math.PI / 180;
  const found = [];
  tanks.forEach((tank) => {
    const kit=tankRecipe(snap,tank.species).kit,ringR=kit?.ring??snap.ring,domeR=kit?.dome??snap.vision,half=(kit?.arc/2||snap.dome)*Math.PI/180;
    const sense = materialSense(snap, tank.species, ringOffset, domeOffset);
    if (!sense.ring && !sense.dome) return;
    const dx = wrapDelta(item.x - tank.x, arena);
    const dy = wrapDelta(item.y - tank.y, arena);
    const dist = Math.hypot(dx, dy);
    let seen = sense.ring && dist <= ringR;
    if (!seen && sense.dome && dist <= domeR) {
      const bearing = Math.atan2(dy, dx) - (tank.angle || 0);
      const wrapped = Math.atan2(Math.sin(bearing), Math.cos(bearing));
      seen = Math.abs(wrapped) <= half + 1e-4;
    }
    if (!seen) return;
    const color = (snap.colors && snap.colors[tank.species]) || "#888888";
    found.push({
      color,
      dist,
      face: Math.atan2(-dy, -dx),
    });
  });
  found.sort((a, b) => a.dist - b.dist);
  const kept = [];
  found.forEach((seer) => {
    if (kept.some((item) => item.color === seer.color)) return;
    kept.push(seer);
  });
  return kept;
}

function materialStyle(ctx, item, tanks, snap, ringOffset, domeOffset, plain, radius) {
  const seers = materialSeers(item, tanks, snap, ringOffset, domeOffset);
  const reach = radius || snap.matR || 6;
  if (!seers.length) return plain || { edge: MATERIAL_EDGE, fill: MATERIAL_FILL };
  if (seers.length === 1) return { edge: shade(seers[0].color, 0.45), fill: seers[0].color };
  if (seers.length === 2) {
    const left = seers[0];
    const right = seers[1];
    const gradient = ctx.createLinearGradient(
      item.x + Math.cos(left.face) * reach,
      item.y + Math.sin(left.face) * reach,
      item.x + Math.cos(right.face) * reach,
      item.y + Math.sin(right.face) * reach,
    );
    gradient.addColorStop(0, left.color);
    gradient.addColorStop(1, right.color);
    return { edge: gradient, fill: gradient };
  }
  const start = seers[0].face;
  const gradient = ctx.createConicGradient(start, item.x, item.y);
  const turns = seers.map((seer) => {
    let turn = seer.face - start;
    while (turn < 0) turn += Math.PI * 2;
    while (turn >= Math.PI * 2) turn -= Math.PI * 2;
    return { turn, color: seer.color };
  }).sort((a, b) => a.turn - b.turn);
  const stops = [];
  turns.forEach((item, index) => {
    const prev = index === 0 ? turns[turns.length - 1].turn - Math.PI * 2 : turns[index - 1].turn;
    const next = index === turns.length - 1 ? turns[0].turn + Math.PI * 2 : turns[index + 1].turn;
    const left = (prev + item.turn) / 2;
    const right = (item.turn + next) / 2;
    const blend = Math.min(0.35, (right - left) * 0.28);
    [left + blend, right - blend].forEach((angle) => {
      let offset = angle / (Math.PI * 2);
      offset = ((offset % 1) + 1) % 1;
      stops.push({ offset, color: item.color });
    });
  });
  stops.sort((a, b) => a.offset - b.offset);
  let last = -1;
  stops.forEach((stop) => {
    const offset = Math.max(0, Math.min(0.999, stop.offset));
    if (offset <= last) return;
    gradient.addColorStop(offset, stop.color);
    last = offset;
  });
  return { edge: gradient, fill: gradient };
}

function bulletColor(snap, bullet) {
  if (bullet.species >= 0 && snap.colors && snap.colors[bullet.species]) return snap.colors[bullet.species];
  return "#2c3440";
}

const {shade, withAlpha, recipeHas} = window.tankArt;

function darkField() {
  return window.localArena && document.documentElement.dataset.field !== "light";
}

function glow(ctx, item, color, radius) {
  if (darkField()) window.tankArt.glow(ctx, item, color, radius);
}

let gridDark;
function ensureGrid(size) {
  if (gridDark !== darkField()) gridPattern = null;
  gridDark = darkField();
  if (gridPattern && gridSize === size) return gridPattern;
  const tile = document.createElement("canvas");
  tile.width = size;
  tile.height = size;
  const tileCtx = tile.getContext("2d");
  tileCtx.strokeStyle = gridDark ? "#91b5cc" : "#000";
  tileCtx.lineWidth = 1;
  tileCtx.beginPath();
  tileCtx.moveTo(0.5, 0);
  tileCtx.lineTo(0.5, size);
  tileCtx.moveTo(0, 0.5);
  tileCtx.lineTo(size, 0.5);
  tileCtx.stroke();
  gridSize = size;
  gridPattern = ctx.createPattern(tile, "repeat");
  return gridPattern;
}

function polygon(x, y, radius, sides, rotation) {
  ctx.beginPath();
  for (let index = 0; index < sides; index += 1) {
    const angle = rotation + index * Math.PI * 2 / sides;
    const px = x + Math.cos(angle) * radius;
    const py = y + Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function halo(text, x, y, fill, size, align, baseline) {
  ctx.font = "700 " + size + "px Segoe UI, sans-serif";
  ctx.textAlign = align || "center";
  ctx.textBaseline = baseline || "middle";
  ctx.fillStyle = "rgba(12,14,16,0.9)";
  ctx.fillText(text, x + 1, y);
  ctx.fillText(text, x - 1, y);
  ctx.fillText(text, x, y + 1);
  ctx.fillText(text, x, y - 1);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function roundRect(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function visible(x, y, pad) {
  const point = worldToDevice(x, y);
  return point[0] > -pad && point[1] > -pad && point[0] < canvas.width + pad && point[1] < canvas.height + pad;
}

function fitFov(arena) {
  if (window.localArena) {
    const width = canvas.clientWidth;
    const available = width >= 1180 ? width - 712 : width;
    return Math.max(.15, Math.min(available,canvas.clientHeight-138) / (arena*windowScaling()));
  }
  const pad = 48;
  const span = arena + pad;
  const scale = windowScaling();
  return Math.max(0.15, Math.min(
    canvas.clientWidth / (span * scale),
    canvas.clientHeight / (span * scale),
  ));
}

function followTank(id, frameSize = 0) {
  followId = id;
  window.followedTankId = id;
  freeLook = false;
  fov = frameSize ? Math.min(followFov, fitFov(frameSize)) : followFov;
}

function panBy(dx, dy, fraction) {
  if (!freeLook) followFov = fov;
  freeLook = true;
  followId = null;
  window.followedTankId = null;
  const view = viewSize();
  const step = Math.max(view.w, view.h) * fraction;
  const len = Math.hypot(dx, dy) || 1;
  camX += (dx / len) * step;
  camY += (dy / len) * step;
  goalX = camX;
  goalY = camY;
}

function showWholeWorld() {
  if (!freeLook) followFov = fov;
  freeLook = true;
  followId = null;
  window.followedTankId = null;
  if (!curr) return;
  goalX = curr.arena / 2;
  goalY = curr.arena / 2;
  fov = fitFov(curr.arena);
}

function viewTiles(snap, halfW, halfH, center) {
  if (!center && !driving(snap)) return [[0, 0]];
  const { x, y } = center ?? { x: camX, y: camY };
  const side = snap.arena, tiles = [];
  for (let j = Math.floor((y - halfH) / side); j <= Math.floor((y + halfH) / side); j++)
    for (let i = Math.floor((x - halfW) / side); i <= Math.floor((x + halfW) / side); i++)
      tiles.push([i * side, j * side]);
  return tiles;
}

function fieldGrid(ctx, snap, left, top, halfW, halfH, visual) {
  ctx.fillStyle = darkField() ? "#162231" : "#dce3e8";
  ctx.fillRect(left, top, halfW * 2 + 2, halfH * 2 + 2);
  ctx.globalAlpha = Math.min(0.12, visual * 0.11);
  ctx.fillStyle = ensureGrid(snap.grid);
  ctx.fillRect(left, top, halfW * 2 + 2, halfH * 2 + 2);
  ctx.globalAlpha = 1;
}

// Each viewport owns its transform, culling and selection. Opening a monitor
// must not move the lab camera or add hits to the underlying arena.
const mainView = { ctx, visible, get followId() { return followId; } };
function paintUnit({ ctx, w, h, cx, cy, zoom, id }, snap) {
  const halfW = w / (2 * zoom), halfH = h / (2 * zoom);
  const view = { snap, tanks: snap.tanks, loot: snap.loot, bullets: snap.bullets };
  const tanks = snap.tanks.slice().sort((a,b) => a.y - b.y);
  const tiles = viewTiles(snap, halfW + 100, halfH + 100, { x: cx, y: cy });
  ctx.translate(w / 2, h / 2);
  ctx.scale(zoom, zoom);
  ctx.translate(-cx, -cy);
  fieldGrid(ctx, snap, cx - halfW - 1, cy - halfH - 1, halfW, halfH, zoom);
  for (const [x, y] of tiles) {
    ctx.save();
    ctx.translate(x, y);
    drawGround(snap, zoom, true, ctx);
    ctx.restore();
  }
  for (const [x, y] of tiles) {
    const visible = (px, py, pad) =>
      Math.abs(px + x - cx) <= halfW + pad && Math.abs(py + y - cy) <= halfH + pad;
    const camera = { ctx, visible, followId: id };
    ctx.save();
    ctx.translate(x, y);
    if (snap.home) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(snap.home.x, snap.home.y, 40, 0, Math.PI * 2);
      ctx.fillStyle = "#5edec117";
      ctx.fill();
      ctx.lineWidth = 2 / zoom;
      ctx.strokeStyle = darkField() ? "#63e4c6" : "#147c6c";
      ctx.setLineDash([6 / zoom, 4 / zoom]);
      ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.font = "600 " + 12 / zoom + "px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("База", snap.home.x, snap.home.y + 40 + 15 / zoom);
      ctx.restore();
    }
    if (snap.marker?.active) {
      ctx.beginPath();
      ctx.arc(snap.marker.x, snap.marker.y, 12, 0, Math.PI * 2);
      ctx.strokeStyle = darkField() ? "#6ffde1" : "#006c62";
      ctx.lineWidth = 2 / zoom;
      ctx.stroke();
    }
    drawScene(view, tanks, zoom, zoom, true, camera);
    drawBullets(view, camera);
    drawBolts(view, ctx);
    ctx.restore();
  }
}

function drawWorld(view) {
  const snap = view.snap;
  const scale = scalingFactor();
  const visual = cssScale();
  const loop = driving(snap);
  const halfW = canvas.width / scale / 2, halfH = canvas.height / scale / 2;
  const tanks = view.tanks.slice().sort((a, b) => a.y - b.y);
  hits.tanks = [];
  lure.seers = lure.on ? lureSeers(snap, tanks, { x: lure.x, y: lure.y }) : [];
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, canvas.width / 2 - camX * scale, canvas.height / 2 - camY * scale);
  if (!loop) {
    ctx.fillStyle = darkField() ? "#0c131d" : "#bac5cd";
    ctx.fillRect(camX - halfW - 1, camY - halfH - 1, halfW * 2 + 2, halfH * 2 + 2);
    ctx.beginPath();
    ctx.rect(0, 0, snap.arena, snap.arena);
    ctx.clip();
  }
  fieldGrid(ctx, snap, camX - halfW - 1, camY - halfH - 1, halfW, halfH, visual);
  // Paint terrain before bodies so a neighbouring tile cannot cut a unit in half.
  let pad = Math.max(100, 160 / visual, snap.telemetry?.lidar || 0);
  if (loop) {
    for (const patch of snap.ground || []) pad = Math.max(pad, patch.r);
    for (const tank of tanks) {
      const kit = tankRecipe(snap, tank.species).kit;
      pad = Math.max(pad, kit?.ring ?? snap.ring, kit?.dome ?? snap.vision);
    }
  }
  const tiles = viewTiles(snap, halfW + pad, halfH + pad);
  for (const [x, y] of tiles) {
    ctx.save();
    ctx.translate(x, y);
    drawGround(snap, visual, loop, ctx);
    ctx.restore();
  }
  for ([tileX, tileY] of tiles) {
    ctx.save();
    ctx.translate(tileX, tileY);
    window.paintDemoGuide?.(ctx, snap, visual);
    drawScene(view, tanks, scale, visual, loop);
    ctx.restore();
  }
  ctx.restore();
  if (!loop) {
    ctx.setTransform(scale, 0, 0, scale, canvas.width / 2 - camX * scale, canvas.height / 2 - camY * scale);
    ctx.strokeStyle = darkField() ? "#40586d" : "#8393a2";
    ctx.lineWidth = 2 / scale;
    ctx.strokeRect(0, 0, snap.arena, snap.arena);
  }
  for ([tileX, tileY] of tiles) {
    ctx.setTransform(scale, 0, 0, scale, canvas.width / 2 + (tileX - camX) * scale, canvas.height / 2 + (tileY - camY) * scale);
    drawBullets(view);
    drawBolts(view, ctx);
    drawWorldHud(view);
  }
  tileX = tileY = 0;
}

function drawGround(snap, visual, loop, ctx) {
  for(const p of snap.ground||[]){
    const color=({sand:"236,175,84",moss:"64,212,153",ice:"98,174,255"})[p.kind];
    const glow=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,p.r);
    glow.addColorStop(0,"rgba("+color+",.29)");
    glow.addColorStop(1,"rgba("+color+",0)");
    ctx.fillStyle=glow;
    ctx.fillRect(p.x-p.r,p.y-p.r,p.r*2,p.r*2);
    ctx.fillStyle="rgba("+color+",.18)";
    for(let i=1;i<=p.r;i+=2){
      const a=i*2.4,r=Math.sqrt(i/p.r)*p.r*.9;
      ctx.fillRect(p.x+Math.cos(a)*r,p.y+Math.sin(a)*r,p.kind==="ice"?6:2,p.kind==="moss"?5:2);
    }
  }
  if(darkField()) window.paintTerrain?.(ctx,snap.walls,snap.arena,visual,loop);
  window.paintChartMask?.(ctx);
}

function drawScene(view, tanks, scale, visual, loop, camera = mainView) {
  const { ctx, visible, followId } = camera;
  const snap = view.snap;
  drawArenaBodies(view, 0, 0, scale, visual, tanks, camera);
  if(snap.walls?.length && !(darkField()&&window.paintTerrain)){
    const cols=snap.arena/32;
    ctx.save();
    for(const id of snap.walls){
      const x=id%cols*32,y=Math.floor(id/cols)*32;
      if(!visible(x,y,48))continue;
      ctx.fillStyle=darkField()?"#0a1420":"#435567";
      ctx.fillRect(x,y,32,32);
      ctx.fillStyle=darkField()?"#40576c":"#778d9e";
      ctx.fillRect(x+1,y+1,30,27);
      ctx.fillStyle=darkField()?"#7994a9":"#afc2cb";
      ctx.fillRect(x+1,y+1,30,2);
    }
    ctx.restore();
  }
  const scan=snap.telemetry,origin=scan?.lidarPose;
  if(origin&&scan.id===followId){
    ctx.save();ctx.lineWidth=1.3/visual;
    for(const input of scan.inputs){
      if(input.index<97||(input.index>=105&&input.index<131)||input.index>=147)continue;
      const start=input.index>=139?139:input.index>=131?131:97;
      const color=start===139?'#ceafff':start===131?'#ff9d46':'#58e2cd';
      const a=origin.angle+(input.index-start)*Math.PI/4,d=scan.lidar*(1-input.value);
      const dx=Math.cos(a)*d,dy=Math.sin(a)*d;
      ctx.strokeStyle=input.value?color+"cc":"#66c6e14a";
      const offsetsX = loop ? [0] : [0, dx < 0 ? snap.arena : -snap.arena];
      const offsetsY = loop ? [0] : [0, dy < 0 ? snap.arena : -snap.arena];
      for(const ox of offsetsX) for(const oy of offsetsY){
        const x=origin.x+ox,y=origin.y+oy;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+dx,y+dy);ctx.stroke();
        if(input.value){ctx.fillStyle=color;ctx.beginPath();ctx.arc(x+dx,y+dy,3/visual,0,Math.PI*2);ctx.fill()}
      }
    }
    ctx.restore();
  }
  if(snap.operator){
    const o=snap.operator;
    ctx.save();
    ctx.translate(o.x,o.y);
    ctx.rotate(o.angle);
    if(snap.piloting){
      ctx.beginPath();ctx.arc(0,0,576,0,Math.PI*2);
      ctx.strokeStyle="#65e7d578";ctx.lineWidth=1/visual;ctx.stroke();
    }
    ctx.lineWidth=2/visual;
    ctx.fillStyle="#132637";
    ctx.strokeStyle="#bdfcf0";
    ctx.beginPath();ctx.arc(0,0,17,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.beginPath();ctx.arc(0,0,11,0,Math.PI*2);ctx.strokeStyle="#50e5cb";ctx.stroke();
    ctx.fillStyle="#f1fffe";ctx.beginPath();ctx.moveTo(13,0);ctx.lineTo(-7,-8);ctx.lineTo(-3,0);ctx.lineTo(-7,8);ctx.fill();
    ctx.restore();
  }
  if (lure.on && camera === mainView) drawLureWorld(view, scale);
}

function drawWorldHud(view) {
  const snap = view.snap;
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const tank of view.tanks) {
    if (!visible(tank.x, tank.y, 80)) continue;
    drawTankHud(tank, snap, tank.id === followId);
  }
  if(snap.home){
    const [x,y]=worldToCss(snap.home.x,snap.home.y),r=40*cssScale()
    ctx.save()
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2)
    ctx.fillStyle="rgba(90,222,193,.09)";ctx.fill()
    ctx.lineWidth=2;ctx.strokeStyle=darkField()?"#63e4c6":"#147c6c"
    ctx.setLineDash([6,4]);ctx.stroke()
    halo("База · "+Number(snap.delivered.toFixed(1)),x,y+r+12,"#78efd5",12)
    ctx.restore()
  }
  drawPopups(view, 0, 0);
  if(snap.marker?.active){
    const [x,y]=worldToCss(snap.marker.x,snap.marker.y);
    ctx.save();ctx.translate(x,y);
    ctx.strokeStyle=darkField()?"#6ffde1":"#006c62";ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(0,0,12,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle=ctx.strokeStyle;ctx.fillRect(-2,-2,4,4);
    for(let i=0;i<4;i++){ctx.rotate(Math.PI/2);ctx.fillRect(9,-1,10,2)}
    ctx.restore();
  }
  if (lure.on) drawLureHud(view);
}

function drawLureWorld(view, scale) {
  const snap = view.snap;
  const now = performance.now();
  const point = { x: lure.x, y: lure.y };
  const body = snap.matR || 6;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (lure.trail.length > 1) {
    for (let index = 1; index < lure.trail.length; index += 1) {
      const a = lure.trail[index - 1];
      const b = lure.trail[index];
      if (Math.hypot(b.x - a.x, b.y - a.y) > (snap.arena || 1600) * 0.4) continue;
      const age = (now - b.t) / 700;
      ctx.globalAlpha = Math.max(0, 0.5 * (1 - age));
      ctx.strokeStyle = LURE_INK;
      ctx.lineWidth = Math.max(1.2 / scale, body * 0.5 * (1 - age));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  lure.seers.forEach((seer) => {
    const color = (snap.colors && snap.colors[seer.tank.species]) || "#888888";
    ctx.globalAlpha = seer.mode === "круг" ? 0.5 : 0.26;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1 / scale, seer.mode === "круг" ? 2.2 / scale : 1.4 / scale);
    ctx.setLineDash(seer.mode === "круг" ? [] : [7 / scale, 6 / scale]);
    ctx.beginPath();
    ctx.moveTo(seer.tank.x, seer.tank.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  });
  ctx.setLineDash([]);

  const halo = ctx.createRadialGradient(point.x, point.y, body * 0.4, point.x, point.y, body * 6);
  halo.addColorStop(0, withAlpha(LURE_INK, 0.34));
  halo.addColorStop(0.55, withAlpha(LURE_INK, 0.12));
  halo.addColorStop(1, withAlpha(LURE_INK, 0));
  ctx.globalAlpha = 1;
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(point.x, point.y, body * 6, 0, Math.PI * 2);
  ctx.fill();

  for (let ring = 0; ring < 3; ring += 1) {
    const phase = ((now / 1100) + ring / 3) % 1;
    const reach = body * (1.5 + phase * 4.2);
    ctx.globalAlpha = 0.55 * (1 - phase);
    ctx.strokeStyle = LURE_INK;
    ctx.lineWidth = Math.max(1.1 / scale, 2.4 / scale * (1 - phase));
    ctx.beginPath();
    ctx.arc(point.x, point.y, reach, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
  ctx.strokeStyle = LURE_DEEP;
  ctx.lineWidth = Math.max(1 / scale, 1.6 / scale);
  const arm = body * 2.6;
  const gapArm = body * 1.5;
  [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach((dir) => {
    ctx.beginPath();
    ctx.moveTo(point.x + dir[0] * gapArm, point.y + dir[1] * gapArm);
    ctx.lineTo(point.x + dir[0] * arm, point.y + dir[1] * arm);
    ctx.stroke();
  });

  ctx.fillStyle = MATERIAL_EDGE;
  ctx.beginPath();
  ctx.arc(point.x, point.y, body + 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = MATERIAL_FILL;
  ctx.beginPath();
  ctx.arc(point.x, point.y, body, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff3cf";
  ctx.beginPath();
  ctx.arc(point.x - body * 0.3, point.y - body * 0.32, body * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLureHud(view) {
  const snap = view.snap;
  const point = worldToCss(lure.x, lure.y);
  const lift = (snap.matR || 6) * cssScale() + 30;
  const count = lure.seers.length;
  const label = count ? "приманка · видят " + count : "приманка · никто не видит";
  ctx.font = "700 12px Segoe UI, sans-serif";
  const width = Math.max(120, ctx.measureText(label).width + 22);
  const left = point[0] - width / 2;
  const top = point[1] - lift - 22;
  roundRect(left, top, width, 22, 7);
  ctx.fillStyle = "rgba(10,20,26,0.92)";
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = withAlpha(LURE_INK, 0.8);
  ctx.stroke();
  ctx.fillStyle = count ? "#b9f4ff" : "#8ea0aa";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, point[0], top + 11);
  if (count) {
    const dots = lure.seers.slice(0, 8);
    const span = dots.length * 11;
    dots.forEach((seer, index) => {
      const color = (snap.colors && snap.colors[seer.tank.species]) || "#888888";
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(point[0] - span / 2 + index * 11 + 5.5, top + 28, 3.6, 0, Math.PI * 2);
      ctx.fill();
    });
  }
}

let coneLayer = null;

function coneLayerCanvas() {
  if (!coneLayer || coneLayer.width !== canvas.width || coneLayer.height !== canvas.height) {
    coneLayer = document.createElement("canvas");
    coneLayer.width = canvas.width;
    coneLayer.height = canvas.height;
  }
  return coneLayer;
}

function traceWedge(target, tank, radius, half) {
  target.beginPath();
  target.moveTo(tank.x, tank.y);
  for (let step = 0; step <= 16; step += 1) {
    const angle = tank.angle - half + (2 * half) * step / 16;
    target.lineTo(tank.x + Math.cos(angle) * radius, tank.y + Math.sin(angle) * radius);
  }
  target.closePath();
}

function tankRecipe(snap, species) {
  const row = snap.species && snap.species[species];
  const body = row && row.body;
  if (body && Array.isArray(body.inputs) && Array.isArray(body.outputs)) return body;
  const depth = species >= 0 && species < 3 ? species + 1 : 1;
  return {
    inputs: ["dome", "memory", "touch", "body"],
    hidden: Array.from({ length: depth }, () => 8),
    activations: Array.from({ length: depth }, () => "tanh"),
    outputs: ["fx", "fy", "turn", "fire", "divide"],
  };
}

function drawVisionCones(tanks, snap, scale, { ctx, visible }) {
  const eyed = [];
  for (const tank of tanks) {
    if (recipeHas(tankRecipe(snap, tank.species).inputs, "dome")) eyed.push(tank);
  }
  tanks = eyed;
  if (!tanks.length) return;
  if (window.localArena) {
    ctx.save();
    for (const tank of tanks) {
      const kit=tankRecipe(snap,tank.species).kit;
      const radius=kit?.dome??snap.vision;
      if (!visible(tank.x, tank.y, radius)) continue;
      const color = snap.colors[tank.species] || "#888888";
      const gradient = ctx.createRadialGradient(tank.x,tank.y,0,tank.x,tank.y,radius);
      gradient.addColorStop(0,color + "40");
      gradient.addColorStop(1,color + "09");
      traceWedge(ctx,tank,radius,(kit?.arc/2||snap.dome)*Math.PI/180);
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.strokeStyle = color + "50";
      ctx.lineWidth = 1 / scale;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  const layer = coneLayerCanvas();
  const pen = layer.getContext("2d");
  const half = snap.dome * Math.PI / 180;
  const radius = snap.vision;
  const byColor = new Map();
  for (const tank of tanks) {
    const color = snap.colors[tank.species] || "#888888";
    if (!byColor.has(color)) byColor.set(color, []);
    byColor.get(color).push(tank);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const [color, group] of byColor) {
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, layer.width, layer.height);
    pen.setTransform(scale, 0, 0, scale, canvas.width / 2 - camX * scale, canvas.height / 2 - camY * scale);
    pen.fillStyle = color;
    for (const tank of group) {
      traceWedge(pen, tank, radius, half);
      pen.fill();
    }
    ctx.globalAlpha = 0.075;
    ctx.drawImage(layer, 0, 0);
  }
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 1.15 / scale;
  for (const tank of tanks) {
    const color = snap.colors[tank.species] || "#888888";
    ctx.beginPath();
    for (let step = 0; step <= 16; step += 1) {
      const angle = tank.angle - half + (2 * half) * step / 16;
      const x = tank.x + Math.cos(angle) * radius;
      const y = tank.y + Math.sin(angle) * radius;
      if (step === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
}

function drawCloseRings(tanks, snap, scale, ctx) {
  const radius = snap.ring;
  if (!radius) return;
  const eyed = tanks.filter((tank) => recipeHas(tankRecipe(snap, tank.species).inputs, "ring"));
  if (!eyed.length) return;
  ctx.save();
  ctx.lineWidth = 1.25 / scale;
  eyed.forEach((tank) => {
    const radius=tankRecipe(snap,tank.species).kit?.ring??snap.ring;
    const color = snap.colors[tank.species] || "#e8bc3e";
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.12;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.4;
    ctx.stroke();
  });
  ctx.restore();
}

const boltLayers = new WeakMap();

function boltPath(x0, y0, x1, y1, phase, reach) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const steps = 7;
  const points = [[x0, y0]];
  for (let step = 1; step <= steps; step += 1) {
    const along = step / steps;
    const wave = Math.sin(phase + step * 1.7);
    const jag = step === steps ? 0 : (step % 2 === 0 ? 1 : -1) * reach * (0.65 + 0.35 * wave);
    points.push([x0 + dx * along + px * jag, y0 + dy * along + py * jag]);
  }
  return points;
}

function strokeBolt(ctx, points) {
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point[0], point[1]);
    else ctx.lineTo(point[0], point[1]);
  });
  ctx.stroke();
}

function drawBolts(view, ctx) {
  if (!boltLayers.has(ctx)) boltLayers.set(ctx, new Map());
  const boltFlashes = boltLayers.get(ctx);
  const now = performance.now();
  const live = new Set();
  ((view.snap && view.snap.bolts) || []).forEach((bolt) => {
    live.add(bolt.id);
    const prev = boltFlashes.get(bolt.id);
    boltFlashes.set(bolt.id, {
      id: bolt.id,
      x0: bolt.x0 != null ? bolt.x0 : bolt.x,
      y0: bolt.y0 != null ? bolt.y0 : bolt.y,
      x: bolt.x,
      y: bolt.y,
      seen: now,
      born: prev ? prev.born : now,
    });
  });
  const gone = [];
  boltFlashes.forEach((item, id) => {
    if (!live.has(id) && now - item.seen > 450) gone.push(id);
  });
  gone.forEach((id) => boltFlashes.delete(id));
  if (!boltFlashes.size) return;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  boltFlashes.forEach((item) => {
    const fading = live.has(item.id) ? 1 : Math.max(0, 1 - (now - item.seen) / 450);
    const phase = now / 38 + item.id;
    const points = boltPath(item.x0, item.y0, item.x, item.y, phase, 6.5);
    ctx.globalAlpha = 0.55 * fading;
    ctx.strokeStyle = "#6eb6ff";
    ctx.lineWidth = 7;
    strokeBolt(ctx, points);
    ctx.globalAlpha = fading;
    ctx.strokeStyle = "#f7fbff";
    ctx.lineWidth = 2.2;
    strokeBolt(ctx, points);
    const tip = points[points.length - 1];
    ctx.globalAlpha = 0.9 * fading;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(tip[0], tip[1], 3.2, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

function drawBullets(view, { ctx, visible } = mainView) {
  const snap = view.snap;
  const tanks = view.tanks || [];
  for (const bullet of view.bullets) {
    if (!visible(bullet.x, bullet.y, 24)) continue;
    const color = bullet.migo ? "#ff619f" : bulletColor(snap, bullet);
    const look = materialStyle(ctx, bullet, tanks, snap, 4, null, {
      edge: shade(color, 0.35),
      fill: color,
    }, (snap.bulletR || 3) + 0.6);
    ctx.fillStyle = look.edge;
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, snap.bulletR + 0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = look.fill;
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, snap.bulletR, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawArenaBodies(view, ox, oy, scale, visual, tanks, camera) {
  const { ctx, visible, followId } = camera;
  const snap = view.snap;
  const eyes = camera === mainView ? tanks : tanks.filter(t => t.id === followId);
  drawVisionCones(eyes, snap, scale, camera);
  drawCloseRings(eyes, snap, scale, ctx);
  if (snap.living) window.livingView?.drawLiving(ctx, snap.living, snap.livingTick, scale);
  for (const ore of snap.ores || []) {
    if (window.livingView && ore.chunks?.length) {
      if (ore.chunks.some(([x,y]) => visible(x,y,48)))
        window.livingView.drawVein(ctx, ore.chunks.map(([x,y])=>({x,y})), scale);
      continue;
    }
    const radius = ore.r || snap.oreR;
    const chunks = ore.chunks && ore.chunks.length ? ore.chunks : [[ore.x, ore.y]];
    ctx.fillStyle = shade(ore.color, 0.38);
    for (const chunk of chunks) {
      if (!visible(chunk[0], chunk[1], 48)) continue;
      ctx.beginPath();
      ctx.arc(chunk[0], chunk[1], radius + 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = shade(ore.color, 0.92);
    for (const chunk of chunks) {
      if (!visible(chunk[0], chunk[1], 48)) continue;
      ctx.beginPath();
      ctx.arc(chunk[0], chunk[1], radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const cut of snap.oreBreaks || [])
    if (visible(cut.x + ox,cut.y + oy,56))
      window.livingView?.drawOreBreak(ctx,cut,view.effectTick ?? snap.ticks,scale);
  for (const item of view.loot) {
    if (!visible(item.x + ox, item.y + oy, 40)) continue;
    if (item.spores) {
      window.livingView?.spore(ctx,item.x,item.y,scale,item.vx,item.vy);
      continue;
    }
    if (camera === mainView && item.kind !== "fuel" && lure.on
        && Math.hypot(item.x - lure.x, item.y - lure.y) < (snap.matR || 6) * 1.8) {
      continue;
    }
    if (item.kind === "fuel") {
      ctx.fillStyle = FUEL_EDGE;
      ctx.beginPath();
      ctx.arc(item.x, item.y, snap.fuelR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = FUEL_FILL;
      ctx.beginPath();
      ctx.arc(item.x, item.y, snap.fuelR - 1.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = FUEL_SHINE;
      ctx.beginPath();
      ctx.arc(item.x - snap.fuelR * 0.28, item.y - snap.fuelR * 0.32, snap.fuelR * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else {
      glow(ctx,item,"#ffd465",snap.matR * 3);
      const look = materialStyle(ctx, item, tanks, snap);
      ctx.fillStyle = look.edge;
      ctx.beginPath();
      ctx.arc(item.x, item.y, snap.matR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = look.fill;
      ctx.beginPath();
      ctx.arc(item.x, item.y, Math.max(0.5, snap.matR - 1.4), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const tank of tanks) {
    if (!visible(tank.x + ox, tank.y + oy, 80)) continue;
    glow(ctx,tank, snap.colors[tank.species] || "#888888", (tank.radius??snap.tankR) * 2.8);
    if (camera !== mainView) drawTank(tank, snap, true, ctx);
    else if (window.localArena && tanks.length>32 && tank.id!==followId) sprite(tank,snap,visual);
    else drawTank(tank,snap);
    window.livingView?.fittings(ctx,tank,tank.radius??snap.tankR,scale,tank.armor,tank.drilling,tank.healing,tank.boostAngle);
    if (tank.activePods != null && window.hullPods) {
      const kit=tankRecipe(snap,tank.species).kit;
      for(const pod of window.hullPods(kit,tank.angle)){
        if(pod.id==="compute")continue;
        const on=tank.activePods & (1<<pod.index);
        ctx.beginPath();
        ctx.arc(tank.x+pod.x,tank.y+pod.y,pod.r,0,Math.PI*2);
        ctx.fillStyle=on ? window.hullModules[pod.id].color+"44" : "#08121bd4";
        ctx.fill();
        if(tank.charging){
          ctx.strokeStyle="#ff9564";
          ctx.lineWidth=1.5/visual;
          ctx.stroke();
        }
      }
    }
    if (window.localArena && tank.id === followId) {
      ctx.strokeStyle = darkField() ? "#cafbf2" : "#21485a";
      ctx.lineWidth = 1.5 / visual;
      for (let i=0; i<4; i++) {
        ctx.beginPath();
        ctx.arc(tank.x,tank.y,(tank.radius??snap.tankR)+5/visual,i*Math.PI/2+.24,(i+1)*Math.PI/2-.24);
        ctx.stroke();
      }
    }
    if (camera !== mainView) continue;
    const css = worldToCss(tank.x + ox, tank.y + oy);
    const radius = (tank.radius??snap.tankR) * visual + 4;
    hits.tanks.push({ x: css[0], y: css[1], r: radius, id: tank.id });
  }
}

function drawPips(ore, radius, health, total) {
  const count = Math.max(1, total);
  const pip = 1.5;
  const gap = 3.6;
  const row = gap * (count - 1);
  const y = ore.y - radius - 4.5;
  for (let index = 0; index < count; index += 1) {
    const x = ore.x - row / 2 + index * gap;
    ctx.beginPath();
    ctx.fillStyle = index < ore.charges ? shade(ore.color, 0.7 + 0.3 * health) : "#5a5a5a";
    ctx.arc(x, y, pip, 0, Math.PI * 2);
    ctx.fill();
  }
}

const bodies=new Map();
let cachedAppearance;
function sprite(tank,snap,visual){
  if (cachedAppearance !== snap.species) {
    cachedAppearance=snap.species;
    const signature=JSON.stringify(snap.species.map(s=>s.body));
    if(signature!==sprite.signature){
      bodies.clear();
      sprite.signature=signature;
    }
  }
  const radius=tank.radius??snap.tankR;
  const recipe=tankRecipe(snap,tank.species);
  const mounts=recipe.kit?.mounts;
  const detail=radius*visual>=14;
  const key=tank.species+":"+(mounts||[]).join(",")+":"+radius+":"+Number(detail);
  let tile=bodies.get(key);
  const reach=radius*Math.max(mounts?1.75:1,1+snap.barrelL/snap.tankR)+10;
  if(!tile){
    tile=document.createElement("canvas");
    tile.width=tile.height=256;
    const pen=tile.getContext("2d");
    pen.translate(128,128);
    pen.scale(128/reach,128/reach);
    window.tankArt.paintHull(pen,{x:0,y:0,angle:0},recipe,snap.colors[tank.species] || "#888888",detail,snap);
    if (bodies.size>=64) bodies.clear();
    bodies.set(key,tile);
  }
  // The rotating blade is individual even when many units share a hull sprite.
  window.tankArt.paintSaw(ctx,tank,recipe,detail,snap);
  ctx.save();
  ctx.translate(tank.x,tank.y);
  ctx.rotate(tank.angle);
  ctx.drawImage(tile,-reach,-reach,2*reach,2*reach);
  ctx.restore();
}

function drawTank(tank, snap, forceDetail, ctx = ink) {
  const recipe = tankRecipe(snap, tank.species);
  const body = recipe.kit?.radius ?? snap.tankR;
  window.tankArt.paint(ctx, tank, recipe, snap.colors[tank.species] || "#888888", forceDetail === true || body * cssScale() >= 14, snap);
  if (!window.localArena && tank.id === followId) {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 2 / scalingFactor();
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body + 3.5, 0, Math.PI * 2);
    ctx.stroke();
  }
}

function paintCostume(canvas, recipe, color, angle) {
  const context = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  const heading = Number.isFinite(angle) ? angle : -Math.PI / 2;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = "#111c29";
  context.fillRect(0, 0, width, height);
  const assembling=canvas.id==="costume" && document.querySelector("#equipment details[open] .rack");
  const scale = Math.min(width, height) / (assembling ? (recipe?.kit?.radius??16)*(recipe.outputs.includes("fire")?5.6:4.3):160);
  context.setTransform(scale, 0, 0, scale, width / 2, height / 2);
  context.strokeStyle = "#263646";
  context.lineWidth = 1 / scale;
  context.beginPath();
  for (let step = -80; step <= 80; step += 20) {
    context.moveTo(step, -80);
    context.lineTo(step, 80);
    context.moveTo(-80, step);
    context.lineTo(80, step);
  }
  context.stroke();
  const paint = color || "#f14e54";
  const body = {
    kit:recipe?.kit,inputs: (recipe && recipe.inputs) || [],
    hidden: (recipe && recipe.hidden) || [8],
    activations: (recipe && recipe.activations) || ["tanh"],
    outputs: (recipe && recipe.outputs) || [],
  };
  if (body.inputs.indexOf("ring") !== -1) {
    context.save();
    context.globalAlpha = 0.18;
    context.fillStyle = paint;
    context.beginPath();
    context.arc(0, 0, Math.min(78,(body.kit?.ring??64)*.4375), 0, Math.PI * 2);
    context.fill();
    context.restore();
  }
  if (body.inputs.indexOf("dome") !== -1) {
    context.save();
    context.globalAlpha = 0.16;
    context.fillStyle = paint;
    context.beginPath();
    const half = (body.kit?.arc??67)*Math.PI/360;
    const radius = Math.min(78,(body.kit?.dome??288)*70/288);
    context.moveTo(0, 0);
    for (let step = 0; step <= 16; step += 1) {
      const turn = heading - half + (2 * half) * step / 16;
      context.lineTo(Math.cos(turn) * radius, Math.sin(turn) * radius);
    }
    context.closePath();
    context.fill();
    context.restore();
  }
  const snap = {
    colors: [paint],
    species: [{ body: body }],
    tankR: 16,
    barrelL: 25,
    barrelW: 10,
  };
  const previous = ink;
  ink = context;
  try {
    drawTank({ id: "preview", species: 0, x: 0, y: 0, angle: heading }, snap, true);
  } finally {
    ink = previous;
  }
}

function placeSpecies(species, x, y) {
  paintAt("tank", species, x, y, true);
}

window.paintCostume = paintCostume;
window.placeSpecies = placeSpecies;

function drawChip(text, x, y) {
  ctx.font = "700 15px Segoe UI, sans-serif";
  const width = Math.max(54, ctx.measureText(text).width + 16);
  const height = 22;
  const left = x - width / 2;
  const top = y - height;
  roundRect(left, top, width, height, 6);
  ctx.fillStyle = "rgba(12,14,16,0.92)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, top + height / 2);
}

function drawTankHud(tank, snap, selected) {
  const recipe = tankRecipe(snap, tank.species);
  const visual = cssScale();
  const body = Math.max((tank.radius??snap.tankR) * visual, 8);
  const point = worldToCss(tank.x, tank.y);
  const reach = recipeHas(recipe.outputs, "fire")
    ? body + (snap.barrelL / snap.tankR) * body
    : recipeHas(recipe.outputs, "drill") ? body * 1.55 : body;
  if (window.localArena) {
    if (document.body.classList.contains("focus")) return;
    const [x,y] = point;
    const bottom = y + reach + 35 > canvas.clientHeight - 76 ? y - reach - 33 : y + reach + 9;
    ctx.save();
    ctx.fillStyle = "#08111c";
    roundRect(x-15,bottom-1,30,5,2);
    ctx.fill();
    ctx.fillStyle = "#68e5be";
    ctx.fillRect(x-14,bottom,28*clamp01(tank.hp/snap.hpMax),3);
    if (selected) {
      ctx.fillStyle = "#ffcf63";
      ctx.fillRect(x-14,bottom+4,28*clamp01(tank.material/snap.matMax),2);
      if (tank.activity) drawChip(tank.activity,x,y-reach-18);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.font = "600 12px Segoe UI, sans-serif";
    ctx.fillStyle = darkField() ? "#e1ecf5" : "#142536";
    ctx.fillText(tank.name,x,bottom+(selected?9:6));
    ctx.restore();
    return;
  }
  const bars = selected ? 2 : 1;
  const barH = 4;
  const barW = Math.max(28, body * 2.1);
  const gap = 2;
  const stack = bars * barH + (bars - 1) * gap;
  const left = point[0] - barW / 2;
  const top = point[1] - reach - 10 - stack;
  const fractions = [
    clamp01(tank.hp / snap.hpMax),
    clamp01(tank.material / snap.matMax),
  ];
  const colors = [BAR_HP, BAR_MAT];
  for (let index = 0; index < bars; index += 1) {
    const y = top + index * (barH + gap);
    ctx.fillStyle = BAR_TRACK;
    ctx.fillRect(left, y, barW, barH);
    const fill = barW * fractions[index];
    if (fill > 0) {
      ctx.fillStyle = colors[index];
      ctx.fillRect(left, y, fill, barH);
    }
  }
  halo(tank.name, point[0], top - 6, "#ffffff", 13, "center", "bottom");
  if (tank.activity) {
    drawChip(tank.activity, point[0], top - 22);
  }
}

const rewardNames = {
  fullPickup: "подбор при 12/12",
  drillProgress: "распил", drillIdle: "пила вхолостую", drillOverheat: "перегрев пилы",
  drillFull: "пила при полном мешке", руда: "фрагмент добыт",
  pointProgress: "дистанция до точки", markerToward: "к маркеру", markerAway: "от маркера", markerAvoid: "к маркеру",
  markerLeave: "от маркера", markerStay: "дистанция",
  подход_материал: "к материалу", подход_руда: "к руде", от_руды: "от руды",
  ход_без_куска: "ход без материала", ход_от_куска: "ход от материала"
};

function drawRewardLabels(view) {
  const {snap, tanks} = view;
  if (!snap.popups?.length) return;
  const live = new Map(tanks.map(t => [t.id, t]));
  const groups = new Map();
  for (const p of snap.popups) {
    const age = snap.time - p.time;
    if (age < 0 || age >= 1.5 || !p.amount) continue;
    if (!groups.has(p.id)) groups.set(p.id, new Map());
    const rows = groups.get(p.id);
    // Keep opposite signs separate even if the net change is zero.
    const key = p.reason + Math.sign(p.amount);
    const prev = rows.get(key);
    rows.set(key, {event:p, age, count:(prev?.count || 0) + 1, amount:(prev?.amount || 0) + p.amount});
  }
  ctx.save();
  ctx.font = "700 13px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(6,14,24,.92)";

  for (const [id, rows] of groups) {
    const tank = live.get(id);
    const point = tank || rows.values().next().value.event;
    if (point.x == null || point.y == null) continue;
    const [x,y] = worldToCss(point.x,point.y);
    if (x < -100 || x > canvas.clientWidth+100 || y < 0 || y > canvas.clientHeight+200) continue;
    const body = Math.max(8,(tank?.radius??snap.tankR)*cssScale());
    const outputs = tank && tankRecipe(snap,tank.species).outputs;
    const reach = body * (recipeHas(outputs,"fire") ? 1 + snap.barrelL / snap.tankR : recipeHas(outputs,"drill") ? 1.55 : 1);
    const offset = id === followId || y + reach + 35 > canvas.clientHeight - 76 ? 38 : 8;
    let slot = 0;
    for (const {event,amount,age,count} of [...rows.values()].sort((a,b)=>a.age-b.age)) {
      const reason = (rewardNames[event.reason] || event.reason.replaceAll("_"," ")) +
        (event.reason === "fullPickup" && count > 1 ? " ×" + count : "");
      const value = Math.abs(amount);
      const number = value < .0005 ? "<0.001" : String(+value.toFixed(3));
      const text = reason + (amount > 0 ? " +" : " −") + number;
      const top = y - reach - offset - 16 * slot++ - 10 * age;
      ctx.globalAlpha = Math.min(1,(1.5-age)*2);
      ctx.fillStyle = amount > 0 ? "#65f397" : "#ff7777";
      ctx.strokeText(text,x,top);
      ctx.fillText(text,x,top);
    }
  }
  ctx.restore();
}

function drawPopups(view, ox, oy) {
  if (window.localArena) return drawRewardLabels(view);
  const snap = view.snap;
  const used = new Map();
  for (const popup of snap.popups || []) {
    const age = snap.time - popup.time;
    if (age < 0 || age > 1) continue;
    let tank = null;
    let best = Infinity;
    for (const item of view.tanks) {
      if (item.id !== popup.id) continue;
      const dx = item.x - camX;
      const dy = item.y - camY;
      const dist = dx * dx + dy * dy;
      if (dist < best) {
        best = dist;
        tank = item;
      }
    }
    if (!tank) continue;
    const slot = used.get(popup.id) || 0;
    used.set(popup.id, slot + 1);
    const point = worldToCss(tank.x + (ox || 0), tank.y + (oy || 0));
    const rise = 26 + age * 22 + slot * 14;
    const words = String(popup.reason || "").replace(/_/g, " ");
    const number = popup.amount > 0 ? "+" + popup.amount.toFixed(2) : "\u2212" + Math.abs(popup.amount).toFixed(2);
    const label = words ? words + " " + number : number;
    ctx.globalAlpha = Math.max(0, 1 - age);
    halo(label, point[0], point[1] - snap.tankR * cssScale() - rise, popup.amount > 0 ? "#66bb6a" : "#e5504a", 13, "center", "bottom");
    ctx.globalAlpha = 1;
  }
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function modeLabel(mode) {
  if (mode === "train") return "Обучение";
  if (mode === "random") return "Случайные";
  if (mode === "manual") return "Вручную";
  return mode || "";
}

function pointIn(rect, x, y) {
  return !!rect && x >= rect.x && y >= rect.y && x <= rect.x + rect.w && y <= rect.y + rect.h;
}

function worldPanelRect(viewW, viewH) {
  if (window.localArena) {
    const y = document.body.classList.contains("brush-mode") ? 142 : 190;
    return {x:16, y, w:280, h:viewH-y-16};
  }
  const width = Math.min(320, Math.max(250, Math.round(viewW * 0.22)));
  const y = Math.max(108, ledgerBottom + 10);
  const mapTop = viewH - 168 - 14;
  return { x: 8, y, w: width, h: Math.max(160, mapTop - y - 8) };
}

function speciesPanelRect(viewW, viewH) {
  const width = Math.min(390, Math.max(300, Math.round(viewW * 0.30)));
  if (window.localArena) return { x:viewW-width-16, y:76, w:width, h:viewH-92 };
  return { x: viewW - width - 8, y: 8, w: width, h: viewH - 16 };
}

function sliderAmount(spec, value) {
  const span = spec.max - spec.min;
  const raw = span <= 0 ? 0 : (Number(value) - spec.min) / span;
  const clamped = Math.max(0, Math.min(1, raw));
  return spec.invert ? 1 - clamped : clamped;
}

function sliderFromPointer(spec, trackX, trackW, x) {
  const amount = Math.max(0, Math.min(1, (x - trackX) / Math.max(1, trackW)));
  const unit = spec.invert ? 1 - amount : amount;
  const raw = spec.min + unit * (spec.max - spec.min);
  const steps = Math.round((raw - spec.min) / spec.step);
  return Math.max(spec.min, Math.min(spec.max, spec.min + steps * spec.step));
}

function genValue(snap, spec) {
  if (sliderDrag && sliderDrag.key === spec.key) return sliderDrag.value;
  const gen = (snap && snap.gen) || {};
  const raw = gen[spec.key];
  return raw == null ? GEN_FALLBACK[spec.key] : Number(raw);
}

function drawSlider(rect, cursor, spec, value) {
  ctx.font = "12px Segoe UI, sans-serif";
  ctx.fillStyle = "#8ea0aa";
  ctx.textAlign = "left";
  ctx.fillText(spec.label, rect.x + 16, cursor);
  ctx.font = "600 12px Segoe UI, sans-serif";
  ctx.fillStyle = "#f4f7f8";
  ctx.textAlign = "right";
  ctx.fillText(spec.text(value), rect.x + rect.w - 16, cursor);
  const trackX = rect.x + 16;
  const trackW = rect.w - 32;
  const trackY = cursor + 16;
  ctx.fillStyle = "#2e3236";
  roundRect(trackX, trackY, trackW, 8, 4);
  ctx.fill();
  const amount = sliderAmount(spec, value);
  if (amount > 0.01) {
    ctx.fillStyle = "#e8bc3e";
    roundRect(trackX, trackY, Math.max(8, trackW * amount), 8, 4);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.fillStyle = "#ffffff";
  ctx.arc(trackX + trackW * amount, trackY + 4, 7, 0, Math.PI * 2);
  ctx.fill();
  hits.sliders.push({
    x: trackX, y: trackY - 8, w: trackW, h: 24,
    key: spec.key, min: spec.min, max: spec.max, step: spec.step, invert: spec.invert,
  });
}

function toolCaption() {
  if (tool === "tank") return "юнит " + (toolSpecies + 1);
  if (tool === "material") return "материал";
  if (tool === "lure") return lure.on ? "приманка ведёт" : "приманка";
  if(tool==="wall")return "стена";
  if (tool === "ore") return "руда";
  if (tool === "erase") return "ластик";
  return "";
}

function drawWorldPanel(snap, rect) {
  ctx.save();
  roundRect(rect.x, rect.y, rect.w, rect.h, 8);
  ctx.fillStyle = "#111c29f7";
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = "#e8bc3e";
  ctx.fillRect(rect.x, rect.y, 4, rect.h);
  let cursor = rect.y + 22;
  const env = snap.env || { name: "арена", id: "arena", autoOre: true };
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = "700 15px Segoe UI, sans-serif";
  ctx.fillStyle = "#f4f7f8";
  ctx.fillText(env.name || "среда", rect.x + 16, cursor);
  cursor += 26;
  ctx.font = "12px Segoe UI, sans-serif";
  ctx.fillStyle = "#8ea0aa";
  ctx.fillText("среды", rect.x + 16, cursor);
  cursor += 20;
  let x = rect.x + 16;
  const envs = snap.envs && snap.envs.length ? snap.envs : [env];
  for (const item of envs) {
    const label = item.name || item.id;
    const width = Math.max(72, ctx.measureText(label).width + 18);
    if (x + width > rect.x + rect.w - 12) {
      x = rect.x + 16;
      cursor += 30;
    }
    const active = item.id === env.id;
    const frozen=window.colonyLimits&&!window.colonyLimits.ids.includes("parallel")&&!active;
    const living = !frozen&&item.on !== false;
    roundRect(x, cursor - 11, width, 24, 6);
    ctx.fillStyle = active ? "#00b2e1" : "#2e3236";
    ctx.fill();
    ctx.fillStyle = active ? "#ffffff" : "#d7dee4";
    ctx.textAlign = "center";
    ctx.fillText(label, x + width / 2, cursor + 1);
    hits.envs.push({ x, y: cursor - 11, w: width, h: 24, key: item.id });
    const powerX = x + width + 4;
    roundRect(powerX, cursor - 11, 36, 24, 6);
    ctx.fillStyle = living ? "#245c32" : "#2e3236";
    ctx.fill();
    ctx.fillStyle = "#f4f7f8";
    ctx.fillText(frozen ? "пауза" : living ? "вкл" : "выкл", powerX + 18, cursor + 1);
    hits.envs.push({ x: powerX, y: cursor - 11, w: 36, h: 24, key: item.id, enabled: !living });
    x += width + 46;
  }
  if (!window.colonyLimits&&!envs.some((item) => item.id === "arena")) {
    const addW = 78;
    if (x + addW > rect.x + rect.w - 12) {
      x = rect.x + 16;
      cursor += 30;
    }
    roundRect(x, cursor - 11, addW, 24, 6);
    ctx.fillStyle = "#2e3236";
    ctx.fill();
    ctx.fillStyle = "#e8bc3e";
    ctx.textAlign = "center";
    ctx.fillText("+ арена", x + addW / 2, cursor + 1);
    hits.envs.push({ x, y: cursor - 11, w: addW, h: 24, add: "arena" });
    x += addW + 6;
  }
  const emptyW = 86;
  if (x + emptyW > rect.x + rect.w - 12) {
    x = rect.x + 16;
    cursor += 30;
  }
  roundRect(x, cursor - 11, emptyW, 24, 6);
  ctx.fillStyle = "#2e3236";
  ctx.fill();
  ctx.fillStyle = "#e8bc3e";
  ctx.textAlign = "center";
  ctx.fillText("+ пустая", x + emptyW / 2, cursor + 1);
  const emptyName = (window.emptyEnvName && window.emptyEnvName()) || "пустая";
  hits.envs.push({ x, y: cursor - 11, w: emptyW, h: 24, add: "empty", name: emptyName });
  cursor += 32;
  ctx.textAlign = "left";
  ctx.fillStyle = "#8ea0aa";
  ctx.font = "12px Segoe UI, sans-serif";
  ctx.fillText("кисти — перетащи на арену", rect.x + 16, cursor);
  cursor += 22;
  x = rect.x + 16;
  const brushes = [{ tool: "look", label: "глаз" }];
  (snap.species || []).filter((row) => !row.gone).forEach((row) => {
    brushes.push({
      tool: "tank", species: row.index, label: String(row.index + 1), fill: row.color,
    });
  });
  brushes.push(
    { tool: "material", label: "мат", fill: "#e8bc3e" },
    { tool: "lure", label: "приманка", fill: LURE_INK },
    ...(!window.colonyLimits||window.colonyLimits.ids.includes("walls")?[{ tool:"wall",label:"Стена",fill:"#486783" }]:[]),
    { tool: "ore", label: "руда", fill: "#c9842a" },
    { tool: "erase", label: "стер" },
  );
  for (const brush of brushes) {
    const width = Math.max(36, ctx.measureText(brush.label).width + 16);
    if (x + width > rect.x + rect.w - 12) {
      x = rect.x + 16;
      cursor += 32;
    }
    const selected = tool === brush.tool && (brush.tool !== "tank" || toolSpecies === brush.species);
    roundRect(x, cursor - 12, width, 26, 6);
    ctx.fillStyle = brush.fill || "#2e3236";
    ctx.fill();
    if (brush.tool === "lure") {
      const pulse = 0.45 + 0.35 * Math.sin(performance.now() / 320);
      ctx.lineWidth = 2;
      ctx.strokeStyle = selected ? "#ffffff" : withAlpha(LURE_INK, pulse);
      ctx.stroke();
    } else if (selected) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    }
    ctx.fillStyle = brush.tool === "material" || brush.tool === "lure" ? "#1c1404" : "#f4f7f8";
    ctx.textAlign = "center";
    ctx.fillText(brush.label, x + width / 2, cursor + 1);
    hits.brushes.push({
      x, y: cursor - 12, w: width, h: 26,
      tool: brush.tool, species: brush.species || 0,
    });
    x += width + 6;
  }
  cursor += 34;
  ctx.font = "12px Segoe UI, sans-serif";
  ctx.textAlign = "left";
  if (tool === "lure") {
    ctx.fillStyle = "#b9f4ff";
    ctx.fillText("Води курсором по полю — юниты видят кусок.", rect.x + 16, cursor);
    cursor += 16;
    ctx.fillStyle = "#8ea0aa";
    ctx.fillText("Награда за касание — ручка «Приманка-курсор».", rect.x + 16, cursor);
  } else {
    ctx.fillStyle = "#c5d0d6";
    ctx.fillText("ручки поля, награды и штрафы — кнопка Мир", rect.x + 16, cursor);
  }
  ctx.restore();
}

function formatScore(value) {
  const number = Number(value) || 0;
  const text = Math.abs(number).toFixed(1);
  if (number > 0) return "+" + text;
  if (number < 0) return "−" + text;
  return "0.0";
}

let SCORE_STORE = (location.origin==="http://localhost:4181"?"terrain-v2-":"")+"diep-score-history";

function loadScoreHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem(SCORE_STORE) || "null");
    const series = saved && saved.series;
    if (!series || typeof series !== "object") return;
    Object.keys(series).forEach((key) => {
      const points = series[key];
      if (!Array.isArray(points)) return;
      const clean = points.filter((point) => (
        point && Number.isFinite(Number(point.t)) && Number.isFinite(Number(point.score))
      )).slice(-240);
      if (clean.length) scoreHistory.set(Number(key), clean);
    });
  } catch (error) {
    localStorage.removeItem(SCORE_STORE);
  }
}

function saveScoreHistory() {
  const series = {};
  scoreHistory.forEach((points, index) => {
    series[index] = points;
  });
  try {
    localStorage.setItem(SCORE_STORE, JSON.stringify({ series }));
  } catch (error) {
    // The chart still draws from memory when the browser refuses storage.
  }
}

function noteScores(snap) {
  const now = performance.now();
  if (now - scoreSampleAt < 400) return;
  scoreSampleAt = now;
  const t = Number(snap.time) || 0;
  let newest = 0;
  scoreHistory.forEach((series) => {
    const last = series[series.length - 1];
    if (last && last.t > newest) newest = last.t;
  });
  if (newest > t + 1) scoreHistory.clear();
  let changed = newest > t + 1;
  for (const row of snap.species || []) {
    if (!speciesInWorld(row)) continue;
    let series = scoreHistory.get(row.index);
    if (!series) {
      series = [];
      scoreHistory.set(row.index, series);
    }
    const score = Number(row.score) || 0;
    const last = series[series.length - 1];
    if (last && Math.abs(last.t - t) < 0.05 && last.score === score) continue;
    series.push({ t, score });
    if (series.length > 240) series.shift();
    changed = true;
  }
  if (changed) saveScoreHistory();
}

loadScoreHistory();

function scoreSpeed(series, endIndex, settled) {
  if (!series || series.length < 2) return null;
  const last = endIndex == null ? series.length - 1 : endIndex;
  const end = series[last];
  if (!end) return null;
  let start = null;
  for (let i = last - 1; i >= 0; i--) {
    if (end.t - series[i].t >= RATE_WINDOW) {
      start = series[i];
      break;
    }
  }
  if (!start) start = series[0];
  const dt = end.t - start.t;
  if (dt < 8) return null;
  if (settled) {
    const span = series[series.length - 1].t - series[0].t;
    const need = span >= RATE_WINDOW ? 20 : 8;
    if (dt < need) return null;
  }
  return (end.score - start.score) / dt * 60;
}

function formatRate(value) {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatScore(value) + "/мин";
}

function drawLedger(snap, y) {
  hits.ledgers = [];
  let x = 14;
  let rowY = y;
  const rows = (snap.species || []).filter(speciesInWorld).slice()
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || a.index - b.index);
  ctx.font = "600 13px Segoe UI, sans-serif";
  ctx.textBaseline = "middle";
  rows.forEach((row, rank) => {
    const score = formatScore(row.score);
    const rate = formatRate(scoreSpeed(scoreHistory.get(row.index)));
    const label = row.name + "  " + score + "  " + rate;
    const width = Math.max(108, ctx.measureText(label).width + 20);
    if (x > 14 && x + width > canvas.clientWidth - 14) {
      x = 14;
      rowY += 32;
    }
    roundRect(x, rowY, width, 26, 6);
    ctx.fillStyle = "rgba(22,26,30,0.88)";
    ctx.fill();
    ctx.fillStyle = row.color;
    ctx.textAlign = "left";
    ctx.fillText(row.name, x + 10, rowY + 13);
    let cursor = x + 16 + ctx.measureText(row.name).width;
    ctx.fillStyle = inkFor(score);
    ctx.fillText(score, cursor, rowY + 13);
    cursor += ctx.measureText(score).width + 10;
    ctx.fillStyle = inkFor(rate);
    ctx.fillText(rate, cursor, rowY + 13);
    hits.ledgers.push({
      x, y: rowY, w: width, h: 26, index: row.index, name: row.name, color: row.color, rank,
    });
    x += width + 6;
  });
  ledgerBottom = rows.length ? rowY + 26 : y;
}

function drawScoreColumn(snap, rect) {
  const rows = (snap.species || []).filter(speciesInWorld).slice()
    .sort((a, b) => a.index - b.index);
  const rankOf = new Map();
  rows.slice()
    .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0) || a.index - b.index)
    .forEach((row, rank) => rankOf.set(row.index, rank));
  if (!rows.length || rect.h < 48) return;
  let rateMin = 0;
  let rateMax = 0;
  rows.forEach((row) => {
    const series = scoreHistory.get(row.index) || [];
    series.forEach((point, index) => {
      const rate = scoreSpeed(series, index, true);
      if (rate == null) return;
      rateMin = Math.min(rateMin, rate);
      rateMax = Math.max(rateMax, rate);
    });
  });
  if (rateMax - rateMin < 0.4) {
    rateMin = Math.min(rateMin, -0.2);
    rateMax = Math.max(rateMax, 0.2);
  }
  const gap = 8;
  const height = (rect.h - gap * (rows.length - 1)) / rows.length;
  rows.forEach((row, place) => {
    const y = rect.y + place * (height + gap);
    if (y + 40 > rect.y + rect.h) return;
    drawScoreChart({
      index: row.index, name: row.name, color: row.color, rank: rankOf.get(row.index) || 0,
    }, rect.x, y, rect.w, Math.min(height, rect.y + rect.h - y), rateMin, rateMax);
  });
}

function drawSeriesPlot(values, x, y, width, height, color, min, max, zeroLine) {
  const plotX = x + 40;
  const plotY = y;
  const plotW = Math.max(8, width - 52);
  const plotH = Math.max(8, height);
  const span = max - min || 1;
  ctx.font = "10px Segoe UI, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#8ea0aa";
  ctx.fillText(formatScore(max), plotX - 4, plotY + 4);
  ctx.fillText(formatScore(min), plotX - 4, plotY + plotH - 4);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotX, plotY);
  ctx.lineTo(plotX, plotY + plotH);
  ctx.lineTo(plotX + plotW, plotY + plotH);
  ctx.stroke();
  if (zeroLine && min < 0 && max > 0) {
    const zy = plotY + plotH - ((0 - min) / span) * plotH;
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.beginPath();
    ctx.moveTo(plotX, zy);
    ctx.lineTo(plotX + plotW, zy);
    ctx.stroke();
  }
  let lastIndex = -1;
  values.forEach((value, index) => {
    if (value != null && Number.isFinite(value)) lastIndex = index;
  });
  if (lastIndex < 0) return;
  ctx.beginPath();
  let drawing = false;
  values.forEach((value, index) => {
    if (value == null || !Number.isFinite(value)) return;
    const px = plotX + (values.length === 1 ? plotW : (index / (values.length - 1)) * plotW);
    const py = plotY + plotH - ((value - min) / span) * plotH;
    if (!drawing) {
      ctx.moveTo(px, py);
      drawing = true;
    } else ctx.lineTo(px, py);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  const last = values[lastIndex];
  const lx = plotX + (values.length === 1 ? plotW : (lastIndex / (values.length - 1)) * plotW);
  const ly = plotY + plotH - ((last - min) / span) * plotH;
  ctx.beginPath();
  ctx.arc(lx, ly, 3, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1;
}

function drawScoreChart(chip, x, y, width, height, rateMin, rateMax) {
  const series = scoreHistory.get(chip.index) || [];
  roundRect(x, y, width, height, 8);
  ctx.fillStyle = "rgba(16,20,24,0.96)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.stroke();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = "600 12px Segoe UI, sans-serif";
  ctx.fillStyle = chip.color;
  ctx.fillText(chip.name, x + 10, y + 14);
  ctx.fillStyle = "#8ea0aa";
  ctx.textAlign = "right";
  ctx.fillText((chip.rank + 1) + " место", x + width - 10, y + 14);
  const bodyTop = y + 26;
  const bodyH = Math.max(16, height - 34);
  const plotH = Math.max(8, (bodyH - 28) / 2);
  ctx.font = "10px Segoe UI, sans-serif";
  ctx.textAlign = "left";
  ctx.fillStyle = "#8ea0aa";
  ctx.fillText("сумма", x + 10, bodyTop + 6);
  const scores = series.map((point) => point.score);
  let min = scores.length ? Math.min.apply(null, scores) : -1;
  let max = scores.length ? Math.max.apply(null, scores) : 1;
  if (max - min < 0.5) {
    const mid = (max + min) / 2;
    min = mid - 0.25;
    max = mid + 0.25;
  }
  drawSeriesPlot(scores, x, bodyTop + 12, width, plotH, chip.color, min, max, false);
  ctx.font = "10px Segoe UI, sans-serif";
  ctx.textAlign = "left";
  ctx.fillStyle = "#8ea0aa";
  ctx.fillText("скорость", x + 10, bodyTop + 18 + plotH);
  const rates = series.map((point, index) => scoreSpeed(series, index, true));
  drawSeriesPlot(rates, x, bodyTop + 24 + plotH, width, plotH, chip.color, rateMin, rateMax, true);
}

function chartRows(snap) {
  return (snap.species || []).filter(speciesInWorld).slice().sort((a, b) => a.index - b.index);
}

function drawLinesPlot(lines, x, y, width, height, min, max, zeroLine, t0, t1) {
  const plotX = x + 40;
  const plotY = y;
  const plotW = Math.max(8, width - 52);
  const plotH = Math.max(8, height);
  const span = max - min || 1;
  const spanT = Math.max(1e-6, t1 - t0);
  ctx.font = "10px Segoe UI, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#8ea0aa";
  ctx.fillText(formatScore(max), plotX - 4, plotY + 4);
  ctx.fillText(formatScore(min), plotX - 4, plotY + plotH - 4);
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(plotX, plotY);
  ctx.lineTo(plotX, plotY + plotH);
  ctx.lineTo(plotX + plotW, plotY + plotH);
  ctx.stroke();
  if (zeroLine && min < 0 && max > 0) {
    const zy = plotY + plotH - ((0 - min) / span) * plotH;
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.beginPath();
    ctx.moveTo(plotX, zy);
    ctx.lineTo(plotX + plotW, zy);
    ctx.stroke();
  }
  lines.forEach((line) => {
    ctx.beginPath();
    let drawing = false;
    let last = null;
    line.points.forEach((point) => {
      if (point.value == null || !Number.isFinite(point.value)) {
        drawing = false;
        return;
      }
      const px = plotX + ((point.t - t0) / spanT) * plotW;
      const py = plotY + plotH - ((point.value - min) / span) * plotH;
      if (!drawing) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
      drawing = true;
      last = { px, py };
    });
    if (!last) return;
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(last.px, last.py, 3, 0, Math.PI * 2);
    ctx.fillStyle = line.color;
    ctx.fill();
  });
  ctx.lineWidth = 1;
}

function drawCompareCard(rows, x, y, width, height, title, pick, scale, zeroLine) {
  roundRect(x, y, width, height, 8);
  ctx.fillStyle = "rgba(16,20,24,0.96)";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.stroke();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = "600 12px Segoe UI, sans-serif";
  ctx.fillStyle = "#f4f7f8";
  ctx.fillText(title, x + 10, y + 14);
  ctx.font = "600 11px Segoe UI, sans-serif";
  let legendY = y + 16;
  rows.forEach((row) => {
    legendY += 16;
    ctx.fillStyle = row.color;
    ctx.fillRect(x + width - 92, legendY - 4, 8, 8);
    ctx.fillText(row.name, x + width - 80, legendY);
  });
  const lines = rows.map((row) => {
    const series = scoreHistory.get(row.index) || [];
    return {
      color: row.color,
      points: series.map((point, index) => ({ t: point.t, value: pick(series, point, index) })),
    };
  });
  const plotTop = legendY + 10;
  drawLinesPlot(lines, x, plotTop, width, Math.max(8, y + height - plotTop - 8), scale.min, scale.max, zeroLine, scale.t0, scale.t1);
}

function valueExtent(rows, pick) {
  let min = Infinity;
  let max = -Infinity;
  let t0 = Infinity;
  let t1 = -Infinity;
  rows.forEach((row) => {
    const series = scoreHistory.get(row.index) || [];
    series.forEach((point, index) => {
      t0 = Math.min(t0, point.t);
      t1 = Math.max(t1, point.t);
      const value = pick(series, point, index);
      if (value == null || !Number.isFinite(value)) return;
      min = Math.min(min, value);
      max = Math.max(max, value);
    });
  });
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    min = -1;
    max = 1;
  }
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) {
    t0 = 0;
    t1 = 1;
  }
  return { min, max, t0, t1 };
}

function drawCompareColumn(snap, rect) {
  const rows = chartRows(snap);
  if (!rows.length || rect.h < 48) return;
  const sum = valueExtent(rows, (series, point) => point.score);
  if (sum.max - sum.min < 0.5) {
    const mid = (sum.max + sum.min) / 2;
    sum.min = mid - 0.25;
    sum.max = mid + 0.25;
  }
  const rate = valueExtent(rows, (series, point, index) => scoreSpeed(series, index, true));
  rate.min = Math.min(0, rate.min);
  rate.max = Math.max(0, rate.max);
  if (rate.max - rate.min < 0.4) {
    rate.min = Math.min(rate.min, -0.2);
    rate.max = Math.max(rate.max, 0.2);
  }
  const gap = 8;
  const height = (rect.h - gap) / 2;
  drawCompareCard(rows, rect.x, rect.y, rect.w, height, "сумма", (series, point) => point.score, sum, false);
  drawCompareCard(
    rows, rect.x, rect.y + height + gap, rect.w, height, "скорость",
    (series, point, index) => scoreSpeed(series, index, true), rate, true,
  );
}

function drawBrushTab(tab) {
  roundRect(tab.x, tab.y, tab.w, 22, 6);
  ctx.fillStyle = "rgba(22,26,30,0.88)";
  ctx.fill();
  ctx.font = "11px Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = tool === "lure" ? "#b9f4ff" : "#8ea0aa";
  ctx.fillText(tool === "lure" ? "приманка включена" : "кисти", tab.x + tab.w / 2, tab.y + 11);
}

function drawChrome(snap) {
  const viewW = canvas.clientWidth;
  const viewH = canvas.clientHeight;
  hits.buttons = [];
  hits.rows = [];
  hits.cards = [];
  hits.nets = [];
  hits.kills = [];
  hits.teaches = [];
  hits.sliders = [];
  hits.panels = [];
  hits.brushes = [];
  hits.envs = [];
  hits.ledgers = [];
  if (!window.localArena) {
    const brush = toolCaption();
    const envName = snap && snap.env && snap.env.name ? snap.env.name + " · " : "";
    const title = snap
      ? envName + modeLabel(snap.mode) + "  " + Math.floor(snap.time) + " с" + (brush ? " · " + brush : "")
      : (connected ? "мир" : "подключение");
    halo(title, 14, 16, "#ffffff", 14, "left", "middle");
    const buttons = snap ? [
      { label: snap.paused ? "Старт" : "Пауза", op: "pause", active: snap.paused },
      { label: "1×", op: "speed", speed: 1, active: !snap.paused && snap.speed === 1 },
      { label: "5×", op: "speed", speed: 5, active: !snap.paused && snap.speed === 5 },
      { label: "20×", op: "speed", speed: 20, active: !snap.paused && snap.speed === 20 },
      { label: "Заново", op: "restart" },
      { label: "Сети", op: "networks" },
      { label: "Каталог", op: "studio", view: "catalog" },
      { label: "Вид", op: "studio", view: "edit" },
      { label: "Мир", op: "studio", view: "world" },
      { label: "Монитор", op: "studio", view: "monitor" },
    ] : [];
    ctx.font = "600 13px Segoe UI, sans-serif";
    let x = 14;
    let y = 32;
    for (const button of buttons) {
      const width = Math.max(36, ctx.measureText(button.label).width + 18);
      if (x + width > viewW - 240) {
        x = 14;
        y += 34;
      }
      roundRect(x, y, width, 28, 6);
      ctx.fillStyle = button.active ? "#00b2e1" : "rgba(236,236,236,0.94)";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(0,0,0,0.28)";
      ctx.stroke();
      ctx.fillStyle = button.active ? "#ffffff" : "#202428";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(button.label, x + width / 2, y + 14);
      hits.buttons.push({ x, y, w: width, h: 28, op: button.op, speed: button.speed, view: button.view });
      x += width + 6;
    }
    if (snap) drawLedger(snap, y + 40);
  }
  if (window.localArena && document.body.classList.contains("focus")) { hits.map=null; return; }
  if (snap) {
    const worldRect = worldPanelRect(viewW, viewH);
    const speciesRect = speciesPanelRect(viewW, viewH);
  if (!window.localArena) {
      const brushTab = { x: worldRect.x, y: worldRect.y + worldRect.h - 26, w: worldRect.w, h: 26 };
      const chartRect = { x: worldRect.x, y: worldRect.y, w: worldRect.w, h: worldRect.h - 30 };
      const inside = pointerOn && pointIn(worldRect, pointerX, pointerY);
      if (!inside && !(brushDrag && brushDrag.fromPanel)) brushPanelLatched = false;
      if (inside && pointIn(brushTab, pointerX, pointerY)) brushPanelLatched = true;
      const showBrushes = brushPanelLatched || (brushDrag && brushDrag.fromPanel);
      if (showBrushes) {
        drawWorldPanel(snap, worldRect);
      } else if (inside) {
        drawCompareColumn(snap, chartRect);
        drawBrushTab(brushTab);
      } else {
        drawScoreColumn(snap, chartRect);
        drawBrushTab(brushTab);
      }
      hits.panels.push(worldRect);
  }
    else if (document.body.classList.contains("compare") && !document.body.matches(".sensing,.brush-mode")) {
      drawCompareColumn(snap,worldRect);
      hits.panels.push(worldRect);
    }
    const dockEl = document.getElementById("dock");
    const editorEl = document.getElementById("editor");
    const monitorEl = document.getElementById("monitor");
    const rightTaken = (dockEl && !dockEl.hidden) || (editorEl && !editorEl.hidden) || (monitorEl && !monitorEl.hidden);
    if (!window.localArena && !rightTaken && pointIn(speciesRect, pointerX, pointerY) && pointerOn) {
      drawSpeciesPanels(snap);
      hits.panels.push(speciesRect);
    }
  }
  hits.map = null;
  if (snap && !document.body.matches(".brush-mode,.compare,.focus") && viewW>780 && viewH>580) drawMinimap(snap, viewH);
  if (snap && pointerOn && tool !== "look" && tool !== "lure") {
    ctx.beginPath();
    if(tool==="wall"){
      const [x,y]=screenPoint(pointerX,pointerY);
      const [a,b]=worldToCss(Math.floor(x/32)*32,Math.floor(y/32)*32);
      ctx.rect(a,b,32*cssScale(),32*cssScale());
    }else ctx.arc(pointerX, pointerY, tool === "erase" ? 16 : 10, 0, Math.PI * 2);
    ctx.strokeStyle = tool === "erase" ? "#f14e54" : "#e8bc3e";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function piece(parts, prefix) {
  const found = parts.find((part) => part.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : "—";
}

function hasOutput(row, key) {
  const outputs = (row.body && row.body.outputs) || [];
  return outputs.indexOf(key) !== -1;
}

function hasMaterialSensor(row) {
  const wires = row.body && row.body.wires;
  const inputs = (row.body && row.body.inputs) || [];
  if (!wires) return inputs.indexOf("ring") !== -1 || inputs.indexOf("dome") !== -1;
  return wires.some((index) => {
    if (index >= 60 && index < 87) return (index - 60) % 9 === 3;
    if (index >= 0 && index < 21) return index % 7 === 3;
    return false;
  });
}

function speciesFlags(row) {
  const fire = hasOutput(row, "fire");
  return {
    fire: fire,
    divide: hasOutput(row, "divide"),
    ore: hasOutput(row, "drill"),
    sensor: hasMaterialSensor(row),
  };
}

function speciesFacts(row, snap) {
  const lines = row.lines || [];
  const life = String(lines[0] || "").split(" · ").map((part) => part.trim());
  const combat = String(lines[1] || "").split(" · ").map((part) => part.trim());
  const material = String(lines[2] || "");
  const mined = (material.match(/выб\s+(\S+)/) || [])[1] || "—";
  const picked = (material.match(/под\s+(\S+)/) || [])[1] || "—";
  const death = String(lines[3] || "смерть —").replace(/^смерть\s*/, "") || "—";
  const evaluation = String(lines[4] || "").replace(/^оценка\s*/, "") || "—";
  const snapshot = String(lines[5] || "").replace(/^снимок\s*/, "") || "—";
  const flags = speciesFlags(row);
  const grid = [
    ["Живые", life[0] || String(row.alive)],
    ["Рождения", piece(life, "рожд")],
    ["Смерти", piece(life, "см")],
    ["Принято / отклонено", piece(life, "сл")],
  ];
  if (flags.fire) {
    grid.push(["Выстрелы", piece(combat, "выстр")]);
    grid.push(["Свои", piece(combat, "св")]);
    grid.push(["Чужие", piece(combat, "чуж")]);
  }
  if (flags.ore) grid.push(["Распилено фрагментов", piece(combat, "руда")]);
  if (flags.divide) grid.push(["Деления", (material.match(/дел\s+(\S+)/) || [])[1] || "—"]);
  if (flags.sensor) {
    const seen = row.sensor ? Number(row.sensor.seen) || 0 : 0;
    const taken = row.sensor ? Number(row.sensor.taken) || 0 : 0;
    const pct = seen > 0 ? Math.round(100 * taken / seen) + "%" : "—";
    grid.push(["Взято из сенсора", taken + "/" + seen + "  " + pct]);
  }
  const wide = [];
  if (flags.ore) wide.push(["Фрагментов за 100 с", mined.split("·")[0]]);
  wide.push(["Подобрано своё·чужое", picked.replace("·", " · ")]);
  return {
    grid: grid,
    wide: wide,
    flags: flags,
    notes: [
      ["Смерть", death],
      ["Оценка", evaluation + "  ·  снимок " + snapshot],
    ],
  };
}

function inkFor(value) {
  const text = String(value).trim();
  if (text.startsWith("-") || text.startsWith("−")) return "#ff9b9b";
  if (text.startsWith("+")) return "#9ed99a";
  return "#f4f7f8";
}

function drawFactGrid(facts, x, y, width, columns) {
  const colW = width / columns;
  const rowH = 18;
  facts.forEach((fact, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    const left = x + col * colW;
    const top = y + row * rowH;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.font = "11px Segoe UI, sans-serif";
    ctx.fillStyle = "#8ea0aa";
    ctx.fillText(fact[0], left, top);
    const labelW = ctx.measureText(fact[0]).width;
    ctx.font = "600 12px Segoe UI, sans-serif";
    ctx.fillStyle = inkFor(fact[1]);
    ctx.fillText(fitText(String(fact[1]), Math.max(24, colW - labelW - 14)), left + labelW + 6, top);
  });
  return y + Math.ceil(facts.length / columns) * rowH;
}

function drawLabeledLine(label, value, x, y, width) {
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = "11px Segoe UI, sans-serif";
  ctx.fillStyle = "#8ea0aa";
  ctx.fillText(label, x, y);
  const labelW = ctx.measureText(label).width;
  ctx.font = "600 12px Segoe UI, sans-serif";
  ctx.fillStyle = inkFor(value);
  ctx.fillText(fitText(String(value), width - labelW - 10), x + labelW + 8, y);
}

function drawMiniBar(x, y, width, color, frac, text) {
  const height = 8;
  ctx.fillStyle = BAR_TRACK;
  roundRect(x, y - height / 2, width, height, 2);
  ctx.fill();
  const fill = Math.max(0, Math.min(1, Number(frac) || 0)) * width;
  if (fill > 0.5) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y - height / 2, fill, height);
  }
  ctx.font = "600 11px Segoe UI, sans-serif";
  ctx.fillStyle = "#e7eef2";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(String(text), x + width + 4, y);
}

function drawTankCard(tank, x, y, width, followed, flags) {
  const height = 64;
  roundRect(x, y, width, height, 5);
  ctx.fillStyle = followed ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.035)";
  ctx.fill();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = "700 13px Segoe UI, sans-serif";
  ctx.fillStyle = "#ffffff";
  ctx.fillText(tank.id, x + 8, y + 12);
  const netW = 68;
  const killW = 46;
  const teachW = 52;
  const killX = x + width - netW - killW - 10;
  const teachX = killX - teachW - 4;
  const live = (typeof curr !== "undefined" && curr && curr.tanks || []).find((item) => item.name === tank.id);
  const teaching = !!(live && teachingId != null && Number(live.id) === Number(teachingId));
  roundRect(teachX, y + 4, teachW, 16, 4);
  ctx.fillStyle = teaching ? "#1c8f7a" : "#24343a";
  ctx.fill();
  ctx.fillStyle = "#d7f6ff";
  ctx.textAlign = "center";
  ctx.fillText(teaching ? "стоп" : "учить", teachX + teachW / 2, y + 12);
  ctx.textAlign = "left";
  hits.teaches.push({ x: teachX, y: y + 4, w: teachW, h: 16, name: tank.id });
  roundRect(killX, y + 4, killW, 16, 4);
  ctx.fillStyle = "#3a2426";
  ctx.fill();
  ctx.fillStyle = "#ffb4b0";
  ctx.textAlign = "center";
  ctx.fillText("убить", killX + killW / 2, y + 12);
  ctx.textAlign = "left";
  hits.kills.push({ x: killX, y: y + 4, w: killW, h: 16, name: tank.id });
  roundRect(x + width - netW - 6, y + 4, netW, 16, 4);
  ctx.fillStyle = "#2e3236";
  ctx.fill();
  ctx.font = "11px Segoe UI, sans-serif";
  ctx.fillStyle = "#f4f7f8";
  ctx.textAlign = "center";
  ctx.fillText("монитор", x + width - netW / 2 - 6, y + 12);
  hits.nets.push({ x: x + width - netW - 6, y: y + 4, w: netW, h: 16, kind: "tank", name: tank.id });
  ctx.textAlign = "left";
  ctx.font = "700 13px Segoe UI, sans-serif";
  const idW = ctx.measureText(tank.id).width;
  ctx.font = "12px Segoe UI, sans-serif";
  ctx.fillStyle = "#c5d0d6";
  ctx.fillText(tank.age + " с", x + 14 + idW, y + 12);
  ctx.fillStyle = "#9fb0b8";
  ctx.textAlign = "right";
  const tail = [tank.birth, tank.activity].filter(Boolean).join(" · ");
  ctx.fillText(fitText(tail, Math.max(20, width - netW - killW - teachW - idW - 56)), x + width - netW - killW - teachW - 20, y + 12);
  const gauges = [
    ["HP", BAR_HP, tank.hpFrac, tank.hp],
    ["мат", BAR_MAT, tank.matFrac, tank.material],
  ];
  const gaugeW = Math.max(72, Math.min(120, (width - 28) / 2));
  gauges.forEach((gauge, index) => {
    const left = x + 8 + index * gaugeW;
    ctx.font = "10px Segoe UI, sans-serif";
    ctx.fillStyle = "#8ea0aa";
    ctx.textAlign = "left";
    ctx.fillText(gauge[0], left, y + 28);
    const labelW = ctx.measureText(gauge[0]).width;
    const barW = Math.max(24, gaugeW - labelW - 36);
    drawMiniBar(left + labelW + 4, y + 28, barW, gauge[1], gauge[2], gauge[3]);
  });
  const bits = [["возвр", tank.ret]];
  if (!flags || flags.fire) bits.push(["выстр", tank.shots]);
  if (!flags || flags.ore) bits.push(["руда", tank.ore]);
  if (!flags || flags.fire) bits.push(["св/чуж", tank.hits]);
  if (!flags || flags.divide) bits.push(["дел", tank.splits]);
  bits.push(["PPO", tank.ppo]);
  ctx.textAlign = "left";
  let cursor = x + 8;
  bits.forEach((bit) => {
    const label = bit[0];
    const value = String(bit[1]);
    ctx.font = "11px Segoe UI, sans-serif";
    const labelW = ctx.measureText(label).width;
    ctx.font = "600 11px Segoe UI, sans-serif";
    const valueW = ctx.measureText(value).width;
    if (cursor + labelW + valueW + 14 > x + width - 6) return;
    ctx.font = "11px Segoe UI, sans-serif";
    ctx.fillStyle = "#8ea0aa";
    ctx.fillText(label, cursor, y + 50);
    ctx.font = "600 11px Segoe UI, sans-serif";
    ctx.fillStyle = inkFor(value);
    ctx.fillText(value, cursor + labelW + 4, y + 50);
    cursor += labelW + valueW + 14;
  });
  return height;
}

function speciesInWorld(row) {
  if (!row || row.gone) return false;
  return !(Number(row.quota) === 0 && Number(row.alive) === 0);
}

function drawSpeciesPanels(snap) {
  const viewW = canvas.clientWidth;
  const viewH = canvas.clientHeight;
  const band = speciesPanelRect(viewW, viewH);
  const width = band.w;
  const x = band.x;
  const gap = 8;
  const rows = (snap.species || []).filter(speciesInWorld);
  if (!rows.length) return;
  const count = rows.length;
  const height = (viewH - 16 - gap * (count - 1)) / count;
  rows.forEach((row, index) => {
    drawSpeciesPanel(row, x, 8 + index * (height + gap), width, height, snap);
  });
}

function drawSpeciesPanel(row, x, y, width, height, snap) {
  const facts = speciesFacts(row, snap);
  ctx.save();
  roundRect(x, y, width, height, 8);
  ctx.fillStyle = "#111c29f7";
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = row.color;
  ctx.fillRect(x, y, 4, height);
  const pad = 14;
  const inner = width - pad * 2;
  let cursor = y + 18;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = "700 15px Segoe UI, sans-serif";
  ctx.fillStyle = row.color;
  ctx.fillText(row.name, x + pad, cursor);
  const nameW = ctx.measureText(row.name).width;
  const scoreText = formatScore(row.score);
  ctx.fillStyle = inkFor(scoreText);
  ctx.fillText(scoreText, x + pad + nameW + 10, cursor);
  const aliveText = row.alive + " живых";
  ctx.font = "600 12px Segoe UI, sans-serif";
  const badgeW = ctx.measureText(aliveText).width + 14;
  roundRect(x + width - pad - badgeW, cursor - 9, badgeW, 18, 9);
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  ctx.fill();
  ctx.fillStyle = "#e7eef2";
  ctx.textAlign = "center";
  ctx.fillText(aliveText, x + width - pad - badgeW / 2, cursor);
  const netW = 74;
  const wipeW = 22;
  const netX = x + width - pad - badgeW - netW - 8;
  const wipeX = netX - wipeW - 4;
  roundRect(wipeX, cursor - 9, wipeW, 18, 4);
  ctx.fillStyle = "#3a2426";
  ctx.fill();
  ctx.font = "700 14px Segoe UI, sans-serif";
  ctx.fillStyle = "#ff9b9b";
  ctx.fillText("×", wipeX + wipeW / 2, cursor);
  hits.kills.push({ x: wipeX, y: cursor - 9, w: wipeW, h: 18, species: row.index });
  roundRect(netX, cursor - 9, netW, 18, 4);
  ctx.fillStyle = "#2e3236";
  ctx.fill();
  ctx.font = "11px Segoe UI, sans-serif";
  ctx.fillStyle = "#f4f7f8";
  ctx.fillText("монитор", netX + netW / 2, cursor);
  hits.nets.push({
    x: netX, y: cursor - 9, w: netW, h: 18,
    kind: "species", id: row.index,
  });
  cursor += 18;
  cursor = drawFactGrid(facts.grid, x + pad, cursor, inner, 4);
  cursor += 2;
  const half = inner / 2;
  facts.wide.forEach((fact, index) => {
    if (index > 0 && index % 2 === 0) cursor += 16;
    drawLabeledLine(fact[0], fact[1], x + pad + (index % 2) * half, cursor, half - 8);
  });
  cursor += 16;
  facts.notes.forEach((fact) => {
    drawLabeledLine(fact[0], fact[1], x + pad, cursor, inner);
    cursor += 16;
  });
  cursor += 4;
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + pad, cursor);
  ctx.lineTo(x + width - pad, cursor);
  ctx.stroke();
  cursor += 10;
  const list = row.rows || [];
  const room = y + height - cursor - 8;
  const cardH = 64;
  const gap = 4;
  if (list.length && list.length * (cardH + gap) <= room + gap) {
    list.forEach((tank) => {
      const followed = (curr && curr.tanks || []).some((item) => item.id === followId && item.name === tank.id);
      drawTankCard(tank, x + 8, cursor, width - 16, followed, facts.flags);
      hits.cards.push({ x: x + 8, y: cursor, w: width - 16, h: cardH, name: tank.id });
      cursor += cardH + gap;
    });
  } else {
    const columns = [
      ["ID", "id", 0.12],
      ["возр", "age", 0.1],
      ["HP", "hp", 0.1],
      ["мат", "material", 0.1],
      ["возвр", "ret", 0.14],
    ];
    if (facts.flags.fire) columns.push(["выстр", "shots", 0.1], ["св/чуж", "hits", 0.12]);
    if (facts.flags.ore) columns.push(["руда", "ore", 0.12]);
    if (facts.flags.divide) columns.push(["дел", "splits", 0.1]);
    columns.push(["PPO", "ppo", 0.1]);
    const killCol = 18;
    const tableW = Math.max(40, inner - killCol);
    const weight = columns.reduce((sum, column) => sum + column[2], 0);
    const headers = columns.map((column) => column[0]);
    const keys = columns.map((column) => column[1]);
    const cols = columns.map((column) => column[2] / weight);
    ctx.font = "11px Segoe UI, sans-serif";
    ctx.fillStyle = "#8ea0aa";
    ctx.textAlign = "left";
    let hx = x + pad;
    headers.forEach((title, index) => {
      ctx.fillText(title, hx, cursor);
      hx += tableW * cols[index];
    });
    cursor += 14;
    const rowH = Math.max(16, Math.min(18, (y + height - cursor - 6) / Math.max(1, list.length)));
    list.forEach((tank) => {
      if (cursor > y + height - 8) return;
      const values = keys.map((key) => tank[key]);
      let vx = x + pad;
      ctx.font = "12px Segoe UI, sans-serif";
      values.forEach((value, col) => {
        const cell = tableW * cols[col];
        ctx.fillStyle = col === 0 ? "#ffffff" : inkFor(value);
        ctx.fillText(fitText(String(value), cell - 4), vx, cursor);
        vx += cell;
      });
      const killX = x + width - pad - killCol;
      const killY = cursor - rowH / 2;
      ctx.font = "700 13px Segoe UI, sans-serif";
      ctx.fillStyle = "#ff9b9b";
      ctx.textAlign = "center";
      ctx.fillText("×", killX + killCol / 2, cursor);
      ctx.textAlign = "left";
      hits.kills.push({ x: killX, y: killY, w: killCol, h: rowH, name: tank.id });
      hits.cards.push({ x: x + 8, y: killY, w: width - 16 - killCol, h: rowH, name: tank.id });
      cursor += rowH;
    });
  }
  ctx.restore();
}

function fitText(text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + "…").width > width) {
    cut = cut.slice(0, -1);
  }
  return cut + "…";
}

function drawScoreboard(snap, viewW) {
  const rows = (snap.species || []).filter(speciesInWorld).slice().sort((a, b) => b.score - a.score || a.index - b.index);
  const width = 220;
  const rowH = 28;
  const x = viewW - width - 14;
  let y = 14;
  const maxScore = Math.max(1, ...rows.map((row) => row.score));
  for (const row of rows) {
    const bar = Math.max(width * 0.22, width * (row.score / maxScore));
    roundRect(x, y, width, rowH, 4);
    ctx.fillStyle = "rgba(0,0,0,0.38)";
    ctx.fill();
    ctx.save();
    roundRect(x, y, bar, rowH, 4);
    ctx.clip();
    ctx.fillStyle = withAlpha(row.color, 0.92);
    ctx.fillRect(x, y, bar, rowH);
    ctx.restore();
    halo(row.name, x + 10, y + rowH / 2, "#ffffff", 14, "left", "middle");
    halo(String(row.score), x + width - 10, y + rowH / 2, "#ffffff", 13, "right", "middle");
    hits.rows.push({ x, y, w: width, h: rowH, species: row.index });
    y += rowH + 4;
  }
}

function drawMinimap(snap, viewH) {
  const size = viewH < 800 ? 132 : 164;
  const x = 16;
  const y = viewH - size - 16;
  ctx.save();
  roundRect(x,y,size,size,14);
  ctx.fillStyle = "#101b28";
  ctx.fill();
  ctx.strokeStyle = "#415365";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();
  ctx.fillStyle = "#223142";
  for(let i=1;i<5;i++){
    ctx.fillRect(x+i*size/5,y,1,size);
    ctx.fillRect(x,y+i*size/5,size,1);
  }
  const scale = size / snap.arena;
  ctx.fillStyle="#718da3";
  for(const id of snap.walls||[]){
    const n=snap.arena/32;
    ctx.fillRect(x+id%n*32*scale,y+Math.floor(id/n)*32*scale,32*scale,32*scale)
  }
  window.paintChartMask?.(ctx,x,y,scale);
  for(const item of [snap.home,snap.operator,snap.marker?.active?snap.marker:null]){
    if(!item)continue;
    ctx.strokeStyle=item===snap.operator?"#ffffff":"#55dfc8";
    ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(x+item.x*scale,y+item.y*scale,5,0,Math.PI*2);ctx.stroke();
  }
  for (const ore of snap.ores) {
    const chunks = ore.chunks && ore.chunks.length ? ore.chunks : [[ore.x, ore.y]];
    ctx.fillStyle = ore.color;
    const dot = Math.max(1.6, (ore.r || 22) * scale);
    for (const chunk of chunks) {
      ctx.beginPath();
      ctx.arc(x + chunk[0] * scale, y + chunk[1] * scale, dot, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const bullet of snap.bullets || []) {
    ctx.fillStyle = bulletColor(snap, bullet);
    ctx.beginPath();
    ctx.arc(x + bullet.x * scale, y + bullet.y * scale, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "#f7fbff";
  ctx.lineWidth = 1.4;
  for (const bolt of snap.bolts || []) {
    ctx.beginPath();
    ctx.moveTo(x + (bolt.x0 != null ? bolt.x0 : bolt.x) * scale, y + (bolt.y0 != null ? bolt.y0 : bolt.y) * scale);
    ctx.lineTo(x + bolt.x * scale, y + bolt.y * scale);
    ctx.stroke();
  }
  for (const tank of snap.tanks) {
    ctx.fillStyle = snap.colors[tank.species];
    ctx.beginPath();
    ctx.arc(x + tank.x * scale, y + tank.y * scale, tank.id === followId ? 4 : 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (lure.on) {
    const lx = x + lure.x * scale;
    const ly = y + lure.y * scale;
    const pulse = 3.4 + 2.2 * Math.abs(Math.sin(performance.now() / 300));
    ctx.strokeStyle = LURE_DEEP;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(lx, ly, pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = MATERIAL_FILL;
    ctx.beginPath();
    ctx.arc(lx, ly, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  const view = viewSize(snap);
  ctx.strokeStyle = "#86dccc99";
  ctx.lineWidth = 1.5;
  const w = driving(snap) ? Math.min(view.w, snap.arena) : view.w;
  const h = driving(snap) ? Math.min(view.h, snap.arena) : view.h;
  for (const [ox, oy] of viewTiles(snap, w / 2, h / 2)) {
    ctx.strokeRect(x + (camX - ox - w / 2) * scale, y + (camY - oy - h / 2) * scale, w * scale, h * scale);
  }
  ctx.restore();
  hits.map = { x, y, w: size, h: size };
}

function viewSize() {
  const scale = scalingFactor();
  return { w: canvas.width / scale, h: canvas.height / scale };
}

let firstPaint = true;
function frame(now) {
  if (canvas.hidden || (canvas.inert && !firstPaint) || (curr?.paused && now - lastFrame < 50)) {
    requestAnimationFrame(frame);
    return;
  }
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  resize();
  const shown = displayedBlend();
  if (panKeys.size) {
    let dx = 0;
    let dy = 0;
    if (panKeys.has("ArrowLeft")) dx -= 1;
    if (panKeys.has("ArrowRight")) dx += 1;
    if (panKeys.has("ArrowUp")) dy -= 1;
    if (panKeys.has("ArrowDown")) dy += 1;
    if (dx || dy) panBy(dx, dy, dt * 0.75);
  }
  if (shown && followId != null) {
    const tank = shown.tanks.find((item) => item.id === followId);
    if (tank) {
      const arena = shown.snap.arena;
      const dx = tank.x - camX;
      const dy = tank.y - camY;
      if (driving(shown.snap)) {
        // Shift the camera by a whole period before smoothing the short displacement.
        camX = tank.x - wrapDelta(dx, arena);
        camY = tank.y - wrapDelta(dy, arena);
        goalX = tank.x;
        goalY = tank.y;
      } else if (dx * dx + dy * dy > arena * arena * 0.25) {
        camX = goalX = tank.x;
        camY = goalY = tank.y;
      } else {
        goalX = tank.x;
        goalY = tank.y;
      }
    }
  }
  const glide = 1 - Math.exp(-dt * 7);
  camX += (goalX - camX) * glide;
  camY += (goalY - camY) * glide;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#cdcdcd";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  updateLure(now);
  if (shown) {
    drawWorld(shown);
    if (firstPaint) {firstPaint=false;window.dispatchEvent(new Event('arena-painted'));}
  }
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawChrome(shown && shown.snap);
  requestAnimationFrame(frame);
}

function rememberPointer(event) {
  pointerX = event.offsetX;
  pointerY = event.offsetY;
  pointerOn = true;
}

function overChrome(x, y) {
  if ((hits.buttons || []).some((item) => pointIn(item, x, y))) return true;
  if ((hits.panels || []).some((item) => pointIn(item, x, y))) return true;
  if ((hits.cards || []).some((item) => pointIn(item, x, y))) return true;
  if ((hits.rows || []).some((item) => pointIn(item, x, y))) return true;
  if ((hits.ledgers || []).some((item) => pointIn(item, x, y))) return true;
  if (hits.map && pointIn(hits.map, x, y)) return true;
  return false;
}

function paintAt(kind, species, x, y, force) {
  if (!curr || kind === "lure") return;
  const world = cssToWorld(x, y);
  if(kind==="wall"){
    if(world.some(v=>v<0||v>=curr.arena)){lastPaint=null;return}
    const cell=world.map(v=>Math.floor(v/32));
    if (lastPaint && driving(curr) && cell.some((v,i)=>Math.abs(v-lastPaint[i])>curr.arena/64)) lastPaint=null;
    let [a,b]=lastPaint||cell;
    const dx=cell[0]-a,dy=cell[1]-b,steps=Math.max(Math.abs(dx),Math.abs(dy));
    if(!lastPaint)send({op:"place",kind,x:a*32+16,y:b*32+16});
    for(let i=1;i<=steps;i++){
      const u=Math.round(a+dx*i/steps),v=Math.round(b+dy*i/steps);
      send({op:"place",kind,x:u*32+16,y:v*32+16});
    }
    lastPaint=cell;return;
  }
  if (!force && lastPaint) {
    const dx = world[0] - lastPaint[0];
    const dy = world[1] - lastPaint[1];
    if (dx * dx + dy * dy < 100) return;
  }
  lastPaint = world;
  if (kind === "erase") send({ op: "erase", x: world[0], y: world[1] });
  else send({ op: "place", kind, species, x: world[0], y: world[1] });
}

function beginSlider(slider, x) {
  const value = sliderFromPointer(slider, slider.x, slider.w, x);
  sliderDrag = {
    key: slider.key, min: slider.min, max: slider.max, step: slider.step, invert: slider.invert, value,
  };
  send({ op: "world", key: slider.key, value });
}

canvas.addEventListener("pointerdown", (event) => {
  rememberPointer(event);
  for (const slider of hits.sliders) {
    if (pointIn(slider, pointerX, pointerY)) {
      beginSlider(slider, pointerX);
      if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
      return;
    }
  }
  for (const brush of hits.brushes || []) {
    if (pointIn(brush, pointerX, pointerY)) {
      tool = brush.tool;
      toolSpecies = brush.species || 0;
      brushDrag = { fromPanel: true };
      painting = false;
      lastPaint = null;
      if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
      return;
    }
  }
  for (const chip of hits.envs || []) {
    if (pointIn(chip, pointerX, pointerY)) {
      if (chip.enabled === undefined) {
        if (chip.add) send({ op: "env", add: chip.add, name: chip.name });
        else send({ op: "env", key: chip.key });
      } else send({ op: "env", key: chip.key, enabled: chip.enabled });
      return;
    }
  }
  if (tool !== "look" && tool !== "lure" && pointerOn && !overChrome(pointerX, pointerY)) {
    painting = true;
    brushDrag = { fromPanel: false };
    lastPaint = null;
    if (tool==="wall"||tool === "ore" || tool === "erase") paintAt(tool, toolSpecies, pointerX, pointerY, true);
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
  }
});

canvas.addEventListener("pointermove", (event) => {
  rememberPointer(event);
  if (painting && (tool==="wall"||tool === "ore" || tool === "erase")) {
    paintAt(tool, toolSpecies, pointerX, pointerY, false);
  }
  if (!sliderDrag) return;
  const slider = hits.sliders.find((item) => item.key === sliderDrag.key);
  if (!slider) return;
  const value = sliderFromPointer(slider, slider.x, slider.w, pointerX);
  if (value === sliderDrag.value) return;
  sliderDrag.value = value;
  send({ op: "world", key: sliderDrag.key, value });
});

canvas.addEventListener("pointerup", () => {
  const dropped = brushDrag && brushDrag.fromPanel;
  const wasPainting = painting;
  const px = pointerX;
  const py = pointerY;
  const onPanel = (hits.panels || []).some((panel) => pointIn(panel, px, py));
  sliderDrag = null;
  if (dropped && !onPanel && pointerOn && tool !== "look" && tool !== "lure") {
    paintAt(tool, toolSpecies, px, py, true);
    swallowClick = true;
  }
  if (wasPainting) {
    if (tool === "tank" || tool === "material") paintAt(tool, toolSpecies, px, py, true);
    swallowClick = true;
  }
  brushDrag = null;
  painting = false;
  lastPaint = null;
});

canvas.addEventListener("pointerleave", () => {
  if (!sliderDrag) pointerOn = false;
});

canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  const overPanel = hits.panels.some((panel) => pointIn(panel, event.clientX - rect.left, event.clientY - rect.top));
  if (overPanel) return;
  const pointerX = event.clientX - rect.left;
  const pointerY = event.clientY - rect.top;
  const anchor = screenPoint(pointerX, pointerY);
  const prev = fov;
  fov = Math.min(3.2, Math.max(minZoom(), Math.max(fov, minZoom()) * (event.deltaY > 0 ? 0.9 : 1.1)));
  if (fov === prev) return;
  const shifted = screenPoint(pointerX, pointerY);
  const dx = anchor[0] - shifted[0];
  const dy = anchor[1] - shifted[1];
  camX += dx;
  camY += dy;
  goalX += dx;
  goalY += dy;
  if (!freeLook) followFov = fov;
}, { passive: false });

canvas.addEventListener("click", (event) => {
  if (swallowClick) {
    swallowClick = false;
    return;
  }
  const x = event.offsetX;
  const y = event.offsetY;
  for (const button of hits.buttons) {
    if (x >= button.x && y >= button.y && x <= button.x + button.w && y <= button.y + button.h) {
      if (button.op === "speed") send({ op: "speed", speed: button.speed });
      else if (button.op === "studio" && window.studio) {
        window.studio.open(button.view === "edit" ? "create" : button.view);
      } else send({ op: button.op });
      return;
    }
  }
  for (const teach of hits.teaches || []) {
    if (x >= teach.x && y >= teach.y && x <= teach.x + teach.w && y <= teach.y + teach.h && curr) {
      const tank = curr.tanks.find((item) => item.name === teach.name);
      if (!tank) return;
      if (teachingId != null && Number(teachingId) === Number(tank.id)) {
        driveKeys.clear();
        send({ op: "teach", on: false });
      } else {
        followTank(tank.id);
        send({ op: "teach", id: tank.id, on: true });
      }
      return;
    }
  }
  for (const kill of hits.kills || []) {
    if (x >= kill.x && y >= kill.y && x <= kill.x + kill.w && y <= kill.y + kill.h && curr) {
      const targets = kill.species == null
        ? curr.tanks.filter((item) => item.name === kill.name)
        : curr.tanks.filter((item) => Number(item.species) === Number(kill.species));
      targets.forEach((tank) => send({ op: "kill", id: tank.id }));
      return;
    }
  }
  for (const net of hits.nets || []) {
    if (x >= net.x && y >= net.y && x <= net.x + net.w && y <= net.y + net.h && window.studio) {
      if (net.kind === "species") window.studio.openNet("species", net.id);
      else if (curr) {
        const tank = curr.tanks.find((item) => item.name === net.name);
        if (tank) window.studio.openNet("tank", tank.id);
      }
      return;
    }
  }
  for (const card of hits.cards || []) {
    if (x >= card.x && y >= card.y && x <= card.x + card.w && y <= card.y + card.h && curr) {
      const tank = curr.tanks.find((item) => item.name === card.name);
      if (tank) followTank(tank.id);
      return;
    }
  }
  if (hits.panels.some((panel) => pointIn(panel, x, y))) return;
  for (const row of hits.rows) {
    if (x >= row.x && y >= row.y && x <= row.x + row.w && y <= row.y + row.h) {
      const tank = (curr && curr.tanks || []).find((item) => item.species === row.species);
      if (tank) {
        followTank(tank.id);
      }
      return;
    }
  }
  const map = hits.map;
  if (map && x >= map.x && y >= map.y && x <= map.x + map.w && y <= map.y + map.h && curr) {
    const world = [
      (x - map.x) / map.w * curr.arena,
      (y - map.y) / map.h * curr.arena,
    ];
    let nearest = null;
    let best = 42 * 42;
    for (const tank of curr.tanks) {
      const dx = tank.x - world[0];
      const dy = tank.y - world[1];
      const dist = dx * dx + dy * dy;
      if (dist < best) {
        best = dist;
        nearest = tank;
      }
    }
    if (nearest) {
      followTank(nearest.id);
    } else {
      followId = null;
      window.followedTankId = null;
      freeLook = true;
      goalX = world[0];
      goalY = world[1];
    }
    return;
  }
  for (let index = hits.tanks.length - 1; index >= 0; index -= 1) {
    const tank = hits.tanks[index];
    const dx = x - tank.x;
    const dy = y - tank.y;
    if (dx * dx + dy * dy <= tank.r * tank.r) {
      followTank(tank.id);
      return;
    }
  }
});

window.addEventListener("keydown", (event) => {
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || (event.target && event.target.isContentEditable)) return;
  if (event.code === "ArrowLeft" || event.code === "ArrowRight" || event.code === "ArrowUp" || event.code === "ArrowDown") {
    event.preventDefault();
    panKeys.add(event.code);
    return;
  }
  if (event.code === "Escape") {
    event.preventDefault();
    if (teachingId != null) {
      driveKeys.clear();
      send({ op: "teach", on: false });
    }
    if (tool === "lure") {
      tool = "look";
      if (lure.knob) {
        lureKnob(false);
        lure.knob = false;
      }
      lure.on = false;
    }
    showWholeWorld();
    return;
  }
  if (!window.localArena && teachingId != null && (event.code === "KeyW" || event.code === "KeyA" || event.code === "KeyS" || event.code === "KeyD")) {
    event.preventDefault();
    driveKeys.add(event.code);
    sendDrive();
    return;
  }
  if (event.code === "Space") {
    event.preventDefault();
    if (!event.repeat) send({ op: "pause" });
  }
});

function sendDrive() {
  if (teachingId == null) return;
  let fx = 0;
  let fy = 0;
  if (driveKeys.has("KeyD")) fx += 1;
  if (driveKeys.has("KeyA")) fx -= 1;
  if (driveKeys.has("KeyS")) fy += 1;
  if (driveKeys.has("KeyW")) fy -= 1;
  send({ op: "drive", fx: fx, fy: fy });
}

window.addEventListener("keyup", (event) => {
  panKeys.delete(event.code);
  if (driveKeys.delete(event.code)) sendDrive();
});

window.addEventListener("blur", () => {
  panKeys.clear();
  pointerOn = false;
  if (driveKeys.size) {
    driveKeys.clear();
    sendDrive();
  }
});

window.addEventListener("resize", resize);
resize();
requestAnimationFrame(frame);
