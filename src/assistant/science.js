import { filteredCuts } from '../brain/links'
import { filteredRoutes, validateRoutes } from '../brain/routes'
import { canInherit } from '../brain/inherit'
import { navigation } from './mentorLanguage'
import { capacity, emptyUsage } from '../beta/swarm'
import { create, forward, slots, isContinuous, validate, catalogBase, commands, intervention } from '../brain/net'
import { stats, ringFilters } from '../engine/design'
import { appliedAction } from '../engine/physics'
import { budget, limits, validateSpecies } from '../beta/policy'
import { research, tests } from '../beta/tree'
const round = (n) => Math.round(n * 10000) / 10000

// Accept old JSON records (objects with numeric keys) and current typed arrays.
export function recordedVector(x) {
  if (!x || typeof x !== 'object') return
  let a = x
  if (!Array.isArray(x) && !ArrayBuffer.isView(x)) {
    if (!Object.keys(x).every((key, index) => key === String(index))) return
    a = Object.values(x)
  }
  if (!a.length || !a.every(Number.isFinite)) return
  const v = a instanceof Float32Array ? a : Float32Array.from(a)
  if (v.every(Number.isFinite)) return v
}

export function commandError(actual, recorded) {
  if (!recorded || recorded.length !== actual.length) return Infinity
  let e = 0
  for (let i = 0; i < actual.length; i++) {
    if (!Number.isFinite(actual[i]) || !Number.isFinite(recorded[i])) return Infinity
    if (!isContinuous(i) && actual[i] !== recorded[i]) return Infinity
    e = Math.max(e, Math.abs(actual[i] - recorded[i]))
  }
  return e
}

