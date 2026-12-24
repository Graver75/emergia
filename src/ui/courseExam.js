import { playAttempt } from './examReplay'
import { missedLabel } from '../assistant/checks'
import { escortStage } from '../assistant/escort'
import { metrics as metricNames } from '../assistant/adaptive'

function tag(name, text, cls = '') {
  const item = document.createElement(name)
  item.className = cls
  if (text) item.textContent = text
  return item
}
const labels = {
  escort: 'Покажи движение вместе с оператором внутри кольца. Ожидание на месте не засчитывается.',
  localCut:
    'После сопровождения подведи пилу к жиле в зоне оператора и удерживай до разрушения фрагмента.',
  remoteCut: 'После сигнала доведи юнита до жилы у метки. Распил в другом месте не засчитывается.',
  localCollect: 'После распила подбери кусочек рядом с оператором.',
  remoteCollect: 'Покажи подбор после распила, пока метка активна.',
  regroup: 'Когда метка исчезнет, вернись в кольцо оператора.',
  marker: 'Покажи поворот к метке и подъезд к ней с другой стороны.',
  wall: 'Покажи объезд с запасом на радиус корпуса.',
  lost: 'Проверь расход здоровья и покажи безопасный путь.',
  collect: 'Покажи подъезд к материалу и касание. Проверь сигнал подбора.',
  deliver: 'Покажи путь на базу с требуемым грузом и саму разгрузку.',
  cut: 'Покажи подход к жиле и распил до разрушения фрагмента.',
  via: 'Покажи проход через пропущенную контрольную точку.',
  beacon: 'Покажи смену направления при появлении сигнала.',
  home: 'Покажи возвращение на базу.',
}

// Only the new practice map is easier. The exam continues to use the original targets.
export function remedial(stage, skill) {
  if (skill.practice) return structuredClone(skill.practice)
  const trial = skill.trials.find((t) => t.missed === skill.issue)
  if (stage.escort) {
    const axis = (stage.escort.axis + (trial?.turn || 0)) % 4
    const speed = Math.max(20, Math.round(stage.escort.speed * 0.75))
    const { layout, escort } = escortStage({ ...stage.escort, axis, speed })
    return {
      ...stage,
      layout,
      escort,
      warning:
        'Повтор с направления неудачного заезда. Скорость оператора ' +
        speed +
        ' ед/с. Для зачёта вернём исходные условия.',
    }
  }
  if (!stage.layout && stage.goal !== 'wall') {
    const distance = Math.max(60, Math.round((stage.distance ?? 90) * 0.75))
    return {
      ...stage,
      distance,
      warning: 'Учебный старт в ' + distance + ' ед. Проверка останется прежней.',
    }
  }
  return { ...stage, warning: labels[skill.issue?.split(' ')[0]] || 'Повтори пропущенный шаг.' }
}

const fmt = (n) =>
  !Number.isFinite(n)
    ? '—'
    : Math.abs(n) > 0 && Math.abs(n) < 0.01
      ? n < 0
        ? '>−0,01'
        : '<0,01'
      : n.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
const verdict = { passed: 'Зачёт', failed: 'Есть пробелы', unclear: 'Пока неясно', error: 'Ошибка' }
function policy(exam) {
  return exam
    ? exam.min + '–' + exam.max + ' карт · нужно ' + Math.round(exam.threshold * 100) + '%'
    : 'Нужно 2 из 3 по каждому навыку'
}

function problem(v) {
  const box = tag('div', '', 'mpIncident')
  const m = v.moment
  if (v.trace?.length > 1) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 96 60')
    svg.setAttribute('aria-label', 'Путь юнита до проблемного момента')
    const path = v.trace
    const x = path.map((p) => p.x),
      y = path.map((p) => p.y)
    const mx = (Math.min(...x) + Math.max(...x)) / 2,
      my = (Math.min(...y) + Math.max(...y)) / 2
    const scale = Math.max(
      1,
      (Math.max(...x) - Math.min(...x)) / 82,
      (Math.max(...y) - Math.min(...y)) / 46,
    )
    const points = path.map((p) => [(p.x - mx) / scale + 48, (p.y - my) / scale + 30])
    const line = document.createElementNS(svg.namespaceURI, 'polyline')
    line.setAttribute('points', points.map((p) => p.join(',')).join(' '))
    line.setAttribute('stroke', '#73e4d7')
    line.setAttribute('stroke-width', '2')
    line.setAttribute('fill', 'none')
    svg.append(line)
    for (const [pos, fill] of [
      [points[0], '#73e4d7'],
      [points.at(-1), '#ffb17a'],
    ]) {
      const glow = document.createElementNS(svg.namespaceURI, 'circle')
      for (const [key, val] of Object.entries({
        cx: pos[0],
        cy: pos[1],
        r: 8,
        stroke: fill,
        'stroke-opacity': 0.55,
        fill,
        'fill-opacity': 0.18,
      }))
        glow.setAttribute(key, val)
      svg.append(glow)
      const dot = document.createElementNS(svg.namespaceURI, 'circle')
      for (const [k, v] of Object.entries({ cx: pos[0], cy: pos[1], r: 3.5, fill }))
        dot.setAttribute(k, v)
      svg.append(dot)
    }
    box.append(svg)
  }
  const details = tag('div')
  details.append(
    tag(
      'small',
      'Маршрут №' + ((v.actor ?? m.actor ?? 0) + 1) + ' · ' + fmt(m.seconds) + ' с',
      'mpEyebrow',
    ),
    tag('strong', 'Груз ' + fmt(m.cargo) + ' ◆'),
    tag('span', 'Здоровье ' + fmt(m.hp)),
  )
  box.append(details)
  return box
}

