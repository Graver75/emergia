// Shared Canvas artwork for the laboratory, costume preview and expedition.
(() => {
function shade(hex, factor) {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift) => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * factor)));
  return "rgb(" + channel(16) + "," + channel(8) + "," + channel(0) + ")";
}

function withAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  return "rgba(" + ((value >> 16) & 255) + ", " + ((value >> 8) & 255) + ", " + (value & 255) + ", " + alpha + ")";
}

function recipeHas(list, key) {
  return Array.isArray(list) && list.indexOf(key) !== -1;
}

// Keep one small raster per paint, not one gradient per object per frame.
const haloTiles = new Map();
function glow(ctx, item, color, radius) {
  let tile = haloTiles.get(color);
  if (!tile) {
    tile = document.createElement("canvas");
    tile.width = tile.height = 96;
    const pen = tile.getContext("2d");
    const g = pen.createRadialGradient(48,48,0,48,48,48);
    g.addColorStop(0, color);
    g.addColorStop(1, color+"00");
    pen.globalAlpha=.32;
    pen.fillStyle=g;
    pen.fillRect(0,0,96,96);
    if (haloTiles.size>=48) haloTiles.clear();
    haloTiles.set(color,tile);
  }
  ctx.drawImage(tile,item.x-radius,item.y-radius,radius*2,radius*2);
}

// The cutter works on contact from any direction. Only its outer disc spins.
let sawPaths;
function makeSawPaths() {
  const edge = new Path2D();
  const bevel = new Path2D();
  const ports = new Path2D();
  const pitch = Math.PI / 6;
  const point = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
  for (let i = 0; i < 12; i++) {
    const a = i * pitch;
    const root = point(1.16, a);
    const tip = point(1.51, a + .39);
    const back = point(1.21, a + .32);
    if (i === 0) edge.moveTo(...root);
    else edge.lineTo(...root);
    edge.lineTo(...point(1.42, a + .19));
    edge.lineTo(...tip);
    edge.lineTo(...back);
    bevel.moveTo(...point(1.42, a + .19));
    bevel.lineTo(...tip);
    bevel.lineTo(...back);
    bevel.closePath();
    if (i % 3 !== 0) {
      ports.moveTo(...point(1.11, a + .06));
      ports.arc(0, 0, 1.11, a + .06, a + .26);
    }
  }
  edge.closePath();
  return { edge, bevel, ports };
}

function paintSaw(ctx, tank, recipe, detail, snap) {
  if (!recipeHas(recipe.outputs, "drill")) return;
  const radius = recipe.kit?.radius ?? snap.tankR;
  const locked = tank.drillLocked;
  const running = !locked && tank.sawPower > 0;
  const { edge, bevel, ports } = sawPaths ??= makeSawPaths();
  ctx.save();
  ctx.translate(tank.x, tank.y);
  ctx.rotate(tank.angle + (tank.sawAngle ?? 0));
  ctx.scale(radius, radius);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash([]);
  ctx.lineWidth = .095;
  ctx.strokeStyle = "#071421";
  ctx.stroke(edge);
  ctx.fillStyle = locked ? "#fe5f53" : running ? "#ffbe42" : "#91b5cc";
  ctx.fill(edge);
  ctx.fillStyle = locked ? "#ffb48e" : running ? "#fff6be" : "#e4f6ff";
  ctx.fill(bevel);
  if (detail) {
    ctx.strokeStyle = locked ? "#802439" : running ? "#975018" : "#344e68";
    ctx.lineWidth = .078;
    ctx.stroke(ports);
  }
  // An asymmetric index makes the shaft's actual speed legible at low frame rates.
  ctx.strokeStyle = locked ? "#ffddc6" : running ? "#ffffec" : "#ffbc49";
  ctx.lineWidth = .13;
  ctx.beginPath();
  ctx.arc(0, 0, 1.12, -.04, .36);
  ctx.stroke();
  ctx.restore();
}

function paint(ctx, tank, recipe, color, detail, snap) {
  paintSaw(ctx, tank, recipe, detail, snap);
  paintHull(ctx, tank, recipe, color, detail, snap);
}