// This function never advances the model's memory. A missing recurrent state
// in the middle of an episode must not be reconstructed from a zero vector.
export function inspectDecision(b, raw, mem, recorded) {
  const obs = recordedVector(raw)
  const wires = b.s.wires
  if (
    !obs ||
    !(
      (obs.length === wires.length && obs.length < 87) ||
      ([87, 93, 97, 107, 124, 125, 131, 147, 149].includes(obs.length) && wires.every((i) => i < obs.length))
    )
  )
    return { reason: 'Нет полного набора входов' }
  const state = recordedVector(mem)
  if (b.s.activations[0] === 'gru' && state?.length !== b.s.hidden[0])
    return { reason: 'Нет памяти GRU перед решением' }
  const action = recordedVector(recorded)
  if (!action) return { reason: 'Нет записанной команды' }
  const pass = forward(b, obs, state)
  const requested = commands(b, pass)
  const applied = appliedAction(b, requested)
  const error = commandError(applied, action)
  return {
    pass,
    requested,
    applied,
    error,
    obs,
    state,
    reason: error > 1e-5 ? 'Команда расходится с записью' : undefined,
  }
}
export function signalNames(spec) {
  return spec.wires.map((i) => catalogBase.wires[i]?.label ?? 'Дополнительный датчик')
}
export function inspectDesign(spec, tech) {
  const report = {}
  if (tech.includes('mentorKit')) {
    const checklist = [
      ['Сбор рядом', [63, 67, 68]],
      ['Возврат с грузом', [55, 95, 96]],
      ['К метке', [87, 89, 90]],
      ...(tech.includes('operator') ? [['Сопровождение оператора', [125, 126, 127, 128]]] : []),
    ]
    report.audit = checklist.map(([task, ids]) => ({
      task,
      missing: [
        ...ids
          .filter((id) => !spec.wires.includes(id) && !(id === 55 && spec.wires.includes(147)))
          .map((id) => catalogBase.wires[id].label ?? String(id)),
        ...['fx', 'fy']
          .filter((key) => !spec.outputs.includes(key))
          .map((key) => (key === 'fx' ? 'Тяга X' : 'Тяга Y')),
      ],
    }))
  }
  if (tech.includes('mentorFleet') && spec.outputs.length && spec.wires.length) {
    report.fleet = capacity(budget(tech), emptyUsage, 0, stats(spec))
  }
  return report
}
export function route(id, tech) {
  return routeCost([id], tech)
}
export function routeCost(ids, tech) {
  const paths = new Map()
  function add(key) {
    const item = research.find((t) => t.id === key)
    if (!item) throw Error('Нет технологии')
    if (tech.includes(key) || paths.has(key)) return
    item.needs.forEach(add)
    paths.set(key, { name: item.name, cost: item.cost, currency: item.currency, oneOf: item.trials.map((t) => tests[t]) })
  }
  ids.forEach(add)
  const steps = [...paths.values()]
  const sum = (spores) => steps.reduce((n, t) => n + ((t.currency === 'spores') === spores ? t.cost : 0), 0)
  return { steps, total: sum(false), spores: sum(true) }
}
export function returnPatch(spec) {
  const patch = {}
  const wires = [...new Set([...spec.wires, 55, 95, 96])].sort((a, b) => a - b)
  if (wires.length !== spec.wires.length) patch.wires = wires
  const outputs = [...new Set(['fx', 'fy', ...spec.outputs])]
  if (outputs.length !== spec.outputs.length) patch.outputs = outputs
  if (spec.kit.source !== 'home') patch.source = 'home'
  return patch
}
// Prepare the same set of signals for every stage, before the first lesson starts.
export function courseDesign(spec, stages, tech, equipment = {}) {
  const access = limits(tech)
  if (!equipment || typeof equipment !== 'object' || Array.isArray(equipment))
    throw Error('Проверь дополнения учебной копии')
  const patch = {}
  for (const [k,v] of Object.entries(equipment)) {
    if (k === 'routes') {
      if (!Array.isArray(v)) throw Error('Проверь маршруты учебной копии')
      patch.routes = v
    } else if (k === 'outputs' || k === 'wires') {
      if (!Array.isArray(v) || v.length > access[k].length || !v.every(i => access[k].includes(i)))
        throw Error('Проверь доступные ' + (k === 'wires' ? 'входы' : 'команды') + ' учебной копии')
    } else {
      const range = access.ranges[k]
      if (!['ring','hull','radius','core','thrust'].includes(k) || !range ||
          !Number.isInteger(v) || v < range[0] || v > range[1])
        throw Error('Проверь доступные настройки корпуса и сенсоров')
      patch[k] = v
    }
  }
  const wants = new Set([...spec.wires,...(equipment.wires??[])])
  for (const id of routeInputs(patch.routes)) wants.add(id)
  const paid = (...keys) => stages.some(s => keys.some(k => s.scoring?.[k] > 0))
  const add = (...ids) => ids.forEach(id => wants.add(id))
  const escort = stages.some(p=>p.escort || p.layout?.some(o=>o.kind==='operator'))
  const rules = stages.flatMap(s=>s.adaptive?.rules??[]).filter(r=>r.scope!=='self'||!(r.actor>0))
  const needs = (...keys)=>rules.some(r=>keys.includes(r.metric))
  const home = stages.some(p => p.returnHome || p.goal === 'delivery') || needs('toBase','deliver','deliverSpore','firstTrip','trip','trips','sameTrip','tripSpores','minedDelivery','minedSporeDelivery','assistedDelivery','assistedSporeDelivery','killSporeDelivery')
  const mining = stages.some(p => p.goal === 'mining') || needs('cut','remoteCut','sharedCut','work','minedDelivery','minedSporeDelivery','regrown')
  const marker = paid('markerToward','markerLeave','markerAvoid','markerAway','markerStay') || rules.some(r=>r.action==='marker') || stages.some(p => p.followMarker || p.layout?.some(o=>o.kind==='marker') || (p.goal === 'wall' && !p.layout)) || needs('marker','toMarker','remotePickup','remoteCut')
  const pickup = stages.some(p => p.goal === 'pickup' || (p.goal === 'delivery' && !p.loaded) || p.returnHome)
  const outputs = [...new Set(['fx','fy',...spec.outputs,...(equipment.outputs??[]),...(mining ? ['drill'] : [])])]
  const notes = []
  function module(id,command,label,...wires) {
    if (!tech.includes(id)) throw Error('Для учебной копии нужно исследование «'+label+'»')
    if (!outputs.includes(command))outputs.push(command)
    add(...wires)
  }
  if (paid('fullPickup','pointMin','searchMax')) add(55)
  if (paid('aim','aimAway','approachMaterial','cruise')) add(63,66,67,68)
  if (paid('dodgeBullet','chaseBullet')) add(64,66,67,68)
  if (needs('collector')) module('pickup','pickup','Управляемый подбор',107,108,109,110)
  if (paid('healGain')) module('heal','heal','Лечение',55)
  if (paid('approachOre','awayOre')) add(60,66,67,68)
  if (paid('ore') || stages.some(s=>Object.keys(s.scoring??{}).some(k=>k.startsWith('drill') && s.scoring[k]>0)))
    module('drill','drill','Пила',111,112,113)
  if (rules.length || paid('enemy','miss','friendly') || equipment.outputs?.includes('fire')) {
    const combat=paid('enemy') || equipment.outputs?.includes('fire') || needs('turretDown','hit','kill','killSpore','killSporeDelivery','tentacle','chargingTentacle')
    const spores=needs('spore','spores','deliverSpore','choiceSpore','minedSporeDelivery','killSpore','killSporeDelivery','tripSpores','sameTrip','assistedSporeDelivery')
    if (marker && !tech.includes('receptor')) throw Error('Для метки нужен Рецептор')
    if (needs('load','material','spores','fullContact','sameTrip'))add(55)
    if (needs('toMaterial','remotePickup','pickup','recover'))add(63,66,67,68)
    if (needs('speed','hp','moving','heal','healCost') && tech.includes('orient'))add(54,58,59)
    if (needs('wall') && tech.includes('lidar'))add(97,98,104,105,106)
    if (needs('danger','outside','threats','evasion','knockback','impacts')) {
      if(tech.includes('risk'))add(117,118,119,120,121)
      else notes.push('без Метеорадара юнит не видит предупреждение')
    }
    if (needs('turn'))module('turn','turn','Маневрирование')
    if (needs('boost','boosting','boostDistance'))module('boost','boost','Ускоритель',124)
    if (needs('choiceSpore'))module('pickup','pickup','Управляемый подбор',107,108,109,110)
    if (needs('heal','healCost') && tech.includes('heal'))module('heal','heal','Лечение',55)
    if (needs('toAlly','collision') && tech.includes('filters'))add(61,66,67,68)
    if (mining)module('drill','drill','Пила',111,112,113)
    if(needs('toOre')&&!tech.includes('filters'))throw Error('Для обнаружения руды нужны Фильтры круга')
    if(needs('toOre'))add(60,66,67,68)
    if (combat||paid('miss','friendly')||rules.some(r=>r.metric==='shots'&&r.value>0&&r.op!== '<=')) {
      module('turn','turn','Маневрирование')
      module('gun','fire','Курсовая пушка',114,115,116)
    }
    if (combat && tech.includes('filters'))add(122,123)
    const targets=[]
    if(combat||needs('toTurret','toPatrol'))targets.push(needs('tentacle','chargingTentacle')?'tentacle':'migo')
    if(spores)targets.push('spore')
    if (targets.length && tech.includes('filters')) {
      const capacity=tech.includes('slot3')?3:tech.includes('slot2')?2:1
      const keepGeneral = mining||needs('toOre','toMaterial','pickup','remotePickup','toAlly')
      const filters = [...(spec.kit.filters??[])]
      if(keepGeneral)filters[0]='any'
      targets.forEach((key,i)=>{
        const slot=i+Number(keepGeneral)
        if(slot>=capacity) {
          notes.push('для отдельного обзора «'+ringFilters[key]+'» нужен слот '+(slot+1))
          return
        }
        filters[slot]=key
        const base=60+slot*9
        add(base+(key==='spore'?3:2),base+6,base+7,base+8)
        notes.push('обзор '+(slot+1)+' · '+ringFilters[key])
      })
      if(filters.length)patch.filters=filters
    } else if(targets.length)notes.push('без Фильтров круга нет отдельного обзора цели')
    if(spores&&tech.includes('pickup'))add(107,108,109,110)
    if(rules.some(r=>r.action==='marker'&&(r.vx||r.vy))&&tech.includes('receptor'))add(88,91,92)
  }
  if (outputs.length !== spec.outputs.length) patch.outputs = outputs
  if (home) {
    add(55,95,96)
    if (spec.kit.source !== 'home') patch.source = 'home'
  }
  if (marker && tech.includes('receptor')) add(87,89,90)
  if (escort) {
    add(125,126,127,128,129,130)
    if (marker) add(88)
    if (stages.some(p=>p.escort && p.escort.mode!=='follow')) {
      add(63,66,67,68,113)
      if (spec.kit.filters?.[0] && spec.kit.filters[0] !== 'any') {
        patch.filters = ['any',...(patch.filters??spec.kit.filters).slice(1)]
        notes.push('общий обзор руды и материала в первом слоте')
      }
      if (tech.includes('r1') && patch.ring===undefined && spec.kit.ring<120) {
        patch.ring=120
        notes.push('радиус обзора 120')
      }
    }
  }
  if (mining && tech.includes('filters')) add(60,67,68)
  if (pickup) add(63,67,68)
  if (wants.size !== spec.wires.length) patch.wires = [...wants].sort((a,b)=>a-b)
  const added = [...wants].filter(i => !spec.wires.includes(i))
  if (escort && added.some(i=>i>=125&&i<=130)) notes.push('положение и скорость оператора')
  if (added.includes(113)) notes.push('руда под пилой')
  if (added.includes(55)) notes.push('заполнение мешка')
  if (patch.source || added.some(i=>i===95 || i===96)) notes.push('направление к базе')
  if (added.some(i=>i>=87 && i<=90)) notes.push('сигналы метки')
  if (added.some(i=>i>=60 && i<=68)) notes.push('сигналы ближнего круга')
  if (patch.outputs) notes.push('новые команды · '+patch.outputs.filter(k=>!spec.outputs.includes(k)).map(k=>({fx:'тяга X',fy:'тяга Y',turn:'поворот',fire:'огонь',boost:'ускоритель',heal:'лечение',pickup:'подбор',drill:'пила'})[k]??k).join(', '))
  if (escort || rules.length || Object.keys(equipment).length || stages.some(s=>s.scoring)) {
    const proposed={...spec,kit:{...spec.kit,filters:patch.filters??spec.kit.filters,ring:patch.ring??spec.kit.ring},wires:patch.wires??spec.wires,outputs}
    if (patch.routes) proposed.routes = mergedRoutes(proposed, patch.routes)
    if (proposed.cuts) proposed.cuts = filteredCuts(proposed)
    const limit=tech.includes('core2')?9000:tech.includes('core1')?2500:1000
    const calc=stats({...proposed,kit:{...proposed.kit,core:limit}})
    if(calc.load>limit) throw Error(limit<9000?'Для новых входов нужно исследование «Ядро '+(limit===1000?'I':'II')+'» или более лёгкая схема':'Для новых входов требуется более лёгкая схема')
    if(calc.load>(patch.core??spec.kit.core)) {
      patch.core=Math.min(limit,Math.ceil(calc.load/100)*100)
      notes.push('ядро до '+patch.core+' ед/с')
    }
  }
  const check = design(spec,patch,tech)
  return {patch, notes, ...check}
}