function comparison(v) {
  const box = tag('div', '', 'mpCompareExam')
  const table = tag('table')
  const caption = tag('caption', 'Сравнение на одной карте', 'mpEyebrow')
  const headings = tag('tr')
  for (const text of ['Состав', '◆', '◆/мин', 'Сек.', 'Потери']) headings.append(tag('th', text))
  table.append(caption, headings)
  const uncertain = []
  function append(label, data) {
    const row = tag('tr')
    const name = tag('th')
    name.scope = 'row'
    const status = tag('span', data.passed ? '✓' : '×', data.passed ? 'ok' : 'bad')
    status.setAttribute('aria-label', data.passed ? 'Зачёт' : 'Нет зачёта')
    name.append(status, tag('small', label))
    row.append(name)
    for (const n of [data.delivered, data.perMinute, data.seconds, data.losses])
      row.append(tag('td', fmt(n)))
    table.append(row)
  }
  if (v.before) append('До обучения', v.before)
  append('Сейчас', v)
  table.lastChild.className = 'mpCurrentRow'
  for (const test of v.without ?? []) {
    append('Без №' + (test.member + 1), test)
    if (['passed', 'delivered', 'seconds', 'losses'].every((k) => test[k] === v[k]))
      uncertain.push('№' + (test.member + 1))
  }
  box.append(table)
  if (uncertain.length)
    box.append(tag('small', 'Без ' + uncertain.join(', ') + ' результат не изменился.'))
  return box
}

function contribution(j, member, skill, stage) {
  const primary = { mining: 'cut', delivery: 'deliver', pickup: 'pickup', wall: 'wall' }
  const priority = [
    ...(skill.criteria?.rules ?? []).map((r) => r.metric),
    primary[stage.goal],
    'deliver',
    'cut',
    'pickup',
    'travel',
    'damage',
  ]
  const names = {
    deliver: 'Сдано, ◆',
    pickup: 'Собрано, ◆',
    travel: 'Путь',
    tiles: 'Участки',
    damage: 'Урон',
    cut: 'Распилено',
    trips: 'Разгрузки',
    heal: 'Лечение',
  }
  const actions = Object.entries(member.events)
    .filter(([k, n]) => n && metricNames[k])
    .sort(
      ([a], [b]) =>
        (priority.includes(a) ? priority.indexOf(a) : Infinity) -
        (priority.includes(b) ? priority.indexOf(b) : Infinity),
    )
    .map(([k, n]) => [names[k] ?? metricNames[k], fmt(n)])
  const collapsible = actions.length > 2
  const memberBox = tag(collapsible ? 'details' : 'div', '', 'mpMember')
  const top = tag(collapsible ? 'summary' : 'div')
  const name = tag('span', '', 'mpMemberName')
  name.append(tag('b', '№' + (j + 1)), member.name)
  const stats = tag('span', '', 'mpMemberStats')
  for (const [key, value] of actions.slice(0, 2)) {
    const stat = tag('span')
    stat.append(tag('small', key), tag('strong', value))
    stats.append(stat)
  }
  if (!actions.length) stats.append(tag('small', 'Нет событий'))
  top.append(name, stats)
  memberBox.append(top)
  for (const [label, number] of actions.slice(2)) {
    const stat = tag('div', '', 'mpMetric')
    stat.append(tag('small', label), tag('strong', number))
    memberBox.append(stat)
  }
  return memberBox
}

