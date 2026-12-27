import {layout, inputColumn} from '../brain/routes'
import {reviewSummary} from '../assistant/examRecording'
import { passedLesson } from '../assistant/courseReview'
import { eligible, sharingProgress, sharingInterval } from '../training/sharing'
import { timings } from '../training/demo'
import { totals } from '../engine/rules'
import { sizes } from '../engine/geometry'
import { lessonProgress } from '../engine/objectives'
import { center } from '../engine/ore'
import { cargoTelemetry } from '../engine/cargo'
import { recentOreBreaks } from '../engine/oreBreak'
import defaults from './defaults.json'
import { boosting } from '../engine/boost'
import { catalogBase, connected, forward, sigmoid, outputs, slots, isContinuous } from '../brain/net'
import courier from './courier.json'
import { stats, type Kit } from '../engine/design'
import { signalInfo } from '../brain/signals'
import { lidarPose, observe } from '../engine/senses'
import { rates, type Tank } from '../engine/state'
import type { Session } from './session'
import { supply } from '../engine/physics'
import { lessonSignature, capacity } from '../engine/design'
import { nearby, watchLab, type DecisionTrace } from '../analysis/telemetry'
const catalog = { ...catalogBase, outputs }
const undiscoveredCatalog = {
  ...catalog,
  wires: catalog.wires.map((w) => ({ ...w, label: signalInfo(w.index, undefined, false).label })),
}
const hex = (rgb: number[]) => '#' + rgb.map((x) => x.toString(16).padStart(2, '0')).join('')
const name = (t: Tank) => ('RBG'[t.species] ?? String(t.species + 1) + '·') + t.id
function activity(t: Tank) {
  if (t.cd[2] > 7.6) return 'делится'
  return (
    [
      t.cd[0] > 0.825 ? 'стреляет' : '',
      Math.abs(t.action[2]) > 0.35 ? 'крутит ствол' : '',
      Math.hypot(t.vx, t.vy) > 18 ? 'едет' : '',
    ]
      .filter(Boolean)
      .slice(0, 2)
      .join(' · ') || 'стоит'
  )
}
function readings(indices: number[], obs: Float32Array, kit: Kit | undefined, discovered: boolean) {
  const filters = kit?.filters
  return indices.map((index) => ({
    index,
    group: catalog.wires[index].group,
    name: signalInfo(index, kit?.source, discovered).label,
    value: obs[index],
    ...(filters && index >= 60 && index < 87 ? { filter: filters[Math.floor((index - 60) / 9)] } : {}),
  }))
}

function displayObservation(
  w: Session['runs'][number],
  tank: Session['runs'][number]['tanks'][number],
  scale: number,
) {
  return tank.decisionInput ?? observe(w, tank, scale, false)
}
function telemetry(s: Session, id: number | null, scale: number, discovered: boolean) {
  const w = s.runs[s.active]
  const target = w.teacher ?? (w.mode === 'manual' ? w.tanks[0]?.id : id)
  if (target == null) return null
  const tank = w.tanks.find((t) => t.id === target)
  if (!tank) return null
  return sensorFrame(tank, displayObservation(w, tank, scale), undefined, discovered)
}
export function sensorFrame(
  tank: Tank,
  observation: Float32Array,
  pass?: ReturnType<typeof forward>,
  discovered = false,
) {
  const b = tank.l.b
  const f = pass ?? forward(b, observation, b.lastMemory)
  return {
    id: tank.id,
    cargo: cargoTelemetry(tank),
    memory:
      tank.l.b.s.activations[0] === 'gru'
        ? {
            values: Array.from(tank.l.b.memory ?? new Float32Array(tank.l.b.s.hidden[0])),
            keep: Array.from(tank.l.b.gates ?? []),
            history: tank.l.b.history ?? [],
          }
        : null,
    power: stats(tank.l.b.s).peak
      ? {
          draw: supply(tank).total,
          charge: tank.l.b.s.kit?.battery ? (tank.charge ?? capacity) / capacity : null,
          cooling: !!(tank.l.b.s.kit?.battery && tank.cooling),
        }
      : null,
    lidar: tank.l.b.s.kit?.lidar ?? 256,
    arc: tank.l.b.s.kit?.arc ?? 67,
    hz: stats(tank.l.b.s).hz,
    lidarPose: lidarPose.get(observation),
    inputs: readings(tank.l.b.s.wires, observation, tank.l.b.s.kit, discovered),
    actions: tank.l.b.s.outputs.map((key) => ({
      key,
      label: catalog.outputs[slots.indexOf(key)].label,
      value: tank.action[slots.indexOf(key)],
      predicted: isContinuous(slots.indexOf(key))
        ? Math.tanh(f.mean[b.cont.indexOf(slots.indexOf(key))])
        : Number(f.logits[b.bin.indexOf(slots.indexOf(key))] >= 0),
    })),
  }
}