// A proposal edits only the named inputs. Keep the player's other paths intact.
function routeInputs(changes = []) {
  if (!Array.isArray(changes) || changes.length > catalogBase.wires.length)
    throw Error('Проверь число маршрутов')
  const ids = new Set()
  for (const r of changes) {
    for (const i of [r?.wire, ...(r?.gate === undefined ? [] : [r.gate])]) {
      if (!Number.isInteger(i) || !catalogBase.wires[i]) throw Error('Проверь номер входа или условия')
      ids.add(i)
    }
  }
  return ids
}
function mergedRoutes(spec, changes) {
  if (!changes.length) return []
  const routes = [...(filteredRoutes(spec) ?? []).filter(r => !changes.some(c => c.wire === r.wire)), ...changes]
  validateRoutes({...spec, routes})
  return routes.filter(r => r.gate != null || r.to.length !== 1 || r.to[0] !== 0)
}
export function design(spec, patch, tech) {
  const next = structuredClone(spec)
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'routes') continue
    if (k === 'source' && v === 'home') next.kit.source = v
    else if (k === 'filters' && Array.isArray(v) && v.length<=3 &&
      v.every(key=>Object.hasOwn(ringFilters,key))) next.kit.filters = [...v]
    else if (['hull', 'radius', 'thrust', 'core', 'hz', 'ring'].includes(k) && Number.isFinite(v))
      next.kit[k] = v
    else if (
      ['wires', 'hidden', 'outputs', 'activations'].includes(k) &&
      Array.isArray(v) &&
      v.length <= catalogBase.wires.length
    )
      next[k] = v
    else throw Error('Недоступная настройка')
  }
  if (patch.routes !== undefined) {
    next.wires = [...next.wires]
    for (const id of routeInputs(patch.routes)) if (!next.wires.includes(id)) next.wires.push(id)
    next.routes = mergedRoutes(next, patch.routes)
  } else if (next.routes && (patch.hidden || patch.wires)) next.routes = filteredRoutes(next)
  if (next.cuts && (patch.hidden || patch.wires || patch.routes || patch.outputs)) next.cuts = filteredCuts(next)
  const reset = !canInherit(spec, next)
  if (!reset && spec.gains) next.gains = next.wires.map(id => spec.gains[spec.wires.indexOf(id)] ?? 1)
  if (reset) {
    delete next.gains
    delete next.thresholds
  }
  if (!next.inputs || patch.wires || patch.routes)
    next.inputs = [...new Set(next.wires.map((i) => catalogBase.wires[i]?.group))]
  validate({
    ...next,
    inputs: next.inputs ?? [],
    color: next.color ?? [1, 2, 3],
    population: next.population ?? 1,
  })
  validateSpecies(next, tech)
  return { spec: next, reset, before: stats(spec), after: stats(next) }
}
// Use the last samples at or before the cursor, just like the replay renderer.
// Decision ticks and physics samples need not coincide.
export function episodeMoment(c, offset) {
  if (!Number.isInteger(offset) || offset < 0 || c.start + offset > c.end)
    throw Error('Выбери момент внутри записи')
  const spec = c.models[c.actors[c.tank].version].spec
  let pose, decision
  for (const f of c.frames) {
    if (f.k > c.start + offset) break
    const p = f.poses.find((row) => row[0] === c.tank)
    const cmd = f.commands.find((row) => row[0] === c.tank && row[2])
    const seconds = round((f.k - c.start) / 60)
    if (p) pose = { seconds, cargo: round(p[4]+(p[8]??0)), material:round(p[4]), spores:p[8]??0, hp: p[5], speed: round(p[6]), contact: !!p[7] }
    if (cmd) decision = { seconds, cmd }
  }
  const sample = { tank: c.tank, seconds: round(offset / 60), pose }
  if (!decision) return sample
  const [, action, obs] = decision.cmd
  const compact = Object.keys(obs).length === spec.wires.length && spec.wires.length < 87
  const labels = signalNames(spec)
  sample.decision = {
    seconds: decision.seconds,
    thrustX: round(action[0]),
    thrustY: round(action[1]),
    signals: spec.wires.map((w, i) => [labels[i], round(obs[compact ? i : w])]),
  }
  return sample
}
export function analyze(c, tech, probe) {
  const version = c.actors[c.tank].version,
    model = c.models[version]
  const rows = [],
    poses = []
  let last,
    changes = 0,
    sign = 0,
    fullFrame
  const fromSecond = probe?.start ?? 0,
    toSecond = probe?.end ?? 30
  if (
    ![fromSecond, toSecond].every((x) => Number.isFinite(x) && x >= 0 && x <= 30) ||
    fromSecond > toSecond
  )
    throw Error('Задай отрезок в секундах от начала записи, от 0 до 30')
  const start = c.start + Math.round(fromSecond * 60),
    end = Math.min(c.end, c.start + Math.round(toSecond * 60))
  if (start > end) throw Error('Отрезок за пределами записи')
  const body = c.actors[c.tank].body
  const period = body ? stats(model.spec).period : 0
  const offset = body?.decisionOffset ?? 0
  const recordedTicks = new Set()
  const excluded = {}
  const exclude = (reason) => (excluded[reason] = (excluded[reason] ?? 0) + 1)
  for (const f of c.frames) {
    if (f.k < start || f.k > end) continue
    const cmd = f.commands.find((v) => v[0] === c.tank)
    if (cmd) {
      if (recordedTicks.has(f.k) || (period && f.k % period !== offset)) exclude('Нарушен ритм решений')
      else {
        rows.push([f.k, ...cmd.slice(1)])
        recordedTicks.add(f.k)
      }
    }
    const p = f.poses.find((v) => v[0] === c.tank)
    if (p) {
      poses.push(p)
      last = p
      if (!fullFrame && p[4]+(p[8]??0) >= 12 && p[5] >= 100)
        fullFrame = { seconds: round((f.k - c.start) / 60), cargo: p[4]+(p[8]??0), hp: p[5] }
    }
    if (
      tech.includes('diagnose') &&
      cmd?.[1] &&
      last &&
      cmd[2]?.[63] > 0 &&
      [63, 67, 68].every((i) => model.spec.wires.includes(i))
    ) {
      const a = last[3] + Math.atan2(cmd[2][67], cmd[2][68]),
        dot = cmd[1][0] * Math.cos(a) + cmd[1][1] * Math.sin(a)
      if (Math.abs(dot) > 0.04) {
        if (sign && sign !== Math.sign(dot)) changes++
        sign = Math.sign(dot)
      }
    } else if (cmd) sign = 0
  }
  if (period)
    for (let k = start; k <= end; k++)
      if (k % period === offset && !recordedTicks.has(k)) exclude('Пропущено решение')
  const unavailable = Object.values(excluded).reduce((a, n) => a + n, 0)
  const result = {
    fullFrame,
    rangeSeconds: [round((start - c.start) / 60), round((end - c.start) / 60)],
    navigation: navigation(model.spec),
    inputs:
      !probe && tech.includes('diagnose')
        ? signalNames(model.spec).map((name, index) => ({ index, name, wire: model.spec.wires[index] }))
        : undefined,
    directionChanges: tech.includes('diagnose') ? changes : undefined,
    reference: 'По ближайшему объекту, один и тот же объект не гарантирован',
    tank: c.tank,
    publication: version,
    seconds: round(Math.max(0, Math.min(end, c.end) - start) / 60),
    decisions: rows.length + unavailable,
    death: c.dead && end >= c.end,
    samples: poses.length,
    full: poses.filter((p) => p[4]+(p[8]??0) >= 11.99).length,
    slow: poses.filter((p) => p[6] < 3).length,
    contactSamples: poses.filter((p) => p[7]).length,
    cargo: last && last[4]+(last[8]??0),
    material:last?.[4],
    spores:last?.[8]??0,
    ...(c.world?.worldId && {events:c.frames.filter(f=>f.k>=start && f.k<=end)
        .flatMap(f=>(f.events??[]).filter(e=>(e.unit??e.tank)===c.tank && e.type!=='heal')
        .map(e=>({seconds:round((f.k-c.start)/60),type:e.type,amount:e.amount,loss:e.loss??e.damage,spore:e.spore,take:e.take}))).slice(-15)}),
  }
  if (!probe) {
    if (tech.includes('diagnose')) {
      const b = create(model.spec, { seed: 1 }, model.weights)
      let matched = 0,
        mismatched = 0
      for (const [, recorded, raw, mem] of rows) {
        const check = inspectDecision(b, raw, mem, recorded)
        if (!check.reason) matched++
        else {
          exclude(check.reason)
          if (check.error !== undefined) mismatched++
        }
      }
      Object.assign(result, {
        matched,
        mismatched,
        skipped: result.decisions - matched - mismatched,
        excluded,
      })
    }
    return result
  }
  if (!tech.includes('diagnose')) throw Error('Нужна диагностика')
  const { kind, index, layer = 0, from = 0 } = probe
  if (
    !['input', 'neuron', 'link', 'material'].includes(kind) ||
    ![index, layer, from].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    throw Error('Выбери сигнал')
  if (kind !== 'input' && kind !== 'material' && !tech.includes('intervention'))
    throw Error('Нужно исследование «Влияние нейронов»')
  const b = create(model.spec, { seed: 1 }, model.weights),
    s = b.s
  const key = layer === s.hidden.length ? 'policy_mean' : 'hidden.' + layer,
    width = b.p[key+'.weight']?.length / b.p[key+'.bias']?.length
  if (
    kind === 'material'
      ? !s.wires.includes(63)
      : kind === 'input'
        ? index >= s.wires.length
        : kind === 'neuron'
          ? !(index < s.hidden[layer])
          : !(index < (layer === s.hidden.length ? b.cont.length : s.hidden[layer]) && from < width)
  )
    throw Error('Нет такого элемента сети')
  const disabled =
    kind === 'link' || kind === 'neuron'
      ? intervention(b, [{ kind, layer, index, matrix: key, from }])
      : undefined
  const padded = (a) => slots.map((_, i) => a[i] ?? 0)
  const outputs = (f) => padded(appliedAction(b, commands(b, f)))
  let error = 0,
    n = 0,
    peak = 0,
    example
  const sum = slots.map(() => 0)
  let mismatched = 0
  let conflictExample,
    conflictPeak = -1
  let opposite = 0,
    tested = 0
  for (const [tick, recorded, raw, mem] of rows) {
    const checked = inspectDecision(b, raw, mem, recorded)
    if (Number.isFinite(checked.error)) error = Math.max(error, checked.error)
    if (checked.reason) {
      exclude(checked.reason)
      if (checked.error !== undefined) mismatched++
      continue
    }
    const { state, pass: a } = checked
    const obs = checked.obs.slice()
    const base = padded(checked.applied)
    let alt
    const compact = obs.length === s.wires.length && obs.length < 87
    const at = (wire) => (compact ? s.wires.indexOf(wire) : wire)
    if (kind === 'input') {
      obs[compact ? index : s.wires[index]] = 0
      alt = forward(b, obs, state)
    }
    if (kind === 'material') {
      for (const wire of [63, 66, 67, 68]) if (at(wire) >= 0) obs[at(wire)] = 0
      alt = forward(b, obs, state)
      if (s.wires.includes(63) && raw[at(63)] > 0 && s.wires.includes(95) && s.wires.includes(96)) {
        const target = Float32Array.from(Object.values(raw))
        target[at(95)] = target[at(96)] = 0
        const resource = outputs(alt),
          home = outputs(forward(b, target, state))
        const dx = base[0] - resource[0],
          dy = base[1] - resource[1],
          hx = base[0] - home[0],
          hy = base[1] - home[1]
        const scale = Math.hypot(dx, dy) * Math.hypot(hx, hy)
        if (scale > 1e-5) {
          tested++
          const cos = (dx * hx + dy * hy) / scale
          if (cos < -0.5) {
            opposite++
            // Two independent masks, with the same observation and recurrent state.
            const power = Math.max(Math.abs(dx), Math.abs(dy))
            if (power > conflictPeak) {
              conflictPeak = power
              conflictExample = {
                seconds: round((tick - c.start) / 60),
                angleDegrees: round((Math.acos(Math.max(-1, cos)) * 180) / Math.PI),
                original: base.slice(0, 2).map(round),
                withoutMaterial: resource.slice(0, 2).map(round),
                withoutDirection: home.slice(0, 2).map(round),
                materialDelta: [round(dx), round(dy)],
                directionDelta: [round(hx), round(hy)],
              }
            }
          }
        }
      }
    }
    if (disabled) alt = forward(b, obs, state, disabled)
    const changed = outputs(alt),
      diff = changed.map((v, i) => Math.abs(v - base[i]))
    diff.forEach((v, i) => (sum[i] += v))
    n++
    if (!example || Math.max(...diff) > peak) {
      peak = Math.max(...diff)
      example = {
        seconds: round((tick - c.start) / 60),
        original: base.map(round),
        masked: changed.map(round),
        requested: padded(checked.requested).map(round),
        requestedMasked: padded(commands(b, alt)).map(round),
        value: round(
          kind === 'material'
            ? (raw[at(63)] ?? 0)
            : kind === 'input'
              ? a.input[index]
              : kind === 'neuron'
                ? a.layers[layer].y[index]
                : (a.layers[layer]?.x[from] ?? a.h[from]),
        ),
      }
    }
  }
  return {
    ...result,
    probe,
    matched: n,
    skipped: result.decisions - n - mismatched,
    mismatched,
    excluded,
    conflict: tested
      ? {
          opposite,
          tested,
          example: conflictExample,
          meaning: 'Влияние материала и направления на точку расходится более чем на 120 градусов',
        }
      : undefined,
    maxError: round(error),
    outputs: slots,
    meanAbsChange: n ? sum.map((v) => round(v / n)) : null,
    example,
    scope:
      'Реконструкция одного решения с исходной памятью. Путь не пересчитан. Несовпавшие кадры исключены.',
  }
}

// Ignore irrelevant or omitted default parameters and JSON key order.
export function episodeCheckKey(name, args) {
  if (!args || !Number.isInteger(args.ref)) return null
  if (name === 'episodeSummary') return JSON.stringify([name, args.ref])
  if (name !== 'measureSignal') return null
  const { kind, ref, index, from = 0, layer = 0, start = 0, end = 30 } = args
  return JSON.stringify([
    name,
    ref,
    kind,
    kind === 'material' ? 0 : index,
    kind === 'link' ? from : 0,
    ['link', 'neuron'].includes(kind) ? layer : 0,
    start,
    end,
  ])
}

// Preserve input order: network weights correspond to specific input positions.
export function uniqueDesignReports(reports, refs) {
  const seen = new Set()
  return reports.filter(({ name, args, report }) => {
    const check = episodeCheckKey(name, args)
    if (check) {
      if (seen.has(check)) return false
      seen.add(check)
      return true
    }
    if (name === 'planLesson') {
      const key = JSON.stringify(['lesson', args.ref, report])
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }
    if (name !== 'proposeDesign') return true
    const base = refs[args.ref]?.spec
    const changes = Object.entries(report.patch)
      .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(base?.[k] ?? base?.kit?.[k]))
      .sort(([a], [b]) => a.localeCompare(b))
    const key = JSON.stringify([args.ref, changes])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