function trialRow(v, skill, i, stage, run) {
  const row = tag('details', '', 'mpTrial')
  row.open = i === skill.trials.findIndex((t) => !t.passed)
  const summary = tag('summary')
  summary.append(
    tag('b', 'Попытка №' + (i + 1)),
    tag('span', v.passed ? 'Зачёт' : 'Не пройдена', v.passed ? 'ok' : 'bad'),
    tag('small', fmt(v.seconds) + ' с'),
  )
  row.append(summary)
  const body = tag('div', '', 'mpTrialBody')
  if (!v.passed) {
    const reason = v.reason || missedLabel(v.missed)
    const rule = skill.criteria?.rules.find((r) => r.title === reason)
    const reasonBlock = tag('div', '', 'mpTrialReason')
    const actor = rule?.actor ?? 0
    const member = v.members?.[actor]
    // Per-member event totals cover the whole run, never an arbitrary zone
    // or the portion following a prerequisite.
    const cumulative =
      rule &&
      rule.scope === 'self' &&
      member &&
      rule.op === '>=' &&
      !rule.zone &&
      !rule.after &&
      !rule.while &&
      !rule.hold &&
      ['deliver', 'pickup', 'cut'].includes(rule.metric)
    if (cumulative && (member.events[rule.metric] ?? 0) < rule.value) {
      const verb = { deliver: 'доставил', pickup: 'собрал', cut: 'распилил' }[rule.metric]
      const unit = rule.metric === 'cut' ? ' фрагм.' : ' ◆'
      reasonBlock.append(
        tag(
          'strong',
          member.name +
            ' №' +
            (actor + 1) +
            ' · ' +
            verb +
            ' ' +
            fmt(member.events[rule.metric] ?? 0) +
            ' из ' +
            fmt(rule.value) +
            unit,
        ),
      )
      reasonBlock.append(tag('small', 'Условие «' + rule.title + '» не выполнено.'))
    } else if (rule) {
      reasonBlock.append(tag('strong', 'Не выполнено «' + reason + '»'))
      const metric = metricNames[rule.metric]
      const op = { '>=': '≥', '<=': '≤', '==': '=' }[rule.op] ?? rule.op
      const criterion =
        rule.metric === 'seconds' && rule.value > v.seconds && ['>=', '>', '=='].includes(rule.op)
          ? 'Нужно ' + fmt(rule.value) + ' с. Заезд закончился через ' + fmt(v.seconds) + ' с.'
          : [
              rule.scope === 'self' && '№' + ((rule.actor ?? 0) + 1),
              metric + ' ' + op + ' ' + fmt(rule.value),
              rule.hold && 'держать ' + fmt(rule.hold) + ' с',
            ]
              .filter(Boolean)
              .join(' · ')
      reasonBlock.append(tag('small', criterion))
    } else reasonBlock.append(tag('strong', reason))
    body.append(reasonBlock)
    if(v.recorded){
      const watch=tag('button','▶  Смотреть повтор','efWatch')
      watch.type='button'
      watch.onclick=async()=>{
        watch.disabled=true
        try{
          const raw=await window.speciesTree.science({examReplay:true,task:run.id,env:run.env,ticks:run.review.ticks,skill:skill.index,attempt:i,seed:v.seed})
          if(watch.isConnected)playAttempt(raw,stage.title+' · Попытка №'+(i+1),reasonBlock.querySelector('strong').textContent,v)
        }catch(e){watch.textContent=e.message||'Запись недоступна'}
        finally{watch.disabled=false}
      }
      body.append(watch)
    }else body.append(tag('small','Записи этой попытки нет. Повторы сохраняются при новой проверке.'))
  }
  const metrics = [v.turn * 90 + '°']
  if (v.seed != null) metrics.push('карта ' + v.seed)
  if (stage.goal === 'mining' && stage.escort?.mode !== 'follow') metrics.push('распилено ' + v.cuts)
  if (v.picked) metrics.push('собрано ' + fmt(v.picked))
  if (v.delivered) metrics.push('сдано ' + fmt(v.delivered))
  if (v.fullContacts) metrics.push('подбор при 12/12 ×' + v.fullContacts)
  if (v.idle) metrics.push('простой ' + fmt(v.idle) + ' с')
  if (v.moment) body.append(problem(v))
  if (v.moment) metrics.push('X ' + fmt(v.moment.x) + '　Y ' + fmt(v.moment.y))
  {
    const log = tag('details', '', 'mpAttemptLog')
    const head = tag('summary')
    head.append(
      tag('span', 'Детали заезда'),
      tag(
        'small',
        v.conditions?.length
          ? 'Условия · ' + v.conditions.filter(Boolean).length + ' / ' + v.conditions.length
          : '',
      ),
    )
    log.append(head, tag('small', metrics.join(' · ')))
    v.conditions?.forEach((ok, j) => {
      const rule = skill.criteria?.rules[j]
      if (rule)
        log.append(
          tag(
            'small',
            (ok ? '✓ ' : '○ ') + rule.title + (rule.required ? ' · обязательно' : ''),
            ok ? 'ok' : '',
          ),
        )
    })
    for (const ev of v.log ?? []) log.append(tag('small', fmt(ev.tick / 60) + ' с · ' + ev.title))
    body.append(log)
  }
  if (v.members?.length) {
    const crew = tag('div', '', 'mpTrialMembers')
    for (const [j, member] of v.members.entries()) crew.append(contribution(j, member, skill, stage))
    body.append(tag('small', 'Вклад участников', 'mpEyebrow'), crew)
  }
  if (v.before || v.without?.length) body.append(comparison(v))
  row.append(body)
  return row
}