function paintHull(ctx, tank, recipe, color, detail, snap) {
  const edge = shade(color, 0.55);
  const light = shade(color, 1.35);
  const dome = recipeHas(recipe.inputs, "dome");
  const memory = recipeHas(recipe.inputs, "memory");
  const touch = recipeHas(recipe.inputs, "touch");
  const ring = recipeHas(recipe.inputs, "ring");
  const bodyIn = recipeHas(recipe.inputs, "body");
  const forceX = recipeHas(recipe.outputs, "fx");
  const forceY = recipeHas(recipe.outputs, "fy");
  const turn = recipeHas(recipe.outputs, "turn");
  const fire = recipeHas(recipe.outputs, "fire");
  const bolt = recipeHas(recipe.outputs, "bolt");
  const divide = recipeHas(recipe.outputs, "divide");
  const body = recipe.kit?.radius??snap.tankR;
  const length = snap.barrelL / snap.tankR * body;
  const half = snap.barrelW / snap.tankR * body * 0.5;
  const fx = Math.cos(tank.angle);
  const fy = Math.sin(tank.angle);
  const rx = -fy;
  const ry = fx;
  const base = body * 0.84;
  const tip = body + length;
  const stroke = Math.max(1.1, body * 0.08);
  const widths = Array.isArray(recipe.hidden) ? recipe.hidden : [8];
  const acts = Array.isArray(recipe.activations) ? recipe.activations : [];

  function corner(along, side) {
    return [tank.x + fx * along + rx * side, tank.y + fy * along + ry * side];
  }

  function shell(radius) {
    ctx.beginPath();
    if (recipe.hull !== "operator") {
      ctx.arc(tank.x, tank.y, radius, 0, Math.PI * 2);
      return;
    }
    // Rounded hexagon, slightly longer along the direction of travel.
    const r = radius;
    ctx.save();
    ctx.translate(tank.x, tank.y);
    ctx.rotate(tank.angle);
    ctx.moveTo(1.09*r, 0);
    for (const sign of [1, -1]) {
      const x = sign*r, y = sign*r;
      ctx.quadraticCurveTo(1.09*x, .12*y, .98*x, .26*y);
      ctx.lineTo(.61*x, .78*y);
      ctx.quadraticCurveTo(.50*x, .92*y, .30*x, .92*y);
      ctx.lineTo(-.30*x, .92*y);
      ctx.quadraticCurveTo(-.50*x, .92*y, -.61*x, .78*y);
      ctx.lineTo(-.98*x, .26*y);
      ctx.quadraticCurveTo(-1.09*x, .12*y, -1.09*x, 0);
    }
    ctx.closePath();
    ctx.restore();
  }

  function barrel(extra) {
    const a = corner(base, half + extra);
    const b = corner(base, -(half + extra));
    const c = corner(tip + extra, -(half + extra));
    const d = corner(tip + extra, half + extra);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(c[0], c[1]);
    ctx.lineTo(d[0], d[1]);
    ctx.closePath();
  }

  function quad(points) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let index = 1; index < points.length; index += 1) {
      ctx.lineTo(points[index][0], points[index][1]);
    }
    ctx.closePath();
  }

  function paintQuad(points) {
    const cx = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const cy = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    const grown = points.map((point) => {
      const dx = point[0] - cx;
      const dy = point[1] - cy;
      const len = Math.hypot(dx, dy) || 1;
      return [point[0] + dx / len * stroke, point[1] + dy / len * stroke];
    });
    ctx.fillStyle = edge;
    quad(grown);
    ctx.fill();
    ctx.fillStyle = color;
    quad(points);
    ctx.fill();
  }

  function neuronBand(raw) {
    const width = Math.max(1, Math.min(32, Math.round(Number(raw) || 1)));
    if (width <= 8) return { beads: width, solid: false, thick: stroke * 0.42 };
    if (width <= 16) return { beads: 8, solid: true, thick: stroke * 0.62 };
    return { beads: 0, solid: true, thick: stroke * 0.9 };
  }

  function layerRadius(index, count) {
    const outer = body * 0.70;
    const inner = body * 0.30;
    if (count <= 1) return (outer + inner) * 0.5;
    return outer - (outer - inner) * index / (count - 1);
  }

  function ringBeads(radius, count, bead, fill) {
    ctx.fillStyle = fill;
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(
        tank.x + Math.cos(angle) * radius,
        tank.y + Math.sin(angle) * radius,
        bead,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }

  function drawRing(radius, raw, act) {
    const mark = neuronBand(raw);
    const name = act || "tanh";
    if (!detail) {
      ctx.strokeStyle = light;
      ctx.lineWidth = mark.thick;
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      return;
    }
    if (mark.solid || name === "tanh") {
      ctx.strokeStyle = name === "tanh" ? light : shade(color, 0.72);
      ctx.lineWidth = mark.solid ? mark.thick : Math.max(0.55, stroke * 0.28);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (name === "relu" || name === "leaky_relu") {
      const teeth = 8;
      const reach = Math.min(body * 0.09, body * 0.28 / Math.max(widths.length, 1));
      ctx.fillStyle = light;
      ctx.beginPath();
      for (let index = 0; index < teeth; index += 1) {
        const a0 = (index / teeth) * Math.PI * 2;
        const a1 = ((index + 0.5) / teeth) * Math.PI * 2;
        const a2 = ((index + 1) / teeth) * Math.PI * 2;
        ctx.moveTo(tank.x + Math.cos(a0) * radius, tank.y + Math.sin(a0) * radius);
        ctx.lineTo(tank.x + Math.cos(a1) * (radius + reach), tank.y + Math.sin(a1) * (radius + reach));
        ctx.lineTo(tank.x + Math.cos(a2) * radius, tank.y + Math.sin(a2) * radius);
      }
      ctx.fill();
    }
    if (name === "leaky_relu") {
      ctx.strokeStyle = light;
      ctx.lineWidth = Math.max(0.4, mark.thick * 0.35);
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, Math.max(1, radius - body * 0.07), 0, Math.PI * 2);
      ctx.stroke();
    }
    if (name === "silu" || name === "linear") {
      ctx.strokeStyle = light;
      ctx.lineWidth = mark.thick;
      ctx.lineCap = name === "linear" ? "square" : "butt";
      ctx.setLineDash(name === "linear" ? [body * 0.14, body * 0.12] : [body * 0.1, body * 0.09]);
      ctx.beginPath();
      ctx.arc(tank.x, tank.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineCap = "round";
    }
    if (name === "sigmoid" && mark.beads === 0) {
      ringBeads(radius, 12, Math.min(body * 0.08, mark.thick * 0.95), light);
    }
    if (mark.beads > 0) {
      const bead = Math.min(body * 0.085, (Math.PI * radius / mark.beads) * 0.34);
      ringBeads(radius, mark.beads, Math.max(0.65, bead), shade(color, 1.55));
    }
  }

  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (turn) {
    ctx.strokeStyle = shade(color, 1.18);
    ctx.lineWidth = Math.max(stroke * 0.7, 0.8);
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body + stroke * 0.9, 0, Math.PI * 2);
    ctx.stroke();
  }
  if(recipe.kit?.mounts && window.hullPods){
    for(const pod of window.hullPods(recipe.kit,tank.angle)){
      const tint=window.hullModules[pod.id].color;
      ctx.save();
      ctx.translate(tank.x+pod.x,tank.y+pod.y);
      ctx.rotate(Math.atan2(pod.y,pod.x));
      ctx.lineWidth=stroke;
      ctx.beginPath();ctx.arc(0,0,pod.r,0,Math.PI*2);
      ctx.fillStyle="#132638";ctx.fill();ctx.strokeStyle=tint;ctx.stroke();
      ctx.scale(pod.r,pod.r);
      ctx.lineWidth=.16;
      ctx.beginPath();
      if(pod.id==="compute")ctx.rect(-.35,-.35,.7,.7);
      if(pod.id==="collector")ctx.arc(0,0,.49,.25*Math.PI,1.75*Math.PI);
      if(pod.id==="drive"){ctx.moveTo(-.22,-.44);ctx.lineTo(.28,0);ctx.lineTo(-.22,.44)}
      ctx.stroke();ctx.restore();
    }
  }
  if (detail && forceX) {
    paintQuad([
      corner(-body * 0.62, body * 0.2),
      corner(-body * 0.62, -body * 0.2),
      corner(-body * 1.18, -body * 0.07),
      corner(-body * 1.18, body * 0.07),
    ]);
  }
  if (detail && forceY) {
    paintQuad([
      corner(body * 0.18, body * 0.62),
      corner(-body * 0.18, body * 0.62),
      corner(-body * 0.08, body * 1.16),
      corner(body * 0.08, body * 1.16),
    ]);
    paintQuad([
      corner(body * 0.18, -body * 0.62),
      corner(-body * 0.18, -body * 0.62),
      corner(-body * 0.08, -body * 1.16),
      corner(body * 0.08, -body * 1.16),
    ]);
  }
  if (recipeHas(recipe.outputs, "boost")) {
    ctx.save();
    ctx.translate(tank.x, tank.y);
    ctx.rotate(tank.angle);
    ctx.scale(body, body);
    for (const sign of [-1, 1]) {
      ctx.fillStyle = "#123456";
      ctx.fillRect(-1.28, sign * .38 - .18, .64, .36);
      ctx.fillStyle = "#55eaff";
      ctx.fillRect(-1.24, sign * .38 - .12, .13, .24);
      ctx.fillStyle = "#5697bd";
      ctx.fillRect(-1.06, sign * .38 - .15, .26, .30);
    }
    ctx.restore();
  }
  if (fire) {
    ctx.fillStyle = edge;
    barrel(stroke);
    ctx.fill();
    ctx.fillStyle = color;
    barrel(0);
    ctx.fill();
  }
  if (bolt) {
    const zig = [0, 0.45, -0.45, 0.45, 0];
    ctx.beginPath();
    zig.forEach((kick, index) => {
      const along = body * (index - 2) * 0.16;
      const x = tank.x + fx * along + rx * (-body * 1.15 + kick * body * 0.22);
      const y = tank.y + fy * along + ry * (-body * 1.15 + kick * body * 0.22);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = "#3d4d88";
    ctx.lineWidth = Math.max(1.2, stroke * 0.85);
    ctx.stroke();
    ctx.strokeStyle = "#eef6ff";
    ctx.lineWidth = Math.max(0.7, stroke * 0.4);
    ctx.stroke();
  }
  ctx.fillStyle = edge;
  shell(body);
  ctx.fill();
  ctx.fillStyle = color;
  shell(body - stroke);
  ctx.fill();
  ctx.fillStyle = shade(color, 1.28);
  ctx.beginPath();
  ctx.arc(tank.x - body * 0.28, tank.y - body * 0.34, body * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = edge;
  ctx.lineWidth = stroke;
  shell(body);
  ctx.stroke();
  if (divide) {
    ctx.fillStyle = "#cdcdcd";
    for (const side of [1, -1]) {
      const notch = corner(0, side * body * 0.96);
      ctx.beginPath();
      ctx.arc(notch[0], notch[1], body * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (let index = 0; index < widths.length; index += 1) {
    drawRing(layerRadius(index, widths.length), widths[index], acts[index]);
  }
  if (detail && bodyIn) {
    ctx.fillStyle = shade(color, 1.5);
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade(color, 0.5);
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body * 0.07, 0, Math.PI * 2);
    ctx.fill();
  }
  if (divide) {
    const left = corner(0, body * 0.52);
    const right = corner(0, -body * 0.52);
    ctx.strokeStyle = shade(color, 0.42);
    ctx.lineWidth = Math.max(0.75, stroke * 0.5);
    ctx.beginPath();
    ctx.moveTo(left[0], left[1]);
    ctx.lineTo(right[0], right[1]);
    ctx.stroke();
  }
  if (recipeHas(recipe.inputs,"marker")){
    ctx.save();
    ctx.translate(tank.x,tank.y);
    ctx.rotate(tank.angle);
    ctx.strokeStyle="#baffef";
    ctx.lineWidth=1.8;
    for(let i=0;i<4;i++){
      ctx.rotate(Math.PI/2);
      ctx.beginPath();ctx.moveTo(body+1,-4);ctx.lineTo(body+5,0);ctx.lineTo(body+1,4);ctx.stroke();
    }
    ctx.restore();
  }
  if (detail && memory) {
    ctx.strokeStyle = withAlpha(color, 0.55);
    ctx.lineWidth = stroke * 0.85;
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body + stroke * 2.4, tank.angle - 1.15, tank.angle + 1.15);
    ctx.stroke();
  }
  if (ring) {
    ctx.strokeStyle = withAlpha(color, 0.75);
    ctx.lineWidth = Math.max(0.8, stroke * 0.55);
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body * (recipeHas(recipe.outputs, "drill") ? 1.61 : 1.42), 0, Math.PI * 2);
    ctx.stroke();
  }
  if (dome) {
    const near = tank.angle - 0.82;
    const far = tank.angle + 0.82;
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, body - stroke * 0.35, near, far);
    ctx.arc(tank.x, tank.y, body * 0.78, far, near, true);
    ctx.closePath();
    ctx.fill();
  }
  if (detail && touch) {
    const studs = [tank.angle + 2.2, tank.angle + Math.PI, tank.angle - 2.2];
    for (const angle of studs) {
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      const px = -uy;
      const py = ux;
      const reach = body * 1.26;
      const root = body * 0.84;
      const wing = body * 0.15;
      ctx.fillStyle = edge;
      ctx.beginPath();
      ctx.moveTo(tank.x + ux * (root - stroke) + px * (wing + stroke * 0.35), tank.y + uy * (root - stroke) + py * (wing + stroke * 0.35));
      ctx.lineTo(tank.x + ux * (reach + stroke), tank.y + uy * (reach + stroke));
      ctx.lineTo(tank.x + ux * (root - stroke) - px * (wing + stroke * 0.35), tank.y + uy * (root - stroke) - py * (wing + stroke * 0.35));
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(tank.x + ux * root + px * wing, tank.y + uy * root + py * wing);
      ctx.lineTo(tank.x + ux * reach, tank.y + uy * reach);
      ctx.lineTo(tank.x + ux * root - px * wing, tank.y + uy * root - py * wing);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.setLineDash([]);
  ctx.lineJoin = "miter";
  ctx.lineCap = "butt";
}
window.tankArt = {paint, paintHull, paintSaw, glow, shade, withAlpha, recipeHas};
})();