function trace(s: Session, scale: number, discovered: boolean) {
  const w = s.runs[s.active]
  if (!s.watch) {
    watchLab(s, w)
    return null
  }
  const { kind, id } = s.watch,
    local = kind === 'tank'
  const t = w.tanks.find((x) => (local ? x.id === id : x.species === id)),
    capture = watchLab(s, w, local ? t : undefined),
    current = capture?.trace.current
  const b = local ? capture?.net ?? t?.l.b : w.groups[id]?.b,
    title = local ? 'Личная сеть' : 'Сеть вида'
  if (!b)
    return {
      title,
      who: String(id),
      inputs: undefined,
      live: false,
      empty: 'Этой сети уже нет в мире.',
    }
  // Training can update the live policy between the decision and the draw.
  // Keep the frame internally consistent even if that happened.
  const obs = t && !current ? displayObservation(w, t, scale) : new Float32Array(catalog.wires.length)
  if (current) b.s.wires.forEach((wire, i) => obs[wire] = current.inputs[i])
  const prior = current?.prior ? Float32Array.from(current.prior) : local ? b.lastMemory : undefined
  const f = forward(b, obs, prior)
  const history: DecisionTrace = capture?.trace ?? {
    mode: 'species', side: w.side, history: [], worldId: w.worldId,
  }
  return {
    ...networkDetails(b, obs, f, discovered),
    decisionCopy: t && {
      net: b,
      prior: f.layers[0]?.cell?.prev,
      decision: current?.decision,
      tick: current?.tick ?? w.ticks,
      training: history.mode === 'train',
      source: local ? 'lab' as const : 'species' as const,
      unit: t.id,
      lineage: w.groups[t.species]?.lineage,
      uid: undefined as string | undefined,
      tech: undefined as string[] | undefined,
      telemetry: nearby(history, w.bases?.[t.species] ?? w.home, w.loot),
    },
    title,
    gates: local && t?.l.b.gates ? Array.from(t.l.b.gates) : null,
    history: local ? t?.l.b.history : null,
    memory: local && t?.l.b.memory ? Array.from(t.l.b.memory) : null,
    who: local ? String(id) : b.s.name,
    live: !!t,
    empty: t ? '' : 'Нет живого агента',
  }
}