export function reviewPanel(run, stages, button, retry) {
  const r = run.review
  const panel = tag('div', '', 'mpReview ' + r.status)
  const head = tag('div', '', 'mpExamHead')
  head.append(
    tag('b', r.final ? 'Итоговая проверка' : 'Проверка навыка'),
    tag('strong', r.status === 'running' ? r.done + ' / ' + r.total : verdict[r.status]),
  )
  panel.append(head)
  if (r.status === 'error') panel.append(tag('small', r.error))
  if (r.status === 'running') {
    const bar = tag('progress')
    bar.max = r.total
    bar.value = r.done
    panel.append(bar)
  }
  panel.append(
    tag(
      'small',
      (run.outdated ? 'Предыдущий снимок. ' : '') + 'Веса зафиксированы · без обучения и подсказок',
    ),
  )
  for (const skill of r.skills) {
    const stage = stages[skill.index]
    if (!stage) continue
    const item = tag('details', '', 'mpSkill')
    item.open = !skill.passed && skill === r.skills.find((x) => !x.passed)
    const summary = tag('summary')
    const name = tag('span', stage.title)
    const trials = tag('span', '', 'mpMarks')
    for (const v of skill.trials) trials.append(tag('i', v.passed ? '✓' : '×', v.passed ? 'ok' : 'bad'))
    name.append(trials)
    const wins = skill.trials.filter((t) => t.passed).length
    const score = tag('b', wins + ' / ' + skill.trials.length)
    score.append(tag('small', verdict[skill.status] ?? (skill.passed ? 'Зачёт' : 'Повтор')))
    summary.append(name, score)
    item.append(summary)
    if (skill.exam && skill.trials.length) {
      const meter = tag('div', '', 'mpExamMeter')
      meter.style.setProperty('--score', (wins / skill.trials.length) * 100 + '%')
      meter.style.setProperty('--threshold', skill.exam.threshold * 100 + '%')
      meter.append(tag('i'))
      item.append(meter)
    }
    item.append(tag('small', policy(skill.exam), 'mpPolicy'))
    if (skill.reason) item.append(tag('div', skill.reason, 'mpAdvice'))
    if (!skill.passed) {
      const next = remedial(stage, skill)
      const suggestion = skill.suggestion || labels[skill.issue?.split(' ')[0]]
      if (suggestion) item.append(tag('small', suggestion, 'mpPolicy'))
      if (run.active && ['failed', 'unclear'].includes(r.status)) {
        item.append(tag('small', next.warning + ' Карта откроется на паузе.', 'mpPolicy'))
        const correction = button('Подготовить повтор · урок ' + (skill.index + 1), () =>
          retry(next, skill.index, run),
        )
        correction.classList.add('mpCorrection')
        item.append(correction)
      }
    }
    skill.trials.forEach((v, i) => item.append(trialRow(v, skill, i, stage, run)))
    panel.append(item)
  }
  if (r.history?.length) {
    const history = tag('details', '', 'mpSkill')
    const head = tag('summary')
    head.append(tag('span', 'Прошлые проверки'), tag('b', String(r.history.length)))
    history.append(head)
    for (const entry of [...r.history].reverse()) {
      history.append(
        tag('div', verdict[entry.status] + ' · ' + fmt(entry.ticks / 60) + ' с', 'mpAdvice'),
      )
      for (const s of entry.skills) {
        history.append(
          tag(
            'small',
            (stages[s.index]?.title ?? 'Навык') +
              ' · ' +
              s.wins +
              '/' +
              s.count +
              ' · ' +
              policy(s.exam),
            'mpPolicy',
          ),
        )
        for (const rule of s.criteria?.rules ?? [])
          history.append(tag('small', rule.title + ' · ' + rule.op + ' ' + rule.value, 'mpPolicy'))
      }
    }
    panel.append(history)
  }
  return panel
}
