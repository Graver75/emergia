/* Live network monitor. Reads snap.inspect; does not invent a timeline. */
(function () {
  const root = document.getElementById("monitor");
  if (!root) return;

  const KIND = {
    "руда": "#e8bc3e",
    "свой": "#7ec8ff",
    "чужой": "#ff8a3a",
    "материал": "#d28cff",
    "танк": "#ff8a3a",
    "пуля": "#f4f7f8",
  };
  const HISTORY_SPAN = 10;
  let built = false;
  let watch = null;
  let lastSnap = null;
  let netSig = "";
  let scheduled = false;
  let pending = null;
  let linkFrame = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function fit(canvas) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: rect.width || canvas.clientWidth || 1, h: rect.height || canvas.clientHeight || 1 };
  }

  function clamp(value, lo, hi) {
    return Math.max(lo, Math.min(hi, value));
  }

  function bucket(item) {
    if (item.group && /^(dome|memory|touch|body)$/.test(item.group)) return item.group;
    if (item.key && /^(dome|memory|touch|body)$/.test(item.key)) return item.key;
    const name = String(item.name || "");
    if (name.indexOf("купол") === 0) return "dome";
    if (name.indexOf("было") === 0 || name.indexOf("память") === 0) return "memory";
    if (name.indexOf("касание") === 0) return "touch";
    return "body";
  }

  function wires(inspect, group) {
    const packed = inspect && (inspect.gauges || inspect.groups);
    if (packed && Array.isArray(packed[group])) return packed[group];
    return ((inspect && inspect.inputs) || []).filter((item) => bucket(item) === group);
  }

  function parseSlots(items) {
    const slots = [null, null, null];
    items.forEach((item) => {
      if (item.slot != null && (item.angle != null || item.kind != null || item.on != null || item.amount != null)) {
        const index = Number(item.slot) > 2 ? Number(item.slot) - 1 : Number(item.slot);
        if (index >= 0 && index < 3) slots[index] = item;
        return;
      }
      const name = String(item.name || "");
      const match = /(?:купол|было|память|касание)\s+(\d+)\s+(.+)$/.exec(name);
      if (!match) return;
      const index = Number(match[1]) - 1;
      if (index < 0 || index > 2) return;
      if (!slots[index]) slots[index] = { kind: "", amount: 0, dist: 0, angle: 0, hit: false };
      const label = match[2];
      const value = Number(item.value) || 0;
      if (label === "даль") slots[index].dist = value;
      else if (label === "угол") slots[index].angle = value;
      else if (Math.abs(value) > Math.abs(slots[index].amount)) {
        slots[index].amount = value;
        slots[index].kind = label;
        slots[index].hit = Math.abs(value) > 0.05;
      }
    });
    return slots;
  }

  function bodyRead(items) {
    const map = {};
    items.forEach((item) => {
      if (item.hp != null || item.noseX != null) {
        map.hp = Number(item.hp) || 0;
        map.bag = Number(item.bag != null ? item.bag : item.material) || 0;
        map.noseX = Number(item.noseX != null ? item.noseX : item.nose) || 0;
        map.noseY = Number(item.noseY) || 0;
        map.velX = Number(item.velX) || 0;
        map.velY = Number(item.velY) || 0;
        return;
      }
      map[item.name] = Number(item.value) || 0;
    });
    return {
      hp: map.hp != null ? map.hp : (map["здоровье"] || 0),
      bag: map.bag != null ? map.bag : (map["мешок"] || 0),
      noseX: map.noseX != null ? map.noseX : (map["нос x"] || 0),
      noseY: map.noseY != null ? map.noseY : (map["нос y"] || 0),
      velX: map.velX != null ? map.velX : (map["ход x"] || 0),
      velY: map.velY != null ? map.velY : (map["ход y"] || 0),
      present: items.length > 0,
    };
  }

  function shownOut(unit, activation) {
    let v = Number(unit && (unit.out != null ? unit.out : unit.value)) || 0;
    if (activation === "relu") v = Math.max(0, v);
    return v;
  }

  function rgb(channels) {
    return "rgb(" + channels[0] + "," + channels[1] + "," + channels[2] + ")";
  }

  function mix(from, to, t) {
    return from.map((value, index) => Math.round(value + (to[index] - value) * t));
  }

  function paintDot(dot, value) {
    const mag = Math.min(1, Math.abs(value));
    if (mag < 0.06) {
      dot.style.background = "radial-gradient(circle at 35% 30%, #3a4550, #171e26 70%)";
      dot.style.boxShadow = "inset 0 0 0 1.5px rgba(255,255,255,0.08)";
      return;
    }
    const warm = value > 0;
    const hot = warm ? [255, 176, 42] : [74, 154, 255];
    const shine = warm ? [255, 236, 196] : [220, 236, 255];
    const dark = [22, 28, 36];
    const t = 0.34 + 0.66 * Math.pow(mag, 0.62);
    const body = mix(dark, hot, t);
    const mid = mix(dark, hot, Math.min(1, t + 0.18));
    const core = mix(body, shine, 0.45 + 0.5 * mag);
    dot.style.background = "radial-gradient(circle at 35% 30%, " + rgb(core) + ", " + rgb(mid) + " 46%, " + rgb(body) + " 100%)";
    const glow = Math.round(12 + mag * 30);
    const tint = warm ? "255, 164, 40" : "72, 146, 255";
    dot.style.boxShadow = "0 0 " + glow + "px rgba(" + tint + ", " + (0.32 + mag * 0.58) + ")";
  }

  function commandBy(commands, key) {
    return (commands || []).find((item) => item.key === key) || null;
  }

  function build() {
    root.innerHTML = "";
    const head = el("header", "mon-head");
    const title = el("div", "mon-title");
    title.append(el("i", "chip"), el("strong", "mon-name", "Монитор"));
    const seg = el("div", "seg");
    const tankBtn = el("button", "");
    tankBtn.type = "button";
    tankBtn.textContent = "Этот танк";
    tankBtn.addEventListener("click", () => switchTo("tank"));
    const speciesBtn = el("button", "");
    speciesBtn.type = "button";
    speciesBtn.textContent = "Среднее по виду";
    speciesBtn.addEventListener("click", () => switchTo("species"));
    seg.append(tankBtn, speciesBtn);
    const live = el("div", "live off");
    live.append(el("i"), el("span", "live-text", "ЖДЁМ"));
    const closer = el("button", "ghost mon-x icon-x", "×");
    closer.type = "button";
    closer.setAttribute("aria-label", "Закрыть монитор");
    closer.addEventListener("click", () => {
      if (window.studio) window.studio.open("catalog");
    });
    head.append(title, seg, live, closer);

    const body = el("div", "mon-body");
    const arena = el("section", "mon-panel");
    arena.append(el("h3", "", "Арена (онлайн)"), Object.assign(document.createElement("canvas"), { id: "mon-arena" }));
    const inputs = el("section", "mon-panel");
    inputs.id = "mon-inputs";
    inputs.append(el("h3", "", "Входы"));
    const net = el("section", "mon-panel mon-net");
    net.id = "mon-net";
    const stage = el("div", "mon-stage");
    const layers = el("div", "mon-layers");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    layers.append(svg);
    stage.append(layers);
    net.append(stage, el("p", "mon-note"));
    const commands = el("section", "mon-panel");
    commands.id = "mon-commands";
    commands.append(el("h3", "", "Команды"));
    body.append(arena, inputs, net, commands);

    const history = el("footer", "mon-history");
    history.hidden = true;
    const historyHead = document.createElement("header");
    historyHead.append(el("span", "history-title", "Последние 10 секунд"), el("span", "history-mark"));
    const plot = document.createElement("canvas");
    plot.id = "mon-history-plot";
    history.append(historyHead, plot);

    root.append(head, body, history);
    built = true;
  }

  function switchTo(kind) {
    if (!watch || !window.studio || !lastSnap) return;
    if (kind === "species") {
      if (watch.species == null) return;
      window.studio.openNet("species", watch.species);
      return;
    }
    let id = watch.kind === "tank" ? watch.id : null;
    if (id == null) {
      const tank = (lastSnap.tanks || []).find((item) => item.species === watch.species);
      if (tank) id = tank.id;
    }
    if (id == null) return;
    window.studio.openNet("tank", id);
  }

  function matches(inspect) {
    if (!inspect || !watch) return false;
    if (watch.kind === "tank") {
      return inspect.title === "Личная сеть" && String(inspect.who) === String(watch.id);
    }
    const row = ((lastSnap && lastSnap.species) || []).find((item) => item.index === watch.species);
    return inspect.title === "Сеть вида" && !!row && inspect.who === row.name;
  }

  function speciesRow() {
    const rows = (lastSnap && lastSnap.species) || [];
    if (!watch) return null;
    if (watch.species != null) return rows.find((item) => item.index === watch.species) || null;
    if (watch.kind === "tank") {
      const tank = (lastSnap.tanks || []).find((item) => item.id === watch.id);
      if (!tank) return null;
      return rows.find((item) => item.index === tank.species) || null;
    }
    return null;
  }

  function paintHeader(inspect) {
    const row = speciesRow();
    const chip = root.querySelector(".chip");
    const name = root.querySelector(".mon-name");
    const color = row ? row.color : "#20c4e6";
    if (chip) chip.style.background = color;
    let title = "Монитор";
    if (watch && watch.kind === "tank") {
      const tank = ((lastSnap && lastSnap.tanks) || []).find((item) => item.id === watch.id);
      const who = tank ? tank.name : (inspect && inspect.who) || watch.id;
      title = "Танк #" + (watch.id == null ? "—" : watch.id) + " · " + ((row && row.name) || who || "вид");
    } else if (row) {
      title = row.name;
    } else if (inspect && inspect.who) {
      title = inspect.who;
    }
    if (name) name.textContent = title;
    const buttons = root.querySelectorAll(".seg button");
    if (buttons[0]) buttons[0].setAttribute("aria-pressed", watch && watch.kind === "tank" ? "true" : "false");
    if (buttons[1]) buttons[1].setAttribute("aria-pressed", watch && watch.kind === "species" ? "true" : "false");
    const live = root.querySelector(".live");
    const liveText = root.querySelector(".live-text");
    const on = !!(inspect && matches(inspect) && inspect.live);
    if (live) live.classList.toggle("off", !on);
    if (liveText) liveText.textContent = on ? "LIVE" : (inspect && matches(inspect) ? "КАДР" : "ЖДЁМ");
  }

  function focusTanks() {
    const tanks = (lastSnap && lastSnap.tanks) || [];
    if (!watch) return [];
    if (watch.kind === "tank") return tanks.filter((item) => item.id === watch.id);
    if (watch.species != null) return tanks.filter((item) => item.species === watch.species).slice(0, 1);
    return [];
  }

  function drawArena() {
    const canvas = document.getElementById("mon-arena");
    if (!canvas || !lastSnap) return;
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#10161c";
    ctx.fillRect(0, 0, w, h);
    const arena = lastSnap.arena || 1600;
    const pad = 10;
    const scale = Math.min(w, h) - pad * 2;
    const s = scale / arena;
    const ox = (w - arena * s) / 2;
    const oy = (h - arena * s) / 2;
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let step = 0; step <= arena; step += 200) {
      ctx.moveTo(ox + step * s, oy);
      ctx.lineTo(ox + step * s, oy + arena * s);
      ctx.moveTo(ox, oy + step * s);
      ctx.lineTo(ox + arena * s, oy + step * s);
    }
    ctx.stroke();
    (lastSnap.ores || []).forEach((ore) => {
      const chunks = ore.chunks && ore.chunks.length ? ore.chunks : [[ore.x, ore.y]];
      ctx.fillStyle = ore.color || "#e8bc3e";
      chunks.forEach((chunk) => {
        ctx.beginPath();
        ctx.arc(ox + chunk[0] * s, oy + chunk[1] * s, Math.max(1.6, (ore.r || 8) * s), 0, Math.PI * 2);
        ctx.fill();
      });
    });
    const focus = focusTanks();
    const half = ((lastSnap.dome || 33.5) * Math.PI) / 180;
    const reach = (lastSnap.vision || 280) * s;
    focus.forEach((tank) => {
      const x = ox + tank.x * s;
      const y = oy + tank.y * s;
      ctx.fillStyle = "rgba(32, 210, 230, 0.16)";
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, reach, tank.angle - half, tank.angle + half);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(120, 230, 245, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
    (lastSnap.tanks || []).forEach((tank) => {
      const row = (lastSnap.species || [])[tank.species];
      const color = (row && row.color) || (lastSnap.colors && lastSnap.colors[tank.species]) || "#888";
      const hot = focus.some((item) => item.id === tank.id);
      const radius = Math.max(hot ? 7 : 3.5, (tank.r || 16) * s);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(ox + tank.x * s, oy + tank.y * s, radius, 0, Math.PI * 2);
      ctx.fill();
      if (hot) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
        const nose = (tank.r || 18) * s + 8;
        ctx.beginPath();
        ctx.moveTo(ox + tank.x * s, oy + tank.y * s);
        ctx.lineTo(ox + tank.x * s + Math.cos(tank.angle) * nose, oy + tank.y * s + Math.sin(tank.angle) * nose);
        ctx.strokeStyle = "#e8fbff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    });
  }

  function drawFan(canvas, slots, echo) {
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;
    const cy = h * 0.9;
    const radius = Math.min(w * 0.42, h * 0.74);
    const half = 33.5 * Math.PI / 180;
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.arc(cx, cy, radius, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = echo ? "rgba(120, 170, 210, 0.05)" : "rgba(255,255,255,0.035)";
    ctx.fill();
    [0.34, 0.67, 1].forEach((frac) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * frac, Math.PI, 0);
      ctx.strokeStyle = echo ? "rgba(150, 190, 220, 0.28)" : "rgba(255,255,255,0.16)";
      ctx.lineWidth = frac === 1 ? 2 : 1;
      ctx.stroke();
    });
    ctx.beginPath();
    [-Math.PI, -Math.PI / 2 - half, -Math.PI / 2, -Math.PI / 2 + half, 0].forEach((angle) => {
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    });
    ctx.strokeStyle = echo ? "rgba(150, 190, 220, 0.2)" : "rgba(255,255,255,0.1)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI / 2 - half, -Math.PI / 2 + half);
    ctx.closePath();
    ctx.fillStyle = echo ? "rgba(130, 180, 220, 0.08)" : "rgba(32, 196, 230, 0.1)";
    ctx.fill();
    ctx.strokeStyle = echo ? "rgba(160, 200, 230, 0.35)" : "rgba(180, 236, 246, 0.55)";
    ctx.lineWidth = echo ? 1.25 : 1.75;
    ctx.stroke();
    (slots || []).forEach((slot) => {
      if (!slot || !slot.hit) return;
      const angle = -Math.PI / 2 + clamp(Number(slot.angle) || 0, -1, 1) * half;
      const dist = clamp(Number(slot.dist) || 0, 0, 1);
      const reach = radius * (0.28 + 0.68 * (1 - dist));
      const color = KIND[slot.kind] || "#ffb020";
      ctx.fillStyle = color;
      ctx.globalAlpha = echo ? 0.28 : 0.55;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, reach, angle - 0.18, angle + 0.18);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = echo ? 0.45 : 0.95;
      ctx.strokeStyle = color;
      ctx.lineWidth = echo ? 2 : 3;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (!echo) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  function drawTouch(canvas, slots) {
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    const size = Math.min(w * 0.16, h * 0.34);
    for (let index = 0; index < 3; index += 1) {
      const slot = slots[index];
      const cx = w * (0.2 + index * 0.3);
      const cy = h * 0.56;
      const on = slot && slot.hit;
      const color = on ? (KIND[slot.kind] || "#ffb020") : "#2c3640";
      ctx.beginPath();
      ctx.moveTo(cx, cy - size);
      ctx.lineTo(cx + size * 0.86, cy + size * 0.78);
      ctx.lineTo(cx - size * 0.86, cy + size * 0.78);
      ctx.closePath();
      if (on) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 18;
      }
      ctx.fillStyle = color;
      ctx.fill();
      ctx.shadowBlur = 0;
      if (!on) {
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }

  function drawCore(canvas, body) {
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5;
    const cy = h * 0.52;
    const radius = Math.min(w, h) * 0.28;
    const glow = clamp(body.hp || 0, 0.2, 1);
    ctx.shadowColor = "rgba(32, 210, 230, 0.85)";
    ctx.shadowBlur = 16 + glow * 18;
    ctx.fillStyle = "rgba(32, 210, 230, " + (0.35 + glow * 0.55) + ")";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(190, 250, 255, 0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(230, 255, 255, 0.95)";
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.22, 0, Math.PI * 2);
    ctx.fill();
    const nx = Number(body.noseX) || 0;
    const ny = Number(body.noseY) || 0;
    ctx.strokeStyle = "#e8fbff";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + nx * radius, cy + ny * radius);
    ctx.stroke();
  }

  function paintInputs(inspect) {
    const host = document.getElementById("mon-inputs");
    if (!host) return;
    const ready = inspect && matches(inspect);
    const dome = ready ? parseSlots(wires(inspect, "dome")) : [];
    const memory = ready ? parseSlots(wires(inspect, "memory")) : [];
    const touch = ready ? parseSlots(wires(inspect, "touch")) : [];
    const body = ready ? bodyRead(wires(inspect, "body")) : { present: false };
    const sig = [
      dome.length && wires(inspect, "dome").length,
      memory.length && wires(inspect, "memory").length,
      touch.length && wires(inspect, "touch").length,
      body.present ? 1 : 0,
    ].join(",");
    if (host.dataset.sig !== sig) {
      host.dataset.sig = sig;
      host.querySelectorAll(".gauge").forEach((node) => node.remove());
      if (wires(inspect || {}, "dome").length) host.append(gauge("Купол", "dome"));
      if (wires(inspect || {}, "memory").length) host.append(gauge("Память", "memory"));
      if (wires(inspect || {}, "touch").length) host.append(gauge("Касания", "touch"));
      if (body.present) host.append(gauge("Тело", "body"));
    }
    const domeCanvas = host.querySelector('canvas[data-gauge="dome"]');
    const memoryCanvas = host.querySelector('canvas[data-gauge="memory"]');
    const touchCanvas = host.querySelector('canvas[data-gauge="touch"]');
    const bodyCanvas = host.querySelector('canvas[data-gauge="body"]');
    if (domeCanvas) drawFan(domeCanvas, dome, false);
    if (memoryCanvas) drawFan(memoryCanvas, memory, true);
    if (touchCanvas) drawTouch(touchCanvas, touch);
    if (bodyCanvas) drawCore(bodyCanvas, body);
  }

  function gauge(label, key) {
    const wrap = el("div", "gauge");
    wrap.append(el("span", "", label));
    const canvas = document.createElement("canvas");
    canvas.dataset.gauge = key;
    wrap.append(canvas);
    return wrap;
  }

  function netSignature(inspect) {
    if (!inspect || !inspect.layers) return "";
    return inspect.layers.map((layer) => (layer.activation || "") + ":" + ((layer.units || []).length)).join(",");
  }

  function layoutNeurons() {
    const host = document.querySelector("#mon-net .mon-layers");
    if (!host) return;
    host.querySelectorAll(".mon-col").forEach((col) => {
      const stack = col.querySelector(".neurons");
      const dots = stack ? [...stack.querySelectorAll(".neuron")] : [];
      if (!stack || !dots.length) return;
      const avail = stack.clientHeight || 0;
      const count = dots.length;
      if (avail < 40 || !count) return;
      let gap = 16;
      let size = Math.floor((avail - gap * (count - 1)) / count);
      if (size > 54) {
        size = 54;
        gap = Math.max(16, Math.floor((avail - size * count) / (count + 1)));
      } else if (size < 36) {
        gap = 10;
        size = Math.max(32, Math.floor((avail - gap * (count - 1)) / count));
      }
      stack.style.gap = gap + "px";
      dots.forEach((dot) => {
        dot.style.width = size + "px";
        dot.style.height = size + "px";
      });
    });
  }

  function paintNet(inspect) {
    const host = document.getElementById("mon-net");
    if (!host) return;
    const note = host.querySelector(".mon-note");
    const ready = !!(inspect && inspect.layers && inspect.layers.length);
    if (note) note.textContent = !inspect ? "Ждём кадр этой сети." : (inspect.empty || "");
    if (!ready) {
      netSig = "";
      const layers = host.querySelector(".mon-layers");
      if (layers) {
        const svg = layers.querySelector("svg");
        if (svg) svg.replaceChildren();
        [...layers.children].forEach((node) => {
          if (node.tagName !== "svg") node.remove();
        });
      }
      return;
    }
    const sig = netSignature(inspect);
    if (sig !== netSig) {
      netSig = sig;
      const layers = host.querySelector(".mon-layers");
      const svg = layers.querySelector("svg");
      [...layers.children].forEach((node) => {
        if (node.tagName !== "svg") node.remove();
      });
      inspect.layers.forEach((layer, index) => {
        const col = el("div", "mon-col");
        const title = el("div", "mon-title-col");
        title.append(el("b", "", "Слой " + (index + 1)));
        title.append(document.createTextNode(" · " + (layer.label || layer.activation || "")));
        const stack = el("div", "neurons");
        (layer.units || []).forEach((unit, unitIndex) => {
          const dot = el("button", "neuron");
          dot.type = "button";
          dot.dataset.layer = String(index);
          dot.dataset.unit = String(unitIndex);
          dot.setAttribute("aria-label", "Слой " + (index + 1) + ", нейрон " + (unitIndex + 1));
          stack.append(dot);
        });
        col.append(title, stack);
        layers.append(col);
      });
      if (svg) layers.append(svg);
    }
    host.querySelectorAll(".neuron").forEach((dot) => {
      const layer = inspect.layers[Number(dot.dataset.layer)];
      const unit = layer && layer.units[Number(dot.dataset.unit)];
      const value = shownOut(unit, layer && layer.activation);
      paintDot(dot, value);
      dot.dataset.value = String(Math.round(value * 1000) / 1000);
    });
    layoutNeurons();
    const token = ++linkFrame;
    requestAnimationFrame(() => {
      if (token !== linkFrame || root.hidden) return;
      layoutNeurons();
      drawLinks(inspect);
    });
  }

  function pickStrong(rows) {
    const champs = [];
    (rows || []).forEach((row, neuron) => {
      if (!Array.isArray(row)) return;
      let best = null;
      row.forEach((value, src) => {
        const mag = Math.abs(Number(value) || 0);
        if (!best || mag > best.mag) best = { neuron: neuron, src: src, value: Number(value) || 0, mag: mag };
      });
      if (best && best.mag >= 0.02) champs.push(best);
    });
    champs.sort((a, b) => b.mag - a.mag);
    if (!champs.length) return [];
    const cap = Math.min(4, champs.length);
    const floor = champs[0].mag * 0.34;
    const kept = [];
    champs.forEach((item) => {
      if (kept.length >= cap) return;
      if (kept.length >= 2 && item.mag < floor) return;
      kept.push(item);
    });
    return kept;
  }

  function drawLinks(inspect) {
    const host = document.querySelector("#mon-net .mon-layers");
    if (!host || !inspect || !inspect.layers) return;
    const svg = host.querySelector("svg");
    const box = host.getBoundingClientRect();
    if (!svg || box.width < 8 || box.height < 8) return;
    svg.setAttribute("viewBox", "0 0 " + box.width + " " + box.height);
    svg.replaceChildren();
    const columns = [...host.querySelectorAll(".mon-col")];
    const centers = columns.map((col) => [...col.querySelectorAll(".neuron")].map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2 - box.left,
        y: rect.top + rect.height / 2 - box.top,
      };
    }));
    function add(x1, y1, x2, y2, value, maxMag) {
      const mag = maxMag > 0 ? Math.min(1, Math.abs(value) / maxMag) : 1;
      const warm = value >= 0;
      const alpha = (0.62 + 0.34 * mag).toFixed(3);
      const color = warm ? "rgba(255,174,48," + alpha + ")" : "rgba(86,156,255," + alpha + ")";
      const glow = warm ? "rgba(255,150,40,0.2)" : "rgba(70,140,255,0.18)";
      const mid = (x1 + x2) / 2;
      const d = "M " + x1 + " " + y1 + " C " + mid + " " + y1 + ", " + mid + " " + y2 + ", " + x2 + " " + y2;
      [glow, color].forEach((stroke, index) => {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", stroke);
        path.setAttribute("stroke-width", index === 0 ? "9" : String(2.6 + mag * 1.5));
        path.setAttribute("stroke-linecap", "round");
        svg.append(path);
      });
    }
    inspect.layers.forEach((layer, index) => {
      if (index === 0) return;
      const kept = pickStrong(layer.weights || []);
      const maxMag = kept.reduce((max, item) => Math.max(max, item.mag), 0);
      const from = centers[index - 1] || [];
      const to = centers[index] || [];
      kept.forEach((item) => {
        if (!from[item.src] || !to[item.neuron]) return;
        add(from[item.src].x, from[item.src].y, to[item.neuron].x, to[item.neuron].y, item.value, maxMag);
      });
    });
  }

  function paintCommands(inspect) {
    const host = document.getElementById("mon-commands");
    if (!host) return;
    const ready = inspect && matches(inspect);
    const commands = ready ? (inspect.commands || []) : [];
    const keys = commands.map((item) => item.key || item.name).join(",");
    if (host.dataset.keys !== keys) {
      host.dataset.keys = keys;
      host.querySelectorAll(".instrument").forEach((node) => node.remove());
      const fx = commandBy(commands, "fx");
      const fy = commandBy(commands, "fy");
      if (fx || fy) host.append(instrumentCanvas(fx && fy ? "Сила X · Y" : (fx ? "Сила X" : "Сила Y"), "stick"));
      if (commandBy(commands, "turn")) host.append(instrumentCanvas("Поворот", "turn"));
      if (commandBy(commands, "fire")) host.append(instrumentCanvas("Выстрел", "fire"));
      if (commandBy(commands, "divide")) {
        const bar = instrument("Деление");
        bar.classList.add("instrument-bar");
        const wrap = el("div", "bar-wrap");
        const track = el("div", "bar");
        track.append(el("b"));
        wrap.append(track, el("i", "tick"));
        bar.append(wrap);
        host.append(bar);
      }
    }
    const fx = commandBy(commands, "fx");
    const fy = commandBy(commands, "fy");
    const stick = host.querySelector('canvas[data-role="stick"]');
    if (stick) drawStick(stick, fx ? Number(fx.value) || 0 : 0, fy ? Number(fy.value) || 0 : 0);
    const turn = commandBy(commands, "turn");
    const needle = host.querySelector('canvas[data-role="turn"]');
    if (needle && turn) drawNeedle(needle, Number(turn.value) || 0);
    const fire = commandBy(commands, "fire");
    const sun = host.querySelector('canvas[data-role="fire"]');
    if (sun && fire) drawSun(sun, Number(fire.value) || 0);
    const divide = commandBy(commands, "divide");
    const fill = host.querySelector(".bar b");
    if (fill && divide) {
      const value = clamp(Number(divide.value) || 0, 0, 1);
      fill.style.width = Math.round(value * 100) + "%";
      fill.style.boxShadow = value >= 0.5 ? "0 0 14px rgba(58, 215, 242, 0.75)" : "none";
    }
  }

  function instrument(label) {
    const wrap = el("div", "instrument");
    wrap.append(el("span", "", label));
    return wrap;
  }

  function instrumentCanvas(label, role) {
    const wrap = instrument(label);
    const canvas = document.createElement("canvas");
    canvas.dataset.role = role;
    wrap.append(canvas);
    return wrap;
  }

  function drawStick(canvas, x, y) {
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) * 0.34;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.03)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();
    ctx.fillStyle = "rgba(190, 206, 214, 0.75)";
    ctx.font = "600 12px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Y", cx, cy - radius - 14);
    ctx.fillText("X", cx + radius + 14, cy);
    const px = cx + clamp(x, -1, 1) * radius * 0.78;
    const py = cy - clamp(y, -1, 1) * radius * 0.78;
    ctx.shadowColor = "rgba(58, 214, 242, 0.9)";
    ctx.shadowBlur = 16;
    ctx.fillStyle = "#8eecff";
    ctx.beginPath();
    ctx.arc(px, py, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(px - 2.2, py - 2.2, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawNeedle(canvas, value) {
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h * 0.78;
    const radius = Math.min(w * 0.4, h * 0.58);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 8;
    ctx.stroke();
    const angle = -Math.PI / 2 + clamp(value, -1, 1) * (Math.PI / 2);
    const end = angle <= 0 ? angle + Math.PI * 2 : angle;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, end);
    ctx.strokeStyle = "rgba(255, 176, 48, 0.45)";
    ctx.lineWidth = 8;
    ctx.stroke();
    const tipX = cx + Math.cos(angle) * (radius - 2);
    const tipY = cy + Math.sin(angle) * (radius - 2);
    ctx.shadowColor = "rgba(255, 176, 48, 0.85)";
    ctx.shadowBlur = 12;
    ctx.strokeStyle = "#ffb030";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffd27a";
    ctx.beginPath();
    ctx.arc(tipX, tipY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1a222b";
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSun(canvas, value) {
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    const v = clamp(value, 0, 1);
    const cx = w / 2;
    const cy = h * 0.52;
    const radius = Math.min(w, h) * 0.28;
    ctx.strokeStyle = "rgba(255, 176, 48, " + (0.18 + v * 0.75) + ")";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    for (let index = 0; index < 8; index += 1) {
      const angle = -Math.PI / 2 + index * Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * radius * 0.62, cy + Math.sin(angle) * radius * 0.62);
      ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
      ctx.stroke();
    }
    ctx.shadowColor = "rgba(255, 160, 40, " + (0.15 + v * 0.8) + ")";
    ctx.shadowBlur = 8 + v * 26;
    const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius * 0.55);
    glow.addColorStop(0, "rgba(255, 244, 210, " + (0.35 + v * 0.65) + ")");
    glow.addColorStop(0.55, "rgba(255, 168, 40, " + (0.3 + v * 0.6) + ")");
    glow.addColorStop(1, "rgba(255, 120, 20, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function historyOf(inspect) {
    const raw = inspect && inspect.history;
    if (!Array.isArray(raw) || !raw.length) return null;
    const layers = inspect.layers || [];
    const frames = [];
    let depth = 0;
    let any = false;
    raw.forEach((frame) => {
      if (!frame || typeof frame !== "object" || !Array.isArray(frame.outs)) return;
      const bands = [];
      frame.outs.forEach((layerVals, index) => {
        const activation = (layers[index] && layers[index].activation) || "";
        const band = [];
        (Array.isArray(layerVals) ? layerVals : []).forEach((item) => {
          let value = Number(item);
          if (!Number.isFinite(value)) value = 0;
          if (activation === "relu") value = Math.max(0, value);
          band.push(value);
          any = true;
        });
        if (band.length) bands.push(band);
      });
      if (!bands.length) return;
      const fire = Number(frame.fire);
      frames.push({
        t: Number(frame.t),
        bands: bands,
        fire: Number.isFinite(fire) && fire >= 0.5,
      });
      depth = Math.max(depth, bands.reduce((sum, band) => sum + band.length, 0));
    });
    if (!any || !frames.length || !depth) return null;
    return { frames: frames, depth: depth };
  }

  function cellColor(value) {
    const mag = Math.min(1, Math.abs(value));
    if (mag < 0.06) return "rgba(255,255,255,0.05)";
    const alpha = 0.4 + 0.6 * Math.pow(mag, 0.55);
    if (value > 0) {
      return "rgba(255," + Math.round(186 - mag * 46) + "," + Math.round(64 - mag * 24) + "," + alpha + ")";
    }
    return "rgba(70," + Math.round(146 + mag * 24) + ",255," + alpha + ")";
  }

  function paintHistory(inspect) {
    const footer = root.querySelector(".mon-history");
    const plot = document.getElementById("mon-history-plot");
    if (!footer || !plot) return;
    const ready = inspect && matches(inspect) ? historyOf(inspect) : null;
    if (!ready) {
      footer.hidden = true;
      return;
    }
    const bands = ready.frames[ready.frames.length - 1].bands;
    const bandCount = bands.length;
    const cell = ready.depth > 20 ? 6 : 8;
    const plotH = 22 + ready.depth * (cell + 2) + Math.max(0, bandCount - 1) * 4;
    plot.style.height = Math.min(220, Math.max(96, plotH)) + "px";
    footer.hidden = false;
    const title = footer.querySelector(".history-title");
    if (title) title.textContent = "Последние 10 секунд";
    const mark = footer.querySelector(".history-mark");
    if (mark) {
      mark.replaceChildren(el("i"), document.createTextNode("выстрелы"));
    }
    const view = fit(plot);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#0e141b";
    ctx.fillRect(0, 0, w, h);
    const times = ready.frames.map((frame) => frame.t).filter((value) => Number.isFinite(value));
    const t1 = times.length ? times[times.length - 1] : 0;
    const t0 = t1 - HISTORY_SPAN;
    const cw = Math.max(3, (0.1 / HISTORY_SPAN) * w - 1.6);
    const markH = 16;
    const rowGap = 2;
    const layerGap = 5;
    const rows = ready.depth;
    const gaps = Math.max(0, rows - bandCount) * rowGap + Math.max(0, bandCount - 1) * layerGap;
    const cellH = Math.max(3, (h - markH - 6 - gaps) / Math.max(1, rows));
    const yAt = [];
    let cursor = markH;
    bands.forEach((band, bandIndex) => {
      band.forEach(() => {
        yAt.push(cursor);
        cursor += cellH + rowGap;
      });
      if (bandIndex < bands.length - 1) cursor += layerGap - rowGap;
    });
    ready.frames.forEach((frame, index) => {
      let x;
      if (Number.isFinite(frame.t)) x = ((frame.t - t0) / HISTORY_SPAN) * w;
      else x = ready.frames.length <= 1 ? w - 4 : (index / (ready.frames.length - 1)) * w;
      const left = x - cw;
      if (left > w || x < 0) return;
      let row = 0;
      frame.bands.forEach((band) => {
        band.forEach((value) => {
          if (yAt[row] == null) return;
          ctx.fillStyle = cellColor(value);
          ctx.fillRect(left, yAt[row], cw, Math.max(2, cellH - 1));
          row += 1;
        });
      });
      if (frame.fire) {
        const tip = x - cw / 2;
        ctx.fillStyle = "#d09ae6";
        ctx.beginPath();
        ctx.moveTo(tip, 2);
        ctx.lineTo(tip - 4.5, 11);
        ctx.lineTo(tip + 4.5, 11);
        ctx.fill();
      }
    });
  }

  function paint(snap, nextWatch) {
    lastSnap = snap || lastSnap;
    if (nextWatch) watch = nextWatch;
    if (!built) build();
    const raw = lastSnap && lastSnap.inspect;
    const inspect = raw && matches(raw) ? raw : null;
    paintHeader(raw);
    drawArena();
    paintInputs(inspect);
    paintNet(inspect);
    paintCommands(inspect);
    paintHistory(inspect);
  }

  function show(nextWatch) {
    watch = nextWatch || watch;
    if (!built) build();
    root.hidden = false;
    netSig = "";
    const inputs = document.getElementById("mon-inputs");
    const commands = document.getElementById("mon-commands");
    if (inputs) inputs.dataset.sig = "";
    if (commands) commands.dataset.keys = "";
    paint(lastSnap, watch);
  }

  function hide() {
    root.hidden = true;
  }

  function sync(snap, nextWatch) {
    pending = { snap: snap, watch: nextWatch };
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const item = pending;
      if (!item || root.hidden) return;
      paint(item.snap, item.watch);
    });
  }

  window.addEventListener("resize", () => {
    if (root.hidden || !built) return;
    paint(lastSnap, watch);
  });

  window.monitor = { show: show, hide: hide, sync: sync };
})();
