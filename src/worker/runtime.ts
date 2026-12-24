import { installAdaptive } from '../engine/adaptive'
import { addCrew } from '../engine/crew'
import { validateAdaptive } from '../assistant/adaptive'
import { mapPresets, escortRates } from '../engine/rules'
import { examine, newReview, passedLesson, type Exercise } from '../assistant/courseReview'
import type { World } from '../engine/state'
import { checkedScoring, lessonContext } from '../assistant/lessonRules'
import { watchLaboratory, scheduleSharing, progressSharing } from '../training/sharing'
import { seriesFinished } from '../engine/drills'
import { lessonChecks } from '../assistant/checks'
import { demoPreview } from '../assistant/demoPreview'
import { startEscort } from '../engine/escort'
import { startObjectives, resetObjectives } from '../engine/objectives'
import { arrange, initialCargo, lessonGoals, checkRoute } from '../assistant/lessonMap'
import { recipe as scienceMap } from '../engine/maps'
import { lessonPlanner } from '../assistant/lessons'
import type { AssistantMessage, ScienceLesson } from '../assistant/protocol'
import { create, type Spec } from '../brain/net'
import { inherit, canInherit } from '../brain/inherit'
import { begin } from '../training/method'
import { research } from '../beta/tree'
import { replace, command, session, release, type Command } from '../protocol/session'
import { compareDelivery, compareWalls } from '../training/compare'
import { comparisons, snapshot } from '../protocol/snapshot'
import { recordedStart } from '../analysis/telemetry'
import { tick, flush, advanceDrill } from '../engine/loop'
import { openDB, load, save } from '../storage/db'
import { importFile, exportModel, checkpoint } from '../storage/codec'
import { unpack, validateSpecies, labCapacity } from '../beta/policy'
import { world, spawn } from '../engine/state'
const lab = (self as unknown as { name: string }).name?.match(/^colony-(\d+)$/)
let tech: string[] = []
let userId = ''
let lastTrace = '', lastDecision = -1
let migoDiscovered = !lab
let s = session(crypto.getRandomValues(new Int32Array(1))[0]),
  db: IDBDatabase | undefined
let focused: number | null = null
let drawing = true
let pendingSave: ReturnType<typeof setTimeout> | undefined
function queueSave() {
  clearTimeout(pendingSave)
  pendingSave = setTimeout(() => void persist(), 500)
}
let last = performance.now(),
  published = -Infinity,
  measured = last,
  actual = 0,
  steps = 0,
  acc = 0,
  savedAt = last,
  dirty = true,
  started = false
