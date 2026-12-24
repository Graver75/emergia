import { chosenDesign, copyComparison, crewEditor, lessonEditor, lessonTelemetry, normalizeStage, validateProgram } from './lessonEditor'
import { reviewPanel } from './courseExam'
import { courseFeedback } from './courseFeedback'
import { scoringSummary } from '../assistant/lessonRules'
import { cosIcon } from './cosmos'
import { routeCost } from '../assistant/science'
import { checkLabel } from '../assistant/checks'
import { research, tests } from '../beta/tree'

let results = []
let lastActive = ''
let updateBadge
let lessonBadge
let lastLesson = ''
let lastResult = ''
const refreshCourse = new WeakMap()
export function trackCourses(rows) {
  results = rows
  const active = rows.find((x) => x.active)
  const key = active ? [active.id, active.index, active.env, active.passed, active.training, active.rewardsEnabled, active.demonstrations, active.review?.status, active.review?.done, active.outdated, JSON.stringify(active.rules)].join(':') : ''
  const changed = key !== lastActive
  if (changed) {
    lastActive = key
    updateBadge?.(active)
  }
  const line = active ? resultLine(active) : ''
  if (!changed && line === lastResult) return
  lastResult = line
  const dialog = document.getElementById('science')
  if (!dialog?.open) return
  for (const card of dialog.querySelectorAll('.mentorPlan')) {
    if (changed || card.dataset.task === active?.id) refreshCourse.get(card)?.(changed, active, line)
  }
}
function escortStatus(progress) {
  const { escort, steps, index, value } = progress
  const kind = steps[index]
  if (escort.remaining > 0) return 'Метка через ' + Math.ceil(escort.remaining) + ' с'
  if (kind === 'escort') return 'Рядом ' + escort.min + '–' + escort.max + ' ед. · ' +
    (Math.floor(value * 10) / 10).toLocaleString('ru-RU') + '/' + escort.hold + ' с'
  if (kind === 'regroup') return 'К оператору · ' + escort.min + '–' + escort.max + ' ед.'
  return checkLabel(kind)
}
export function trackLesson(progress) {
  if (!lessonBadge) return
  const count = progress?.steps.length
  if (!count) {
    if (lastLesson) lessonBadge.hidden = true
    lastLesson = ''
    return
  }
  const { passed, steps, escort } = progress
  const showing = !passed && (escort?.showing || progress.demoIndex != null)
  const { index, value } = showing ? { index: escort?.demoIndex ?? progress.demoIndex, value: escort?.demoValue ?? 0 } : progress
  const step = passed ? count : Math.min(count, index + 1)
  const done = passed || index === count ? '' : steps[index]
  const amount = !passed && value > 0 ? Math.floor(value * 10) / 10 : 0
  const status = !passed && escort && (done ? escortStatus({ steps, index, value, escort }) : 'Показ завершён')
  const key = [steps.join('|'), index, amount, passed, showing, status, escort?.marked].join(':')
  if (key === lastLesson) return
  lastLesson = key
  lessonBadge.hidden = false
  lessonBadge.classList.toggle('passed', passed)
  const label = passed ? '✓ Цель на карте' : checkLabel(done)
  const current = amount ? (done.startsWith('deliver ') ? ' · рекорд ' : ' · уже ') + amount.toLocaleString('ru-RU') : ''
  lessonBadge.firstChild.textContent = (showing ? 'Показ ' : '') + step + '/' + count
  lessonBadge.lastChild.textContent = status || label + current
  if (status) {
    lessonBadge.dataset.escort = done.startsWith('deliver') ? 'home' : escort.marked ? 'marker' : 'pilot'
    const fraction = (index + (done === 'escort' ? amount / escort.hold : 0)) / count
    lessonBadge.style.setProperty('--route-progress', Math.min(1, fraction) * 100 + '%')
  } else delete lessonBadge.dataset.escort
  lessonBadge.title = steps.map((s, i) => (i + 1) + '. ' + checkLabel(s)).join('\n')
}
export function courseShortcut(open, button, resume) {
  const b = button('План', () => resume(results.find((x) => x.active)))
  b.id = 'labCourse'
  b.hidden = true
  lessonBadge = el('div', '')
  lessonBadge.id = 'labLesson'
  lessonBadge.hidden = true
  lessonBadge.setAttribute('role', 'status')
  lessonBadge.append(el('b', ''), el('strong', ''))
  open.after(b, lessonBadge)
  updateBadge = (active) => {
    b.hidden = !active
    if (!active) return
    const state = active.review?.status
    const r = active.review
    const wins = r?.skills.reduce((sum,skill)=>sum+skill.trials.filter(v=>v.passed).length,0)
    b.dataset.state = active.outdated ? 'old' : state ?? ''
    b.textContent = state === 'running' ? 'Проверка · '+r.done+'/'+r.total
      : state === 'error' ? 'Ошибка проверки'
      : state ? (active.outdated ? 'Прошлый итог' : state==='passed' ? '✓ Зачёт' : state==='unclear' ? 'Пока неясно' : 'Разбор')+' · '+wins+'/'+r.total
      : 'План ' + (active.index + 1) + '/' + active.count
    b.title = active.review ? 'Посмотреть проверку навыков' : 'Показать ход обучения'
  }
  updateBadge(results.find((x) => x.active))
}
const el = (tag, cls, value) => {
  const x = document.createElement(tag)
  x.className = cls
  if (value) x.textContent = value
  return x
}
const labels = {
  research: 'Исследование',
  design: 'Конструктор',
  lesson: 'Урок',
  check: 'Проверка',
  prep: 'Подготовка',
}
const targets = new Map()
function demonstrationGoal(id, index, step) {
  const key = 'emergia:plan:demos:' + id + ':' + index
  let min = step.demoOnly ? 1 : 0
  const max = step.draft ? 20 : 99
  let saved = targets.get(key)
  try { saved ??= localStorage.getItem(key) } catch {}
  const row = el('div', 'mpDemos')
  const field = el('input', '')
  field.type = 'number'
  field.min = String(min)
  field.max = String(max)
  field.inputMode = 'numeric'
  field.setAttribute('aria-label', 'План показов · ' + step.title)
  const status = el('small', '')
  const less = el('button', '', '−'), more = el('button', '', '+')
  less.type = more.type = 'button'
  less.setAttribute('aria-label', 'Уменьшить число показов')
  more.setAttribute('aria-label', 'Увеличить число показов')
  function set(value, store = true) {
    const n = Math.min(max, Math.max(min, Math.round(Number(value) || 0)))
    field.value = String(n)
    less.disabled = n === min
    more.disabled = n === max
    status.textContent = step.demonstrations == null ? 'План' :
      n ? 'Записано ' + step.demonstrations + ' из ' + n : 'Без обязательных показов'
    if (step.draft) {
      step.draft.shows = n
      if (store) step.changed()
    } else if (store) {
      targets.set(key, n)
      try { localStorage.setItem(key, String(n)) } catch {}
    }
  }
  less.onclick = () => set(+field.value - 1)
  more.onclick = () => set(+field.value + 1)
  field.onchange = () => set(field.value)
  row.mode = draft => {
    min = draft.demoOnly ? 1 : 0
    field.min = String(min)
    set(draft.shows, false)
  }
  set(step.draft?.shows ?? saved ?? 1, false)
  const label = el('div', '')
  label.append(el('b', '', 'Ручные показы'), status)
  row.append(label, less, field, more)
  return row
}
function shell(t, title, steps, button, edit) {
  const card = el('article', 'mentorPlan')
  card.dataset.task = t.id
  const head = el('div', 'mpHead')
  const icon = el('span', 'mpIcon')
  icon.innerHTML = cosIcon('plan', 19)
  const done = steps.filter((x) => x.done).length
  const tick = steps.findIndex((x) => !x.done)
  head.append(icon, el('b', '', 'План развития'), el('strong', '', done + ' / ' + steps.length))
  const bar = el('div', 'mpBar')
  bar.setAttribute('aria-label', 'Выполнено шагов ' + done + ' из ' + steps.length)
  const list = el('ol', 'mpList')
  steps.forEach((s, i) => {
    const state = s.done ? 'done' : i === tick ? 'now' : 'later'
    bar.append(el('span', state))
    const row = el('li', state)
    const details = el('details', '')
    details.open = i === tick || !!s.live
    const line = el('summary', '')
    const body = el('div', 'mpBody')
    body.append(
      el('small', '', (s.method || labels[s.kind]) + (s.status ? ' · ' + s.status : '')),
      el('b', '', s.title),
    )
    if (s.result) body.append(el('span', 'mpResult', s.result))
    line.append(el('span', 'mpDot', s.done ? '✓' : String(i + 1)), body)
    details.append(line)
    if (s.feedback) details.append(s.feedback)
    const settings = s.feedback ? el('details','mpPracticeOptions') : details
    if (s.feedback) {
      settings.append(el('summary','','Цели, награды и ручные показы'))
      details.append(settings)
    }
    settings.append(el('p', 'mpRoute', s.detail))
    if (s.kind === 'lesson') settings.append(demonstrationGoal(t.id, i, s))
    if (s.editor) details.append(s.editor)
    if (s.telemetry) details.append(s.telemetry)
    if (s.panel) details.append(s.panel)
    if (s.actions?.length) {
      const actions = el('div', 'mpActions')
      for (const [label, fn] of s.actions) actions.append(button(label, fn))
      if (s.kind === 'prep') actions.append(el('small', 'mpEditHint', 'Открыть в конструкторе'))
      details.append(actions)
    }
    row.append(details)
    list.append(row)
  })
  const foot = el('div', 'mpFoot')
  foot.append(
    el(
      'span',
      '',
      done === steps.length ? 'Все этапы пройдены' : 'Шаг ' + (tick + 1) + ' из ' + steps.length,
    ),
    button('Изменить план', edit),
  )
  card.append(head, el('h3', '', title), bar, list, foot)
  return card
}
function price(material, spores) {
  const parts = []
  if (material > 0)
    parts.push(
      material.toLocaleString('ru-RU', { maximumFractionDigits: 2, roundingMode: 'ceil' }) + ' ◆',
    )
  if (spores > 0) {
    const form = new Intl.PluralRules('ru').select(spores)
    parts.push(spores + (form === 'one' ? ' спора' : form === 'few' ? ' споры' : ' спор'))
  }
  return parts.join(' · ')
}
function researchBudget(card, ids, tech, resources) {
  // An older saved plan may reference a technology that no longer exists.
  if (!ids.length || ids.some((id) => !research.some((t) => t.id === id))) return
  const { steps, total, spores } = routeCost(ids, tech)
  const box = el('div', 'mpBudget')
  const line = el('div', '')
  line.append(el('span', '', 'На исследования'), el('b', '', price(total, spores) || 'Бесплатно'))
  box.append(line)
  if (resources) {
    const need = price(total - resources.bank, spores - resources.spores)
    if (need) box.append(el('span', 'mpShort', 'Не хватает в банке · ' + need))
  }
  const passed = new Set(resources?.passed?.map((key) => tests[key]))
  const trials = new Map()
  for (const { name, oneOf } of steps) {
    if (!oneOf.length || oneOf.some((test) => passed.has(test))) continue
    const key = oneOf.join(' · ')
    if (!trials.has(key)) trials.set(key, [])
    trials.get(key).push(name)
  }
  if (trials.size) {
    const detail = el('details', '')
    detail.append(el('summary', '', resources ? 'Нужны испытания' : 'Условия испытаний'))
    for (const [options, names] of trials) {
      detail.append(el('strong', '', names.join(', ') + ' · одно из условий'), el('div', '', options))
    }
    box.append(detail)
  }
  card.querySelector('.mpBar').after(box)
}
export function projectCard(
  t,
  project,
  { button, tech, edit, toggle, study, draft, build, train, resources },
) {
  const combat = project.title === 'Боевой юнит с курсовой пушкой'
  const steps = project.steps.map((s, i) => {
    const studyStep = s.kind === 'research'
    const done = studyStep ? tech.includes(s.tech) : !!s.done
    const actions = []
    if (studyStep) actions.push(['К исследованию', () => study(s.tech)])
    else {
      if (s.kind === 'design' && build) actions.push(['Конструктор', build])
      if (s.kind === 'lesson' && combat && train) actions.push(['К практике боя', train])
      else if (s.kind === 'lesson' && tech.includes('mentorMaps'))
        actions.push(['Подготовить урок', () => draft(s)])
      actions.push([done ? 'Снять отметку' : 'Отметить готовым', () => toggle(i, !done)])
    }
    const method = s.kind === 'lesson' ? (s.demoOnly ? 'Только показ' : 'Показ + самообучение') : ''
    return { ...s, method, done, actions, status: done ? (studyStep ? 'изучено' : 'твоя отметка') : '' }
  })
  const card = shell(t, project.title, steps, button, edit)
  const pending = steps.filter((s) => s.kind === 'research' && !s.done).map((s) => s.tech)
  researchBudget(card, pending, tech, resources)
  return card
}
function resultLine(r) {
  const parts = [r.seconds + ' с']
  if (r.escort) {
    const p = r.progress
    if (p?.escort?.showing) parts.push('Ручной показ · без зачёта')
    else if (p?.escort && !p.passed) parts.push((p.index + 1) + '/' + p.steps.length + ' · ' + escortStatus(p))
    if (r.cuts) parts.push('Распилено ' + r.cuts)
    if (r.picked > 0) parts.push('Собрано ' + r.picked.toFixed(1) + ' ◆')
    if (r.delivered > 0) parts.push('Доставлено ' + r.delivered.toFixed(1) + ' ◆')
    return parts.join(' · ')
  }
  if (r.goal === 'mining') parts.push('Распилено ' + r.cuts)
  if (r.followMarker || r.goal === 'wall')
    parts.push(r.reached ? 'Метка достигнута' : 'До метки ещё не дошёл')
  if (r.goal === 'pickup' || r.returnHome) parts.push('Собрано ' + r.picked.toFixed(1) + ' ◆')
  if (r.goal === 'delivery' || r.returnHome)
    parts.push((r.returnHome ? 'Полным мешком ' : 'Доставлено ') + r.delivered.toFixed(1) + ' ◆')
  return parts.join(' · ')
}
export function courseCard(t, report, options) {
  const latest = results.find(r=>r.id===t.id && r.active) ?? results.findLast(r=>r.id===t.id)
  const draft = { ...report, stages:(latest?.programStages ?? report.stages).map(normalizeStage) }
  const card = buildCourse(t, draft, options)
  refreshCourse.set(card, (changed, active, line) => {
    // The timer and counters change much more often than the steps or their actions.
    if (!changed) {
      const step = card.querySelector('.mpList').children[active.index + 1]
      step?.querySelector('.mpFeedback')?.refresh?.(active)
      step?.querySelector('.mpTelemetry')?.refresh?.(active)
      const result = step?.querySelector('.mpResult')
      if (result && result.textContent !== line) result.textContent = line
      return
    }
    const updated = buildCourse(t, draft, options, card)
    for (const selector of ['.mpCrew','.mpCompare']) {
      const current = card.querySelector(selector)
      if (current?.open) updated.querySelector(selector)?.replaceWith(current)
    }
    const previous = card.querySelectorAll('.mpList > li > details')
    updated.querySelectorAll('.mpList > li > details').forEach((details, i) => {
      const old = previous[i]
      const editor = old?.querySelector('.mpEditor')
      if (editor?.open) details.querySelector('.mpEditor')?.replaceWith(editor)
      const opts = details.querySelector('.mpPracticeOptions')
      if (opts) opts.open = !!old?.querySelector('.mpPracticeOptions')?.open
      const next = details.parentNode.className === 'now' && old?.parentNode.className !== 'now'
      details.open = old?.open || next || (active?.id === t.id && active.index + 1 === i && !!active.review)
    })
    card.replaceChildren(...updated.childNodes)
  })
  return card
}
function buildCourse(t, report, { button, edit, stage:preview, editCopy, back, unit, coach, tech, source, lead, roster, show, dirty }, host) {
  const runs = results.filter((x) => x.id === t.id)
  const final = runs.findLast(r => r.review?.final || r.finalRetry)
  const active = runs.find(r=>r.active) ?? runs.at(-1)
  const live = active?.active && roster.find((member) => member.index === 0)?.spec
  if (live && source) {
    report = { ...report, setup: chosenDesign(source, live) }
    unit = live.name
  }
  const current = report.stages[active?.index ?? 0]
  const goal = () => {
    const goals = new Map()
    if (!current.adaptive.replace) goals.set('base',[current.criterion || current.title])
    for (const [i,r] of current.adaptive.rules.entries()) {
      if (!r.required) continue
      const key = r.either ? 'group:'+r.either : i
      if (!goals.has(key)) goals.set(key,[])
      goals.get(key).push(r.title)
    }
    return [...goals.values()].map(options=>options.join(' или ')).join(' · ') || 'Добавь обязательное условие'
  }
  const changed = (rosterChanged=false) => {
    dirty?.(report.stages)
    const root = host ?? card
    if (rosterChanged) for (const field of root.querySelectorAll('.mpWho')) field.update()
    root.querySelector('.mpObjective b').textContent = goal()
    root.querySelector('.mpHint').textContent = active
      ? 'Черновик изменён. Для применения подготовь новую карту. В текущем заезде действуют прежние условия.'
      : 'Черновик изменён. Проверь настройки на схеме карты перед открытием.'
  }
  const crew = crewEditor(report.stages, {unit,tech,lead,roster,run:active,changed})
  const stage = (s,i,retry,revise=false,routeOnly=false) => {
    // A corrective map keeps the exam that produced the finding. Editing the
    // criteria is a separate action and must not silently change a retry.
    const program = retry?.programStages && !revise ? structuredClone(retry.programStages) : validateProgram(report.stages,tech)
    return preview(retry && !revise ? structuredClone(s) : program[i], i, retry, program, revise, routeOnly)
  }
  const approved = r => r?.review ? r.review.status === 'passed' && !r.outdated : r?.passed && !r.program
  const chosen = report.setup.chosen
  const steps = [
    {
      title: (chosen ? 'Учебная копия · ' : 'Подготовить копию · ') + unit,
      kind: 'prep',
      panel: source && report.setup.spec ? copyComparison(source,report.setup) : null,
      done: !!runs.length,
      status: runs.length ? 'копия создана' : chosen ? 'из конструктора' : 'перед стартом',
      actions: !runs.length && editCopy
        ? [[chosen ? 'Редактировать копию' : 'Применить', () => editCopy(report.stages)]]
        : [],
      detail: chosen
        ? 'Эта конфигурация используется во всех этапах. Веса переходят из урока в урок.'
        : (report.setup.notes.length
          ? 'Добавим на копии ' + report.setup.notes.join(', ') + '. '
          : 'Подключённые входы и команды подходят. ') +
        (report.setup.reset ? 'Изменение схемы потребует новых весов. ' : '') +
        'Исходный вид останется без изменений.',
    },
  ]
  for (const [i, s] of report.stages.entries()) {
    const run = runs.find(x=>x.index === i && x.active) ?? runs.findLast((x) => x.index === i)
    const skill = final?.review?.skills.find(x=>x.index===i)
    const done = skill && ['passed','failed'].includes(final.review.status) ? skill.passed && !final.outdated : approved(run)
    const state = run?.review?.status
    const prior = runs.findLast((x) => x.index === i - 1)
    const actions = []
    if (!run && (!i || approved(prior))) {
      if (i && !prior.active) actions.push(['К предыдущей карте', () => back(prior)])
      else actions.push([i ? 'Продолжить с этими весами' : 'Посмотреть первую карту', () => stage(s, i)])
    }
    if (run) actions.push([run.active ? 'Вернуться к уроку' : 'Открыть карту этапа', () => back(run)])
    if (run?.active && state !== 'running') {
      actions.push(['Траектория показа',()=>stage(run.programStages?.[i] ?? s,i,run,false,true)])
      actions.push([state ? 'Проверить ещё раз' : i===report.stages.length-1 ? 'Проверить весь план' : 'Проверить навык',
        () => window.speciesTree.science({exam:run.program ? true : report.stages,task:t.id,env:run.env})])
      actions.push(['Подготовить новую карту',()=>stage(s,i,run,true)])
      actions.push(['Разобрать с ИИ',()=>coach(run)])
      if (run.rules?.fullPickup || run.rules?.drillFull) {
        actions.push(['Убрать штрафы за полный мешок',async ()=>{
          const rpc = args=>window.speciesTree.science({lessonContext:true,index:0,...args})
          const v = await rpc({})
          if (v.env !== run.env) throw Error('Открой карту нужного этапа')
          await rpc({env:run.env,task:t.id,before:v.values,patchRules:{fullPickup:0,drillFull:0}})
        }])
      }
    }
    const mining = s.goal === 'mining' && s.escort?.mode !== 'follow'
    const demoOnly = !!s.demoOnly
    const method = run?.training === false ? 'Обучение выключено'
      : demoOnly ? 'Только показ · награды выключены'
      : 'Показ + самообучение'
    const fees = run?.rules ?? s.scoring
    const hint = !mining || demoOnly || run?.training === false || (!run && s.warning?.includes('руду под пилой')) ? '' : run?.oreSensor === false
      ? 'Нет входа «Руда». Для обучения подходу подключи его в круге или куполе.'
      : (s.escort ? 'Во время распила в целевой зоне' : 'Для видимой руды') +
        ' · подход ' + (fees?.approachOre === 0 ? 'без бонуса' : 'даёт очки') + ', отход ' +
          (fees?.awayOre === 0 ? 'без штрафа.' : 'снимает очки.')
    steps.push({
      title: s.title,
      method, demoOnly, draft:s, changed,
      editor: lessonEditor(s,{button,spec:report.setup.spec ?? source,labels:crew.labels,changed,run,tech}),
      telemetry:run && (run.crewState || run.adaptive?.rules?.length) && lessonTelemetry(run,button,show),
      demonstrations: run?.demonstrations ?? 0,
      kind: 'lesson',
      done: !!done,
      feedback: run && (run.passed || run.review) && courseFeedback(run,s),
      panel: run?.review && reviewPanel(run,run.programStages ?? report.stages,button,stage),
      status: state==='running' ? 'идёт проверка' : state==='error' ? 'проверка прервана'
        : state==='unclear' ? 'пока неясно' : run?.outdated ? 'обнови проверку' : skill && !skill.passed ? 'повторить навык' : state==='failed' && !run.review.final ? 'нужен повтор'
        : done ? (state || skill ? 'зачёт' : 'цель достигнута') : run?.active ? 'на карте'
        : !run && i && !approved(prior) ? 'после этапа ' + i : '',
      live: !!actions.length && (!run || run.active),
      detail: [s.criterion, hint, scoringSummary(run ? Object.fromEntries(Object.keys(s.scoring ?? {}).map(k=>[k,run.rules?.[k]])) : s.scoring),
        run && mining && !demoOnly ? 'При полном мешке · подбор ' + (run.rules?.fullPickup ? '−'+run.rules.fullPickup+' за кусочек' : 'без штрафа') +
          ', пила ' + (run.rules?.drillFull ? '−'+run.rules.drillFull+' в секунду на полной мощности.' : 'без штрафа.') : '', s.warning].filter(Boolean).join('\n'),
      result: run && resultLine(run),
      actions,
    })
  }
  const card = shell(t, report.stages.at(-1).title, steps, button, edit)
  card.querySelector('.mpHead b').textContent = 'Программа обучения'
  if (report.stages.length===1) card.querySelector('h3').textContent = unit+' · '+current.title
  const bar = card.querySelector('.mpBar')
  bar.after(crew.panel)
  bar.after(
    el(
      'small',
      'mpHint',
      'Укажи число показов до экзамена. Для зачёта сеть проходит новые карты самостоятельно. Обучение и повтор запускаешь ты.',
    ),
  )
  const target = el('div','mpObjective')
  const icon = el('span','mpOrbit')
  icon.innerHTML = cosIcon('aim',22)
  const desc = el('div','')
  desc.append(el('small','','ТЕКУЩАЯ ЦЕЛЬ　/　'+String((active?.index??0)+1).padStart(2,'0')),
    el('b','',goal()))
  const planet=el('span','mpPlanet')
  planet.setAttribute('aria-hidden','true')
  planet.append(el('i',''))
  target.append(icon,desc,planet)
  bar.after(target)
  if (report.warning) bar.after(el('p', 'mpWarn', report.warning))
  return card
}
