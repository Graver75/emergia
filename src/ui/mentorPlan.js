import { cosIcon } from './cosmos'

let results = []
let lastActive = ''
let updateBadge
export function trackCourses(rows) {
  results = rows
  const active = rows.find((x) => x.active)
  const key = active ? [active.id, active.index, active.passed].join(':') : ''
  if (key !== lastActive) {
    lastActive = key
    updateBadge?.(active)
  }
}
export function courseShortcut(open, button, resume) {
  const b = button('План', () => resume(results.find((x) => x.active)))
  b.id = 'labCourse'
  b.hidden = true
  open.after(b)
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
      el('small', '', labels[s.kind] + (s.status ? ' · ' + s.status : '')),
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
export function projectCard(t, project, { button, tech, edit, toggle, study, draft, build, train }) {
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
    return { ...s, done, actions, status: done ? (studyStep ? 'изучено' : 'твоя отметка') : '' }
  })
  return shell(t, project.title, steps, button, edit)
}
function resultLine(r) {
  const parts = [r.seconds + ' с']
  if (r.goal === 'mining') parts.push('Распилено ' + r.cuts)
  if (r.followMarker || r.goal === 'wall')
    parts.push(r.reached ? 'Метка достигнута' : 'До метки ещё не дошёл')
  if (r.goal === 'pickup' || r.returnHome) parts.push('Собрано ' + r.picked.toFixed(1) + ' ◆')
  if (r.goal === 'delivery' || r.returnHome)
    parts.push((r.returnHome ? 'Полным мешком ' : 'Доставлено ') + r.delivered.toFixed(1) + ' ◆')
  return parts.join(' · ')
}
export function courseCard(t, report, { button, edit, stage, back, unit }) {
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
    steps.push({
      title: s.title,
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
      detail: [s.criterion, s.warning].filter(Boolean).join(' '),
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
      'В зачёт идут действия юнита без ручного управления. Веса переходят на следующий этап.',
    ),
  )
  if (report.warning) bar.after(el('p', 'mpWarn', report.warning))
  return card
}