const status = (text: string, error = false) => postMessage({ type: 'status', text, error })
async function persist() {
  savedAt = performance.now()
  if (!db) {
    status('Хранилище недоступно. Экспортируйте файл вручную.', true)
    return
  }
  try {
    await save(db, s)
    status('Сохранено в ' + new Date().toLocaleTimeString('ru-RU'))
    return true
  } catch (error) {
    status(
      'Не удалось сохранить. Проверьте свободное место и экспортируйте файл. ' + String(error),
      true,
    )
  }
}
let lastRegions: unknown
const sent = new WeakSet<object>()
const accessIds = () => (lab ? tech : research.map((t) => t.id))
function publish() {
  const active = s.runs[s.active]
  for (const [index, g] of active.groups.entries()) {
    const d = g.demo
    if (
      !g.b.s.removed &&
      active.teacher == null &&
      d.guard &&
      d.report &&
      d.report.state !== 'running' &&
      !d.practice.remaining &&
      !sent.has(d.report)
    ) {
      sent.add(d.report)
      d.audit = crypto.randomUUID()
      d.training = { risk: true, summary: 'Навыки не проверены' }
      postMessage({
        type: 'audit',
        index,
        merges: g.merges,
        token: d.audit,
        world: active.id,
        lineage: g.lineage,
        base: JSON.parse(exportModel(d.guard)),
        model: fromGroup(g).model,
        tech: accessIds(),
        items: d.replay.slice(-128),
      })
    }
  }
  const regions = s.runs[s.active].terrain?.regions
  if (regions !== lastRegions) {
    postMessage({ type: 'terrain', regions, revealed: s.runs[s.active].terrain?.revealed })
    lastRegions = regions
  }
  const data = snapshot(s, drawing ? focused : null, migoDiscovered)
  for (const [i, env] of data.envs.entries()) {
    if (i !== s.active) env.on = backgroundEnabled(s.runs[i])
  }
  const copy = data.inspect?.inputs && data.inspect.decisionCopy
  if (copy) {
    copy.uid = userId || undefined
    copy.tech = accessIds()
    // Send only new samples and the tail of the previous interval.
    const trace = copy.telemetry
    if (trace.run && trace.current) {
      if (trace.run === lastTrace) trace.history = trace.history.filter(row => row.tick >= lastDecision)
      lastTrace = trace.run
      lastDecision = trace.current.tick
    }
  }
  postMessage({
    type: 'snapshot',
    data,
    actual: s.paused ? 0 : actual,
  })
  s.notice = ''
  published = performance.now()
  dirty = false
}
// Local pause state in a saved world never grants background execution.
const background = new WeakSet<World>()
function backgroundEnabled(w: World) {
  return w.enabled && background.has(w) && (!lab || tech.includes('parallel'))
}
function runningWorlds() {
  return s.runs.filter((w, i) => i === s.active || backgroundEnabled(w))
}
function speed() {
  return s.speed && runningWorlds().some((w) => w.enabled && (w.teacher != null || w.piloting))
    ? 1
    : s.speed
}
const exams = new WeakMap<World, ReturnType<typeof examine>>()
function checkProgram(w: World, stages: Exercise[]) {
  if (!w.course || !Array.isArray(stages) || stages.length !== w.course.count || stages.length > 4 ||
      !stages.every(x => x && typeof x === 'object' && JSON.stringify(x).length < 16000) ||
      stages[w.course.index]?.goal !== w.course.goal) throw Error('Открой исходный план урока')
  const copy = structuredClone(stages)
  for(const stage of copy){
    if (stage.adaptive!==undefined)stage.adaptive=validateAdaptive(stage.adaptive,accessIds())
    if (stage.shows!==undefined && (!Number.isInteger(stage.shows)||stage.shows<0||stage.shows>20))throw Error('Выбери от 0 до 20 показов')
  }
  return copy
}
function beginExam(w: World, stages: Exercise[]) {
  if (!accessIds().includes('mentorPlan') || !accessIds().includes('mentorMaps')) throw Error('Нужно планирование уроков')
  if (w.teacher !== null || w.piloting) throw Error('Заверши показ перед проверкой')
  if ((w.course?.demonstrations??0)<(w.practiceStage?.shows??0))throw Error('Заверши запланированные показы')
  if (exams.has(w)) throw Error('Дождись завершения проверки')
  w.curriculum = checkProgram(w, stages)
  // Do not advance queued replays or PPO on the original during a frozen review.
  s.paused = true
  acc = 0
  w.review = newReview(w)
  exams.set(w, examine(w.groups[0].b, w.curriculum, w.course!.index, accessIds(), w.review, w))
  dirty = true
}
function startPendingExam(resuming = false) {
  const active = s.runs[s.active]
  if (!exams.has(active) && (active.enabled || resuming) && active.course && active.curriculum && active.teacher === null && !active.piloting &&
      (active.course.demonstrations??0)>=(active.practiceStage?.shows??0) &&
      (!active.review && passedLesson(active) || active.review?.status === 'running') &&
      accessIds().includes('mentorPlan') && accessIds().includes('mentorMaps')) {
    if (!active.groups[0]?.b.s.removed) {
      try {
        beginExam(active, active.curriculum)
      } catch (e) {
        active.review = {...newReview(active), status:'error', error:String(e)}
        dirty = true
      }
    }
  }
}
function progressExam() {
  startPendingExam()
  const run = s.runs[s.active]
  const iterator = exams.get(run)
  if (!iterator) return
  if (!run.review) { exams.delete(run); return }
  const deadline = performance.now() + (s.paused ? 7 : 2)
  try {
    do {
      const n = run.review.done
      const result = iterator.next()
      if (run.review.done !== n) dirty = true
      if (result.done) {
        exams.delete(run)
        dirty = true
        queueSave()
        return
      }
    } while (performance.now() < deadline)
  } catch (err) {
    run.review.status = 'error'
    run.review.error = err instanceof Error ? err.message : 'Не удалось проверить навык'
    exams.delete(run)
    dirty = true
  }
}
function loop() {
  const now = performance.now(),
    elapsed = Math.min(100, now - last)
  last = now
  try {
    progressComparison()
    progressExam()
    const activeWorlds = runningWorlds().filter((w) => w.enabled && !exams.has(w))
    const starts = activeWorlds.map((w) => {
      watchLaboratory(w)
      return w.ticks
    })
    if (!s.paused) {
      const target = speed() * 0.06
      acc = Math.min(acc + elapsed * target, Math.max(1, 100 * target))
      const until = now + (10 * s.budget) / 100
      while (acc >= 1 && performance.now() < until) {
        for (const w of activeWorlds) if (!seriesFinished(w.drill)) tick(w, false)
        const active = s.runs[s.active]
        if (active.enabled && !exams.has(active)) steps++
        acc--
        if (seriesFinished(active.drill)) {
          active.pressed = {}
          active.control = { fx: 0, fy: 0 }
          s.paused = true
          acc = 0
          queueSave()
          break
        }
      }
      for (const w of activeWorlds) if (w.queue.length) flush(w)
      dirty = true
      if (now - savedAt >= 30000) void persist()
    }
    activeWorlds.forEach((w, i) => scheduleSharing(w, w.ticks - starts[i]))
    if (progressSharing(activeWorlds, performance.now() + (s.paused ? 6 : 1.6))) {
      dirty = true
      queueSave()
    }
    // Give the HUD its first measured speed promptly after resuming.
    if (now - measured >= (actual === 0 && steps > 0 ? 150 : 1000)) {
      actual = steps / ((now - measured) * 0.06)
      steps = 0
      measured = now
    }
    if (dirty && now - published >= (drawing ? 50 : 500)) publish()
  } catch (e) {
    s.paused = true
    dirty = false
    status('Ошибка симуляции. ' + String(e), true)
  }
  const cost = performance.now() - now
  const idle = s.paused ? 1 : Math.min(12, (1 - acc) / (speed() * 0.06))
  setTimeout(loop, s.paused && !comparing && !exams.has(s.runs[s.active]) ? 20 : Math.max(1, cost * (100 / s.budget - 1), idle))
}
let comparing:
  | { group: object; test: ReturnType<typeof compareDelivery> | ReturnType<typeof compareWalls> }
  | undefined
