import { missedLabel } from '../assistant/checks'
import { escortStage } from '../assistant/escort'

function tag(name, text, cls = '') {
  const item = document.createElement(name)
  item.className = cls
  if (text) item.textContent = text
  return item
}
const labels = {
  escort: 'Покажи движение вместе с оператором внутри кольца. Ожидание на месте не засчитывается.',
  localCut: 'После сопровождения подведи пилу к жиле в зоне оператора и удерживай до разрушения фрагмента.',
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
  const trial = skill.trials.find(t => t.missed === skill.issue)
  if (stage.escort) {
    const axis = (stage.escort.axis + (trial?.turn || 0)) % 4
    const speed = Math.max(20, Math.round(stage.escort.speed * 0.75))
    const {layout,escort} = escortStage({...stage.escort, axis, speed})
    return {...stage, layout, escort, warning:'Повтор с направления неудачного заезда. Скорость оператора ' + speed + ' ед/с. Для зачёта вернём исходные условия.'}
  }
  if (!stage.layout && stage.goal!=='wall') {
    const distance = Math.max(60, Math.round((stage.distance ?? 90) * 0.75))
    return {...stage, distance, warning:'Учебный старт в ' + distance + ' ед. Проверка останется прежней.'}
  }
  return {...stage, warning:labels[skill.issue.split(' ')[0]] || 'Повтори пропущенный шаг.'}
}

export function reviewPanel(run, stages, button, retry) {
  const r = run.review
  const panel = tag('div', '', 'mpReview ' + r.status)
  const heading = r.final ? 'Итоговая проверка' : 'Проверка навыка'
  const head = tag('div','','mpExamHead')
  const state = { running:r.done+' / '+r.total, passed:'Зачёт', failed:'Есть пробелы', error:'Ошибка' }
  head.append(tag('b', heading), tag('strong', state[r.status]))
  panel.append(head)
  if (r.status === 'error') {
    panel.append(tag('small',r.error))
    return panel
  }
  if (r.status === 'running') {
    const bar = tag('progress')
    bar.max = r.total
    bar.value = r.done
    panel.append(bar)
  }
  panel.append(tag('small', (run.outdated ? 'Предыдущий снимок. ' : '') +
    'Веса зафиксированы · нужно 2 из 3 по каждому навыку'))
  for (const skill of r.skills) {
    const stage = stages[skill.index]
    if (!stage) continue
    const item = tag('details')
    item.open = !skill.passed && (!r.final || !r.skills.slice(0,skill.index).some(s=>!s.passed))
    const summary = tag('summary')
    summary.append(tag('span', stage.title))
    for (const v of skill.trials) summary.append(tag('i', v.passed ? '✓' : '×',v.passed?'ok':'bad'))
    summary.append(tag('b', skill.trials.filter(t=>t.passed).length+'/3'))
    item.append(summary)
    for (const v of skill.trials) {
      const row = tag('div', '', 'mpTrial')
      const metrics = [v.seconds+' с']
      if (stage.goal === 'mining' && stage.escort?.mode !== 'follow') metrics.push('распилено '+v.cuts)
      if (v.picked) metrics.push('собрано '+Number(v.picked.toFixed(2)))
      if (v.delivered) metrics.push('сдано '+Number(v.delivered.toFixed(2)))
      if (v.fullContacts) metrics.push('подбор при 12/12 ×'+v.fullContacts)
      if (v.idle) metrics.push('простой '+v.idle+' с')
      row.append(tag('b',v.turn*90+'°'),tag('span',v.passed ? 'Цель достигнута' : missedLabel(v.missed),v.passed?'ok':'bad'),tag('small',metrics.join(' · ')))
      item.append(row)
    }
    if (!skill.passed) {
      item.append(tag('div',labels[skill.issue.split(' ')[0]] || 'Повтори попытку с другой стороны.','mpAdvice'))
      if (run.active && r.status==='failed')
        item.append(button('Подготовить повтор · урок '+(skill.index+1), () => retry(remedial(stage,skill),skill.index,run)))
    }
    panel.append(item)
  }
  return panel
}
