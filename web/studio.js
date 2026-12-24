/* Live network monitor. Reads snap.inspect; does not invent a timeline. */
(function () {
  const root = document.getElementById("monitor");
  if (!root) return;

  const KIND = {
    "руда": "#e8bc3e",
    "свой": "#7ec8ff",
    "чужой": "#ff8a3a",
    "материал": "#d28cff",
    "юнит": "#ff8a3a",
    "пуля": "#f4f7f8",
  };
  const HISTORY_SPAN = 10;
  const localHistory = [];
  let lastRemember = 0;
  let lastLayers = [];
  let held = null;
  let heldKey = "";
  let built = false;
  let watch = null;
  let resetFunctions;
  let lastSnap = null;
  let followUnit = false;
  let arenaView = null;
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
    if (item.group && /^(dome|memory|touch|body|ring|marker|point|lidar|field|operator)$/.test(item.group)) return item.group;
    if (item.key && /^(dome|memory|touch|body|ring|marker|point|lidar|field|operator)$/.test(item.key)) return item.key;
    const name = String(item.name || "");
    if (name.indexOf("купол") === 0) return "dome";
    if (name.indexOf("было") === 0 || name.indexOf("память") === 0) return "memory";
    if (name.indexOf("касание") === 0) return "touch";
    if (name.indexOf("круг") === 0) return "ring";
    return "body";
  }

  function wires(inspect, group) {
    const packed = inspect && (inspect.gauges || inspect.groups);
    if (packed && Array.isArray(packed[group])) return packed[group];
    return ((inspect && inspect.inputs) || []).filter((item) => bucket(item) === group);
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
    dot.style.setProperty("--signal",value < 0 ? "252 128 115" : "83 224 202");
    dot.style.setProperty("--power",mag.toFixed(2));
    dot.style.setProperty("--arc",mag*360+"deg");
  }

  function commandBy(commands, key) {
    return (commands || []).find((item) => item.key === key) || null;
  }

  function build() {
    // The standalone studio has no colony icon library.
    const icon = (name, size = 18) => window.monitor.icon?.(name, size) || "";
    const heading = (name, title) => {
      const row = el("h3", "cos-title", title);
      row.insertAdjacentHTML("afterbegin", icon(name, 20));
      return row;
    };
    root.innerHTML = "";
    const head = el("header", "mon-head");
    const title = el("div", "mon-title");
    const prevTank = el("button", "mon-step", "‹");
    prevTank.type = "button";
    prevTank.setAttribute("aria-label", "Предыдущий юнит");
    prevTank.addEventListener("click", () => stepTank(-1));
    const nextTank = el("button", "mon-step", "›");
    nextTank.type = "button";
    nextTank.setAttribute("aria-label", "Следующий юнит");
    nextTank.addEventListener("click", () => stepTank(1));
    if (icon("back")) {
      prevTank.innerHTML = icon("back", 16);
      nextTank.innerHTML = icon("next", 16);
    }
    title.append(prevTank, el("i", "chip"), el("strong", "mon-name", "Монитор"), el("span", "mon-step-count", ""), nextTank);
    if(document.body.dataset.version) title.append(el("small","lab-origin",document.body.dataset.version));
    const seg = el("div", "seg");
    const tankBtn = el("button", "");
    tankBtn.type = "button";
    tankBtn.textContent = "Этот юнит";
    tankBtn.addEventListener("click", () => switchTo("tank"));
    const speciesBtn = el("button", "");
    speciesBtn.type = "button";
    speciesBtn.textContent = "Сеть вида";
    speciesBtn.title="Сеть вида на наблюдении первого живого юнита";
    speciesBtn.addEventListener("click", () => switchTo("species"));
    seg.append(tankBtn, speciesBtn);
    const speed = el("label", "mon-speed");
    speed.append(el("span", "", "скорость"));
    const speedRange = document.createElement("input");
    speedRange.type = "range";
    speedRange.min = "0";
    speedRange.max = "20";
    speedRange.step = "1";
    speedRange.value = "1";
    speedRange.setAttribute("aria-label", "Скорость мира");
    const speedRead = el("b", "mon-speed-read", "1×");
    const pushSpeed = () => {
      const value = Math.max(0, Math.min(20, Math.round(Number(speedRange.value) || 0)));
      speedRead.textContent = value ? value + "×" : "пауза";
      if (window.worldSend) window.worldSend({ op: "speed", speed: value });
    };
    speedRange.addEventListener("input", pushSpeed);
    speed.append(speedRange, speedRead);
    const live = el("div", "live off");
    live.append(el("i"), el("span", "live-text", "ЖДЁМ"));
    const closer = el("button", "ghost mon-x icon-x", "×");
    closer.type = "button";
    closer.setAttribute("aria-label", "Закрыть монитор");
    closer.addEventListener("click", () => {
      if (window.studio) window.studio.open("catalog");
    });
    head.append(title, seg, speed, live, closer);

    const body = el("div", "mon-body");
    const arena = el("section", "mon-panel");
    const arenaCanvas = document.createElement("canvas");
    arenaCanvas.id = "mon-arena";
    arenaCanvas.setAttribute("aria-label", "Радар. Нажмите на юнит, чтобы смотреть его сеть.");
    arenaCanvas.addEventListener("click", (event) => pickTank(arenaCanvas, event.offsetX, event.offsetY));
    arenaCanvas.addEventListener("pointermove", (event) => {
      arenaCanvas.style.cursor = tankAt(arenaCanvas, event.offsetX, event.offsetY) ? "pointer" : "default";
    });
    arena.classList.add("radar-panel", "cos-card");
    const radarLabel = heading("map", "Арена");
    const camera = el("div", "mon-camera");
    camera.setAttribute("role", "group");
    camera.setAttribute("aria-label", "Вид арены");
    for (const [mode, label, title] of [
      ["map", "Карта", "Показать всю карту"],
      ["unit", "Юнит", "Следовать за выбранным юнитом на карте"],
    ]) {
      const option = el("button", "", label);
      option.type = "button";
      option.title = title;
      option.dataset.mode = mode;
      option.onclick = () => {
        followUnit = mode === "unit";
        drawArena();
      };
      camera.append(option);
    }
    const zoom = el("button", "radar-expand");
    zoom.type = "button";
    zoom.title = "Развернуть арену";
    zoom.setAttribute("aria-label", zoom.title);
    zoom.setAttribute("aria-pressed", "false");
    zoom.innerHTML = icon("expand", 18) || "⛶";
    zoom.onclick = () => {
      const large = root.classList.toggle("radar-large");
      zoom.title = large ? "Свернуть арену" : "Развернуть арену";
      zoom.setAttribute("aria-label", zoom.title);
      zoom.setAttribute("aria-pressed", String(large));
      drawArena();
    };
    radarLabel.append(camera, zoom);
    arena.append(radarLabel, arenaCanvas);
    const inputs = el("section", "mon-panel");
    inputs.id = "mon-inputs";
    inputs.classList.add("cos-card");
    const sensorsLabel = heading("aim", "Сенсоры");
    sensorsLabel.append(el("i","cos-stripes"));
    inputs.append(sensorsLabel,el("div","gauge-tabs"));
    const net = el("section", "mon-panel mon-net cos-card");
    net.id = "mon-net";
    const stage = el("div", "mon-stage");
    const layers = el("div", "mon-layers");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    layers.append(svg);
    stage.append(layers);
    const toolbar=el("div","signal-toolbar");
    const toggle=el("button","","Все связи");
    toggle.title="Показать все связи, включая нулевые. Толщина и яркость показывают величину текущего вклада.";
    toggle.setAttribute("aria-pressed","false");
    toggle.onclick=()=>{
      const selected=net.querySelector('.neuron[aria-pressed="true"]');
      if(selected) selected.click();
      const all=net.classList.toggle("show-all",!!selected || !net.classList.contains("show-all"));
      toggle.setAttribute("aria-pressed",String(all));
      paintNet(held);
    };
    toggle.insertAdjacentHTML("afterbegin",icon("net",16));
    const expand=el("button","");
    const labelExpand = (wide) => {
      expand.setAttribute("aria-pressed",String(wide));
      expand.innerHTML = icon("expand",16)+(wide?"Свернуть":"Развернуть");
    };
    labelExpand(false);
    expand.onclick=()=>{
      root.classList.remove("timeline-open");
      root.querySelector(".timeline-toggle")?.setAttribute("aria-pressed","false");
      labelExpand(root.classList.toggle("wide-net"));
      paintNet(held);
    };
    const netHeading=heading("net","Нейросеть");
    netHeading.append(el("span","mon-link-mode"));
    toolbar.append(netHeading,toggle,expand);
    const summary=el("div","mon-summary");
    summary.insertAdjacentHTML("afterbegin",icon("pulse"));
    summary.append(el("strong","mon-formula","Вклад = сигнал × вес"),el("p","mon-note"),el("span","pos","＋ прибавляет"),el("span","neg","− вычитает"));
    net.append(toolbar,stage,summary);
    const commands = el("section", "mon-panel");
    commands.id = "mon-commands";
    commands.append(el("h3", "", "Команды"));
    body.append(arena, inputs, net, commands);

    const history = el("footer", "mon-history cos-card");
    history.hidden = true;
    const historyHead = document.createElement("header");
    historyHead.append(el("span", "history-title", "Последние 10 секунд"), el("span", "history-mark"));
    const plot = document.createElement("canvas");
    plot.id = "mon-history-plot";
    history.append(historyHead, plot);

    const timeline=el("button","timeline-toggle","История");
    timeline.insertAdjacentHTML("afterbegin",icon("history",16));
    timeline.onclick=()=>{
      root.classList.remove("wide-net");labelExpand(false);
      const open=root.classList.toggle("timeline-open");
      timeline.setAttribute("aria-pressed",String(open));paintHistory(held);
      if(!open)drawArena();
    };
    toolbar.append(timeline);
    if (window.openDecisionLab) {
      const experiment = el("button","decision-launch","Что, если?");
      experiment.insertAdjacentHTML("afterbegin",icon("adjust",16));
      experiment.title="Изменить сигналы или выключить нейрон на копии одного решения";
      experiment.disabled=true;
      experiment.onclick=()=>{
        const selected=net.querySelector('.neuron[data-kind="out"][aria-pressed="true"]');
        if (held?.decisionCopy) window.openDecisionLab(held,root.querySelector(".mon-name").textContent,Number(selected?.dataset.index ?? 0));
      };
      netHeading.after(experiment);
    }
    resetFunctions = window.neuroMount?.(net,toolbar,()=>watch);
    body.append(history);
    root.append(head,body);
    const resize=new ResizeObserver(()=>{
      if(root.hidden||!held)return;
      drawArena();paintInputs(held);paintNet(held);
    });
    resize.observe(arenaCanvas);
    resize.observe(stage);
    resize.observe(inputs);
    built = true;
    window.addEventListener("keydown", (event) => {
      if (root.hidden) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const tag = event.target && event.target.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      event.preventDefault();
      stepTank(event.key === "ArrowLeft" ? -1 : 1);
    });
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

  function tankRoster() {
    const tanks = ((lastSnap && lastSnap.tanks) || []).filter(t => t.selectable !== false);
    // Expedition slots can be empty during repair or after a recall.
    const order = new Map();
    (lastSnap?.species || []).forEach((row, index) => {
      if (row) order.set(row.index, index);
    });
    tanks.sort((a, b) => {
      const left = order.has(a.species) ? order.get(a.species) : a.species;
      const right = order.has(b.species) ? order.get(b.species) : b.species;
      if (left !== right) return left - right;
      return Number(a.id) - Number(b.id);
    });
    return tanks;
  }

  function stepTank(delta) {
    const roster = tankRoster();
    if (roster.length < 2 || !window.studio) return;
    let index = -1;
    if (watch && watch.kind === "tank") {
      index = roster.findIndex((item) => Number(item.id) === Number(watch.id));
    }
    if (index < 0) {
      const species = watch && (watch.kind === "species" ? Number(watch.id) : Number(watch.species));
      const first = roster.findIndex((item) => Number(item.species) === species);
      const start = first >= 0 ? first : 0;
      const dest = delta > 0 ? start : (start - 1 + roster.length) % roster.length;
      window.studio.openNet("tank", roster[dest].id);
      return;
    }
    const dest = (index + delta + roster.length) % roster.length;
    window.studio.openNet("tank", roster[dest].id);
  }

  let switching = false;

  function replacementTank() {
    if (!watch || watch.kind !== "tank" || watch.species == null || !lastSnap) return null;
    const tanks = lastSnap.tanks || [];
    if (tanks.some((item) => Number(item.id) === Number(watch.id))) return null;
    const same = tanks.filter((item) => Number(item.species) === Number(watch.species));
    if (!same.length) return null;
    return same.reduce((best, item) => Number(item.id) > Number(best.id) ? item : best);
  }

  function matches(inspect) {
    if (!inspect || !watch) return false;
    if (watch.kind === "tank") {
      return inspect.title === "Личная сеть" && String(inspect.who) === String(watch.id);
    }
    const row = ((lastSnap && lastSnap.species) || []).find((item) => item?.index === watch.species);
    return inspect.title === "Сеть вида" && !!row && inspect.who === row.name;
  }

  function speciesRow() {
    const rows = (lastSnap && lastSnap.species) || [];
    if (!watch) return null;
    if (watch.species != null) return rows.find((item) => item?.index === watch.species) || null;
    if (watch.kind === "tank") {
      const tank = (lastSnap.tanks || []).find((item) => item.id === watch.id);
      if (!tank) return null;
      return rows.find((item) => item?.index === tank.species) || null;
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
      title = "Юнит #" + (watch.id == null ? "—" : watch.id) + " · " + ((row && row.name) || who || "вид");
    } else if (row) {
      title = row.name;
    } else if (inspect && inspect.who) {
      title = inspect.who;
    }
    if (name) name.textContent = title;
    const roster = tankRoster();
    const stepCount = root.querySelector(".mon-step-count");
    const steps = root.querySelectorAll(".mon-step");
    const at = watch && watch.kind === "tank"
      ? roster.findIndex((item) => Number(item.id) === Number(watch.id))
      : -1;
    if (stepCount) stepCount.textContent = at >= 0 ? (at + 1) + "/" + roster.length : String(roster.length || "");
    steps.forEach((button) => { button.disabled = roster.length < 2; });
    const buttons = root.querySelectorAll(".seg button");
    if (buttons[0]) buttons[0].setAttribute("aria-pressed", watch && watch.kind === "tank" ? "true" : "false");
    if (buttons[1]) buttons[1].setAttribute("aria-pressed", watch && watch.kind === "species" ? "true" : "false");
    const live = root.querySelector(".live");
    const liveText = root.querySelector(".live-text");
    const on = !!(inspect && matches(inspect) && inspect.live && !lastSnap?.paused && lastSnap?.speed);
    if (live) live.classList.toggle("off", !on);
    if (liveText) liveText.textContent = on ? "LIVE" : (inspect && matches(inspect) ? "КАДР" : "ЖДЁМ");
    const range = root.querySelector(".mon-speed input");
    const read = root.querySelector(".mon-speed-read");
    if (range && read && lastSnap && document.activeElement !== range) {
      const value = Math.max(0, Math.min(20, Math.round(Number(lastSnap.speed) || 0)));
      range.value = String(value);
      read.textContent = lastSnap.paused || value === 0 ? "пауза" : value + "×";
    }
  }

  function tankAt(canvas, x, y) {
    if (!lastSnap || !arenaView || arenaView.canvas !== canvas) return null;
    const { cx, cy, w, h, zoom, side } = arenaView;
    const dx = (x - w / 2) / zoom + cx;
    const dy = (y - h / 2) / zoom + cy;
    const delta = d => side ? d - Math.round(d / side) * side : d;
    let best = null;
    let bestDist = Infinity;
    (lastSnap.tanks || []).forEach((tank) => {
      if (tank.selectable === false) return;
      const drawn = Math.max(8, (tank.radius || tank.r || 16) * zoom);
      const dist = Math.hypot(delta(dx - tank.x), delta(dy - tank.y)) * zoom;
      if (dist <= drawn + 8 && dist < bestDist) {
        best = tank;
        bestDist = dist;
      }
    });
    return best;
  }

  function pickTank(canvas, x, y) {
    const tank = tankAt(canvas, x, y);
    if (!tank || !window.studio) return;
    if (watch && watch.kind === "tank" && Number(watch.id) === Number(tank.id)) return;
    window.studio.openNet("tank", tank.id);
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
    if (!canvas || !lastSnap || !canvas.clientWidth || !canvas.clientHeight) return;
    const view = fit(canvas);
    const ctx = view.ctx;
    const w = view.w;
    const h = view.h;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#10161c";
    ctx.fillRect(0, 0, w, h);
    const arena = lastSnap.arena || 1600;
    const targets = focusTanks();
    const unit = targets[0];
    const paintUnit = lastSnap.paintUnit || window.arena?.paintUnit;
    const available = !!(unit && paintUnit);
    const close = followUnit && available;
    const camera = root.querySelector(".mon-camera");
    const toggle = camera.querySelector('[data-mode="unit"]');
    if (toggle.disabled === available) toggle.disabled = !available;
    if (camera.dataset.active !== (close ? "unit" : "map")) {
      camera.dataset.active = close ? "unit" : "map";
      for (const button of camera.children)
        button.setAttribute("aria-pressed", String(button.dataset.mode === camera.dataset.active));
      canvas.setAttribute("aria-label", (close ? "Окрестности юнита" : "Карта") +
        ". Нажмите на юнит, чтобы смотреть его сеть.");
    }
    arenaView = null;
    if (close) {
      const body = lastSnap.species?.[unit.species]?.body;
      const ring = body?.inputs?.includes("ring") ? body.kit?.ring ?? lastSnap.ring : 0;
      const radius = Math.max(170, (ring || 0) * 1.18, (unit.radius || unit.r || 16) * 9);
      const zoom = Math.max(Math.min(w, h) / (radius * 2), Math.max(w, h) / arena);
      arenaView = { canvas, w, h, zoom, cx: unit.x, cy: unit.y, side: arena, id: unit.id };
      ctx.save();
      try {
        paintUnit({ ...arenaView, ctx }, lastSnap);
      } finally {
        ctx.restore();
      }
      return;
    }
    const pad = 10;
    const scale = Math.min(w, h) - pad * 2;
    if (scale <= 0) return;
    const s = scale / arena;
    const ox = (w - arena * s) / 2;
    const oy = (h - arena * s) / 2;
    arenaView = { canvas, w, h, zoom: s, cx: arena / 2, cy: arena / 2 };
    paintRadar(ctx,lastSnap,targets,s,ox,oy);
  }
  // An edge or corner can share sight with the opposite side of the arena.
  function radarCopies(x, y, r, side, draw) {
    for (let j = -1; j <= 1; j++) {
      const cy = y + j * side;
      if (cy + r <= 0 || cy - r >= side) continue;
      for (let i = -1; i <= 1; i++) {
        const cx = x + i * side;
        if (cx + r > 0 && cx - r < side) draw(cx, cy);
      }
    }
  }

  // Rebuild the 16-unit exploration grid only as territory changes. Punch
  // out the current sight circles in a separate, screen-sized layer.
  const radarLayers = new WeakMap();
  function shadeRadar(ctx, fog, side, s, ox, oy) {
    const n = side / 16;
    let layers = radarLayers.get(ctx);
    if (!layers || layers.grid.width !== n) {
      const grid = document.createElement("canvas");
      grid.width = grid.height = n;
      layers = { grid, image: grid.getContext("2d").createImageData(n, n), mask: document.createElement("canvas") };
      radarLayers.set(ctx, layers);
    }
    const { grid, image, mask } = layers;
    if (fog.revision == null || layers.revision !== fog.revision || layers.explored !== fog.explored) {
      for (let i = 0; i < n * n; i++) {
        const k = i * 4;
        image.data[k] = 4;
        image.data[k + 1] = 12;
        image.data[k + 2] = 22;
        image.data[k + 3] = fog.explored[i] ? 155 : 255;
      }
      grid.getContext("2d").putImageData(image, 0, 0);
      layers.revision = fog.revision;
      layers.explored = fog.explored;
    }
    const size = clamp(Math.ceil(side * s * 2), 256, 1024);
    if (mask.width !== size) mask.width = mask.height = size;
    const layer = mask.getContext("2d");
    layer.globalCompositeOperation = "copy";
    layer.imageSmoothingEnabled = false;
    layer.drawImage(grid, 0, 0, size, size);
    layer.globalCompositeOperation = "destination-out";
    const scale = size / side;
    layer.beginPath();
    for (const { x, y, r } of fog.sources) {
      radarCopies(x, y, r, side, (cx, cy) => {
        layer.moveTo((cx + r) * scale, cy * scale);
        layer.arc(cx * scale, cy * scale, r * scale, 0, Math.PI * 2);
      });
    }
    layer.fill();
    ctx.drawImage(mask, ox, oy, side * s, side * s);
  }

  function paintRadar(ctx,lastSnap,focus,s,ox,oy) {
    const arena=lastSnap.arena||1600;
    const fog = lastSnap.fog;
    const visible = (p) => !fog || fog.sources.some(({ x, y, r }) => {
      const dx = Math.abs(x - p.x) % arena;
      const dy = Math.abs(y - p.y) % arena;
      return Math.min(dx, arena - dx) ** 2 + Math.min(dy, arena - dy) ** 2 <= r * r;
    });
    const tanks = fog
      ? (lastSnap.tanks || []).filter(t => t.selectable || visible(t))
      : lastSnap.tanks || [];
    if (fog) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, arena * s, arena * s);
      ctx.clip();
      ctx.fillStyle = "#163044";
      ctx.fillRect(ox, oy, arena * s, arena * s);
    }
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
    ctx.fillStyle="#668599";
    for(const id of lastSnap.walls||[]){
      const n=arena/32;
      ctx.fillRect(ox+id%n*32*s,oy+Math.floor(id/n)*32*s,32*s,32*s);
    }
    (lastSnap.ores || []).forEach((ore) => {
      const chunks = ore.chunks && ore.chunks.length ? ore.chunks : [[ore.x, ore.y]];
      ctx.fillStyle = ore.color || "#e8bc3e";
      chunks.forEach((chunk) => {
        ctx.beginPath();
        ctx.arc(ox + chunk[0] * s, oy + chunk[1] * s, Math.max(1.6, (ore.r || 8) * s), 0, Math.PI * 2);
        ctx.fill();
      });
    });
    if (fog) shadeRadar(ctx, fog, arena, s, ox, oy);
    else window.paintChartMask?.(ctx,ox,oy,s);
    for (const item of [lastSnap.home,lastSnap.operator,lastSnap.marker?.active?lastSnap.marker:null]){
      if(!item)continue;
      ctx.strokeStyle=item===lastSnap.operator?"#f4f7f8":"#55dfc8";
      ctx.lineWidth=1.5;
      ctx.beginPath();
      ctx.arc(ox+item.x*s,oy+item.y*s,5,0,Math.PI*2);
      ctx.stroke();
    }
    focus.forEach((tank) => {
      const row = (lastSnap.species || [])[tank.species];
      const kit=row?.body?.kit;
      const half=(kit?.arc/2||lastSnap.dome||33.5)*Math.PI/180;
      const reach=(kit?.dome||lastSnap.vision||280)*s;
      const inputs = row && row.body && row.body.inputs;
      const has = (key) => Array.isArray(inputs) && inputs.indexOf(key) !== -1;
      const ring = lastSnap.ring && has("ring") ? (kit?.ring ?? lastSnap.ring) * s : 0;
      const draw = (cx, cy) => {
        const x = ox + cx * s;
        const y = oy + cy * s;
        if (has("dome")) {
          ctx.fillStyle = "rgba(32, 210, 230, 0.16)";
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.arc(x, y, reach, tank.angle - half, tank.angle + half);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = "rgba(120, 230, 245, 0.45)";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        if (ring) {
          ctx.beginPath();
          ctx.arc(x, y, ring, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(232, 188, 62, 0.7)";
          ctx.lineWidth = 1.25;
          ctx.stroke();
        }
      };
      if (fog) radarCopies(tank.x, tank.y, Math.max(ring, has("dome") ? reach : 0) / s, arena, draw);
      else draw(tank.x, tank.y);
    });
    tanks.forEach((tank) => {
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
    (lastSnap.bullets || []).forEach((bullet) => {
      if (!visible(bullet)) return;
      const colors = lastSnap.colors || [];
      const owned = bullet.species >= 0 && colors[bullet.species];
      const radius = Math.max(2.4, (lastSnap.bulletR || 3) * s);
      ctx.fillStyle = owned ? colors[bullet.species] : "#f4f7f8";
      ctx.beginPath();
      ctx.arc(ox + bullet.x * s, oy + bullet.y * s, radius, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    (lastSnap.bolts || []).forEach((bolt) => {
      if (!visible(bolt) || (fog && !visible({ x: bolt.x0 ?? bolt.x, y: bolt.y0 ?? bolt.y }))) return;
      const x0 = ox + (bolt.x0 != null ? bolt.x0 : bolt.x) * s;
      const y0 = oy + (bolt.y0 != null ? bolt.y0 : bolt.y) * s;
      const x1 = ox + bolt.x * s;
      const y1 = oy + bolt.y * s;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy) || 1;
      const px = -dy / len;
      const py = dx / len;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      for (let step = 1; step <= 5; step += 1) {
        const along = step / 5;
        const jag = step === 5 ? 0 : (step % 2 === 0 ? 3 : -3);
        ctx.lineTo(x0 + dx * along + px * jag, y0 + dy * along + py * jag);
      }
      ctx.strokeStyle = "#9ecbff";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = "#f7fbff";
      ctx.lineWidth = 1.2;
      ctx.stroke();
    });
    for (const m of lastSnap.living?.mobs || []) {
      if (m.hp <= 0 || !visible(m)) continue;
      ctx.fillStyle="#ff5c99";
      ctx.beginPath();
      ctx.arc(ox+m.x*s, oy+m.y*s, Math.max(3, m.r*s), 0, Math.PI*2);
      ctx.fill();
    }
    for (const m of lastSnap.living?.meteors || []) {
      if (!visible(m)) continue;
      ctx.strokeStyle=m.damage ? "#ff6d68" : "#ffd35f";
      ctx.beginPath();
      ctx.arc(ox+m.x*s,oy+m.y*s,m.outer*s,0,Math.PI*2);
      ctx.stroke();
    }
    (lastSnap.loot || []).forEach((item) => {
      if (!visible(item)) return;
      if(item.kind==="spore"){
        ctx.fillStyle="#eea3ff";
        ctx.beginPath();
        ctx.arc(ox+item.x*s,oy+item.y*s,3,0,Math.PI*2);
        ctx.fill();
        return;
      }
      if (item.kind !== "material") return;
      let x = ox + item.x * s;
      let y = oy + item.y * s;
      tanks.forEach((tank) => {
        const tx = ox + tank.x * s;
        const ty = oy + tank.y * s;
        const mark = Math.max(7, (tank.r || 16) * s);
        const dx = x - tx;
        const dy = y - ty;
        const dist = Math.hypot(dx, dy);
        if (dist < mark + 1) {
          const step = dist > 0.5 ? (mark + 3) / dist : mark + 3;
          x = tx + dx * step;
          y = ty + (dist > 0.5 ? dy * step : -(mark + 3));
        }
      });
      ctx.fillStyle = "#1c1404";
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e8bc3e";
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    });
    if (fog) ctx.restore();
  }

  function signed(value) {
    const number = Math.round(Number(value) * 100) / 100;
    if (!Number.isFinite(number)) return "0";
    return (number > 0 ? "+" : "") + number.toFixed(2);
  }

  function signedFine(value) {
    const raw = Number(value) || 0;
    const abs = Math.abs(raw);
    const places = abs >= 0.1 ? 2 : 3;
    const number = raw.toFixed(places);
    if (Number(number) === 0) return "0";
    return (raw > 0 ? "+" : "") + number;
  }

  function contribution(value) {
    if (Math.abs(value) < 1e-6) return "0";
    if (Math.abs(value) < 0.001) return (value>0?"+":"")+value.toFixed(Math.ceil(-Math.log10(Math.abs(value))));
    return signedFine(value);
  }

  function linkSummary(inspect, chosen) {
    const {kind,index,layer}=chosen.dataset;
    if (kind==="in") {
      const input=inspect.inputs[index];
      const signal=inspect.effectiveInputs?.[index] ?? input.value;
      const gain=signal!==input.value ? " · после настройки "+signedFine(signal) : "";
      return input.name+" "+signed(input.value)+gain+" · На линиях показан вклад в каждый нейрон.";
    }
    const hidden=kind==="hid";
    const data=hidden?inspect.layers[layer].units[index]:inspect.commands[index];
    const desc=hidden?"Нейрон №"+(+index+1):data.name;
    const part=data.top?.[0];
    const factor=x=>Number(x.toPrecision(4)).toString();
    const example=part && part.value!=null && part.weight!=null
      ? part.name+" → "+desc+"　"+factor(part.value)+" × "+factor(part.weight)+" ≈ "+contribution(part.product)
      : desc;
    const sum=hidden?data.sum:data.raw;
    if (sum==null) return example;
    const activation=hidden?inspect.layers[layer].activation:data.kind==="binary"?"sigmoid":"tanh";
    const result=hidden?signed(data.out):data.kind==="binary"?Math.round(data.value*100)+"%":signed(data.value);
    return example+"　·　Сумма со смещением "+signedFine(sum)+" → "+
      (activation==="gru"?"GRU с памятью":activation)+" → "+result;
  }

  const gaugeNames = {
    dome:"Купол", memory:"Память купола", ring:"Ближний круг",
    touch:"Касания", body:"Тело",marker:"Маркер",point:"Точка",operator:"Оператор",lidar:"Лидар",field:"Среда и системы"
  };

  function paintGauges(host,inspect) {
    if (!host) return;
    const groups = Object.keys(gaugeNames).map(key=>[key,wires(inspect,key)]).filter(pair=>pair[1].length);
    const sig = groups.map(pair=>pair[0]).join(",");
    if (host.dataset.sig !== sig) {
      host.dataset.sig = sig;
      host.querySelectorAll(".gauge").forEach(node=>node.remove());
      const tabs=host.querySelector(".gauge-tabs");
      if(tabs) {
        tabs.replaceChildren();
        if(!groups.some(([k])=>k===host.dataset.active)) host.dataset.active=groups[0]?.[0]||"";
        for(const [key] of groups){
          const tab=el("button","",gaugeNames[key]);
          tab.dataset.sensor=key;
          tab.onclick=()=>{host.dataset.active=key;paintInputs(held)};
          tabs.append(tab)
        }
      }
      for (const [key] of groups) {
        const wrap = el("div", "gauge");
        const label = el("span","",gaugeNames[key]);
        const hint = key==="body" || key==="marker" || key==="point" || key==="operator" ? "по карте" : (key==="touch" || key==="field") ? "" : "нос ↑";
        label.append(el("small","",hint));
        const canvas = document.createElement("canvas");
        canvas.dataset.gauge=key;
        wrap.append(label,canvas,el("output","gauge-values"));
        host.append(wrap);
      }
    }
    if(host.id==="mon-inputs"){
      host.querySelectorAll(".gauge-tabs button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.sensor===host.dataset.active)));
      host.querySelectorAll(".gauge").forEach(g=>g.hidden=g.querySelector("canvas").dataset.gauge!==host.dataset.active);
    }
    for (const [key,items] of groups) {
      const canvas = host.querySelector('canvas[data-gauge="'+key+'"]');
      const text=window.paintSensor(canvas,key,items,inspect.arc,inspect.lidar);
      if(canvas.nextElementSibling.textContent!==text)canvas.nextElementSibling.textContent=text;
      const readings=items.map(i=>i.name+" "+signedFine(i.value)).join("\n");
      if(host.id==="sense-inputs")canvas.dataset.readings=readings;
      else canvas.title=readings;
    }
  }

  function paintInputs(inspect) {
    paintGauges(document.getElementById("mon-inputs"),inspect && matches(inspect) ? inspect : null);
  }

  function netSignature(inspect) {
    if (!inspect || !inspect.layers) return "";
    const inputs = (inspect.inputs || []).map((item) => item.name).join(",");
    const layers = inspect.layers.map((layer) => (layer.activation || "") + ":" + ((layer.units || []).length)).join(",");
    const commands = (inspect.commands || []).map((item) => item.key || item.name).join(",");
    return inputs + "|" + layers + "|" + commands;
  }

  function ball(kind, index, label, extra, hint) {
    const cell = el("div", "io-ball");
    const dot = el("button", "neuron");
    dot.type = "button";
    dot.dataset.kind = kind;
    dot.dataset.index = String(index);
    if (extra) Object.keys(extra).forEach((key) => { dot.dataset[key] = extra[key]; });
    const spoken = String(label || "").replace(/\n/g, " ");
    dot.setAttribute("aria-label", spoken);
    const caption = el("span", "io-name", label);
    if (hint) {
      dot.title = hint;
      caption.title = hint;
    }
    cell.dataset.kind=kind;
    cell.append(dot, caption, el("output","io-val"));
    dot.onclick=()=>{
      const active=dot.getAttribute("aria-pressed")==="true";
      root.querySelectorAll(".neuron[aria-pressed]").forEach(n=>n.removeAttribute("aria-pressed"));
      if(!active)dot.setAttribute("aria-pressed","true");
      paintNet(held);
    };
    return cell;
  }

  function layoutNeurons() {
    const host=document.querySelector("#mon-net .mon-layers");
    const stacks=[...host.querySelectorAll(".neurons")];
    const max=Math.max(...stacks.map(x=>x.childElementCount),1);
    const size=clamp(Math.floor((host.clientHeight-50)/max)-6,26,48);
    host.style.setProperty("--node",size+"px");
    host.style.setProperty("--node-gap",clamp(Math.floor((host.clientHeight-58)/max)-size,6,30)+"px");
    host.style.setProperty("--layer-h",Math.max(0,max*(size+6)+46)+"px");
  }

  function paintNet(inspect) {
    const host = document.getElementById("mon-net");
    if (!host) return;
    const note = host.querySelector(".mon-note");
    const ready = !!(inspect && inspect.layers && inspect.layers.length);
    if (!ready) {
      const layers = host.querySelector(".mon-layers");
      if (layers && layers.querySelector(".neuron")) return;
      if (note) note.textContent = !inspect ? "Ждём кадр этой сети." : (inspect.empty || "Ждём кадр этой сети.");
      netSig = "";
      if (layers) {
        const svg = layers.querySelector("svg");
        if (svg) svg.replaceChildren();
        [...layers.children].forEach((node) => {
          if (node.tagName !== "svg") node.remove();
        });
      }
      return;
    }
    if (note && inspect.empty) note.textContent = inspect.empty;
    const sig = netSignature(inspect);
    if (sig !== netSig) {
      netSig = sig;
      const layers = host.querySelector(".mon-layers");
      const svg = layers.querySelector("svg");
      [...layers.children].forEach((node) => {
        if (node.tagName !== "svg") node.remove();
      });
      const inputCol = el("div", "mon-col");
      const inputTitle = el("div", "mon-title-col");
      inputTitle.append(el("b", "", "Входы · "+(inspect.inputs || []).length));
      const inputStack = el("div", "neurons");
      (inspect.inputs || []).forEach((item, index) => {
        const info = window.signalInfo?.(item.index);
        inputStack.append(ball("in", index, item.name, null, info?.hint || item.name));
      });
      inputCol.append(inputTitle, inputStack);
      layers.append(inputCol);
      inspect.layers.forEach((layer, index) => {
        const col = el("div", "mon-col");
        const title = el("div", "mon-title-col");
        title.append(el("b", "", "Слой " + (index + 1)));
        title.append(el("span","mon-activation", (layer.label || layer.activation || "Слой")+" · "+(layer.units || []).length));
        const stack = el("div", "neurons");
        (layer.units || []).forEach((unit, unitIndex) => {
          const cell = ball("hid", unitIndex, String(unitIndex + 1), { layer: String(index) });
          stack.append(cell);
        });
        col.append(title, stack);
        layers.append(col);
      });
      const outputCol = el("div", "mon-col");
      const outputTitle = el("div", "mon-title-col");
      outputTitle.append(el("b", "", "Команды · "+(inspect.commands || []).length));
      const outputStack = el("div", "neurons");
      (inspect.commands || []).forEach((command, index) => {
        outputStack.append(ball("out", index, command.name || command.key || String(index + 1)));
      });
      outputCol.append(outputTitle, outputStack);
      layers.append(outputCol);
      if (svg) layers.append(svg);
    }
    let mem=host.querySelector(".gru-state"); if(!mem){mem=el("div","gru-state");host.prepend(mem)} mem.hidden=!inspect.memory; if(inspect.memory){mem.title="Текущее состояние ячеек памяти выбранного юнита";mem.textContent="GRU · ";for(const x of inspect.memory){const bar=el("span","","▉");bar.style.color=x<0?"#c498ff":"#54e9c8";bar.style.opacity=String(.2+.8*Math.abs(x));bar.title=x.toFixed(3);mem.append(bar)}}
    if(inspect.memory&&inspect.gates&&(!window.colonyLimits||window.colonyLimits.ids.includes("memory"))){
      const trend=el("span","","  ·  Сохранение ")
      for(const gate of inspect.gates){
        const cell=el("span","","▉");cell.style.color="#66ccff";cell.style.opacity=String(.15+.85*gate)
        cell.title="Доля прошлого состояния "+Math.round(gate*100)+"%";trend.append(cell)
      }
      const history=el("span","","  ·  "+(inspect.history||[]).map(x=>"▁▂▃▄▅▆▇█"[Math.min(7,Math.floor(x*8))]).join(""))
      history.title="Средний модуль памяти за последние 48 решений"
      mem.append(trend,history)
    }
    host.querySelectorAll(".neuron").forEach((dot) => {
      const kind = dot.dataset.kind;
      const index = Number(dot.dataset.index);
      let value = 0;
      if (kind === "in") {
        const item = (inspect.inputs || [])[index];
        value = item ? Number(item.value) || 0 : 0;
      } else if (kind === "out") {
        const command = (inspect.commands || [])[index];
        const raw = command ? Number(command.value) || 0 : 0;
        value = command && command.kind === "binary" ? raw * 2 - 1 : raw;
      } else {
        const layer = inspect.layers[Number(dot.dataset.layer)];
        const unit = layer && layer.units[index];
        value = shownOut(unit, layer && layer.activation);
      }
      paintDot(dot, value);
      const real=kind==="hid"?inspect.layers[Number(dot.dataset.layer)].units[index].out:kind==="out"?inspect.commands[index].value:value;
      dot.dataset.value = signed(real);
      dot.parentElement.querySelector("output").textContent=kind==="out"&&inspect.commands[index].kind==="binary"?Math.round(real*100)+"%":signed(real);
      if(kind==="hid")dot.textContent=String(index+1);

    });
    const chosen=host.querySelector('.neuron[aria-pressed="true"]');
    if(note && inspect){
      if(chosen){
        note.textContent=linkSummary(inspect,chosen);
      }else{
        const example=chainText(inspect);
        note.textContent=inspect.empty||"Выбери узел, чтобы увидеть числа на всех его связях."+(example?" Пример · "+example:"");
      }
    }
    layoutNeurons();
    const token = ++linkFrame;
    requestAnimationFrame(() => {
      if (token !== linkFrame || root.hidden) return;
      layoutNeurons();
      drawLinks(inspect);
    });
  }

  function drawLinks(inspect) {
    const host = document.querySelector("#mon-net .mon-layers");
    if (!host || !inspect || !inspect.layers) return;
    const svg = host.querySelector("svg");
    const box = host.getBoundingClientRect();
    if (!svg || box.width < 8 || box.height < 8) return;
    const width=Math.max(host.clientWidth,...[...host.querySelectorAll(".mon-col")].map(c=>c.offsetLeft+c.offsetWidth));
    const height=Math.max(host.clientHeight,...[...host.querySelectorAll(".mon-col")].map(c=>c.offsetTop+c.offsetHeight));
    svg.style.width=width+"px";svg.style.height=height+"px";
    svg.setAttribute("viewBox","0 0 "+width+" "+height);
    svg.replaceChildren();
    function dotCenter(dot) {
      if (!dot) return null;
      const rect = dot.getBoundingClientRect();
      if (!rect.width) return null;
      return {
        x: rect.left + rect.width / 2 - box.left + host.scrollLeft,
        y: rect.top + rect.height / 2 - box.top + host.scrollTop,
      };
    }
    function findDot(spec) {
      if (!spec) return null;
      if (spec.kind === "in") return host.querySelector('.neuron[data-kind="in"][data-index="' + spec.index + '"]');
      if (spec.kind === "out") return host.querySelector('.neuron[data-kind="out"][data-index="' + spec.index + '"]');
      return host.querySelector('.neuron[data-kind="hid"][data-layer="' + spec.layer + '"][data-index="' + spec.index + '"]');
    }
    function locate(name) {
      const hidden = /слой\s+(\d+)\s*·\s*(\d+)/.exec(String(name || ""));
      if (hidden) return { kind: "hid", layer: Number(hidden[1]) - 1, index: Number(hidden[2]) - 1 };
      const index = (inspect.inputs || []).findIndex((item) => item.name === name);
      if (index >= 0) return { kind: "in", index: index };
      return null;
    }
    // Measure each node once, before inserting any paths into the live SVG.
    const centers = new Map();
    const nodeKey = spec => spec.kind + "/" + (spec.layer || 0) + "/" + spec.index;
    function centerOf(spec) {
      const key = nodeKey(spec);
      if (!centers.has(key)) centers.set(key, dotCenter(findDot(spec)));
      return centers.get(key);
    }
    function signalAt(spec) {
      if (!spec) return 0;
      if (spec.kind === "in") {
        const item = (inspect.inputs || [])[spec.index];
        return item ? Number(inspect.effectiveInputs?.[spec.index] ?? item.value) || 0 : 0;
      }
      if (spec.kind === "out") {
        const command = (inspect.commands || [])[spec.index];
        return command ? Number(command.value) || 0 : 0;
      }
      const layer = (inspect.layers || [])[spec.layer];
      const unit = layer && layer.units[spec.index];
      return shownOut(unit, layer && layer.activation);
    }
    const edges = [];
    function pushEdge(from, to, weight) {
      const value = Number(weight) || 0;
      if (!from) return;
      const product = signalAt(from) * value;
      edges.push({ from, to, product, style: window.signalLink(product) });
    }
    (inspect.layers || []).forEach((layer, layerIndex) => {
      (layer.weights || []).forEach((row, neuron) => {
        (row || []).forEach((weight, src) => {
          const input = inspect.taps?.[layerIndex]?.[src - (inspect.layers[layerIndex-1]?.units.length ?? 0)];
          if(inspect.cuts?.some(([l,f,off])=>l===layerIndex&&f===(layerIndex===0||input!=null?~inspect.inputs[input??src].index:src)&&off.includes(neuron)))return;
          const from = layerIndex === 0 || input != null
            ? { kind: "in", index: input ?? src }
            : { kind: "hid", layer: layerIndex - 1, index: src };
          pushEdge(from, { kind: "hid", layer: layerIndex, index: neuron }, weight);
        });
      });
    });
    const last = (inspect.layers || []).length - 1;
    (inspect.commands || []).forEach((command, index) => {
      const row = command.weights;
      if (row && last >= 0) {
        row.forEach((weight, src) => {
          const input = inspect.taps?.[last+1]?.[src-inspect.layers[last].units.length];
          if(inspect.cuts?.some(([l,f,off])=>l===-1&&f===(input==null?src:~inspect.inputs[input].index)&&off.includes(command.key)))return;
          pushEdge(input != null ? {kind:"in",index:input} : {kind:"hid",layer:last,index:src}, {kind:"out",index}, weight);
        });
        return;
      }
      (command.top || []).forEach((part) => {
        pushEdge(locate(part.name), { kind: "out", index: index }, part.weight);
      });
    });
    const pick=host.querySelector('.neuron[aria-pressed="true"]')?.dataset;
    const matchesPick=p=>pick&&p.kind===pick.kind&&p.index===Number(pick.index)&&(p.kind!=="hid"||p.layer===Number(pick.layer));
    const all=host.closest(".show-all");
    let visible;
    let mode;
    if(pick){
      visible=edges.filter(edge=>matchesPick(edge.from)||matchesPick(edge.to));
      mode="Выбран узел";
    }else if(all){
      visible=edges;
      mode="Все";
    }else{
      visible=edges.filter(edge=>edge.style.active);
      mode="Активные";
      if(visible.length>96){
        // Keep a representative edge at both ends. An input may matter
        // without ever being the largest input of any one hidden unit.
        const strongest=new Map();
        for(const edge of visible){
          for(const key of ["from/"+nodeKey(edge.from),"to/"+nodeKey(edge.to)]){
            if(Math.abs(edge.product)>Math.abs(strongest.get(key)?.product||0))strongest.set(key,edge);
          }
        }
        visible=[...new Set(strongest.values())];
        mode="Сильнейшие";
      }
    }
    const scope=host.closest("#mon-net").querySelector(".mon-link-mode");
    scope.textContent=mode+" · "+visible.length+" из "+edges.length;
    scope.title=mode==="Сильнейшие"?"Для каждого узла оставлены самые сильные входящий и исходящий вклады. Нажми «Все связи», чтобы увидеть остальные.":"Цвет линии показывает знак вклада, толщина и яркость — его величину. Вклад равен сигналу, умноженному на вес связи.";
    const paths=document.createDocumentFragment();
    const labels = document.createDocumentFragment();
    // Put each label next to the unselected end. Its row is unique even when
    // dozens of edges converge on the same neuron. Read layout once per column.
    const columns = pick ? [...host.querySelectorAll(".mon-col")].map(col => {
      const rect=col.getBoundingClientRect();
      return {left:rect.left-box.left+host.scrollLeft, right:rect.right-box.left+host.scrollLeft};
    }) : [];
    function label(edge, x, y, incoming, gap) {
      const ns = "http://www.w3.org/2000/svg";
      const group = document.createElementNS(ns, "g");
      const tag = document.createElementNS(ns, "rect");
      const text = document.createElementNS(ns, "text");
      const value = contribution(edge.product);
      group.setAttribute("class","mon-contribution");
      group.setAttribute("data-side",incoming?"in":"out");
      group.setAttribute("data-sign",!edge.style.active?"zero":edge.product>0?"plus":"minus");
      group.setAttribute("transform","translate("+x+" "+y+")");
      const small = value.length>7 || gap<70;
      if (small) group.setAttribute("data-small","");
      const w = Math.min(gap-4, Math.max(30, 10 + value.length * (small?6:7.5)));
      if (value.length * 6 > w-4) {
        text.setAttribute("textLength",String(w-4));
        text.setAttribute("lengthAdjust","spacingAndGlyphs");
      }
      tag.setAttribute("x",String(-w/2));
      tag.setAttribute("y","-10");
      tag.setAttribute("width",String(w));
      tag.setAttribute("height","20");
      tag.setAttribute("rx","5");
      text.setAttribute("text-anchor","middle");
      text.setAttribute("y","4");
      text.textContent = value;
      group.append(tag,text);
      labels.append(group);
    }
    function curve(edge) {
      const a = centerOf(edge.from);
      const b = centerOf(edge.to);
      if (!a || !b) return null;
      let start=a.x, end=b.x;
      if (pick) {
        const incoming=matchesPick(edge.to);
        const col=edge.from.kind==="in"?0:edge.from.layer+1;
        const left=columns[col].right, right=columns[col+1].left;
        const offset=Math.min((right-left)/2, Math.max(34,(right-left)*0.22));
        if (incoming) start=left+offset;
        else end=right-offset;
        label(edge,incoming?start:end,incoming?a.y:b.y,incoming,right-left);
      }
      const mid=(start+end)/2;
      return "M "+a.x+" "+a.y+(start===a.x?"":" H "+start)+
        " C "+mid+" "+a.y+", "+mid+" "+b.y+", "+end+" "+b.y+(end===b.x?"":" H "+b.x);
    }
    function stroke(edge) {
      const line = curve(edge);
      if (!line) return;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", line);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", edge.style.color);
      path.setAttribute("stroke-opacity", String(edge.style.opacity));
      path.setAttribute("stroke-width", String(edge.style.width));
      path.setAttribute("stroke-linecap", "round");
      paths.append(path);
    }
    visible.sort((a,b)=>Math.abs(a.product)-Math.abs(b.product)).forEach(stroke);
    svg.append(paths,labels);
  }

  function chainText(inspect) {
    const commands = inspect.commands || [];
    let best = null;
    commands.forEach((command) => {
      const mag = Math.abs(Number(command.value) || 0);
      if (!best || mag > best.mag) best = { command: command, mag: mag };
    });
    const push = best && best.command.top && best.command.top[0];
    if (!push || !window.signalLink(push.product).active) return "";
    const hidden = /слой\s+(\d+)\s*·\s*(\d+)/.exec(String(push.name || ""));
    let sensor = "";
    if (hidden) {
      const layer = inspect.layers[Number(hidden[1]) - 1];
      const unit = layer && layer.units[Number(hidden[2]) - 1];
      const ear = unit && unit.top && unit.top[0];
      if (ear && ear.name && window.signalLink(ear.product).active) sensor = ear.name + " (" + signedFine(ear.product) + ") → ";
    }
    const neuron = hidden ? ("нейрон " + hidden[2]) : String(push.name || "скрытый");
    return sensor + neuron + " (" + signedFine(push.product) + ") → " + (best.command.name || best.command.key);
  }

  function paintCommands(inspect) {
    const host = document.getElementById("mon-commands");
    if (!host) return;
    const ready = inspect && matches(inspect);
    const commands = ready ? (inspect.commands || []) : [];
    const keys = commands.map((item) => item.key || item.name).join(",");
    if (host.dataset.keys !== keys) {
      host.dataset.keys = keys;
      host.querySelectorAll(".io-group, .instrument").forEach((node) => node.remove());
      const balls = el("div", "io-balls");
      commands.forEach((command, index) => {
        const cell = el("div", "io-ball");
        const dot = el("button", "neuron");
        dot.type = "button";
        dot.dataset.cmd = String(index);
        dot.setAttribute("aria-label", command.name || command.key || "команда");
        cell.append(dot, el("span", "io-name", command.name || command.key || ""));
        balls.append(cell);
      });
      const block = el("div", "io-group");
      block.append(balls);
      host.append(block);
    }
    host.querySelectorAll(".io-ball .neuron").forEach((dot) => {
      const command = commands[Number(dot.dataset.cmd)];
      const value = command ? Number(command.value) || 0 : 0;
      const shown = command && command.kind === "binary" ? value * 2 - 1 : value;
      paintDot(dot, shown);
      const caption = dot.parentElement && dot.parentElement.querySelector(".io-name");
      if (caption && command) caption.textContent = (command.name || command.key) + " " + signed(value);
      dot.title = (command && (command.name || command.key) || "") + " " + signed(value);
    });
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

  function rememberInspect(inspect) {
    if (!inspect || !inspect.layers || !inspect.layers.length) return;
    const now = performance.now() / 1000;
    if (localHistory.length && now - lastRemember < 0.1) return;
    lastRemember = now;
    lastLayers = inspect.layers;
    const fire = (inspect.commands || []).find((item) => item.key === "fire");
    localHistory.push({
      t: now,
      outs: inspect.layers.map((layer) => (layer.units || []).map((unit) => shownOut(unit, layer.activation))),
      fire: fire ? Number(fire.value) || 0 : 0,
    });
    const horizon = now - HISTORY_SPAN;
    while (localHistory.length && localHistory[0].t < horizon) localHistory.shift();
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

  function cellColor(value, scale) {
    const mag = Math.min(1, Math.abs(value) / Math.max(0.05, scale || 1));
    if (mag < 0.12) return "rgba(255,255,255,0.07)";
    const alpha = 0.45 + 0.55 * mag;
    if (value > 0) {
      return "rgba(72,210,96," + alpha + ")";
    }
    return "rgba(241,78,84," + alpha + ")";
  }

  function paintHistory(inspect) {
    const footer = root.querySelector(".mon-history");
    const plot = document.getElementById("mon-history-plot");
    if (!footer || !plot) return;
    if (inspect && matches(inspect)) rememberInspect(inspect);
    if(!root.classList.contains("timeline-open"))return;
    const layers = (inspect && inspect.layers) || lastLayers;
    const ready = historyOf({ layers: layers, history: localHistory });
    if (!ready) {
      footer.hidden = false;
      const title = footer.querySelector(".history-title");
      if (title) title.textContent = "Последние 10 секунд";
      return;
    }
    let scale = 0.05;
    ready.frames.forEach((frame) => {
      frame.bands.forEach((band) => {
        band.forEach((value) => { scale = Math.max(scale, Math.abs(value)); });
      });
    });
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
      mark.replaceChildren();if(inspect?.commands?.some(c=>c.key==="fire"))mark.append(el("i"),document.createTextNode("выстрелы"));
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
    const plotW = Math.max(40, w - 56);
    const cw = Math.max(3, (0.1 / HISTORY_SPAN) * plotW - 1.6);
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
      if (Number.isFinite(frame.t)) x = ((frame.t - t0) / HISTORY_SPAN) * plotW;
      else x = ready.frames.length <= 1 ? plotW - 4 : (index / (ready.frames.length - 1)) * plotW;
      const left = x - cw;
      if (left > w || x < 0) return;
      let row = 0;
      frame.bands.forEach((band) => {
        band.forEach((value) => {
          if (yAt[row] == null) return;
          ctx.fillStyle = cellColor(value, scale);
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
    ctx.font = "11px Segoe UI, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    let labelRow = 0;
    bands.forEach((band) => {
      band.forEach((value) => {
        if (yAt[labelRow] == null) return;
        ctx.fillStyle = value >= 0 ? "#5dcc68" : "#f14e54";
        ctx.fillText(signed(value), w - 4, yAt[labelRow] + cellH / 2);
        labelRow += 1;
      });
    });
  }

  function paint(snap, nextWatch) {
    lastSnap = snap || lastSnap;
    if (nextWatch) watch = nextWatch;
    if (!built) build();
    if (!switching) {
      const nxt = replacementTank();
      if (nxt && window.studio) {
        switching = true;
        window.studio.openNet("tank", nxt.id, true);
        switching = false;
        return;
      }
    }
    const raw = lastSnap && lastSnap.inspect;
    const key = watch ? watch.kind + ":" + watch.id : "";
    resetFunctions?.(key + ":" + watch?.species);
    if (key !== heldKey) heldKey = key;
    const matched = raw && raw.layers && raw.layers.length && matches(raw) ? raw : null;
    if (matched) held = matched;
    const experiment=root.querySelector(".decision-launch");
    if (experiment) experiment.disabled=!(matched?.live && matched.decisionCopy);
    const inspect = matched || held;
    paintHeader(inspect || raw);
    drawArena();
    paintInputs(inspect);
    paintNet(inspect);
    paintCommands(inspect);
    paintHistory(inspect);
  }

  function show(nextWatch, keep) {
    watch = nextWatch || watch;
    if (!keep) {
      held = null;
      heldKey = "";
      localHistory.length = 0;
      lastRemember = 0;
      lastLayers = [];
      netSig = "";
      const inputs = document.getElementById("mon-inputs");
      const commands = document.getElementById("mon-commands");
      if (inputs) inputs.dataset.sig = "";
      if (commands) commands.dataset.keys = "";
    }
    if (!built) build();
    root.hidden = false;
    paint(lastSnap, watch);
  }

  function hide() {
    document.querySelector("dialog.decision-lab[open]")?.close();
    resetFunctions?.(null);
    root.hidden = true;
  }

  function sync(snap, nextWatch) {
    pending = { snap: snap, watch: nextWatch };
    if (scheduled) return;
    scheduled = true;
    // Keep receiving decisions, but don't redraw the live graph behind a fixed snapshot.
    const snapshot = document.querySelector("dialog.decision-lab[open]");
    if (snapshot) {
      snapshot.addEventListener("close", () => {
        scheduled = false;
        if (pending && !root.hidden) sync(pending.snap, pending.watch);
      }, {once: true});
      return;
    }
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

  window.monitor = { paintRadar, show: show, hide: hide, sync: sync, paintGauges };
})();

/* Species catalog, costume editor, and the door into the live monitor. */
(function () {
  if (document.body.hasAttribute("data-expedition")) return;
  const dock = document.getElementById("dock");
  const editor = document.getElementById("editor");
  const arena = document.getElementById("view");
  const hint = document.getElementById("drop-hint");
  const SHORT = {
    dome: "Купол",
    memory: "Память",
    touch: "Касание",
    ring: "Круг", marker:"Маркер",point:"Точка",operator:"Оператор",lidar:"Лидар",field:"Среда и системы",
    body: "Тело",
    fx: "Сила X",
    fy: "Сила Y",
    turn: "Поворот",
    fire: "Выстрел",
    divide: "Деление",
    bolt: "Молния",
  };
  const fallback = {
    inputs: [
      { key: "dome", label: "купол сейчас" },
      { key: "memory", label: "память купола" },
      { key: "touch", label: "касания" },
      { key: "ring", label: "ближний круг" },
      { key: "body", label: "тело" },
    ],
    outputs: [
      { key: "fx", label: "сила X" },
      { key: "fy", label: "сила Y" },
      { key: "turn", label: "поворот" },
      { key: "fire", label: "выстрел" },
      { key: "divide", label: "деление" },
      { key: "bolt", label: "молния" },
    ],
    activations: [
      { key: "tanh", label: "tanh" },
      { key: "relu", label: "ReLU" },
      { key: "leaky_relu", label: "leaky ReLU" },
      { key: "sigmoid", label: "sigmoid" },
      { key: "silu", label: "SiLU" },
      { key: "linear", label: "линейная" },
    ],
    palette: ["#f14e54", "#00b2e1", "#56d65c", "#e8bc3e", "#c98bdb", "#ff8c42", "#78aaff", "#f078a0"],
  };
  const draft = {
    name: "вид",
    population: 2,
    inputs: { dome: false, memory: false, touch: false, ring: true, body: false },
    hidden: [4],
    activations: ["tanh"],
    outputs: { fx: true, fy: true, turn: false, fire: false, divide: false, bolt: false },
    color: "#f14e54",
    editing: null,
    versionId: null,
    reference: null,
    wantWeights: false,
  };
  const born = new Set();
  let view = "";
  let snap = null;
  let notice = "";
  let sheetSig = "";
  let knobQuiet = false;
  let emptyName = "пустая", emptySide=1600;
  let catalogSig = "";
  let catalogDismissed = false;
  let previewTimer = 0;
  let baseline = null;
  let originalDraft="",pendingRelease=null;
  // A plan owns only the current editing session. Never put its callback in a saved draft.
  let lessonReturn = null;
  function hasEdits(){return view==="edit"&&!!originalDraft&&originalDraft!==JSON.stringify(draft)}
  function changed(){return !!window.colonyLimits&&hasEdits()}
  function discard(){return !changed()||confirm("В конструкторе есть несохранённые изменения. Выйти без них?")}

  let watch = null;
  let picked = null;
  let lastInspectAsk = 0;
  let routeHeld = false;
  const previewAngle = -Math.PI / 2;

  function catalog() {
    const c=(snap && snap.catalog) || fallback, l=window.colonyLimits;
    if(!l)return c;
    const wires=c.wires.filter(w=>l.wires.includes(w.index));
    return {...c,wires,inputs:c.inputs.filter(x=>wires.some(w=>w.group===x.key)),
      outputs:c.outputs.filter(o=>l.outputs.includes(o.key)),activations:c.activations.filter(a=>l.activations.includes(a.key))};
  }

  function speciesSig(list) {
    return (list || []).map((row) => [
      row.index,
      row.gone ? 1 : 0,row.lineage,
      row.name,
      row.color,
      JSON.stringify(row.body || {}),
    ].join(":")).join("|");
  }

  function catalogSignature(next) {
    const source = next || snap;
    const refs = ((source && source.references) || []).map((item) => item.id + (item.hasWeights ? "1" : "0")).join(",");
    return speciesSig(source && source.species) + "|" + refs;
  }

  function send(message) {
    if (window.worldSend) window.worldSend(message);
  }

  function shortLabel(item) {
    return SHORT[item.key] || item.label;
  }

  function allWires() {
    const listed = catalog().wires;
    if (listed && listed.length) return listed;
    const dome = ["руда", "свой", "чужой", "материал", "юнит", "даль", "угол"];
    const touch = ["руда", "материал", "юнит", "пуля"];
    const body = ["здоровье", "мешок", "нос x", "нос y", "ход x", "ход y"];
    const wires = [];
    let index = 0;
    for (let slot = 1; slot <= 3; slot += 1) {
      dome.forEach((label) => wires.push({ index: index++, group: "dome", label: "купол " + slot + " " + label }));
    }
    for (let slot = 1; slot <= 3; slot += 1) {
      dome.forEach((label) => wires.push({ index: index++, group: "memory", label: "было " + slot + " " + label }));
    }
    for (let slot = 1; slot <= 3; slot += 1) {
      touch.forEach((label) => wires.push({ index: index++, group: "touch", label: "касание " + slot + " " + label }));
    }
    body.forEach((label) => wires.push({ index: index++, group: "body", label: label }));
    const ring = ["руда", "свой", "чужой", "материал", "пуля", "юнит", "даль", "право", "нос"];
    for (let slot = 1; slot <= 3; slot += 1) {
      ring.forEach((label) => wires.push({ index: index++, group: "ring", label: "круг " + slot + " " + label }));
    }
    return wires;
  }

  function wireOn(wire) {
    if (draft.wires) return !!draft.wires[wire.index];
    return !!draft.inputs[wire.group];
  }

  function materializeWires() {
    if (draft.wires) return;
    draft.wires = {};
    allWires().forEach((wire) => {
      draft.wires[wire.index] = !!draft.inputs[wire.group];
    });
  }

  function syncInputsFromWires() {
    catalog().inputs.forEach((item) => {
      draft.inputs[item.key] = allWires().some((wire) => wire.group === item.key && wireOn(wire));
    });
  }

  function enabledWires() {
    return allWires().filter((wire) => wireOn(wire)).map((wire) => wire.index);
  }

  function hideHint() {
    if (hint) hint.hidden = true;
  }

  function stopPreview() {
    if (previewTimer) cancelAnimationFrame(previewTimer);
    previewTimer = 0;
  }

  function hideMonitor() {
    if (window.monitor) window.monitor.hide();
  }

  function currentPath() {
    const path = (window.localArena ? location.hash.slice(1) : location.pathname) || "/";
    return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
  }

  function rememberPath(path) {
    const now = currentPath();
    if (now === path) return;
    const specify = (now === "/monitor" && path.indexOf("/monitor/") === 0)
      || (now === "/edit" && path.indexOf("/edit/") === 0);
    if (window.localArena) path = "#" + path;
    if (specify) history.replaceState(null, "", path);
    else history.pushState(null, "", path);
  }

  function open(next, force) {
    if(next!=="edit"&&!discard())return;
    if(next!=="edit")lessonReturn=null;
    if(window.colonyLimits&&next==="edit"&&!force&&view!=="edit"){openFresh();return}
    if (next === "create") {
      openFresh();
      return;
    }
    if (next === "monitor") {
      openFollowed();
      return;
    }
    if (next === "catalog" || next === "world") rememberPath("/");
    if (next === "catalog") {
      catalogDismissed = false;
      if (view === "monitor") send({ op: "inspect", kind: "close" });
      watch = null;
      hideMonitor();
      hideHint();
      stopPreview();
      view = "catalog";
      if (editor) editor.hidden = true;
      renderCatalog();
      return;
    }
    const panel = next === "edit" ? editor : dock;
    const showing = !!(panel && !panel.hidden && view === next);
    if (showing && !force) {
      close();
      return;
    }
    if (view === "monitor") send({ op: "inspect", kind: "close" });
    watch = null;
    hideMonitor();
    hideHint();
    view = next;
    sheetSig = "";
    if (editor && next !== "edit") editor.hidden = true;
    render();
  }

  function close() {
    if(!discard())return;
    lessonReturn = null;
    const leaveWatch = view === "monitor";
    catalogDismissed = false;
    view = "catalog";
    watch = null;
    stopPreview();
    hideHint();
    hideMonitor();
    if (editor) editor.hidden = true;
    if (leaveWatch) send({ op: "inspect", kind: "close" });
    rememberPath("/");
    render();
  }

  function openFollowed() {
    const tanks = (snap && snap.tanks) || [];
    const followed = window.followedTankId;
    const tank = tanks.find((item) => item.id === followed) || tanks[0];
    if (tank) {
      openNet("tank", tank.id);
      return;
    }
    const rows = (snap && snap.species) || [];
    if (rows.length) openNet("species", rows[0].index);
  }

  function openNet(kind, id, keep) {
    stopPreview();
    hideHint();
    const numeric = Number(id);
    watch = { kind: kind, id: numeric };
    if (snap) {
      if (kind === "tank") {
        const tank = (snap.tanks || []).find((item) => item.id === numeric);
        if (tank) watch.species = tank.species;
      } else {
        watch.species = numeric;
      }
    }
    view = "monitor";
    rememberPath(kind === "tank" ? "/monitor/tank/" + numeric : "/monitor/species/" + numeric);
    dock.hidden = true;
    if (editor) editor.hidden = true;
    send({ op: "inspect", kind: kind, id: numeric });
    if (window.monitor) {
      window.monitor.show(watch, keep);
      if (snap) window.monitor.sync(snap, watch);
    }
  }

  function render() {
    if (view === "edit") renderEdit();
    else if (view === "world") renderWorld();
    else if (view === "monitor") {
      dock.hidden = true;
      if (editor) editor.hidden = true;
      if (window.monitor && watch) window.monitor.show(watch);
    } else renderCatalog();
  }

  function shell(title, body) {
    stopPreview();
    if (editor) editor.hidden = true;
    hideMonitor();
    dock.hidden = false;
    dock.classList.toggle("wide", view === "world");
    dock.classList.toggle("catalog", view === "catalog");
    dock.innerHTML = "";
    const bar = document.createElement("div");
    bar.className = "dock-bar";
    const heading = document.createElement("h2");
    heading.textContent = title;
    const closer = document.createElement("button");
    closer.type = "button";
    closer.className = "ghost icon-x";
    closer.textContent = "×";
    closer.setAttribute("aria-label", view === "catalog" ? "Скрыть каталог" : "Закрыть");
    closer.addEventListener("click", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      if (view === "catalog") {
        catalogDismissed = true;
        dock.hidden = true;
        return;
      }
      catalogDismissed = false;
      close();
    });
    bar.append(heading, closer);
    dock.append(bar, body);
  }

  function palette() {
    const colors = catalog().palette;
    return colors && colors.length ? colors : fallback.palette;
  }

  function hexToRgb(hex) {
    const value = parseInt(String(hex).replace("#", ""), 16);
    if (!Number.isFinite(value)) return [241, 78, 84];
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  }

  function routeFields(){
    const fields = draft.routes?.length ? {routes:structuredClone(draft.routes)} : {};
    if(draft.cuts?.length) {
      const current={...fields,hidden:draft.hidden,wires:enabledWires(),outputs:catalog().outputs.filter(o=>draft.outputs[o.key]).map(o=>o.key)};
      draft.cuts=window.filteredCuts({...current,cuts:draft.cuts});
      if(draft.cuts.length)fields.cuts=structuredClone(draft.cuts);
    }
    return fields;
  }
  function cleanRoutes(){
    if(!draft.routes?.length)return;
    const wires=enabledWires();
    draft.routes=window.filteredRoutes({routes:draft.routes,wires,hidden:draft.hidden})
      .filter(r=>r.gate!=null||r.to.length!==1||r.to[0]!==0);
    if(wires.length && !wires.some(i=>targetLayers(i).includes(0)))
      draft.routes.find(r=>r.wire===wires[0]).to.unshift(0);
  }
  function targetLayers(id){
    return draft.routes?.find(r=>r.wire===id)?.to ?? [0];
  }
  function showRoutes(index){
    const wires=enabledWires();
    window.editRoutes({...draftRecipe(),name:draft.name,wires},index ?? allWires().find(w=>w.group===selectedSensor&&wireOn(w))?.index,
      routes=>{
        draft.routes=routes;
        notice="";
        paintError();
        paintTally();
        refreshLinks();
      });
  }
  function paintRoutes(){
    const button=editor.querySelector(".wr-open");
    if(!button)return;
    button.disabled=!enabledWires().length;
    const sheet=editor.querySelector(".net-expand");
    if(sheet)sheet.disabled=button.disabled||!catalog().outputs.some(o=>draft.outputs[o.key]);
    button.querySelector('b').textContent="Маршруты"+(draft.routes?.length?" · "+draft.routes.length:"");
    const chosen=new Set(draft.routes?.map(r=>r.wire));
    editor.querySelectorAll(".wire[data-index]").forEach(b=>b.classList.toggle("routed",chosen.has(+b.dataset.index)));
  }
  function draftRecipe() {
    syncInputsFromWires();
    return {
      ...routeFields(),kit:draft.kit, inputs: catalog().inputs.filter((item) => draft.inputs[item.key]).map((item) => item.key),
      hidden: draft.hidden.slice(),
      activations: draft.activations.slice(),
      outputs: catalog().outputs.filter((item) => draft.outputs[item.key]).map((item) => item.key),
    };
  }

  function captureBaseline() {
    baseline = structuredClone(draft);
  }

  function undoDraft() {
    if (!baseline) return;
    Object.assign(draft, structuredClone(baseline));
    notice = "";
    renderEdit();
  }

  function starterWires() {
    const on = {};
    allWires().forEach((wire) => {
      on[wire.index] = [63, 66, 67, 68].includes(wire.index);
    });
    return on;
  }

  function resetDraft() {
    lessonReturn = null;
    selectedSensor = undefined;
    draft.routes=[];draft.cuts=[];
    draft.kit=undefined;
    draft.rules = {};
    draft.name = "вид";
    draft.population = 2;
    draft.color = palette()[0];
    draft.editing = null;
    draft.versionId = null;
    draft.inputs = { dome: false, memory: false, touch: false, ring: true, body: false };
    draft.wires = starterWires();
    draft.hidden = [4];
    draft.activations = ["tanh"];
    draft.outputs = { fx: true, fy: true, turn: false, fire: false, divide: false, bolt: false };
    draft.reference = null;
    draft.wantWeights = false;
    captureBaseline();
  }

  function rgbToHex(color) {
    if (typeof color === "string" && color.charAt(0) === "#") return color;
    if (!color || color.length < 3) return palette()[0];
    const channel = (value) => Math.max(0, Math.min(255, Number(value) || 0)).toString(16).padStart(2, "0");
    return "#" + channel(color[0]) + channel(color[1]) + channel(color[2]);
  }

  function applyVersion(item) {
    lessonReturn = null;
    selectedSensor = undefined;
    const spec = (item && item.spec) || {};
    draft.routes=structuredClone(spec.routes??[]);
    draft.cuts=structuredClone(spec.cuts??[]);
    draft.kit=structuredClone(spec.kit);draft.name = spec.name || item.name || "вид";
    draft.population = Math.min(window.colonyLimits?.count ?? 24, spec.population || 1);
    draft.color = rgbToHex(spec.color);
    draft.editing = null;
    draft.versionId = item.versionId ?? null;
    draft.reference = item.id ?? null;
    draft.rules = {};
    draft.wantWeights = !!item.hasWeights;
    draft.inputs = {};
    catalog().inputs.forEach((entry) => {
      draft.inputs[entry.key] = (spec.inputs || []).indexOf(entry.key) !== -1;
    });
    draft.hidden = (spec.hidden && spec.hidden.length ? spec.hidden : [4]).slice();
    draft.activations = (spec.activations && spec.activations.length ? spec.activations : ["tanh"]).slice();
    while (draft.activations.length < draft.hidden.length) draft.activations.push("tanh");
    draft.wires = {};
    const wires = spec.wires || [];
    allWires().forEach((wire) => {
      draft.wires[wire.index] = wires.indexOf(wire.index) !== -1;
    });
    syncInputsFromWires();
    draft.outputs = {};
    catalog().outputs.forEach((entry) => {
      draft.outputs[entry.key] = (spec.outputs || []).indexOf(entry.key) !== -1;
    });
    notice = "";
    captureBaseline();
  }

  function referenceExtends(item) {
    return item?.spec && (window.canInherit
      ? window.canInherit(item.spec,{...draftRecipe(),wires:enabledWires()})
      : referenceFits(item));
  }

  function referenceFits(item) {
    if (!item || !item.spec) return false;
    const spec = item.spec;
    const wires = enabledWires().slice().sort((a, b) => a - b);
    const saved = (spec.wires || []).slice().sort((a, b) => a - b);
    if(JSON.stringify(draft.routes??[])!==JSON.stringify(spec.routes??[])||JSON.stringify(draft.cuts??[])!==JSON.stringify(spec.cuts??[]))return false;
    if (wires.join(",") !== saved.join(",")) return false;
    if (draft.hidden.join(",") !== (spec.hidden || []).join(",") || draft.activations.join(",")!==(spec.activations||[]).join(",")) return false;
    const outputs = catalog().outputs.filter((entry) => draft.outputs[entry.key]).map((entry) => entry.key);
    return outputs.join(",") === (spec.outputs || []).join(",");
  }

  function openFresh() {
    resetDraft();
    notice = "";
    picked = null;
    if (view === "monitor") send({ op: "inspect", kind: "close" });
    watch = null;
    hideMonitor();
    hideHint();
    stopPreview();
    view = "edit";
    sheetSig = "";
    rememberPath("/create");
    renderEdit();originalDraft=JSON.stringify(draft);
  }

  function lockedDesign(row){
    const l=window.colonyLimits,b=row.body;
    return l&&b&&(b.hidden.length>l.layers||b.hidden.some(n=>n>l.width)||b.wires?.some(i=>!l.wires.includes(i)));
  }
  function loadSpecies(row) {
    lessonReturn = null;
    if(lockedDesign(row))return openFresh();
    const body = row.body || {
      inputs: ["dome", "memory", "touch", "body"],
      hidden: [8],
      activations: ["tanh"],
      outputs: ["fx", "fy", "turn", "fire", "divide"],
    };
    draft.routes=structuredClone(body.routes??[]);
    draft.cuts=structuredClone(body.cuts??[]);
    draft.kit=structuredClone(body.kit);draft.name = row.name || "вид";
    draft.population = row.cap || 2;
    draft.color = row.color || palette()[0];
    selectedSensor = undefined;
    draft.editing = row.index; draft.rules={...row.overrides};
    draft.versionId = null;
    draft.reference = null;
    draft.wantWeights = false;
    draft.inputs = {};
    catalog().inputs.forEach((item) => {
      draft.inputs[item.key] = (body.inputs || []).indexOf(item.key) !== -1;
    });
    draft.hidden = (body.hidden && body.hidden.length ? body.hidden : [8]).slice();
    draft.activations = (body.activations && body.activations.length ? body.activations : ["tanh"]).slice();
    while (draft.activations.length < draft.hidden.length) draft.activations.push("tanh");
    draft.wires = null;
    if (Array.isArray(body.wires)) {
      draft.wires = {};
      allWires().forEach((wire) => {
        draft.wires[wire.index] = body.wires.indexOf(wire.index) !== -1;
      });
      syncInputsFromWires();
    }
    draft.outputs = {};
    catalog().outputs.forEach((item) => {
      draft.outputs[item.key] = (body.outputs || []).indexOf(item.key) !== -1;
    });
    notice = "";
    picked = row.index;
    captureBaseline();
    rememberPath("/edit/" + row.index);
    open("edit", true);originalDraft=JSON.stringify(draft);
  }

  function tickPreview() {
    const canvas = document.getElementById("costume");
    const title = document.getElementById("costume-name");
    if (!canvas || !window.paintCostume || (editor && editor.hidden)) {
      previewTimer = 0;
      return;
    }
    window.paintCostume(canvas, draftRecipe(), draft.color, previewAngle);
    if (title) title.textContent = draft.name.trim() || "вид";
    previewTimer = requestAnimationFrame(tickPreview);
  }

  function startPreview() {
    if (previewTimer) return;
    previewTimer = requestAnimationFrame(tickPreview);
  }

  function renderCatalog() {
    view = "catalog";
    const body = document.createElement("div");
    body.className = "stack";
    const rows = ((snap && snap.species) || []).filter((row) => !row.gone);
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.textContent = "Виды появятся вместе с миром.";
      body.append(empty);
    }
    rows.forEach((row) => body.append(speciesCard(row)));
    const fresh = document.createElement("button");
    fresh.type = "button";
    fresh.className = "primary";
    fresh.textContent = "+ Новый вид";
    fresh.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      openFresh();
    });
    body.append(fresh);
    if (!window.colonyLimits && snap.references?.some(item => item.hasWeights)) {
      const references = document.createElement("details");
      references.className = "references";
      const summary = document.createElement("summary");
      summary.textContent = "Снимок сети";
      references.append(summary);
      renderReferences(references);
      body.append(references);
    }
    if (window.speciesTree) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "ghost library-add";
      add.textContent = "+ Добавить из библиотеки";
      add.onclick = () => window.speciesTree.open();
      body.insertBefore(add, fresh);
    }
    shell(window.speciesTree ? "Популяция" : "Каталог видов", body);
    catalogSig = catalogSignature(snap);
    requestAnimationFrame(() => paintThumbs(rows));
  }

  function renderReferences(body) {
    const note = document.createElement("p");
    note.className = "alive";
    note.textContent = "Веса и настройки мира можно загрузить отдельно.";
    body.append(note);
    snap.references.filter(item => item.hasWeights).forEach((item) => {
      const card = document.createElement("article");
      card.className = "reference-card";
      const text = document.createElement("div");
      text.className = "card-copy";
      const name = document.createElement("strong");
      name.textContent = item.name;
      const blurb = document.createElement("div");
      blurb.className = "alive";
      blurb.textContent = item.blurb || "";
      const actions = document.createElement("div");
      actions.className = "card-actions";
      function act(label, run) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          run();
        });
        return button;
      }
      actions.append(
        act("выпустить", () => send({ op: "reference", action: "release", id: item.id, weights: true })),
        act("взять веса", () => {
          if (picked == null) {
            blurb.textContent = "Сначала выбери вид в каталоге.";
            return;
          }
          send({ op: "reference", action: "weights", id: item.id, index: picked });
        }),
        act("мир", () => send({ op: "reference", action: "world", id: item.id })),
        act("зафиксировать", () => {
          if (picked == null) {
            blurb.textContent = "Сначала выбери вид в каталоге.";
            return;
          }
          send({ op: "reference", action: "pin", id: item.id, index: picked });
        })
      );
      text.append(name, blurb, actions);
      card.append(text);
      body.append(card);
    });
  }

  function speciesCard(row) {
    const card = document.createElement("article");
    card.className = "species-card" + (picked === row.index ? " selected" : "");
    card.style.setProperty("--species", row.color);
    card.draggable = true;
    card.dataset.species = String(row.index);
    const thumb = document.createElement("canvas");
    thumb.className = "thumb";
    thumb.width = 144;
    thumb.height = 144;
    thumb.dataset.index = String(row.index);
    const text = document.createElement("div");
    text.className = "card-copy";
    const name = document.createElement("strong");
    name.textContent = row.name;
    const alive = document.createElement("div");
    alive.className = "alive";
    alive.textContent = "Сейчас живы · "+ row.alive;
    function rosterSlider(kind, label, aria, value, op) {
      const pop = document.createElement("label");
      pop.className = "card-pop";
      pop.dataset.kind = kind;
      const popName = document.createElement("span");
      popName.textContent = label;
      const range = document.createElement("input");
      range.type = "range";
      range.min = "0";
      range.max = String(window.colonyLimits?.count??24);
      range.step = "1";
      range.value = String(Math.max(0, Math.min(24, Math.round(Number(value) || 0))));
      range.setAttribute("aria-label", aria + " " + row.name);
      const popOut = document.createElement("output");
      popOut.textContent = range.value;
      range.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        card.draggable = false;
      });
      range.addEventListener("pointerup", () => {
        card.draggable = true;
      });
      range.addEventListener("input", () => {
        popOut.textContent = range.value;
        send({ op: op, index: row.index, value: Number(range.value) });
      });
      pop.append(popName, range, popOut);
      return pop;
    }
    const generated = Number(row.quota != null ? row.quota : row.alive) || 0;
    const ceiling = Number(row.cap != null ? row.cap : generated) || 0;
    const floorSlider = rosterSlider("quota", "Поддерживать", "Минимум живых юнитов", generated, "quota");
    const capSlider = rosterSlider("cap", "Максимум", "Максимум", ceiling, "cap");
    const actions = document.createElement("div");
    actions.className = "card-actions";
    function actionButton(label, run) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.draggable = false;
      button.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        card.draggable = false;
      });
      button.addEventListener("pointerup", (event) => {
        event.preventDefault();
        event.stopPropagation();
        card.draggable = true;
        if (event.button !== 0) return;
        run();
      });
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if(event.detail===0)run();
      });
      return button;
    }
    const edit = actionButton("править", () => loadSpecies(row));
    if(lockedDesign(row)){edit.disabled=true;edit.textContent="Схема закрыта";edit.title="Откройте нужные входы, ширину и глубину в исследованиях. Показ доступен."}
    const monitor = actionButton("монитор", () => {
      picked = row.index;
      openNet("species", row.index);
    });
    const remove = actionButton("Снять с карты", () => {
      if(window.speciesTree)return window.speciesTree.remove(row.index);
      send({ op: "remove", index: row.index });
      card.remove();
      if (draft.editing === row.index && view === "edit") open("catalog");
      if (view === "monitor" && watch && watch.species === row.index) close();
    });
    if(window.speciesTree){
 monitor.textContent='Наблюдать'
 const menu=document.createElement('details'),head=document.createElement('summary')
 head.textContent='•••'
 head.setAttribute('aria-label','Действия с видом '+row.name)
 menu.append(head,edit,actionButton('Открыть в древе',()=>window.speciesTree.open(row.lineage)),actionButton('Сохранить версию',()=>window.speciesTree.save(row.index)),actionButton('Создать копию',()=>window.speciesTree.copy(row.index)),actionButton('Вернуть исходные веса',()=>window.speciesTree.restart(row.index)),remove)
 actions.append(monitor,actionButton('Обучать',()=>window.speciesTree.train(row.index)),menu)
 }else actions.append(edit, monitor, remove);
    text.append(name);
    if(window.speciesTree){
      const line=document.createElement('small')
      line.className='lineage';line.dataset.source=row.lineage||''
      line.textContent=window.speciesTree.label(row.lineage)
      line.title='Исходная версия. Обучение идёт на локальной копии.'
      text.append(line)
    }
    text.append(alive, floorSlider, capSlider, actions);
    card.append(thumb, text);
    card.addEventListener("click", () => {
      picked = row.index;
      dock.querySelectorAll(".species-card").forEach((node) => {
        node.classList.toggle("selected", node.dataset.species === String(row.index));
      });
    });
    card.addEventListener("dragstart", (event) => {
      if (event.target.closest && event.target.closest("button, input, label")) {
        event.preventDefault();
        return;
      }
      picked = row.index;
      card.classList.add("selected");
      event.dataTransfer.setData("text/plain", "species:" + row.index);
      event.dataTransfer.effectAllowed = "copy";
    });
    return card;
  }

  function paintThumbs(rows) {
    if (!window.paintCostume) return;
    document.querySelectorAll("#dock canvas.thumb").forEach((canvas) => {
      const row = rows.find((item) => item.index === Number(canvas.dataset.index));
      if (!row) return;
      const recipe = row.body || {
        inputs: ["dome", "memory", "touch", "body"],
        hidden: [8],
        activations: ["tanh"],
        outputs: ["fx", "fy", "turn", "fire", "divide"],
      };
      window.paintCostume(canvas, recipe, row.color, previewAngle);
    });
  }

  function setNetwork(next,reset) {
    draft.routes=structuredClone(next.routes??[]);
    draft.cuts=structuredClone(next.cuts??[]);
    draft.kit=structuredClone(next.kit);
    draft.hidden=next.hidden.slice();
    draft.activations=next.activations.slice();
    draft.wires=Object.fromEntries(allWires().map(w=>[w.index,next.wires.includes(w.index)]));
    draft.outputs=Object.fromEntries(catalog().outputs.map(o=>[o.key,next.outputs.includes(o.key)]));
    syncInputsFromWires();
    if(reset)draft.wantWeights=false;
    notice="";
  }

  function editLesson({spec,index,reset,back}) {
    if(!spec.wires.every(i=>allWires().some(w=>w.index===i)) ||
        !spec.outputs.every(key=>catalog().outputs.some(o=>o.key===key)))
      throw Error("Часть сигналов или команд недоступна в конструкторе.");
    if (view!=="edit") {
      const row=snap?.species.find(x=>x.index===index && !x.gone);
      if (row && !lockedDesign(row)) loadSpecies(row);
      else {
        openFresh();
        draft.name=spec.name;
      }
    }
    captureBaseline();
    selectedSensor=allWires().find(w=>spec.wires.includes(w.index)&&!wireOn(w))?.group;
    setNetwork(spec,reset);
    lessonReturn=back;
    renderEdit();
    editor.querySelector(".lesson-draft").scrollIntoView({block:"nearest"});
  }

  function renderEdit() {
    if (editor.hidden) window.speciesTree?.refreshCatalog();
    if (draft.editing == null && !draft.wires) draft.wires = starterWires();
    if (!baseline) captureBaseline();
    stopPreview();
    dock.hidden = true;
    hideMonitor();
    editor.hidden = false;
    editor.innerHTML = "";

    const bar = document.createElement("header");
    bar.className = "topbar";
    const brand = document.createElement("div");
    brand.className = "brand";
    const logo = document.createElement("span");
    logo.className = "logo";
    brand.append(logo, document.createTextNode("Diep Evolve"));
    const crumbs = document.createElement("nav");
    crumbs.className = "crumbs";
    if(window.colonyLimits) crumbs.append(crumb("Лаборатория",()=>open("catalog")),document.createTextNode("/"));
    else crumbs.append(crumb("Мир", () => open("world")), document.createTextNode("/"), crumb("Каталог", () => open("catalog")), document.createTextNode("/"));
    const here = document.createElement("span");
    here.className = "here";
    here.textContent = window.colonyLimits?"Конструктор":"Редактор вида";
    crumbs.append(here);
    const actions = document.createElement("div");
    actions.className = "top-actions";
    const shut = document.createElement("button");
    shut.type = "button";
    shut.className = "ghost icon-x";
    shut.textContent = "×";
    shut.setAttribute("aria-label", "Закрыть");
    shut.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "ghost";
    undo.textContent = "Отменить";
    undo.addEventListener("click", undoDraft);
    const save = document.createElement("button");
    save.type = "button";
    save.className = "ghost";
    save.textContent = window.speciesTree?"Сохранить версию":"Сохранить вид";
    save.addEventListener("click", saveDraft);
    const release = document.createElement("button");
    release.type = "button";
    release.className = "primary";
    release.textContent = window.colonyLimits?"Выпустить в лаборатории":"Выпустить на арену";
    release.addEventListener("click", ()=>releaseDraft());
    if(!lessonReturn&&!draft.versionId&&window.openTuning&&snap.species.some(x=>!x.gone)&&(!window.colonyLimits||window.colonyLimits.ids.some(k=>k==="gain"||k==="threshold"))){
      const tune = document.createElement("button");
      tune.id = "tuneNetwork";
      tune.type = "button";
      tune.className = "ghost";
      tune.innerHTML = (window.monitor.icon?.("adjust", 16) || "") + "Настройка сети";
      tune.onclick = () => window.openTuning(snap, draft.editing);
      actions.append(tune);
    }
    actions.append(undo, save, release, shut);
    bar.append(brand, crumbs, actions);

    const stage = document.createElement("div");
    stage.className = "stage";
    stage.style.setProperty("--glint", draft.color);
    const frame = document.createElement("div");
    frame.className = "stage-frame";
    const canvas = document.createElement("canvas");
    canvas.id = "costume";
    canvas.width = 640;
    canvas.height = 640;
    canvas.setAttribute("aria-label", "Внешний вид вида");
    const leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    leaders.setAttribute("class", "leaders");
    leaders.setAttribute("viewBox", "0 0 100 100");
    leaders.setAttribute("preserveAspectRatio", "none");
    leaders.setAttribute("aria-hidden", "true");
    const callouts = document.createElement("div");
    callouts.className = "callouts";
    frame.append(canvas, leaders, callouts);
    const caption = document.createElement("strong");
    caption.id = "costume-name";
    caption.textContent = draft.name.trim() || "вид";
    stage.append(caption, frame);
    frame.title = "Предпросмотр обновляется при изменении конструкции.";
    const rules=document.createElement("div");
    rules.id="draft-rules";
    const gear=document.createElement("section");gear.id="equipment";stage.append(gear,rules);
    const advisor = document.createElement("div");
    advisor.className = "net-advisor";
    ruleDraft(rules,draft.reference==="courier"?"Материал":undefined, advisor);
    buildCallouts(leaders, callouts, draftRecipe());
    gear.addEventListener("input", (event) => {
      if (event.target.dataset.parameter === "radius") buildCallouts(leaders, callouts, draftRecipe());
    });

    const main = document.createElement("div");
    main.className = "editor-main";
    const name = document.createElement("label");
    name.className = "field";
    const nameText = document.createElement("span");
    nameText.textContent = "Имя";
    const nameInput = document.createElement("input");
    nameInput.value = draft.name;
    nameInput.maxLength = 32;
    nameInput.addEventListener("input", () => {
      draft.name = nameInput.value;
      notice = "";
      paintError();
      caption.textContent = draft.name.trim() || "вид";
    });
    name.append(nameText, nameInput);

    const colorField = document.createElement("div");
    colorField.className = "field";
    const colorText = document.createElement("span");
    colorText.textContent = "Цвет";
    const swatches = document.createElement("div");
    swatches.className = "swatches";
    const colors = [...palette()];
    if (!colors.some(c => c.toLowerCase() === draft.color.toLowerCase())) colors.unshift(draft.color);
    colors.forEach((color) => {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = "swatch";
      swatch.style.background = color;
      swatch.dataset.color = color;
      swatch.setAttribute("aria-label", color);
      swatch.setAttribute("aria-pressed", color.toLowerCase() === String(draft.color).toLowerCase() ? "true" : "false");
      swatch.addEventListener("click", () => {
        draft.color = color;
        stage.style.setProperty("--glint", color);
        swatches.querySelectorAll(".swatch").forEach((node) => {
          node.setAttribute("aria-pressed", node.dataset.color.toLowerCase() === color.toLowerCase() ? "true" : "false");
        });
      });
      swatches.append(swatch);
    });
    colorField.append(colorText, swatches);

    const people = document.createElement("label");
    people.className = "pop";
    const peopleText = document.createElement("span");
    peopleText.textContent = "Население";
    const peopleInput = document.createElement("input");
    peopleInput.type = "range";
    peopleInput.min = "1";
    peopleInput.max = String(window.colonyLimits?.count??24);
    peopleInput.step = "1";
    peopleInput.value = String(Math.max(1, Math.min(window.colonyLimits?.count??24, Math.round(Number(draft.population) || 1))));
    const peopleOut = document.createElement("output");
    peopleOut.textContent = peopleInput.value;
    peopleInput.addEventListener("input", () => {
      draft.population = Number(peopleInput.value);
      peopleOut.textContent = peopleInput.value;
      notice = "";
      paintError();
    });
    if (lessonReturn) {
      peopleText.textContent = "Состав роя и награды";
      people.append(peopleText, document.createTextNode("Настраиваются в плане"));
    } else people.append(peopleText, peopleInput, peopleOut);

    const card = document.createElement("section");
    card.className = "schema-card";
    const cardTitle = document.createElement("div");
    cardTitle.className = "schema-title";
    const cardName = document.createElement("span");
    cardName.textContent = "Нейросхема";
    const tally = document.createElement("span");
    tally.className = "schema-tally";
    tally.id = "schema-tally";
    tally.textContent = schemaTally();
    const routesButton=document.createElement("button");
    routesButton.className="wr-open";
    routesButton.innerHTML='<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M5 10h3c3 0 1-6 4-6h2M8 10c3 0 1 6 4 6h2"/><circle cx="3" cy="10" r="2"/><circle cx="16" cy="4" r="2"/><circle cx="16" cy="16" r="2"/></svg><b>Маршруты</b>';
    routesButton.type="button";
    routesButton.title="Выбрать слои, прямые связи и условия для входов";
    routesButton.onclick=()=>showRoutes();
    const expand=document.createElement("button");
    expand.type="button";
    expand.className="net-expand";
    expand.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg>Полный экран';
    expand.title="Развернуть нейросхему и настроить отдельные связи";
    expand.onclick=()=>{
      const spec={...draftRecipe(),name:draft.name,wires:enabledWires()};
      const cfg=catalog();
      window.openNetworkSheet(spec, {
        width:window.colonyLimits?.width??32, layers:window.colonyLimits?.layers??6,
        groups:cfg.inputs, activations:cfg.activations, outputs:cfg.outputs.map(o=>({...o,label:shortLabel(o)}))
      }, next=>{
        draft.hidden=next.hidden;
        draft.activations=next.activations;
        draft.routes=next.routes??[];
        draft.cuts=next.cuts??[];
        born.clear();
        notice="";
        const top=editor.querySelector(".editor-main")?.scrollTop||0;
        renderEdit();
        editor.querySelector(".editor-main").scrollTop=top;
      });
    };
    cardTitle.append(cardName,routesButton,expand,tally);
    requestAnimationFrame(paintRoutes);
    const graph = document.createElement("div");
    graph.className = "graph schema";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    graph.append(svg);
    graph.append(columnInputs(), columnHidden(), columnOutputs());
    graph.addEventListener("pointerover", (event) => {
      const button = event.target.closest(".pin[data-live='1']");
      emphasize(svg, button && graph.contains(button) ? button.dataset.pin : "");
    });
    const addLayer = document.createElement("button");
    addLayer.type = "button";
    addLayer.className = "plus layer-add";
    addLayer.textContent = "+ Добавить слой";
    addLayer.hidden = draft.hidden.length >= (window.colonyLimits?.layers??6);
    addLayer.addEventListener("click", () => {
      if (draft.hidden.length >= (window.colonyLimits?.layers??6)) return;
      if(draft.cuts)draft.cuts=draft.cuts.filter(c=>c[0]!==-1||c[1]<0);
      draft.hidden.push(Math.min(8,window.colonyLimits?.width??32));
      draft.activations.push("tanh");
      born.add("h-" + (draft.hidden.length - 1) + "-0");
      renderEdit();
    });
    const legend = document.createElement("div");
    legend.className = "legend";
    legend.innerHTML = "<span><i></i>1–8 бусины</span><span><i class=\"substrate\"></i>9–16 бусины на подложке</span><span><i class=\"ring\"></i>17–32 сплошное кольцо</span>";
    const hintText = document.createElement("p");
    hintText.className = "hint";
    hintText.textContent = "Подключи сигналы и открой «Маршруты», чтобы выбрать слои и условия. Фиолетовым отмечены изменённые входы.";
    card.append(cardTitle, graph, addLayer, legend, hintText);
    if (window.equipment) cardTitle.after(advisor);

    const error = document.createElement("p");
    error.className = "error";
    error.id = "draft-error";
    error.textContent = notice;
    const settings = document.createElement('div');
    settings.className = 'species-settings';
    settings.append(name, colorField, people);
    main.append(settings, card, error);
    if (window.openScience) {
      const mentor = document.createElement('button');
      mentor.type = 'button';
      mentor.id = 'editorScience';
      mentor.innerHTML = '<strong>✦　Ассистент</strong><span>Обсудить текущую схему</span><b>→</b>';
      mentor.onclick = () => {
        const {kit, hidden, activations, outputs} = draftRecipe();
        const name = draft.name.trim() || 'Новый вид';
        const stamp=JSON.stringify(draft);
        const applyDesign=(next,reset)=>{
          if(view!=="edit"||!mentor.isConnected||JSON.stringify(draft)!==stamp)
            throw Error('Снимок устарел. Открой Ассистента из конструктора ещё раз и запроси новую конфигурацию.');
          const changes=[];
          const wires=allWires().filter(w=>next.wires.includes(w.index));
          const commands=catalog().outputs.filter(o=>next.outputs.includes(o.key));
          if(wires.length!==next.wires.length||commands.length!==next.outputs.length)
            throw Error('Часть входов или команд недоступна в конструкторе. Обнови снимок схемы.');
          const changedWires=allWires().filter(w=>wireOn(w)!==next.wires.includes(w.index));
          if(changedWires.length){
            const added=wires.filter(w=>!wireOn(w));
            const removed=changedWires.length-added.length;
            const counts=[added.length && '+'+added.length,removed && '−'+removed].filter(Boolean).join(', ');
            changes.push('Входы '+enabledWires().length+' → '+wires.length+' ('+counts+')');
          }
          const diff=(label,before,after)=>{
            if(before!==after)changes.push(label+' '+before+' → '+after);
          };
          diff('Слои',hidden.join(' × '),next.hidden.join(' × '));
          diff('Активации',activations.join(', '),next.activations.join(', '));
          const names=keys=>catalog().outputs.filter(o=>keys.includes(o.key)).map(shortLabel).join(', ') || '—';
          diff('Команды',names(outputs),names(next.outputs));
          if(JSON.stringify(next.routes??[])!==JSON.stringify(draft.routes??[]))changes.push('Маршруты сигналов обновлены');
          const targets={home:'своя база',marker:'метка Оператора',scout:'сообщение разведчика'};
          diff('Цель',targets[kit.source],targets[next.kit.source]);
          for(const [key,label] of Object.entries({hull:'Масса корпуса',radius:'Радиус',thrust:'Тяга',core:'Ядро',hz:'Частота',ring:'Ближний круг'}))
            diff(label,kit[key],next.kit[key]);
          if(!changes.length)return false;
          if(changedWires.length)selectedSensor=changedWires.at(-1).group;
          setNetwork(next,reset);
          renderEdit();
          const result=document.createElement('div');
          result.className='design-result';
          result.setAttribute('role','status');
          const title=document.createElement('strong');
          title.textContent='Конфигурация применена к черновику';
          const hint=document.createElement('small');
          hint.textContent=window.speciesTree
            ? 'Для сохранения нажми «Сохранить версию». Обучение не запущено.'
            : 'Обучение не запущено. На арене пока действует прежняя схема.';
          result.append(title,document.createTextNode(changes.join(' · ')),hint);
          editor.querySelector('.editor-main').prepend(result);
          requestAnimationFrame(()=>result.scrollIntoView({block:'nearest'}));
          return true;
        };
        const lessonSource=(finish=false)=>{
          if(view!=="edit"||JSON.stringify(draft)!==stamp)throw Error('Схема изменилась. Открой Ассистента заново.');
          if(finish){originalDraft=stamp;close();return}
          const chosen=draft.reference==="courier"?{hasWeights:true,spec:snap.courier}:snap.references?.find(item=>item.id===draft.reference);
          return {
            index:draft.editing,
            versionId:draft.versionId,
            weights:draft.wantWeights&&chosen?.hasWeights&&referenceExtends(chosen)?draft.reference:undefined,
            spec:structuredClone({...draftRecipe(),name,color:hexToRgb(draft.color),population:1,wires:enabledWires()})
          };
        };
        const ref={lessonSource,applyDesign,editorIndex:draft.editing,type:'blueprint',id:crypto.randomUUID(),label:'Снимок схемы · '+name,
          spec:structuredClone({...routeFields(),name,kit,hidden,activations,outputs,wires:enabledWires()})};
        if(!lessonReturn)return window.openScience(ref);
        try {
          lessonReturn(ref);
        } catch(e) {
          const message=editor.querySelector(".lesson-draft [role=status]");
          message.textContent=e.message;
          message.scrollIntoView({block:"nearest"});
        }
      };
      if (lessonReturn) {
        const banner=document.createElement("div");
        banner.className="design-result lesson-draft";
        banner.innerHTML='<strong>Учебная копия</strong><small>Измени схему и нажми «К плану». Все этапы пройдут на этой конфигурации. Исходный вид сохранится.</small><span role="status"></span>';
        main.prepend(banner);
        mentor.textContent="К плану →";
        mentor.title="Использовать эту конфигурацию во всех уроках плана";
        save.remove();
        release.replaceWith(mentor);
      } else actions.insertBefore(mentor,actions.firstChild);
    }
    const body = document.createElement("div");
    body.className = "editor-body";
    if (lessonReturn) {
      const status = main.querySelector(".lesson-draft [role=status]");
      body.oninput = body.onclick = () => { status.textContent = ""; };
    }
    body.append(versionPicker(), stage, main);
    editor.append(bar, body);
    requestAnimationFrame(() => drawLinks(graph, svg));
    born.clear();
    startPreview();
  }

  function crumb(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function pct(along, side) {
    const angle = previewAngle;
    const fx = Math.cos(angle);
    const fy = Math.sin(angle);
    const rx = -fy;
    const ry = fx;
    return [
      50 + (fx * along + rx * side) * (100 / 160),
      50 + (fy * along + ry * side) * (100 / 160),
    ];
  }

  function polar(radius, ang) {
    return [
      50 + Math.cos(ang) * radius * (100 / 160),
      50 + Math.sin(ang) * radius * (100 / 160),
    ];
  }

  function buildCallouts(svg, host, recipe) {
    const inputs = recipe.inputs || [];
    const outputs = recipe.outputs || [];
    const hidden = recipe.hidden || [];
    const has = (list, key) => list.indexOf(key) !== -1;
    const items = [];
    const bodyRadius = recipe.kit?.radius ?? 16;
    const drill = has(outputs, "drill");
    if (drill) {
      items.push({
        part: "drill", label: "Пила · B", at: polar(bodyRadius * 1.35, previewAngle - .66),
        labelAt: [18, 8],
      });
    }
    if (has(outputs, "boost")) {
      items.push({ part: "boost", label: "Ускоритель", at: polar(-20, previewAngle), labelAt: [76, 80] });
    }
    if (has(outputs, "fire")) {
      items.push({ part: "fire", label: "Выстрел", at: pct(bodyRadius * 41 / 16, 0), labelAt: [50, 10] });
    }
    if (has(outputs, "bolt")) {
      items.push({ part: "bolt", label: "Молния", at: pct(0, -22), labelAt: pct(0, -40) });
    }
    if (has(inputs, "dome")) {
      items.push({ part: "dome", label: "Купол", at: pct(14, -8), labelAt: pct(28, -34) });
    }
    if (has(inputs, "memory")) {
      const ang = previewAngle + 1.05;
      items.push({ part: "memory", label: "Память купола", at: polar(19, ang), labelAt: polar(40, ang) });
    }
    if (has(inputs, "ring")) {
      const ang = previewAngle + Math.PI / 2;
      items.push({ part: "ring", label: "Ближний круг", at: polar(23, ang), labelAt: polar(42, ang) });
    }
    if(has(inputs,"marker")) items.push({part:"marker",label:"Маркер",at:pct(0,-14),labelAt:[50,12]});
    if (has(inputs, "touch")) {
      const reach = 16 * 1.26;
      let best = null;
      [previewAngle + 2.2, previewAngle + Math.PI, previewAngle - 2.2].forEach((ang) => {
        const point = polar(reach, ang);
        if (!best || point[0] < best[0]) best = point;
      });
      items.push({ part: "touch", label: "Касание", at: best, labelAt: [best[0] - 14, best[1]] });
    }
    hidden.forEach((width, index) => {
      const count = hidden.length;
      const body = 16;
      const outer = body * 0.7;
      const inner = body * 0.3;
      const radius = count <= 1 ? (outer + inner) / 2 : outer - (outer - inner) * index / (count - 1);
      const t = count === 1 ? 0 : (index / (count - 1) - 0.5);
      const along = -t * radius;
      const side = -Math.sqrt(Math.max(0.2, radius * radius - along * along));
      const anchor = pct(along, side);
      const labelY = 46 + (index - (count - 1) / 2) * Math.min(10, 30 / count);
      items.push({
        part: "layer-" + index,
        label: "Слой " + (index + 1),
        at: anchor,
        labelAt: [16, labelY],
      });
    });
    if (has(inputs, "body")) {
      items.push({ part: "body", label: "Тело", at: pct(0, 0), labelAt: pct(6, 26) });
    }
    if (has(outputs, "turn")) {
      items.push({ part: "turn", label: "Поворот", at: polar(17.2, previewAngle - 2.2), labelAt: [16, 70] });
    }
    if (has(outputs, "fy")) {
      items.push({ part: "fy", label: "Сила Y", at: pct(0, 18.6), labelAt: pct(-2, 36) });
    }
    if (has(outputs, "fx")) {
      items.push({ part: "fx", label: "Сила X", at: pct(-19, 0), labelAt: pct(-36, 8) });
    }
    if (has(outputs, "divide")) {
      items.push({ part: "divide", label: "Деление", at: pct(0, -12), labelAt: [30, 86] });
    }
    if(has(inputs,"point"))items.push({part:"point",label:"Точка",at:pct(0,-bodyRadius),labelAt:[drill ? 18 : 50,24]});
    if(window.localArena){
      const left=items.filter(x=>x.labelAt[0]<50),right=items.filter(x=>x.labelAt[0]>=50)
      for(const side of [left,right])side.sort((a,b)=>a.labelAt[1]-b.labelAt[1]).forEach((item,i)=>{
        item.labelAt=[side===left?18:79,side.length===1?20:9+82*i/(side.length-1)]
      })
    }
    svg.replaceChildren();
    host.replaceChildren();
    items.forEach((item) => {
      const tag = document.createElement("span");
      tag.className = "callout";
      tag.dataset.part = item.part;
      tag.textContent = item.label;
      tag.style.left = item.labelAt[0] + "%";
      tag.style.top = item.labelAt[1] + "%";
      host.append(tag);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(item.at[0]));
      line.setAttribute("y1", String(item.at[1]));
      line.setAttribute("x2", String(item.labelAt[0]));
      line.setAttribute("y2", String(item.labelAt[1]));
      line.setAttribute("stroke", item.part === "drill" ? "#ffbc58" : "rgba(28, 36, 44, 0.8)");
      line.setAttribute("stroke-width", "0.35");
      svg.append(line);
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", String(item.at[0]));
      dot.setAttribute("cy", String(item.at[1]));
      dot.setAttribute("r", "0.7");
      dot.setAttribute("fill", item.part === "drill" ? "#ffdf90" : "#1c242c");
      svg.append(dot);
    });
  }

  function paintError() {
    const error = document.getElementById("draft-error");
    if (error) error.textContent = notice;
  }

  function nodeButton(label, pressed, onClick, id, pill) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "node " + (pill ? "pill" : "bead") + (born.has(id) ? " born" : "");
    button.textContent = label;
    button.setAttribute("aria-pressed", pressed ? "true" : "false");
    if (!pill) button.setAttribute("aria-label", label);
    button.addEventListener("click", onClick);
    return button;
  }

  function refreshLinks() {
    const graph = editor && editor.querySelector(".schema");
    const svg = graph && graph.querySelector("svg");
    if (graph && svg) drawLinks(graph, svg);
  }

  function schemaTally() {
    materializeWires();
    const inputs = allWires().filter((wire) => draft.wires[wire.index]).length;
    const neurons = draft.hidden.reduce((sum, width) => sum + Number(width || 0), 0);
    const commands = catalog().outputs.filter((item) => draft.outputs[item.key]).length;
    return "входов " + inputs + " · нейронов " + neurons + " · команд " + commands;
  }

  function ruleDraft(host,focus,advisor=editor.querySelector(".net-advisor")){
    if(!host||!window.behavior||!snap)return;
    const spec={...draftRecipe(),wires:enabledWires()};
    const gear=host.parentElement?.querySelector("#equipment");
    if(gear&&window.equipment)window.equipment(gear,spec,draft,snap,(toggle)=>{
      if(toggle)draft.outputs[toggle]=!draft.outputs[toggle];
      for(let i=0;i<4;i++)if(!["drive","collector"].includes(draft.kit?.mounts?.[i]))delete draft.outputs["mount"+(i+1)];
      editor.querySelector(".schema .commands")?.replaceWith(columnOutputs());
      paintTally();
      refreshLinks();
    },advisor,(widths)=>{
      draft.hidden = widths.slice();
      cleanRoutes();
      draft.activations = widths.map((_,i)=>draft.activations[i] || "tanh");
      born.clear();
      const top = editor.querySelector(".editor-main")?.scrollTop || 0;
      renderEdit();
      editor.querySelector(".editor-main").scrollTop = top;
    });
    if (lessonReturn) {
      host.hidden = true;
      return;
    }
    draft.rules ||= {};
    if(gear) gear.onchange=(event)=>{if(event.target.id==="pointSource")ruleDraft(host,"Точка")};
    window.behavior.render(host,snap,{spec,overrides:draft.rules,copy(){
      materializeWires();
      draft.wires[56]=draft.wires[57]=true;
      syncInputsFromWires();
      draft.name=(draft.name.slice(0,22)+" · компас");
      draft.editing=null;
      draft.wantWeights=false;
      renderEdit();
    }},focus);
  }

  function paintTally(focus) {
    paintRoutes();
    const host=document.getElementById("draft-rules");
    ruleDraft(host,focus);
    const frame = editor.querySelector(".stage-frame");
    if (frame) buildCallouts(frame.querySelector(".leaders"), frame.querySelector(".callouts"), draftRecipe());
    const section=[...document.querySelectorAll('#equipment details')].find(x=>x.querySelector("summary").textContent===focus)
    if(section){ section.open=true;section.scrollIntoView({block:"nearest"}) }
    else if(focus&&host)host.querySelector("details[data-focused]")?.scrollIntoView({block:"nearest"});
    const tally = document.getElementById("schema-tally");
    if (tally) tally.textContent = schemaTally();
    editor.querySelector(".design-source")?.updateWeights?.();
  }

  let selectedSensor;
  function columnInputs() {
    const make = (tag, cls, label = "") => {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = label;
      return el;
    };
    const col = make("div", "col sensor-bank");
    const rail = make("div", "sensor-rail");
    const panel = make("section", "signal-panel");
    col.append(panel, rail);
    const wires = allWires();
    const sensors = catalog().inputs.filter(item => wires.some(w => w.group === item.key));
    if (!sensors.some(item => item.key === selectedSensor))
      selectedSensor = wires.find(wireOn)?.group || sensors[0]?.key;
    const groups = [
      ["Обзор", ["ring", "dome", "memory","lidar"]],
      ["Состояние", ["body", "touch", "field"]],
      ["Навигация", ["marker", "operator", "point"]],
    ];
    const extra = sensors.filter(item => !groups.some(([, keys]) => keys.includes(item.key)));
    if (extra.length) groups.push(["Другие", extra.map(item => item.key)]);
    const names = {ring:"Ближний круг", memory:"Память купола"};
    function select(key) {
      selectedSensor = key;
      for (const button of rail.querySelectorAll(".pin"))
        button.setAttribute("aria-expanded", String(button.dataset.sensor === key));
      for (const pane of panel.children) pane.hidden = pane.dataset.sensor !== key;
      requestAnimationFrame(refreshLinks);
    }
    for (const [heading, keys] of groups) {
      if(!sensors.some(item=>keys.includes(item.key)))continue;
      rail.append(make("div", "sensor-heading", heading));
      for (const key of keys) {
        const item = sensors.find(item => item.key === key);
        if (!item) continue;
        const name = names[key] || shortLabel(item);
        const members = wires.filter(w => w.group === key);
        const head = make("button", "node pin sensor-select", name);
        head.type = "button";
        head.dataset.sensor = key;
        head.onclick = () => select(key);
        const count = make("span", "signal-count");
        head.append(count);
        rail.append(head);
        const pane = make("div", "signal-pane");
        pane.dataset.sensor = key;
        pane.id = "signals-" + key;
        head.setAttribute("aria-controls", pane.id);
        panel.append(pane);
        const bar = make("div", "signal-bar", name);
        const all = make("button", "signal-all", "Все");
        const clear = make("button", "signal-clear", "Снять");
        all.type = clear.type = "button";
        bar.append(all, clear);
        pane.append(bar);
        const rows = new Map();
        let slots = 1;
        for (const wire of members) {
          const info = window.signalInfo?.(wire.index);
          const label = info?.row || wire.label;
          const slot = info?.slot || 1;
          slots = Math.max(slots, slot);
          if (!rows.has(label)) rows.set(label, []);
          rows.get(label)[slot - 1] = wire;
        }
        const grid = make("div", "signal-grid");
        grid.style.setProperty("--slots", slots);
        grid.append(make("span","signal-heading",slots === 1 ? "Сигнал" : "Объект"));
        for(let i=1;i<=slots;i++) grid.append(make("span","signal-heading",slots === 1 ? "Вкл" : String(i)));
        pane.append(grid);
        const buttons = new Map();
        function paint() {
          const n = members.filter(wireOn).length;
          head.dataset.live = n ? "1" : "0";
          count.textContent = n + "/" + members.length;
          all.disabled = n === members.length;
          clear.disabled = !n;
          for (const [wire, button] of buttons)
            button.setAttribute("aria-pressed", String(wireOn(wire)));
        }
        function change(list, value) {
          materializeWires();
          if (!value && draft.routes?.some(r=>list.some(w=>w.index===r.gate)&&!list.some(w=>w.index===r.wire)) &&
              !confirm("Этот вход управляет другими сигналами. Убрать условие и передавать их всегда?"))return;
          for (const wire of list) draft.wires[wire.index] = value;
          cleanRoutes();
          tip.hidden=true;
          grid.querySelectorAll(".signal-name").forEach(el=>el.setAttribute("aria-expanded","false"));
          syncInputsFromWires();
          notice = "";
          paintError();
          paint();
          paintTally(({point:"Точка",marker:"Маркер",operator:"Оператор",dome:"Купол",ring:"Ближний круг",body:"Жизнь"})[key]);
          refreshLinks();
        }
        all.onclick = () => change(members,true);
        clear.onclick = () => change(members,false);
        const tip = make("div", "wire-tip");
        tip.hidden = true;
        tip.setAttribute("role", "status");
        pane.append(tip);
        for (const [label, row] of rows) {
          const info = window.signalInfo?.(row.find(Boolean).index);
          const name = make("button", "signal-name", label);
          name.type = "button";
          name.title = info?.hint || label;
          name.setAttribute("aria-expanded", "false");
          name.onclick = () => {
            const opened = name.getAttribute("aria-expanded") === "true";
            grid.querySelectorAll(".signal-name").forEach(el => el.setAttribute("aria-expanded", "false"));
            tip.hidden = opened;
            if (!opened) {
              name.setAttribute("aria-expanded", "true");
              tip.textContent = info?.hint || label;
              for(const wire of row.filter(w=>w&&wireOn(w))){
                const link=make("button","wr-go","Маршрут"+(slots>1?" · №"+(row.indexOf(wire)+1):"")+" → "+targetLayers(wire.index).map(i=>i===-1?"команды":"слой "+(i+1)).join(", "));
                link.type="button";
                link.onclick=()=>{tip.hidden=true;name.setAttribute("aria-expanded","false");showRoutes(wire.index)};
                tip.append(link);
              }
              rowEnd.after(tip);
            }
            refreshLinks();
          };
          grid.append(name);
          for(let i=0;i<slots;i++) {
            const wire = row[i];
            if (!wire) { grid.append(make("span","")); continue; }
            const button = make("button", "wire");
            button.type = "button";
            button.dataset.index = wire.index;
            button.title = window.signalInfo?.(wire.index)?.hint || wire.label;
            button.setAttribute("aria-label", wire.label);
            button.onclick = () => change([wire], !wireOn(wire));
            buttons.set(wire, button);
            grid.append(button);
          }
          const rowEnd = grid.lastElementChild;
        }
        paint();
      }
    }
    select(selectedSensor);
    return col;
  }

  function columnHidden() {
    const wrap = document.createDocumentFragment();
    draft.hidden.forEach((width, layer) => {
      const block = document.createElement("div");
      block.className = "col layer-col";
      const title = document.createElement("div");
      title.className = "col-title";
      title.textContent = "Слой " + (layer + 1);
      const meta = document.createElement("div");
      meta.className = "col-meta";
      const neurons = document.createElement("span");
      neurons.textContent = width + " нейронов";
      meta.append(neurons);
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Функция слоя " + (layer + 1));
      catalog().activations.forEach((item) => {
        if(item.key==="gru" && layer!==0)return;
        const option = document.createElement("option");
        option.value = item.key;
        option.textContent = item.label;
        option.selected = draft.activations[layer] === item.key;
        select.append(option);
      });
      select.addEventListener("change", () => {
        draft.activations[layer] = select.value;
        renderEdit();
      });
      meta.append(select);
      if(draft.activations[layer]==="gru"){select.title="Сохраняет часть прошлого между решениями. Состояние каждого юнита видно в его карточке.";const hint=document.createElement("small");hint.textContent="Помнит предыдущие шаги";meta.append(hint);}
      const removeLayer = document.createElement("button");
      removeLayer.type = "button";
      removeLayer.className = "ghost layer-remove";
      removeLayer.textContent = "Удалить слой";
      removeLayer.setAttribute("aria-label", "Удалить слой " + (layer + 1));
      removeLayer.disabled = draft.hidden.length <= 1;
      removeLayer.title = removeLayer.disabled ? "В сети должен остаться хотя бы один скрытый слой" : "Удалить слой и его нейроны";
      removeLayer.addEventListener("click", () => {
        if (draft.hidden.length <= 1) return;
        window.removeNetworkLayer(draft,layer);
        cleanRoutes();
        born.clear();
        renderEdit();
      });
      meta.append(removeLayer);
      block.append(title, meta);
      const beads = document.createElement("div");
      beads.className = "beads";
      const size = width > 16 ? 26 : 34;
      for (let neuron = 0; neuron < width; neuron += 1) {
        const id = "h-" + layer + "-" + neuron;
        const bead = nodeButton(String(neuron + 1), true, () => {
          if (draft.hidden[layer] <= 1) return;
          window.removeNetworkNeuron(draft,layer,neuron);
          renderEdit();
        }, id, false);
        bead.style.width = size + "px";
        bead.style.height = size + "px";
        bead.classList.add("pin");
        bead.dataset.live = "1";
        bead.setAttribute("aria-label", "Убрать нейрон " + (neuron + 1) + " слоя " + (layer + 1));
        beads.append(bead);
      }
      block.append(beads);
      const plus = document.createElement("button");
      plus.type = "button";
      plus.className = "plus";
      plus.textContent = "+";
      plus.setAttribute("aria-label", "Добавить нейрон");
      plus.disabled = width >= (window.colonyLimits?.width??32);
      plus.addEventListener("click", () => {
        if (draft.hidden[layer] >= (window.colonyLimits?.width??32)) return;
        draft.hidden[layer] += 1;
        born.add("h-" + layer + "-" + (draft.hidden[layer] - 1));
        renderEdit();
      });
      block.append(plus);
      wrap.append(block);
    });
    return wrap;
  }

  function columnOutputs() {
    const col = document.createElement("div");
    col.className = "col";
    const title = document.createElement("div");
    title.className = "col-title";
    title.textContent = "Команды"; col.classList.add("commands");
    col.append(title);
    catalog().outputs.forEach((item) => {
      const mount=item.key.startsWith("mount")?Number(item.key.slice(5)):0;
      const module=mount&&window.hullModules[draft.kit?.mounts?.[mount-1]];
      if(mount&&(!module||draft.kit.mounts[mount-1]==="compute"))return;
      const button = nodeButton(mount?module.label+" · "+mount:shortLabel(item), !!draft.outputs[item.key], () => {
        draft.outputs[item.key] = !draft.outputs[item.key];
        if (item.key === "drill" && !draft.outputs.drill) draft.outputs.drillPower = false;
        notice = "";
        button.setAttribute("aria-pressed", draft.outputs[item.key] ? "true" : "false");
        button.dataset.live = draft.outputs[item.key] ? "1" : "0";
        if (item.key === "drill") col.replaceWith(columnOutputs());
        paintTally(mount?"Модули корпуса":item.key.startsWith("drill")?"Руда и пила":"Действия");
        refreshLinks();
      }, "out-" + item.key, true);
      button.dataset.command=item.key;
      if (item.key === "drillPower" && !draft.outputs.drill) {
        button.disabled = true;
        button.title = "Сначала подключи команду «Пила»";
      } else {
        const tip = {
          fire: "Курсовая пушка стреляет вдоль носа, пока не перегреется. Для прицеливания добавь «Поворот».",
          boost: "Устанавливает ускоритель на корпус. Дай тягу и включи рывок на 0,6 с. Скорость до ×3, перезарядка 5 с. В показе — V.",
          pickup: "С командой юнит подбирает предметы только по решению сети. Подключи сигналы касания.",
          heal: "Сеть решает, когда потратить материал из мешка на лечение.",
          drill: "В показе удерживай B (И) и коснись жилы любой стороной корпуса. После перегрева пила снова заработает при 35% нагрева.",
          drillPower: "Управляет скоростью вращения диска и добычи. В показе удерживай Shift+B для половины мощности.",
        }[item.key];
        if (tip) button.title = tip;
      }
      button.classList.add("pin");
      button.dataset.live = draft.outputs[item.key] ? "1" : "0";
      col.append(button);
    });
    return col;
  }

  function drawLinks(graph, svg) {
    svg.style.width = svg.style.height = "0px";
    const box = graph.getBoundingClientRect();
    const width = Math.max(graph.scrollWidth, box.width);
    const height = Math.max(graph.scrollHeight, box.height);
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.style.width = width + "px";
    svg.style.height = height + "px";
    svg.replaceChildren();
    const groups = [];
    graph.querySelectorAll(":scope > .col").forEach((col) => {
      const nodes = [...col.querySelectorAll(".pin")].filter((node) => node.dataset.live === "1" && node.offsetParent);
      if (nodes.length) groups.push(nodes);
    });
    groups.forEach((nodes, group) => {
      nodes.forEach((node, index) => {
        node.dataset.pin = group + ":" + index;
      });
    });
    for (let index = 0; index < groups.length - 1; index += 1) {
      groups[index].forEach((from) => {
        const destinations=index===0&&from.dataset.sensor
          ? [...new Set(allWires().filter(w=>wireOn(w)&&w.group===from.dataset.sensor).flatMap(w=>targetLayers(w.index)).map(i=>i===-1?groups.length-1:i+1))]
          : [index+1];
        for(const dest of destinations) groups[dest]?.forEach((to, ti) => {
          if(draft.cuts?.length) {
            const layer=to.dataset.command?-1:dest-1;
            const sourceIds=index===0?allWires().filter(w=>wireOn(w)&&w.group===from.dataset.sensor&&targetLayers(w.index).includes(layer)).map(w=>~w.index):[groups[index].indexOf(from)];
            if(sourceIds.every(id=>draft.cuts.some(([l,f,off])=>l===layer&&id===f&&off.includes(to.dataset.command??ti))))return;
          }
          const a = from.getBoundingClientRect();
          const b = to.getBoundingClientRect();
          const x1 = a.left + a.width - box.left + graph.scrollLeft;
          const y1 = a.top + a.height / 2 - box.top + graph.scrollTop;
          const x2 = b.left - box.left + graph.scrollLeft;
          const y2 = b.top + b.height / 2 - box.top + graph.scrollTop;
          const mid = (x1 + x2) / 2;
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", "M " + x1 + " " + y1 + " C " + mid + " " + y1 + ", " + mid + " " + y2 + ", " + x2 + " " + y2);
          path.setAttribute("fill", "none");
          path.setAttribute("stroke", "rgba(80, 190, 210, 0.35)");
          path.setAttribute("stroke-width", "1.2");
          if(dest>index+1){
            path.dataset.skip="1";
            path.setAttribute("stroke","#b993ff88");
            const top=7+(+from.dataset.pin.split(":")[1]%5)*4;
            const start=x1+Math.min(52,Math.max(14,(groups[1][0].getBoundingClientRect().left-a.right)*.35));
            const end=x2-Math.min(66,Math.max(18,(b.left-groups[dest-1][0].getBoundingClientRect().right)*.4));
            path.setAttribute("d",`M ${x1} ${y1} C ${start} ${y1} ${start} ${top} ${start+22} ${top} H ${end-22} C ${end} ${top} ${end} ${y2} ${x2} ${y2}`);
          }
          path.dataset.a = from.dataset.pin;
          path.dataset.b = to.dataset.pin;
          svg.append(path);
        });
      });
    }
  }

  function emphasize(svg, pin) {
    svg.querySelectorAll("path").forEach((path) => {
      const on = pin && (path.dataset.a === pin || path.dataset.b === pin);
      path.setAttribute("stroke", path.dataset.skip ? (on?"#e1caff":"#b993ff88") : on ? "rgba(190, 248, 255, 0.95)" : "rgba(80, 190, 210, 0.22)");
      path.setAttribute("stroke-width", on ? "1.8" : "1.2");
    });
  }

  function releaseDraft(lesson=false) {
    const inputs = catalog().inputs.filter((item) => draft.inputs[item.key]).map((item) => item.key);
    const outputs = catalog().outputs.filter((item) => draft.outputs[item.key]).map((item) => item.key);
    if (!inputs.length) {
      notice = "Включите хотя бы один вход.";
      paintError();
      return;
    }
    if (!outputs.length) {
      notice = "Включите хотя бы одну команду.";
      paintError();
      return;
    }
    const population = Math.max(1, Math.min(24, Math.round(Number(draft.population) || 1)));
    notice = "";
    paintError();
    const chosen = draft.reference==="courier"?{hasWeights:true,spec:snap.courier}:((snap && snap.references) || []).find((item) => item.id === draft.reference);
    const withWeights = !!(draft.wantWeights && chosen && chosen.hasWeights && referenceExtends(chosen));
    if (lesson!==true && draft.wantWeights && chosen?.hasWeights && !withWeights &&
        !confirm("Изменилась схема. Выпустить версию со случайными весами? Исходная сеть сохранится.")) return;
    const message={
      op: "release",overrides:draft.rules,
      versionId:draft.versionId,
      weights: withWeights ? draft.reference : undefined,
      spec: {
        ...routeFields(),kit:draft.kit, name: draft.name.trim() || "вид",
        color: hexToRgb(draft.color),
        population: population,
        inputs: inputs,
        wires: enabledWires(),
        hidden: draft.hidden.slice(),
        activations: draft.activations.slice(),
        outputs: outputs,
      },
    };
    if(window.speciesTree && (lesson==="save"||(!lesson&&(draft.editing!=null||draft.versionId)))){
      editor.inert = true;
      window.speciesTree.design(draft.editing,message,()=>{originalDraft=JSON.stringify(draft);close()},!lesson)
        .finally(()=>{ editor.inert = false });
      return
    }
    message.parentIndex=draft.editing
    if(lesson===true){
      send({op:"drill",fresh:message.spec,overrides:draft.rules,index:0,distance:100,loaded:false,auto:true,flash:true});
      close();catalogDismissed=true;dock.hidden=true;
    }else {
      if(window.colonyLimits) pendingRelease={size:snap.species.length,draft:JSON.stringify(draft)};
      send(message);
    }
  }

  function versionPicker() {
    const field = document.createElement("div");
    field.className = "design-source";
    const choices = document.createElement("div");
    choices.className = "design-choices";
    function select(id, title) {
      const label = document.createElement("label");
      const input = document.createElement("select");
      input.id = id;
      label.append(title, input);
      choices.append(label);
      return input;
    }
    const family = select("designFamily", "Вид");
    const version = select("designVersion", "Версия");
    const { families, nodes } = window.speciesTree?.catalog() ?? { families: [], nodes: [] };
    const groups = new Map();
    for (const n of nodes) {
      if (!groups.has(n.family)) groups.set(n.family, []);
      groups.get(n.family).push(n);
    }
    // Generation order differs from version order when a player forks an earlier version.
    for (const list of groups.values()) list.sort((a,b) => b.num - a.num);
    const latest = (list) => list.find(n => !n.arch) || list[0];
    const current = nodes.find(n => n.id === draft.versionId);
    family.add(new Option("＋ Новый вид", ""));
    if (draft.editing != null) {
      family.add(new Option(snap.species[draft.editing]?.name + " · на карте", "live"));
      family.value = "live";
    }
    const courier = !window.colonyLimits && snap.courier;
    if (courier) family.add(new Option("Курьер", "courier"));
    const available = families.filter(f => groups.has(f.id));
    const archived = (f) => !!latest(groups.get(f.id)).arch;
    const time = (f) => latest(groups.get(f.id)).created;
    available.sort((a,b) => Number(archived(a)) - Number(archived(b)) ||
      Number(!!b.fav) - Number(!!a.fav) || time(b) - time(a));
    const counts = new Map();
    for (const f of available) counts.set(f.name, (counts.get(f.name) || 0) + 1);
    const ordinals = new Map();
    for (const f of available) {
      ordinals.set(f.name, (ordinals.get(f.name) || 0) + 1);
      const key = counts.get(f.name) > 1 ? " · " + ordinals.get(f.name) + " из " + counts.get(f.name) : "";
      family.add(new Option((f.fav ? "★ " : "") + f.name + key + (archived(f) ? " · архив" : ""), f.id));
    }
    if (current) {
      family.value = current.family;
      for (const n of groups.get(current.family)) {
        const status = n.arch ? "архив" : n.pub === 0 ? "заводская" : n.active ? "опубликована" : "";
        version.add(new Option(["v" + n.num, n.spec.name, status].filter(Boolean).join(" · "), n.id));
      }
      version.value = current.id;
      version.title = version.selectedOptions[0].text;
    } else {
      if (draft.reference === "courier" && courier) family.value = "courier";
      version.add(new Option(family.value === "courier" ? "Заводская" : "Черновик", ""));
      version.disabled = true;
    }
    const previous = family.value;
    function switchTo(n, focus) {
      if (hasEdits() && !confirm("В черновике есть изменения. Переключиться без сохранения правок?")) {
        family.value = previous;
        version.value = current?.id ?? "";
        return;
      }
      if (n) applyVersion({versionId:n.id, spec:n.spec});
      else if (family.value === "courier") applyVersion({id:"courier",hasWeights:true,spec:courier});
      else resetDraft();
      notice = "";
      picked = null;
      rememberPath("/create");
      renderEdit();
      originalDraft = JSON.stringify(draft);
      document.getElementById(focus)?.focus({preventScroll:true});
    }
    family.onchange = () => {
      const list = groups.get(family.value);
      switchTo(list && latest(list), family.id);
    };
    version.onchange = () => switchTo(nodes.find(n => n.id === version.value), version.id);
    field.append(choices);
    if (current) {
      const note = document.createElement("small");
      note.setAttribute("role", "status");
      field.updateWeights = () => {
        const fits = referenceExtends(current);
        note.classList.toggle("reset", !fits);
        note.textContent = fits
          ? "Правки в копии · веса сохранятся"
          : "Схема изменилась · у копии будут новые веса";
      };
      field.updateWeights();
      field.append(note);
    }
    const limits = window.colonyLimits;
    if (limits) {
      const info = document.createElement("small");
      info.className = "design-limits";
      info.textContent = "Лимиты колонии · слои " + limits.layers + " × " + limits.width +
        " · входы " + limits.wires.length + " · команды " + limits.outputs.length;
      field.append(info);
    }
    if (draft.reference === "courier" && courier) {
      const opt = document.createElement("label");
      opt.className = "weight-opt";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.onchange = () => { draft.wantWeights = box.checked; paintTally(); };
      const text = document.createElement("span");
      field.updateWeights = () => {
        const item = {spec:courier};
        const fits = referenceExtends(item);
        box.checked = !!(draft.wantWeights && fits);
        box.disabled = !fits;
        text.textContent = !fits ? "Новая сеть со случайными весами"
          : referenceFits(item) ? "Подставить сохранённые веса"
          : "Перенести веса. Новые входы и команды начнут с нуля.";
      };
      field.updateWeights();
      opt.append(box, text);
      field.append(opt);
    }
    if (current?.pub === 0 || (draft.reference === "courier" && courier)) {
      const lesson = document.createElement("button");
      lesson.id = "newCourierLesson";
      lesson.textContent = "Урок с нуля";
      lesson.title = "Открыть новый учебный мир с этой схемой и случайными весами";
      lesson.onclick = () => releaseDraft(true);
      field.append(lesson);
    }
    return field;
  }

  function saveDraft() {
    if(window.speciesTree)return releaseDraft("save");
    if (draft.editing == null) {
      notice = "Новый костюм выходит на арену кнопкой «Выпустить на арену».";
      paintError();
      return;
    }
    saveTitle();
  }

  function saveTitle() {
    if (draft.editing == null) return;
    const name = draft.name.trim();
    if (!name) {
      notice = "Впишите имя.";
      paintError();
      return;
    }
    notice = "";
    paintError();
    const previous=snap.species[draft.editing].body;
    if(window.colonyLimits&&!referenceFits({spec:previous})){
      notice="Схема изменилась. Выпустите новый вид в лаборатории, чтобы начать обучение.";paintError();return;
    }
    if(catalog().outputs.some(({key})=>{
      if(!key.startsWith("mount"))return false;
      const i=Number(key.slice(5))-1;
      return !!draft.outputs[key]!==previous.outputs.includes(key)||
        (draft.outputs[key]&&previous.kit?.mounts?.[i]!==draft.kit?.mounts?.[i]);
    })){
      notice="Изменены выходы сети. Выпустите новый вид для обучения.";paintError();return;
    }
    if(draft.kit)send({op:"equipment",index:draft.editing,kit:draft.kit});
    const old = snap.species[draft.editing]?.overrides || {};
    for(const key of new Set([...Object.keys(old),...Object.keys(draft.rules||{})])){
      if(old[key]!==draft.rules[key])send({op:"rules",index:draft.editing,key,value:draft.rules[key]??null});
    }
    send({
      op: "retitle",
      index: draft.editing,
      name: name,
      color: hexToRgb(draft.color),
    });
    if(window.colonyLimits)originalDraft=JSON.stringify(draft);
  }

  function sheetShape(sheet) {
    if (!sheet) return "";
    return ["factors", "rewards", "penalties"].map((group) => (
      (sheet[group] || []).map((row) => [
        row.key, row.label, row.min, row.max, row.step,
        row.extraMin, row.extraMax, row.extraStep,
      ].join(":")).join("|")
    )).join(";");
  }

  function knobPlaces(step) {
    const text = String(step);
    const dot = text.indexOf(".");
    return dot < 0 ? 0 : Math.min(6, text.length - dot - 1);
  }

  function snapStep(value, min, step) {
    const places = knobPlaces(step);
    const steps = Math.round((Number(value) - Number(min)) / Number(step));
    const raw = Number(min) + steps * Number(step);
    return places ? Number(raw.toFixed(places)) : Math.round(raw);
  }

  function showKnob(key, value, step) {
    if (key === "cluster") return Math.round(Number(value) * 100) + "%";
    const places = knobPlaces(step);
    const text = places ? Number(value).toFixed(places) : String(Math.round(Number(value)));
    if (key === "bulletEvery" && Number(value) <= 0) return "нет";
    if (key === "hunger" || key === "newEvery" || key === "growEvery" || key === "bulletEvery") return text + " с";
    return text;
  }

  function signedKnob(group, key, value, step) {
    const text = showKnob(key, value, step);
    if (group === "rewards") return "+" + text;
    if (group === "penalties") return "−" + text;
    return text;
  }

  function resetWorldDefaults() {
    if(window.behavior){sheetSig="";send({op:"resetWorld"});return;}
    const envId = (snap && snap.env && snap.env.id) || "material";
    const ore = envId === "arena";
    const floor = envId === "material" ? 6 : 0;
    const rows = [
      ["factors", "hunger", true, 5, 1],
      ["factors", "autoOre", ore, 1],
      ["factors", "newEvery", true, 30],
      ["factors", "growEvery", true, 12],
      ["factors", "cluster", true, 0.8],
      ["factors", "oreCap", true, 16],
      ["factors", "matFloor", true, floor],
      ["factors", "matPull", false, 32],
      ["factors", "sense", true, 1],
      ["factors", "deathDrop", false, 3],
      ["factors", "bulletEvery", true, 2],
      ["factors", "bulletSpeed", true, 200],
      ["rewards", "fuel", true, 0.25],
      ["rewards", "material", true, 1],
      ["rewards", "approachMaterial", false, 0.000825],
      ["rewards", "aim", true, 0.15],
      ["rewards", "approachOre", true, 0.00055],
      ["rewards", "approachPopup", true, 0.02],
      ["rewards", "ore", true, 0.5],
      ["rewards", "enemy", true, 1],
      ["rewards", "split", true, 2],
      ["penalties", "friendly", true, 1 / 12],
      ["penalties", "hurt", true, 0.04],
      ["penalties", "death", false, 2],
      ["penalties", "miss", true, 0.05],
      ["penalties", "cruise", true, 0.04],
      ["rewards", "domeCenter", true, 0.15],
      ["penalties", "aimAway", true, 0.15],
      ["penalties", "domeOff", true, 0.15],
    ];
    rows.forEach((row) => {
      send({
        op: "knob",
        group: row[0],
        key: row[1],
        on: row[2],
        value: row[3],
        extra: row[4],
      });
    });
  }

  function renderWorld() {
    const sheet = snap && snap.sheet;
    if (!sheet) {
      const body = document.createElement("p");
      body.textContent = "Лист ручек появится вместе со средой.";
      shell("Мир", body);
      sheetSig = "";
      return;
    }
    const body = document.createElement("div");
    const reset = document.createElement("button");
    reset.type = "button";
    reset.className = "ghost reset-defaults";
    reset.textContent = "Сбросить по умолчанию";
    reset.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      resetWorldDefaults();
    });
    body.append(reset);
    if (window.localArena) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "ghost reset-defaults";
      clear.textContent = "Полностью очистить мир";
      clear.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (confirm("Удалить из текущего мира все виды, обучение, объекты, стены и базу? Автоматическое появление объектов будет отключено.")) {
          sheetSig = "";
          send({ op: "clearWorld" });
        }
      });
      body.append(clear);
    }
    const primeKeys = [
      ["factors", "matFloor"],
      ["factors", "autoOre"],
      ["factors", "matPull"],
      ["factors", "deathDrop"],
      ["rewards", "approachMaterial"],
      ["rewards", "aim"],
      ["rewards", "domeCenter"],
      ["penalties", "aimAway"],
      ["penalties", "domeOff"],
      ["penalties", "cruise"],
    ];
    if(window.behavior)primeKeys.splice(4);
    const byKey = {};
    ["factors", "rewards", "penalties"].forEach((group) => {
      (sheet[group] || []).forEach((row) => {
        byKey[group + ":" + row.key] = row;
      });
    });
    const frame = document.createElement("section");
    frame.className = "prime-frame";
    const primeTitle = document.createElement("h3");
    primeTitle.className = "sheet-section";
    primeTitle.textContent = "Ресурсы";
    frame.append(primeTitle);
    primeKeys.forEach((pair) => {
      const row = byKey[pair[0] + ":" + pair[1]];
      if (row) frame.append(knobRow(row));
    });
    body.append(emptyMaker());
    if(window.behavior){
      const rules=document.createElement("div");
      rules.id="world-rules";
      window.behavior.render(rules,snap);
      body.append(rules);
    }
    body.append(frame);
    const lead = document.createElement("p");
    lead.textContent = "Тумблер выключает правило. Ползунок помнит число и возвращает его, когда правило снова включают.";
    body.append(lead);
    const primeSet = {};
    primeKeys.forEach((pair) => {
      primeSet[pair[0] + ":" + pair[1]] = true;
    });
    [
      ["Поле", sheet.factors],
      ["Награды", sheet.rewards],
      ["Штрафы", sheet.penalties],
    ].forEach((section) => {
      const rows = (section[1] || []).filter(row=>!window.behavior||(row.group==="factors"&&row.key!=="sense")||row.key==="approachPopup").filter((row) => !primeSet[row.group + ":" + row.key]);
      if (!rows.length) return;
      const title = document.createElement("h3");
      title.className = "sheet-section";
      title.textContent = window.behavior&&section[0]==="Награды"?"Подписи на арене":section[0];
      body.append(title);
      rows.forEach((row) => body.append(knobRow(row)));
    });
    shell("Мир", body);
    sheetSig = sheetShape(sheet);
  }

  function patchKnobs(sheet) {
    if (!sheet || !dock) return;
    knobQuiet = true;
    ["factors", "rewards", "penalties"].forEach((group) => {
      (sheet[group] || []).forEach((row) => {
        const wrap = dock.querySelector('.knob[data-key="' + group + ":" + row.key + '"]');
        if (!wrap) return;
        const toggle = wrap.querySelector(".switch input");
        if (toggle && document.activeElement !== toggle && toggle.checked !== !!row.on) toggle.checked = !!row.on;
        wrap.classList.toggle("off", !row.on);
        const ranges = wrap.querySelectorAll("input[type=range]");
        const vals = wrap.querySelectorAll(".knob-val");
        if (ranges[0] && document.activeElement !== ranges[0]) {
          const shown = String(row.value);
          if (ranges[0].value !== shown) ranges[0].value = shown;
          if (vals[0]) vals[0].textContent = signedKnob(row.group, row.key, row.value, row.step);
        }
        if (ranges[1] && row.extra != null && document.activeElement !== ranges[1]) {
          const shown = String(row.extra);
          if (ranges[1].value !== shown) ranges[1].value = shown;
          if (vals[1]) vals[1].textContent = showKnob(row.key + ":extra", row.extra, row.extraStep);
        }
      });
    });
    knobQuiet = false;
  }

  function emptyMaker() {
    const maker = document.createElement("form");
    maker.className = "env-make";
    const field = document.createElement("label");
    field.className = "field";
    const caption = document.createElement("span");
    caption.textContent = "Имя мира";
    const scale=document.createElement("label");
    scale.className="field";
    const size=document.createElement("select");
    size.setAttribute("aria-label","Размер мира");
    for(const n of snap.worldSizes || [1600])size.add(new Option(n+" × "+n,n));
    size.value=String(emptySide);
    size.onchange=()=>{emptySide=Number(size.value)};
    scale.append("Размер мира",size);
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 24;
    input.value = emptyName;
    input.setAttribute("aria-label", "Имя среды");
    input.addEventListener("input", () => {
      emptyName = input.value;
    });
    const button = document.createElement("button");
    button.type = "submit";
    button.className = "primary";
    button.textContent = "+ пустая";
    maker.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = input.value.trim() || "пустая";
      emptyName = name;
      input.value = name;
      send({ op: "env", add: "empty", name: name, side:Number(size.value) });
    });
    field.append(caption, input);
    if(window.colonyLimits&&!window.colonyLimits.ids.includes("geometry")){size.value="1600";size.disabled=true}maker.append(field, scale, button);
    return maker;
  }

  function knobRow(row) {
    const wrap = document.createElement("div");
    const switchOnly = row.key === "autoOre";
    const kind = row.key==="approachPopup"?"":row.group === "rewards" ? " reward" : row.group === "penalties" ? " penalty" : "";
    wrap.className = "knob" + kind + (row.on ? "" : " off") + (switchOnly ? " switch-only" : "");
    wrap.dataset.key = row.group + ":" + row.key;
    const toggleWrap = document.createElement("label");
    toggleWrap.className = "switch";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = !!row.on;
    toggle.setAttribute("aria-label", row.label);
    toggleWrap.append(toggle, document.createElement("i"));
    const text = document.createElement("span");
    text.className = "knob-name";
    text.textContent = row.label;
    if (row.key!=="approachPopup"&&(row.group === "rewards" || row.group === "penalties")) {
      const mark = document.createElement("i");
      mark.className = "knob-kind";
      mark.textContent = row.group === "rewards" ? "награда" : "штраф";
      text.append(mark);
    }
    const value = document.createElement("span");
    value.className = "knob-val";
    value.textContent = signedKnob(row.group, row.key, row.value, row.step);
    wrap.append(toggleWrap, text);
    if (!switchOnly) wrap.append(value);
    let range = null;
    let extra = null;
    const push = () => {
      if (knobQuiet) return;
      wrap.classList.toggle("off", !toggle.checked);
      if (range) value.textContent = signedKnob(row.group, row.key, range.value, row.step);
      const extraVal = wrap.querySelectorAll(".knob-val")[1];
      if (extra && extraVal) extraVal.textContent = showKnob(row.key + ":extra", extra.value, row.extraStep);
      send({
        op: "knob",
        group: row.group,
        key: row.key,
        on: toggle.checked,
        value: range ? snapStep(range.value, row.min, row.step) : Number(row.value),
        extra: extra ? snapStep(extra.value, row.extraMin, row.extraStep) : undefined,
      });
    };
    toggle.addEventListener("change", push);
    if (!switchOnly) {
      range = document.createElement("input");
      range.type = "range";
      range.className = "knob-range";
      range.min = String(row.min);
      range.max = String(row.max);
      range.step = String(row.step);
      range.value = String(row.value);
      range.setAttribute("aria-label", row.label);
      range.addEventListener("input", push);
      wrap.append(range);
    }
    if (row.key === "matFloor") {
      const note = document.createElement("span");
      note.className = "knob-note";
      note.textContent = "Сколько кусков само появляется в поле. Ноль — новые не появляются. Уже лежащие остаются, пока их не подберут.";
      wrap.append(note);
    }
    if (row.extra != null) {
      const extraName = document.createElement("span");
      extraName.className = "knob-name sub";
      extraName.textContent = row.extraLabel || "ещё";
      const extraRead = document.createElement("span");
      extraRead.className = "knob-val";
      extraRead.textContent = showKnob(row.key + ":extra", row.extra, row.extraStep);
      extra = document.createElement("input");
      extra.type = "range";
      extra.className = "knob-range";
      extra.min = String(row.extraMin);
      extra.max = String(row.extraMax);
      extra.step = String(row.extraStep);
      extra.value = String(row.extra);
      extra.setAttribute("aria-label", row.extraLabel || "ещё");
      extra.addEventListener("input", push);
      wrap.append(document.createElement("span"), extraName, extraRead, extra);
    }
    if(window.colonyLimits&&!window.colonyLimits.ids.includes("density")&&["matFloor","oreCap","growEvery","newEvery","cluster","autoOre"].includes(row.key)){
      wrap.title="Нужно исследование «Ресурсы»";for(const input of wrap.querySelectorAll("input"))input.disabled=true;
    }
    return wrap;
  }

  function followRoute() {
    const path = currentPath();
    if (path === "/" || path === "/index.html") return false;
    if (path === "/create") {
      openFresh();
      return true;
    }
    if (path === "/edit") {
      const row = ((snap && snap.species) || []).find((item) => !item.gone);
      if (row) loadSpecies(row);
      else openFresh();
      return true;
    }
    const edit = /^\/edit\/(\d+)$/.exec(path);
    if (edit) {
      const index = Number(edit[1]);
      const row = ((snap && snap.species) || []).find((item) => item.index === index && !item.gone);
      if (row) loadSpecies(row);
      else open("catalog");
      return true;
    }
    if (path === "/monitor") {
      openFollowed();
      return true;
    }
    const tank = /^\/monitor\/tank\/(\d+)$/.exec(path);
    if (tank) {
      openNet("tank", Number(tank[1]));
      return true;
    }
    const species = /^\/monitor\/species\/(\d+)$/.exec(path);
    if (species) {
      openNet("species", Number(species[1]));
      return true;
    }
    return false;
  }

  function sync(next) {
    snap = next;
    if(pendingRelease && next.species.length>pendingRelease.size){
      if(JSON.stringify(draft)===pendingRelease.draft) originalDraft=pendingRelease.draft;
      pendingRelease=null;
    }
    if (!routeHeld) {
      routeHeld = true;
      if (followRoute()) return;
    }
    if (next && next.notice && view === "edit") {
      notice = next.notice;
      paintError();
    }
    if (view === "edit" && draft.editing != null) {
      const edited = ((next && next.species) || []).find((row) => row.index === draft.editing);
      if (edited && edited.gone) open("catalog");
    }
    if (view === "monitor") {
      const watched = watch && ((next && next.species) || []).find((row) => row.index === watch.species);
      if (watched && watched.gone) {
        close();
        return;
      }
      if (watch && watch.kind === "tank" && watch.species == null) {
        const tank = ((next && next.tanks) || []).find((item) => item.id === watch.id);
        if (tank) watch.species = tank.species;
      }
      const seen = next && next.inspect;
      const watching = watch && watch.id != null;
      const speciesName = (((next && next.species) || []).find((item) => item?.index === watch.species) || {}).name;
      const matched = seen && watching && (
        (watch.kind === "tank" && seen.title === "Личная сеть" && String(seen.who) === String(watch.id))
        || (watch.kind === "species" && seen.title === "Сеть вида" && seen.who === speciesName)
      );
      if (watching && !matched && Date.now() - lastInspectAsk > 700) {
        lastInspectAsk = Date.now();
        send({ op: "inspect", kind: watch.kind, id: watch.id });
      }
      if (window.monitor) window.monitor.sync(next, watch);
      return;
    }
    if (view === "world") {
      const shape = sheetShape(next && next.sheet);
      if (shape !== sheetSig) renderWorld();
      else patchKnobs(next.sheet);
      window.behavior?.update(document.getElementById("world-rules"),next);
      return;
    }
    if (view === "edit") return;
    const rows = ((next && next.species) || []).filter((row) => !row.gone);
    const sig = catalogSignature(next);
    if ((view === "" || view === "catalog") && catalogDismissed && dock.hidden) {
      catalogSig = sig;
      return;
    }
    if (view !== "catalog" || sig !== catalogSig || dock.hidden) {
      catalogSig = sig;
      renderCatalog();
    } else {
      rows.forEach((row) => {
        const card = dock.querySelector('[data-species="' + row.index + '"]');
        if (!card) return;
        const alive = card.querySelector(".alive");
        if (alive) alive.textContent = "Сейчас живы · "+ row.alive;
        [
          ["quota", row.quota != null ? row.quota : row.alive],
          ["cap", row.cap != null ? row.cap : row.quota],
        ].forEach((pair) => {
          const field = card.querySelector('.card-pop[data-kind="' + pair[0] + '"]');
          if (!field) return;
          const range = field.querySelector("input");
          const popOut = field.querySelector("output");
          if (!range || document.activeElement === range) return;
          const nextValue = String(Math.max(0, Math.min(24, Math.round(Number(pair[1]) || 0))));
          if (range.value !== nextValue) {
            range.value = nextValue;
            if (popOut) popOut.textContent = nextValue;
          }
        });
      });
    }
  }

  if (arena) {
    arena.addEventListener("dragover", (event) => {
      const types = event.dataTransfer ? event.dataTransfer.types : [];
      if ([...types].indexOf("text/plain") === -1) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      if (hint) {
        hint.hidden = false;
        hint.style.left = event.clientX + "px";
        hint.style.top = event.clientY + "px";
      }
    });
    arena.addEventListener("dragleave", (event) => {
      if (event.relatedTarget && arena.contains(event.relatedTarget)) return;
      hideHint();
    });
    arena.addEventListener("drop", (event) => {
      const raw = event.dataTransfer ? event.dataTransfer.getData("text/plain") : "";
      hideHint();
      if (raw.indexOf("species:") !== 0) return;
      event.preventDefault();
      const species = Number(raw.slice("species:".length));
      if (!Number.isFinite(species) || !window.placeSpecies) return;
      const rect = arena.getBoundingClientRect();
      window.placeSpecies(species, event.clientX - rect.left, event.clientY - rect.top);
    });
  }

  window.addEventListener("dragend", hideHint);
  window.addEventListener("resize", () => {
    if (view === "edit") {
      const graph = editor && editor.querySelector(".schema");
      const svg = graph && graph.querySelector("svg");
      if (graph && svg) drawLinks(graph, svg);
    }
    if (view === "monitor" && window.monitor && snap) window.monitor.sync(snap, watch);
  });
  window.addEventListener("popstate", () => {
    if(location.hash==='#research'||document.querySelector('#labTech[open]'))return;
    if(changed()&&!discard()){rememberPath(draft.editing==null?"/create":"/edit/"+draft.editing);return}
    originalDraft="";
    if (!followRoute()) open("catalog");
  });
  window.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog.wire-routes[open],dialog.network-sheet[open]")) return;
    if (event.key !== "Escape") return;
    if (view === "edit" && event.target && (event.target.tagName === "INPUT" || event.target.tagName === "SELECT")) return;
    if (view === "edit" || view === "monitor" || view === "world") close();
  });

  window.emptyEnvName = () => String(emptyName || "").trim() || "пустая";
  window.addEventListener("tech-access",()=>{if(view==="edit"&&!editor.hidden)renderEdit();if(view==="catalog")renderCatalog();if(view==="world")renderWorld()});
  window.studio = {
    editLesson,
    editorDraft:()=>hasEdits()?structuredClone(draft):null,
    refreshVersions:()=>{if(view==="edit")editor.querySelector(".design-source")?.replaceWith(versionPicker())},
    resumeDraft:data=>{
      openFresh();
      const source=window.speciesTree?.catalog().nodes.find(n=>n.id===data.versionId);
      if(source){
        applyVersion({versionId:source.id,spec:source.spec});
        renderEdit();
        originalDraft=JSON.stringify(draft);
      }
      Object.assign(draft,{routes:[],cuts:[]},data);
      renderEdit();
    },
    fresh:openFresh, dirty:changed, open: open, openNet: openNet, sync: sync };
})();