function progressComparison() {
  if (!comparing) return
  const { test, group } = comparing
  if (!s.runs[s.active].groups.some(g => g === group)) {
    comparisons.delete(group)
    comparing = undefined
    return
  }
  // When the arena is paused its frame allowance can go to the trial.
  const deadline = performance.now() + (s.paused ? 10 : 3)
  do {
    const next = test.next()
    if (next.done) {
      const { scores, hits, materials } = next.value
      const result = (i: number) => scores[i].toFixed(2) + ' груза (' + hits[i] + '/4 карт)'
      comparisons.set(
        group,
        materials === 0
          ? 'До → после · стена ' +
              ('length' in next.value ? next.value.length : 160) +
              ' · дошли ' +
              scores.join(' → ') +
              ' из 100 · касались стены ' +
              hits.join(' → ') +
              ' из 100'
          : 'Материал ' +
              materials +
              ' · до ' +
              result(0) +
              ' · после ' +
              result(1) +
              ('trials' in next.value
                ? ' · без обучения · по картам ' +
                  next.value.trials
                    .map((t) => t.seed + ' (' + t.before.toFixed(2) + ' → ' + t.after.toFixed(2) + ')')
                    .join(', ')
                : ''),
      )
      comparing = undefined
      dirty = true
      return
    }
  } while (performance.now() < deadline)
}
const planner = lessonPlanner()
import { tune, type Tune } from '../brain/tuning'
type Request = Command | AssistantMessage | Tune | { op: 'library'; key: string; data: any }
let libraryName = 'sandbox'
function fromGroup(g: any) {
  const model = JSON.parse(exportModel(g.b))
  delete model.spec.removed
  model.spec.population = model.spec.seeded = 1
  return {
    model,
    training: g.demo.training,
    id: g.lineage,
    name: model.spec.name,
    overrides: g.overrides,
    count: g.cap,
    quota: g.quota,
  }
}
const sources = new Map<string, string>()
const approvals = new Map<string, { key: string; stamp: string; change: string }>()
function approve(key: string, stamp: string, value: unknown, token?: string, consume = true) {
  const change = JSON.stringify(value)
  if (!token) {
    const id = crypto.randomUUID()
    if (approvals.size >= 16) approvals.delete(approvals.keys().next().value!)
    approvals.set(id, { key, stamp, change })
    return id
  }
  const ticket = approvals.get(token)
  if (consume) approvals.delete(token)
  if (!ticket || ticket.key !== key || ticket.stamp !== stamp || ticket.change !== change)
    throw Error('Предпросмотр устарел')
  return token
}
function reference(weights?: string) {
  if (weights === 'courier') return create(courierModel.spec as Spec, { seed: 1 }, courierModel.weights)
  return weights ? s.reference : undefined
}
function savedNet(parent?: { model: { spec: Spec; weights: Record<string, number[]> } }) {
  if (!parent) return
  const { spec, weights } = parent.model
  return create(spec, { seed: 1 }, weights)
}
function shelf(data: any) {
  const active = s.runs[s.active]
  if (data.action === 'science' && data.examReplay) {
    const run = s.runs.find(r => r.id === data.env && r.course?.id === data.task)
    const review = run?.review
    const trial = review?.skills.find(s => s.index === data.skill)?.trials[data.attempt]
    if (!trial?.recording || review?.ticks !== data.ticks || trial.seed !== data.seed)
      throw Error('Запись недоступна. Открой актуальную проверку.')
    return trial.recording
  }
  if (data.action === 'science' && data.lessonContext) {
    if (!accessIds().includes('mentorMaps')) throw Error('Нужны учебные карты')
    const context = lessonContext(active,data.index)
    if (!data.patchRules) return context
    if (data.env !== active.id || data.task !== active.course?.id || active.teacher != null ||
        !data.before || Object.keys(data.before).length !== Object.keys(context.values).length ||
        Object.entries(context.values).some(([k,v])=>data.before[k] !== v))
      throw Error('Урок или правила изменились. Обнови разбор после завершения показа.')
    const {escortRange, escortPace, ...rules} = checkedScoring(data.patchRules, active.groups[data.index].b.s, !!active.escort)
    if (active.escort && (escortRange!=null || escortPace!=null)) {
      const current = active.escort.rates ?? escortRates
      active.escort.rates = {escortRange:escortRange ?? current.escortRange, escortPace:escortPace ?? current.escortPace}
    }
    for (const [key,value] of Object.entries(rules))
      command(s, {op:'rules',index:data.index,key,value})
    dirty = true
    queueSave()
    return true
  }
  if (data.action === 'science' && data.exam) {
    if (!active.course || active.course.id !== data.task || active.id !== data.env) throw Error('Сначала открой карту нужного этапа')
    const program = data.exam === true ? active.curriculum : data.exam
    if (!program) throw Error('Запусти первую проверку из плана')
    const selected = structuredClone(program)
    if (data.turns) selected[active.course.index].turns = data.turns
    beginExam(active, selected)
    return true
  }
  let w = active
  let fresh = false
  const blueprint =
    data.action === 'science' && data.plan && !data.spec && !data.message && data.blueprint
  if (blueprint) {
    if (active.teacher !== null || active.piloting) throw Error('Сначала заверши управление')
    const { spec, index, weights } = blueprint
    const base = index == null ? undefined : active.groups[index]
    if (index != null && (!base || base.b.s.removed)) throw Error('Открой исходный вид заново')
    const netParent = base?.b ?? savedNet(data.parent)
    const source = netParent && canInherit(netParent.s, spec) ? netParent : reference(weights)
    fresh = !source
    const net = source
      ? inherit(source, spec)
      : create(spec, { seed: active.seed + 65537 * s.runs.length })
    if (lab) validateSpecies(net.s, tech)
    w = world(active.seed, active.id, active.name, [net])
    w.sheet = structuredClone(active.sheet)
    w.groups[0].lineage = base?.lineage ?? data.parent?.id
    data.index = 0
  }
  const g = w.groups[data.index]
  if (data.action === 'science' || data.message?.science) {
    if (!g || g.b.s.removed || w.teacher !== null || w.piloting)
      throw Error('Выбери вид и заверши управление')
    const current = w.course && (w.tanks.find(t=>t.species===data.index)?.l ?? g.held[0]?.l)
    const snapshotGroup = current?.updates ? {...g,b:current.b} : g
    const source = fromGroup(snapshotGroup)
    const stamp = JSON.stringify([
      libraryName,
      tech,
      w.id,
      w.seed,
      w.side,
      w.walls,
      w.home,
      w.sheet,
      s.runs.length,
      source.model,
      data.index,
      source.id,
      g.overrides,
    ])
    if (data.action === 'science' && !data.ticket) {
      const ticket = crypto.randomUUID()
      if (sources.size >= 16) sources.delete(sources.keys().next().value!)
      sources.set(ticket, stamp)
      return {
        ticket,
        lineage: g.lineage,
        model: source.model,
        world: { side: w.side, tanks: w.tanks.length },
        tech: accessIds(),
      }
    }
    const key = data.ticket ?? data.message.science
    if (!blueprint && sources.get(key) !== stamp)
      throw Error('Копия изменилась или открыта на другом устройстве. Прикрепи её заново.')
    if (data.action === 'science' && data.spec) {
      if (lab) validateSpecies(data.spec, tech)
      return approve(key, stamp, [data.task, data.spec])
    }
    if (data.action === 'science') {
      const { goal, distance = 90, loaded = false, repeats = 1, seed = 731 } = data.plan as ScienceLesson
      const cargo = initialCargo(goal, loaded, data.plan.cargo)
      const ids = accessIds()
      if (
        !ids.includes('mentorMaps') ||
        !lessonGoals(ids).includes(goal) ||
        [data.plan.returnHome, data.plan.followMarker].some(x => x !== undefined && typeof x !== 'boolean') ||
        (goal !== 'mining' && (data.plan.returnHome || data.plan.followMarker)) ||
        (goal === 'pickup' && !data.plan.layout) ||
        (goal === 'ore' && data.plan.layout !== undefined) ||
        !Number.isInteger(distance) ||
        distance < 60 ||
        distance > 200 ||
        !Number.isInteger(repeats) ||
        repeats < 1 ||
        repeats > 20 ||
        !Number.isInteger(seed) ||
        seed < 0 ||
        seed > 1e6 ||
        (seed !== 731 && !ids.includes('procedural')) ||
        (repeats !== 1 && !ids.includes('repeat')) ||
        !['fx', 'fy'].every((k) => g.b.s.outputs.includes(k))
      )
        throw Error('Проверь исследования и параметры урока')
      const draft = { ...s, runs: s.runs.slice() }
      draft.runs[s.active] = structuredClone(w)
      if (snapshotGroup !== g) draft.runs[s.active].groups[data.index].b=structuredClone(snapshotGroup.b)
      command(
        draft,
        goal === 'delivery' || goal === 'mining' || data.plan.layout !== undefined
          ? { op: 'drill', index: data.index, distance, loaded: cargo > 0, auto: true }
          : goal === 'wall'
            ? { op: 'wallLab', index: data.index, prepareOnly: true }
            : {
                op: 'generate',
                index: data.index,
                side: 1024,
                recipe: { ...scienceMap(seed), types: [1], resources: 0 },
              },
      )
      const next = draft.runs[draft.active]
      if (draft.active !== s.runs.length || !next.tanks.length)
        throw Error('Не удалось подготовить карту')
      if (next.teacher !== null) command(draft, { op: 'teach', on: false, id: next.teacher })
      if (next.drill && goal === 'delivery' && data.plan.layout === undefined && cargo > 0) {
        next.drill.cargo = cargo
        next.drill.scatter = cargo === 12
        advanceDrill(next, true)
      }
      if (goal === 'mining' || data.plan.layout !== undefined) {
        if (goal === 'ore') throw Error('Для рудного поля нужна генерация')
        arrange(next, data.plan.layout, ids, distance, loaded, goal, data.plan)
      }
      const checks = lessonChecks(data.plan, ids, cargo)
      if (checks) {
        checkRoute(next,checks)
        next.objectives = startObjectives(checks)
        if (data.plan.escort) startEscort(next, data.plan.escort)
        resetObjectives(next)
      }
      const course = data.plan.course
      if (course) {
        const { thread, index, count } = course
        const retry = !!course.retry && active.course?.id === data.task && active.course?.count === count &&
          active.course?.thread === thread && course.retry === active.id && !blueprint && data.index === 0 &&
          (active.course?.index === index || active.review?.skills.some(skill=>skill.index===index && !skill.passed))
        if (course.retry && !retry) throw Error('Открой карту проверенного этапа')
        if (!ids.includes('mentorPlan') || ![thread, data.task].every(x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(x)) ||
            !Number.isInteger(index) || !Number.isInteger(count) || count < 1 || count > 4 ||
            index < 0 || index >= count || (!retry && index > 0 && (active.course?.id !== data.task ||
            active.course?.index !== index - 1 || data.index !== 0 || blueprint)))
          throw Error('Открой предыдущий этап этого плана')
        next.course = {
          ...(retry && active.review?.final ? {finalRetry:true} : {}),
          id: data.task, thread, index, count, goal, returnHome: !!data.plan.returnHome,
          followMarker: !!data.plan.followMarker, picked: 0, delivered: 0, cuts: 0, reached: false,
        }
        if (course.program) next.curriculum = checkProgram(next, course.program)
        const {course: _meta, ...practice} = data.plan
        next.practiceStage = structuredClone(practice)
        next.name = 'Этап ' + (index + 1) + '/' + count + ' · ' + next.groups[0].b.s.name
      }
      if (goal === 'delivery' || goal === 'wall' || goal === 'pickup') {
        next.groups[0].overrides = checks?.some(c=>c.startsWith('beacon ')) ? {...mapPresets.beacon}
          : goal === 'delivery' ? {...mapPresets.delivery, pointMin: cargo || mapPresets.delivery.pointMin}
          : {...mapPresets[goal]}
        for (const rule of [...next.sheet.rewards,...next.sheet.penalties]) rule.on = false
      }
      const rulesBaseline=lessonContext(next,0).values
      const inheritRules = course?.retry && active.course?.index === course.index && !data.plan.revise
      if (inheritRules) {
        next.groups[0].overrides = {...active.groups[0].overrides}
        if (next.escort && active.escort?.rates) next.escort.rates = {...active.escort.rates}
      } else if (data.plan.scoring !== undefined) {
        const learner = next.groups[0]
        const {escortRange, escortPace, ...rules} = checkedScoring(data.plan.scoring, learner.b.s, !!next.escort)
        if (next.escort) next.escort.rates = {escortRange:escortRange ?? escortRates.escortRange,escortPace:escortPace ?? escortRates.escortPace}
        Object.assign(learner.overrides, rules)
      }
      next.rewardsEnabled = inheritRules
        ? active.rewardsEnabled : data.plan.demoOnly !== true
      next.mode = 'train'
      next.groups[0].demo.trained = !fresh
      next.groups[0].demo.options = { ...g.demo.options, ...(repeats > 1 ? { steps: repeats } : {}) }
      if(data.plan.demoOnly && next.practiceStage)next.practiceStage.shows=Math.max(1,data.plan.shows??0)
      if(data.plan.shows!==undefined&&(!Number.isInteger(data.plan.shows)||data.plan.shows<0||data.plan.shows>20))throw Error('Выбери от 0 до 20 показов')
      if(data.plan.crew){
        if(!ids.includes('mentorPlan'))throw Error('Изучи планирование')
        addCrew(next,data.plan.crew,ids,active)
      }
      if(data.plan.adaptive!==undefined){
        installAdaptive(next,data.plan.adaptive,ids)
        if(next.practiceStage)next.practiceStage.adaptive=next.adaptive!.config
      }
      const approvalData=data.plan.crew?[data.task,data.plan,next.groups.map(g=>g.b.p)]:[data.task,data.plan]
      const point = ({ x, y }: { x: number; y: number }) => [Math.round(x), Math.round(y)]
      if (data.preview)
        return {
          fresh,
          approval: approve(key, stamp, approvalData),
          rulesBaseline, crew:next.crewState, adaptive:next.adaptive?.config,
          rewardsEnabled:next.rewardsEnabled,
          rules: lessonContext(next,0).values,
          ...(next.escort && {escort: next.escort.config}),
          side: next.side,
          start: point(next.tanks[0]),
          starts: next.tanks.map(point),
          pilots: next.tanks.map(t => {
            const { kit, wires } = t.l.b.s
            return {
              radius: kit?.radius ?? 16,
              sight: {
                kit: { ring: kit?.ring, dome: kit?.dome, arc: kit?.arc },
                inputs: [
                  ...(wires.some(i => i >= 60 && i < 87) ? ['ring'] : []),
                  ...(wires.some(i => i < 21) ? ['dome'] : []),
                ],
              },
              guide: demoPreview(next, t, data.plan),
            }
          }),
          headings: next.tanks.map((t) => t.angle),
          radius: g.b.s.kit?.radius ?? 16,
          ground: next.ground,
          ore: next.ores.flatMap((o) => o.chunks.map(point)),
          loot: next.loot.map(point),
          home: next.home ? point(next.home) : null,
          operator: next.operator ? point(next.operator) : null,
          marker: next.marker.active ? point(next.marker) : null,
          target: next.marker.active ? point(next.marker) : next.home ? point(next.home) : null,
          walls: next.walls.slice(0, 1500),
          seed: next.seed,
          cargo: next.tanks[0].material,
        }
      if (!data.approval) throw Error('Сначала проверь карту')
      approve(key, stamp, approvalData, data.approval)
      if(next.course && (next.adaptive||next.crew)){
        next.examBefore = structuredClone(next.groups.map(g=>g.b))
        next.examSeed = (active.examSeed??0)+1
        if(course?.retry)next.previousReview = active.review
      }
      sources.delete(key)
      if (!course) next.demoGuide = {goal, returnHome: !!data.plan.returnHome, followMarker: !!data.plan.followMarker}
      if (course?.index > 0 || course?.retry) active.enabled = false
      s.active = s.runs.push(next) - 1
      s.paused = true
      s.watch = null
      dirty = true
      queueSave()
      return true
    }
    const consume = data.accept || canInherit(g.b.s, data.message.spec)
    if (!data.message.approval) throw Error('Сначала проверь конструкцию')
    approve(key, stamp, [data.message.task, data.message.spec], data.message.approval, consume)
    if (consume) sources.delete(key)
  }
  if (data.action === 'occupants')
    return s.runs.flatMap((w) => w.groups.filter((g) => !g.b.s.removed).map((g) => g.lineage))
  if (data.action === 'snapshot') {
    if (!g || g.b.s.removed) throw Error('Выбери популяцию')
    if (w.teacher !== null) throw Error('Сначала заверши показ')
    const source = fromGroup(g)
    return source
  }
  if (data.action === 'report') {
    const run = s.runs.find((x) => x.id === data.world)
    const target = run?.groups[data.index]
    if (!run || !target || target.demo.audit !== data.token || target.b.s.removed)
      throw Error('Урок уже изменился')
    if (data.model) {
      if (run.teacher != null || target.demo.practice.remaining || target.merges !== data.merges)
        throw Error('Популяция уже изменилась. Повтори проверку.')
      const demo = target.demo
      const b = create(target.b.s, { seed: 1 }, data.model.weights)
      replace(run, data.index, b)
      target.demo = demo
      target.merges = data.merges
    }
    target.demo.training = data.training
    dirty = true
    queueSave()
    return
  }
  if (data.action === 'attach') {
    if (!g || g.b.s.removed) throw Error('Популяция уже снята')
    g.lineage = data.id
  } else if (data.action === 'remove') {
    if (!g || w.teacher != null) throw Error('Сначала заверши показ')
    command(s, { op: 'remove', index: data.index })
  } else if (data.action === 'add') {
    const nets = data.items.map((item: any) => {
      const spec = structuredClone(item.model.spec)
      if (
        item.count != null &&
        (!Number.isInteger(item.count) || item.count < 0 || item.count > (lab ? labCapacity(tech) : 24))
      )
        throw Error('Превышен лимит юнитов для вида')
      spec.population = spec.seeded = 1
      delete spec.removed
      return lab ? unpack({ ...item.model, spec }, tech) : create(spec, w.rng, item.model.weights)
    })
    for (const [i, b] of nets.entries()) {
      b.s.population = data.items[i].count ?? 1
      b.s.seeded = data.items[i].quota ?? b.s.population
      release(w, b)
      w.groups.at(-1)!.demo.trained = !data.items[i].fresh
      w.groups.at(-1)!.overrides = { ...data.items[i].overrides }
      w.groups[w.groups.length - 1].lineage = data.items[i].id
    }
    s.paused = true
  } else if (data.action === 'design') {
    const m = data.message
    const source = g?.b ?? savedNet(data.parent) ?? reference(m.weights)
    const transfer = source && canInherit(source.s, m.spec)
    if (source && !transfer && !data.accept) return { reset: true }
    const b = transfer
      ? inherit(source, m.spec)
      : create(m.spec, { seed: crypto.getRandomValues(new Uint32Array(1))[0] })
    if (lab) validateSpecies(b.s, tech)
    const extended =
      transfer &&
      (source.s.wires.length !== b.s.wires.length || source.s.outputs.length !== b.s.outputs.length)
    return {
      model: JSON.parse(exportModel(b)),
      id: g?.lineage ?? data.parent?.id,
      fresh: !transfer,
      extended,
    }
  } else if (data.action === 'recover') {
    return w.groups.filter((g) => g.b.s.removed).map(fromGroup)
  }
  dirty = true
  queueSave()
  return true
}
import courierModel from '../protocol/courier.json'
function receive(m: Request) {
  if (m.op === 'library') {
    if (m.data.action === 'science' && m.data.plan && !m.data.preview && !m.data.saved) {
      void persist().then((ok) =>
        ok
          ? receive({ ...m, data: { ...m.data, saved: true } })
          : postMessage({ type: 'library', key: m.key, error: 'Не удалось сохранить исходный мир' }),
      )
      return
    }
    try {
      const value = shelf(m.data)
      const reply = () => postMessage({ type: 'library', key: m.key, value })
      if (['add', 'remove', 'attach'].includes(m.data.action))
        void persist().then((ok) =>
          ok
            ? reply()
            : postMessage({
                type: 'library',
                key: m.key,
                error: 'Изменения только в памяти. Не удалось записать на устройство.',
              }),
        )
      else reply()
    } catch (e) {
      postMessage({ type: 'library', key: m.key, error: String(e) })
    }
    return
  }
  if (m.op === 'tuning') {
    try {
      const result = tune(s, m, lab ? tech : undefined)
      if (m.copy) {
        dirty = true
        queueSave()
      }
      postMessage({ type: 'tuning', ...result })
    } catch (e) {
      postMessage({ type: 'tuning', error: String(e) })
    }
    return
  }
  if (m.op === 'previewLesson' || m.op === 'confirmLesson') {
    try {
      const access = lab ? tech : undefined
      if (m.op === 'previewLesson') {
        const report = planner.preview(s, m.index, m.proposal, crypto.randomUUID(), access)
        postMessage({ type: 'lessonPreview', report })
      } else {
        planner.confirm(s, m.ticket, access)
        last = measured = performance.now()
        acc = actual = steps = 0
        dirty = true
        queueSave()
        postMessage({ type: 'lessonCreated' })
      }
    } catch (e) {
      postMessage({ type: 'lessonError', message: e instanceof Error ? e.message : 'Ошибка плана' })
    }
    return
  }
  if (m.op === 'leaveLab') {
    command(s, { op: 'hidden' })
    dirty = true
    clearTimeout(pendingSave)
    void persist().then((ok) => postMessage({ type: 'leaveReady', ok: !!ok }))
    return
  }
  if (m.op === 'syncAccess') {
    if (lab)
      void fetch('/api/me')
        .then((r) => r.json())
        .then((a) => {
          if (Array.isArray(a.tech)) {
            tech = a.tech
            migoDiscovered = a.migoDiscovered === true
            dirty = true
            postMessage({ type: 'access', tech, uid: a.uid, name: a.name, migoDiscovered })
          }
        })
        .catch(() => status('Не удалось обновить исследования', true))
    return
  }
  try {
    if (lab) {
      const locked = (id: string) => !tech.includes(id)
      if (
        ((m.op === 'wallLab' || (m.op === 'place' && m.kind === 'wall')) && locked('walls')) ||
        (m.op === 'selfLearning' &&
          ((m.settings?.mirror !== undefined && locked('mirror')) ||
            (m.settings?.rotate !== undefined && locked('rotate')))) ||
        (m.op === 'practice' &&
          ((m.mirror !== undefined && locked('mirror')) ||
            (m.augment !== undefined && locked('rotate')) ||
            ((m.remaining || m.options?.steps != null) && locked('repeat')))) ||
        (m.op === 'lesson' && m.interval !== undefined && locked('interval')) ||
        (m.op === 'env' &&
          ((m.enabled === true && locked('parallel') && m.key !== s.runs[s.active].id) ||
            (m.side !== undefined && m.side !== 1600 && locked('geometry')))) ||
        ((m.op === 'knob' || m.op === 'world') &&
          ['matFloor', 'oreCap', 'growEvery', 'newEvery', 'cluster', 'autoOre'].includes(m.key) &&
          locked('density')) ||
        (m.op === 'generate' &&
          ((m.side !== 1600 && locked('geometry')) ||
            (m.recipe.resources !== 1 && locked('density')) ||
            (!['поиск', 'доставка'].includes(m.recipe.template) && locked('walls')) ||
            ((m.recipe.seed !== 731 || m.recipe.types.join() !== '0,1,2,3,4,5') &&
              locked('procedural'))))
      )
        throw Error('Сначала открой эту настройку в исследованиях')
      if (m.op === 'publish') {
        const b = s.runs[s.active].groups[m.index].b
        validateSpecies(b.s, tech)
        postMessage({ type: 'publication', text: exportModel(b) })
        return
      }
      if (
        ((m.op === 'quota' || m.op === 'cap') && m.value > labCapacity(tech)) ||
        (m.op === 'release' && m.spec.population > labCapacity(tech))
      )
        throw Error('Превышен лимит юнитов для вида')
      if (m.op === 'release') validateSpecies(m.spec, tech)
      if (m.op === 'equipment')
        validateSpecies({ ...s.runs[s.active].groups[m.index].b.s, kit: m.kit }, tech)
      if (
        m.op === 'import' ||
        m.op === 'reference' ||
        (m.op === 'env' && m.add === 'arena') ||
        (m.op === 'drill' && m.fresh)
      )
        throw Error('Для свободных опытов откройте песочницу')
    }
    if (
      comparing &&
      [
        'hidden',
        'stop',
        'import',
        'compare',
        'networks',
        'restart',
        'clearWorld',
        'env',
        'wallLab',
        'teach',
      ].includes(m.op)
    ) {
      comparisons.delete(comparing.group)
      comparing = undefined
      dirty = true
    }
    if (m.op === 'teach' || m.op === 'rollback') {
      for (const group of s.runs[s.active].groups) comparisons.delete(group)
    }
    if (m.op === 'compare') {
      const g = s.runs[s.active].groups[m.index]
      if (m.materials && g?.demo.backup) {
        comparing = {
          group: g,
          test: m.wall
            ? compareWalls(g.demo.backup, g.b, m.longWall)
            : compareDelivery(g.demo.backup, g.b, m.materials === 6 ? 6 : 64),
        }
        comparisons.set(g, 'Сравнение…')
      }
      dirty = true
      return
    }
    if (m.op === 'export' || m.op === 'checkpoint') {
      const g = m.op === 'export' ? s.runs[s.active].groups[m.index] : null
      const previous = m.op === 'export' && m.previous
      if (previous && !g?.sharing?.previous) throw Error('Нет предыдущей сети')
      const b = g && previous ? { ...g.b, p: g.sharing!.previous! } : g?.b
      postMessage({
        type: 'download',
        name: b ? b.s.name + (previous ? '-previous' : '') + '.model.json' : 'diep.checkpoint.json',
        text: b ? exportModel(b) : checkpoint(s),
      })
      return
    }
    const was = s.paused
    if (m.op === 'import') {
      s = importFile(m.text, s)
      s.paused = true
    } else {
      const w = s.runs[s.active]
      const index =
        m.op === 'practice'
          ? m.index
          : m.op === 'teach'
            ? w.tanks.find((t) => t.id === m.id)?.species
            : undefined
      let g = index == null ? undefined : w.groups[index]
      watchLaboratory(w)
      const previous = w.groups[w.tanks.find((t) => t.id === w.teacher)?.species ?? -1]?.demo.backup
      // A pending exam pauses the session when it opens. Open it before applying
      // an explicit resume so the selected map can continue once the exam finishes.
      if ((was || !w.enabled) && (m.op === 'start' || (m.op === 'pause' && m.paused !== true) ||
          (m.op === 'speed' && m.speed > 0))) startPendingExam(true)
      command(s, m, m.op === 'restart' || m.op === 'practice' || m.op === 'selfLearning' ? accessIds() : undefined)
      const active = s.runs[s.active]
      if (active !== w) background.delete(active)
      if (m.op === 'env' && m.enabled !== undefined) {
        const target = s.runs.find(run => run.id === m.key)
        if (target && target !== active) {
          if (m.enabled) background.add(target)
          else background.delete(target)
        }
      }
      if (m.op === 'wallLab' || m.op === 'drill') {
        const source = w.groups[m.index]
        g = active.groups[0]
        if (active !== w && source && !(m.op === 'drill' && m.fresh)) {
          g.demo.trained = true
          g.demo.options = source.demo.options
        }
      }
      if (m.op === 'lesson' && m.record)
        g = active.groups[active.tanks.find((t) => t.id === active.teacher)?.species ?? -1]
      const recording =
        g &&
        g.demo.backup &&
        g.demo.backup !== previous &&
        active.teacher != null &&
        active.lessonSettings.record &&
        ['teach', 'lesson', 'drill', 'wallLab'].includes(m.op)
      const manual = m.op === 'practice' && (m.review || m.remaining) && g?.demo.practice.remaining
      if (g && (recording || manual)) {
        const d = g.demo
        if (recording) begin(g, d.options ?? {}, accessIds(), d.trained || !!d.count || !!g.merges)
        d.audit = undefined
        d.training = { risk: true, summary: 'Навыки не проверены' }
        if (recording && d.report) sent.add(d.report)
      }
      if (m.op === 'release' && typeof (m as any).parentIndex === 'number') {
        const groups = s.runs[s.active].groups
        groups[groups.length - 1].demo.trained = true
        groups[groups.length - 1].lineage = groups[(m as any).parentIndex]?.lineage
      }
    }
    if (s.paused !== was || m.op === 'env' || m.op === 'clearWorld') {
      last = measured = performance.now()
      acc = actual = steps = 0
    }
    if (
      m.op === 'save' ||
      m.op === 'stop' ||
      m.op === 'import' ||
      m.op === 'clearWorld' ||
      m.op === 'hidden' ||
      (s.paused && !was)
    ) {
      clearTimeout(pendingSave)
      void persist()
    } else if (
      !['drive', 'marker', 'control', 'manual', 'inspect', 'speed', 'pause', 'start'].includes(m.op)
    )
      queueSave()
    dirty = true
  } catch (e) {
    status(String(e), true)
  }
}
async function boot() {
  try {
    let name = 'diep-local'
    if (lab) {
      const res = await fetch('/api/me')
      if (!res.ok) throw Error('Войдите в колонию')
      const a = await res.json()
      if (a.onboarding) {
        postMessage({ type: 'onboarding' })
        return
      }
      tech = a.tech
      migoDiscovered = a.migoDiscovered === true
      userId = a.uid
      postMessage({
        type: 'access',
        tech,
        migoDiscovered,
        uid: a.uid,
        name: a.name,
      })
      libraryName = 'expedition-' + (a.uid ?? a.owner) + '-' + a.name + '-'
      name = a.uid ? 'lab-v7-' + a.uid : libraryName + lab[1]
    }
    if (location.origin === 'http://localhost:4181') {
      name = 'terrain-v2-' + name
      if (lab) libraryName = 'terrain-v2-' + libraryName
    }
    db = await openDB(name)
    const saved = await load(db)
    if (saved) {
      s = saved
      for (const run of s.runs)
        for (const g of run.groups) g.demo.trained ??= !!g.lineage || !!g.demo.count || !!g.merges
    } else if (lab) {
      const b = unpack(await (await fetch('/api/model/' + lab[1])).json(), tech)
      b.s.population = b.s.seeded = 1
      const w = world(427, 'expedition', 'Колония · ' + b.s.name, [b])
      w.home = { x: 800, y: 800 }
      for (const f of w.sheet.factors) {
        f.on = f.key === 'matFloor'
        if (f.on) f.value = f.max
      }
      w.groups[0].demo.trained = true
      if (userId) w.groups[0].lineage = 'pub:' + lab[1]
      spawn(w, 0, w.home)
      s.runs = [w]
    }
    postMessage({ type: 'shelfReady', libraryName, name })
  } catch {
    if (lab) {
      status('Не удалось открыть колонию. Вернитесь на арену и войдите в аккаунт.', true)
      return
    }
    status('Локальные сохранения недоступны. Используйте экспорт.', true)
  }
  started = true
  publish()
  loop()
}
const pending: Request[] = []
self.onmessage = (
  event: MessageEvent<
    | Request
    | { op: 'writerVisibility'; visible: boolean }
    | { op: 'render'; enabled: boolean }
    | { op: 'focus'; id: number | null }
    | { op: 'diagnosticStart'; run: string; id: number; tick: number; nonce: number }
  >,
) => {
  if (event.data.op === 'diagnosticStart') {
    const { run, id, tick, nonce } = event.data
    const start = recordedStart(s.runs[s.active], run, id, tick)
    postMessage({type:'diagnosticStart', nonce, start})
    return
  }
  if (event.data.op === 'writerVisibility') {
    void waitForWriter(event.data.visible)
    return
  }
  if (event.data.op === 'focus') {
    focused = event.data.id
    dirty = true
    return
  }
  if (event.data.op === 'render') {
    drawing = event.data.enabled
    dirty = true
    return
  }
  if (!started) {
    if (event.data.op === 'hidden' && writer !== 'held') return
    if (pending.length < 100) pending.push(event.data)
    return
  }
  receive(event.data)
}
// Only visible tabs queue for a world. Once acquired, keep the lock for the
// worker's lifetime, including background saves and the final navigation save.
let writer: AbortController | 'held' | undefined
async function waitForWriter(visible: boolean) {
  if (!navigator.locks || writer === 'held') return
  if (!visible) {
    writer?.abort()
    writer = undefined
    return
  }
  if (writer) return
  writer = new AbortController()
  const { signal } = writer
  const notice = setTimeout(() => postMessage({ type: 'worldWait', waiting: true }), 1200)
  try {
    await navigator.locks.request(lab ? 'colony-writer' : 'diep-writer', { signal }, async () => {
      clearTimeout(notice)
      if (signal.aborted) return
      writer = 'held'
      postMessage({ type: 'worldWait', waiting: false })
      await boot()
      if (!started) return
      for (const m of pending) receive(m)
      pending.length = 0
      await new Promise(() => {})
    })
  } catch {
    if (!signal.aborted) status('Не удалось открыть локальный мир. Попробуйте ещё раз.', true)
  } finally {
    clearTimeout(notice)
  }
}
if (!navigator.locks) {
  status('Сохранение недоступно без HTTPS или localhost. Используйте экспорт.', true)
  started = true
  publish()
  loop()
}