// Shared by the laboratory and the live expedition viewer.
export function networkDetails(
  b: Parameters<typeof forward>[0],
  obs: Float32Array,
  f: ReturnType<typeof forward>,
  discovered = true,
) {
  const inputs = readings(b.s.wires, obs, b.s.kit, discovered)
  function row(k: string, i: number, x: Float32Array) {
    return Array.from(b!.p[k + '.weight'].subarray(i * x.length, (i + 1) * x.length))
  }
  const plan = connected(b.s)
  function top(weights: number[], x: Float32Array, layer: number, matrix: string, index: number) {
    const cols = plan?.[matrix]?.[index]
    return weights
      .map((weight, j) => ({
        name: inputs[inputColumn(b.s,layer,j) ?? -1]?.name ?? ('слой ' + layer + ' · ' + (j + 1)),
        weight,
        value: x[j],
        product: weight * x[j],
      }))
      .filter((_, j) => !cols || cols.includes(j))
      .sort((a, b) => Math.abs(b.product) - Math.abs(a.product))
      .slice(0, 3)
  }
  const layers = f.layers.map(({ k, x, y, z, a }, i) => {
    const weights = Array.from(y, (_, j) => row(k, j, x))
    return {
      activation: a,
      label: catalog.activations.find((v) => v.key === a)?.label,
      weights,
      units: Array.from(y, (out, j) => ({
        out,
        sum: z[j],
        bias: b.p[k + '.bias'][j] - (b.s.thresholds?.[i] ?? 0),
        top: top(weights[j], x, i, k, j),
      })),
    }
  })
  const commands = b.s.outputs.map((key) => {
    const slot = slots.indexOf(key),
      bin = !isContinuous(slot),
      i = (bin ? b.bin : b.cont).indexOf(slot),
      k = bin ? 'policy_binary' : 'policy_mean',
      weights = row(k, i, f.h)
    const raw = bin ? f.logits[i] : f.mean[i]
    return {
      key,
      name: catalog.outputs[slot].label,
      kind: bin ? 'binary' : 'continuous',
      value: bin ? sigmoid(raw) : Math.tanh(raw),
      raw,
      weights,
      bias: b.p[k + '.bias'][i],
      top: top(weights, f.h, layers.length, k, i),
    }
  })
  return {
    lidar: b.s.kit?.lidar ?? 256,
    arc: b.s.kit?.arc ?? 67,
    inputs,
    // Keep the gauge readings raw. Links use the same scaled signals as top().
    effectiveInputs: b.s.gains || b.s.routes?.length ? Array.from(f.effective) : undefined,
    taps: b.s.routes?.length || b.s.cuts?.length ? layout(b.s).taps : undefined,
    cuts: b.s.cuts?.length ? b.s.cuts : undefined,
    layers,
    commands,
    value: f.value,
  }
}
export const comparisons = new WeakMap<object, string>()
export function snapshot(s: Session, focused: number | null = null, discovered = true) {
  const worldName = (run: Session['runs'][number]) =>
    !discovered && run.living?.chase ? 'Практика · Погоня за образцами' : run.name
  const w = s.runs[s.active],
    p = rates(w),
    colors = w.groups.map((g) => hex(g.b.s.color))
  const tanks = w.tanks.map((t) => ({
    id: t.id,
    species: t.species,
    activePods: stats(t.l.b.s).peak ? supply(t).mask : undefined,
    charging: t.l.b.s.kit?.battery && t.cooling,
    radius: t.l.b.s.kit?.radius ?? 16,
    x: t.x,
    y: t.y,
    vx: t.vx,
    vy: t.vy,
    hp: t.hp,
    fuel: t.fuel,
    material: t.material,
    spores: t.spores,
    armor: t.l.b.s.kit?.armor,
    drilling: !!t.sawPower && !t.drillLocked,
    sawPower: t.sawPower,
    sawAngle: t.sawAngle,
    drillHeat: t.drillHeat,
    boostTicks: t.boostTicks,
    boostAngle: boosting(t.boostTicks) ? Math.atan2(t.vy, t.vx) : undefined,
    gunHeat: t.gunHeat,
    drillLocked: t.drillLocked,
    gunLocked: t.gunLocked,
    healing: !!t.healed,
    healed: t.healed,
    angle: t.angle,
    name: name(t),
    activity: activity(t),
  }))
  const species = w.groups.map((g, index) => {
    const body = g.b.s,
      a = w.tanks.filter((t) => t.species === index)
    const sum = (k: 'score' | 'shots' | 'friendly' | 'enemy' | 'oreHits' | 'splits') =>
      a.reduce((acc, t) => acc + t[k], 0)
    const rows = a.map((t) => ({
      tankId: t.id,
      id: name(t),
      birth: t.origin === 'split' ? 'Деление' : 'Подсев',
      age: t.age.toFixed(1),
      hp: t.hp.toFixed(0),
      fuel: t.fuel.toFixed(0),
      material: t.material.toFixed(1),
      hpFrac: t.hp / 100,
      fuelFrac: t.fuel / 100,
      matFrac: (t.material + (t.spores ?? 0)) / 12,
      ret: t.score.toFixed(2),
      shots: String(t.shots),
      ore: String(t.oreHits),
      hits: t.friendly + ' · ' + t.enemy,
      splits: String(t.splits),
      ppo: String(t.l.updates),
      activity: activity(t),
    }))
    const merges = g.merges + '/' + g.rejected
    const seconds = g.retiredAge + a.reduce((n, t) => n + t.age, 0)
    const per100 = (value: number) => (seconds > 0 ? ((100 * value) / seconds).toFixed(1) : '—')
    const lines = [
      a.length + '/' + g.cap + ' · рожд ' + g.born + ' · см ' + g.deaths + ' · сл ' + merges,
      'выстр ' +
        g.shots +
        ' · руда ' +
        g.oreHits +
        ' · св ' +
        g.friendly +
        ' · чуж ' +
        g.enemy +
        ' · леч ' +
        g.heals,
      'мат/100с выб ' +
        per100(g.oreHits) +
        '·' +
        per100(0) +
        ' под ' +
        per100(g.own) +
        '·' +
        per100(g.collected - g.own) +
        ' · дел ' +
        (g.deaths ? ((100 * g.splits) / g.deaths).toFixed(1) : '—'),
      'смерть ' + (g.lastDeath || '—'),
      'оценка —',
      'снимок —',
    ]
    return {
      index,
      name: body.name,
      overrides: g.overrides,
      selfLearning: { ...g.selfLearning },
      selfStats: { ...g.selfStats },
      totals: totals(g, w.ticks),
      demo: {
        blindRewards: (
          [
            ['материал', 'material', [3, 10, 17, 63, 72, 81, 45, 49, 53]],
            ['руду', 'ore', [0, 7, 14, 60, 69, 78, 42, 46, 50, 113]],
          ] as const
        )
          .filter(
            ([, key, indices]) =>
              w.rewardsEnabled &&
              (key !== 'ore' || body.outputs.includes('drill')) &&
              (key === 'ore' ? ['ore', 'drillProgress'] : [key]).some(
                (k) => (g.overrides[k] ?? w.sheet.rewards.find((r) => r.key === k && r.on)?.value ?? 0) > 0,
              ) &&
              !indices.some((i) => body.wires.includes(i)),
          )
          .map(([label]) => label),
        report: g.demo.report,
        audit: g.demo.audit,
        trained: g.demo.trained || g.merges > 0 || !!g.demo.count,
        practice: g.demo.practice,
        options: g.demo.options,
        method: g.demo.method,
        comparison: comparisons.get(g),
        cost: timings.get(g),
        count: g.demo.count,
        recorded: g.demo.recording?.count ?? 0,
        version: g.demo.version,
        sent: g.demo.sent,
        backup: !!g.demo.backup,
        pending: g.demo.pending.length,
      },
      color: colors[index],
      body,
      gone: !!body.removed,
      lineage: g.lineage,
      score: g.retiredScore + sum('score'),
      merges,
      sharing: {
        protectDelivery: g.protectDelivery !== false,
        timedDelivery: g.timedDelivery !== false,
        accepted: g.merges,
        rejected: g.rejected,
        previous: !!g.sharing?.previous,
        winner: g.sharing?.winner,
        last: g.sharing?.last,
        seconds: Math.ceil((sharingInterval - (g.sharing?.elapsed ?? 0)) / 60),
        progress: sharingProgress(g),
        enabled: eligible(w, g),
      },
      rows,
      lines,
      deaths: g.deaths,
      alive: a.length,
      quota: g.quota,
      cap: g.cap,
      sensor: { seen: g.seen, taken: g.taken },
    }
  })
  const shots = w.shots.map(({ id, species, x, y, vx, vy, x0, y0, left, bolt, migo }) => ({
    migo,
    id,
    species,
    x,
    y,
    vx,
    vy,
    x0,
    y0,
    straight: true,
    left: left / 0.45,
    bolt,
  }))
  const gen = { ...defaults.snapshot.gen, matFloor: p.matFloor }
  for (const k of w.sheet.factors)
    if (k.key in gen && k.key !== 'matFloor') gen[k.key as keyof typeof gen] = k.value
  return {
    ...defaults.snapshot,
    walls: w.walls,
    ground: w.ground,
    arena: w.side,
    worldSizes: sizes,
    catalog: discovered ? catalog : undiscoveredCatalog,
    mode: w.mode,
    speed: s.speed,
    paused: s.paused || !w.enabled,
    budget: s.budget,
    time: w.time,
    ticks: w.ticks,
    updates: w.updates,
    updateMs: w.updateMs,
    vision: 288 * p.sense,
    ring: 64 * p.sense,
    gen,
    sheet: w.sheet,
    rewardsEnabled: w.rewardsEnabled !== false,
    teacher: w.teacher,
    lessonSettings: w.lessonSettings,
    operator: w.operator,
    piloting: w.piloting,
    home: w.home,
    delivered: w.delivered,
    drill: w.drill,
    lessonProgress: lessonProgress(w),
    ...(w.demoGuide && { demoGuide: w.demoGuide }),
    ...(w.escort && {escort:w.escort.config}),
    courseResults: s.runs.flatMap(run => {
      const c = run.course
      if (!c || run.groups[0]?.b.s.removed) return []
      const passed = passedLesson(run)
      return [{ ...c, program: !!run.curriculum,
        ...(run.adaptive && {adaptive:run.adaptive.config,adaptiveState:{passed:run.adaptive.passed,
          missed:run.adaptive.missed,events:run.adaptive.events,log:run.adaptive.log,
          progress:run.adaptive.progress.map(({count,seconds,satisfied,active,blocked})=>({count,seconds,satisfied,active,blocked}))}}),
        ...(run.crew && {crew:run.crew,crewState:run.crewState}),
        programStages:run.curriculum,shows:run.practiceStage?.shows, review: reviewSummary(run.review), outdated: !!run.review && run.ticks !== run.review.ticks,
        rules: {...run.groups[0].overrides,...run.escort?.rates}, rewardsEnabled: run.rewardsEnabled !== false, training: run.mode === 'train',
        ...(c.goal === 'mining' && { oreSensor: run.groups[0].b.s.wires.some(i => [0,7,14,60,69,78].includes(i)) }),
        ...(run.escort && {escort:true, progress:lessonProgress(run)}), passed, active: run === w, env: run.id, seconds: Math.floor(run.time) }]
    }),
    lessonSources: s.runs.flatMap((run, from) =>
      run.groups.flatMap((g, species) =>
        g.demo.replay.length && !g.b.s.removed
          ? [
              {
                from,
                species,
                current: w === run,
                name: worldName(run) + ' · ' + g.b.s.name,
                signature: lessonSignature(g.b.s),
              },
            ]
          : [],
      ),
    ),
    report: w.reports[0] ?? null,
    marker: w.marker,
    tanks,
    species,
    colors,
    loot: w.loot,
    living: w.living,
    livingTick: w.ticks,
    oreBreaks: recentOreBreaks(w),
    deliveredSpores: w.deliveredSpores,
    popups: w.mode === 'frozen' ? [] : discovered
      ? w.popups
      : w.popups.map((p) =>
          p.reason === 'споры'
            ? { ...p, reason: 'образцы' }
            : p.reason === 'Ми-Го'
              ? { ...p, reason: 'неизвестное существо' }
              : p,
        ),
    bullets: shots.filter((x) => !x.bolt),
    bolts: shots.filter((x) => x.bolt),
    ores: w.ores.map((o) => ({
      id: o.id,
      ...center(o, w.side),
      r: 10,
      color: '#ff9d45',
      chunks: o.chunks.map((c) => [c.x, c.y]),
    })),
    env: { id: w.id, name: worldName(w), autoOre: !!p.autoOre, materialFloor: p.matFloor },
    envs: s.runs.map((x) => ({ id: x.id, name: worldName(x), on: x.enabled })),
    telemetry: telemetry(s, focused, p.sense, discovered),
    inspect: trace(s, p.sense, discovered),
    notice: s.notice || null,
    courier: courier.spec,
    references: defaults.snapshot.references.map((ref) => ({
      ...ref,
      hasWeights: !!s.reference,
      spec: defaults.hunter,
    })),
  }
}
export type Snapshot = ReturnType<typeof snapshot>
