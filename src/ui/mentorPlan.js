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
  const key = active ? [active.id, active.index, active.env, active.passed, active.training, active.rewardsEnabled].join(':') : ''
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
  const showing = !passed && escort?.showing
  const { index, value } = showing ? { index: escort.demoIndex, value: escort.demoValue } : progress
  const step = passed ? count : Math.min(count, index + 1)
  const done = passed || index === count ? '' : steps[index]
  const amount = !passed && value > 0 ? Math.floor(value * 10) / 10 : 0
  const status = !passed && escort && (done ? escortStatus({ steps, index, value, escort }) : 'Показ завершён')
  const key = [steps.join('|'), index, amount, passed, showing, status, escort?.marked].join(':')
  if (key === lastLesson) return
  lastLesson = key
  lessonBadge.hidden = false
  lessonBadge.classList.toggle('passed', passed)
  const label = passed ? '✓ Урок пройден' : checkLabel(done)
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
    b.textContent = (active.passed ? '✓ ' : '') + 'План ' + (active.index + 1) + '/' + active.count
    b.title = active.passed ? 'Задача выполнена. Посмотреть результаты' : 'Показать ход обучения'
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
    details.append(line, el('p', '', s.detail))
    if (s.actions?.length) {
      const actions = el('div', 'mpActions')
      for (const [label, fn] of s.actions) actions.append(button(label, fn))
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
  const card = buildCourse(t, report, options)
  refreshCourse.set(card, (changed, active, line) => {
    // The timer and counters change much more often than the steps or their actions.
    if (!changed) {
      const step = card.querySelector('.mpList').children[active.index + 1]
      const result = step?.querySelector('.mpResult')
      if (result && result.textContent !== line) result.textContent = line
      return
    }
    const updated = buildCourse(t, report, options)
    const previous = card.querySelectorAll('.mpList details')
    updated.querySelectorAll('.mpList details').forEach((details, i) => {
      const old = previous[i]
      const next = details.parentNode.className === 'now' && old.parentNode.className !== 'now'
      details.open = old.open || next
    })
    card.replaceChildren(...updated.childNodes)
  })
  return card
}
function buildCourse(t, report, { button, edit, stage, back, unit }) {
  const runs = results.filter((x) => x.id === t.id)
  const steps = [
    {
      title: 'Подготовить копию · ' + unit,
      kind: 'prep',
      done: !!runs.length,
      status: runs.length ? 'копия создана' : 'перед стартом',
      detail:
        (report.setup.notes.length
          ? 'Добавим на копии ' + report.setup.notes.join(', ') + '. '
          : 'Подключённые входы и команды подходят. ') +
        (report.setup.reset ? 'Изменение схемы потребует новых весов. ' : '') +
        'Исходный вид останется без изменений.',
    },
  ]
  for (const [i, s] of report.stages.entries()) {
    const run = runs.findLast((x) => x.index === i)
    const prior = runs.findLast((x) => x.index === i - 1)
    const actions = []
    if (!run && (!i || prior?.passed)) {
      if (i && !prior.active) actions.push(['К предыдущей карте', () => back(prior)])
      else actions.push([i ? 'Продолжить с этими весами' : 'Посмотреть первую карту', () => stage(s, i)])
    }
    if (run) actions.push([run.active ? 'Вернуться к уроку' : 'Открыть карту этапа', () => back(run)])
    const mining = s.goal === 'mining' && s.escort?.mode !== 'follow'
    const method = run?.training === false ? 'Обучение выключено'
      : run?.rewardsEnabled === false ? 'Только показ · награды выключены'
      : 'Показ + самообучение'
    const hint = !mining || run?.rewardsEnabled === false || run?.training === false || (!run && s.warning?.includes('руду под пилой')) ? '' : run?.oreSensor === false
      ? 'Нет входа «Руда». Для обучения подходу подключи его в круге или куполе.'
      : s.escort
        ? 'Когда пора пилить, сближение с видимой жилой в заданной зоне даёт очки, удаление от неё снимает. При сборе и возврате штрафа нет.'
        : 'Приближение к видимой руде даёт очки, удаление от неё снимает.'
    steps.push({
      title: s.title,
      method,
      kind: 'lesson',
      done: !!run?.passed,
      status: run?.passed
        ? 'цель достигнута'
        : run?.active
          ? 'на карте'
          : !run && i && !prior?.passed
            ? 'после этапа ' + i
            : '',
      live: !!actions.length && (!run || run.active),
      detail: [s.criterion, hint, s.warning].filter(Boolean).join(' '),
      result: run && resultLine(run),
      actions,
    })
  }
  const card = shell(t, report.stages.at(-1).title, steps, button, edit)
  const bar = card.querySelector('.mpBar')
  bar.after(
    el(
      'small',
      'mpHint',
      'Можешь показать пример или сразу нажать «Старт». Для зачёта юнит должен справиться сам. Веса переходят на следующий этап.',
    ),
  )
  if (report.warning) bar.after(el('p', 'mpWarn', report.warning))
  return card
}
