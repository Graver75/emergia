import { ATTEMPT_SECONDS, SERIES_LENGTH, seriesFinished } from '../engine/drills'
import { cosIcon } from './cosmos'
import { systemsReadout } from './livingView'
import { filterName, sampleAmount } from './discovery'
import { symmetry, symmetryHint } from '../training/symmetry'
import { methods as trainingMethods, plan, replaySteps, selectedExamples } from '../training/method'
import { controls, auditCards } from './learning'
import { research } from '../beta/tree'
import { attachTankHelp, counterHints } from './tankHelp'
import { lessonSignature } from '../engine/design'
import type { Report } from '../training/results'
import type { Snapshot } from '../protocol/snapshot'
import './sensors.css'
declare global {
  interface Window {
    followedTankId?: number | null
    monitor: {
      icon: typeof cosIcon
      paintGauges: (host: HTMLElement, data: Snapshot['telemetry']) => void
    }
  }
}
const panel = document.createElement('aside')
panel.id = 'sensors'
panel.hidden = true
panel.innerHTML = `
<div class="sense-head"><strong></strong><button id="senseToggle">Рейтинг</button></div>
<div class="sense-detail">
<div class="sense-summary">
<svg viewBox="-35 -35 70 70" width="70" height="70" aria-label="Направление на карте">
<circle r="30" fill="#192d3e" stroke="#435a70"/>
<path d="M-30 0H30 M0 -30V30" stroke="#364f61"/>
<path id="noseArrow" d="M0 0 L18 0 M15 -4 L24 0 15 4Z" stroke="white" fill="white" stroke-width="2"/>
<path id="motionArrow" stroke="#55dfc8" stroke-linecap="round" stroke-width="3"/>
<circle r="3" fill="#55dfc8"/>
</svg>
<div><div>Нос <output></output></div><div>Скорость <output></output></div><div>Здоровье <output></output></div><div>Груз <output></output></div></div>
</div>
<div id="sceneCard" hidden><strong id="drillProgress"></strong>
<div><span><b id="homeBearing">↑</b> База</span><span><b id="lootBearing">↑</b> Материал</span></div>
<small id="recordedTime"></small>
<div id="trialSeries" hidden>
  <div class="seriesModes"><button data-limited="yes">5 попыток</button><button data-limited="no">Без лимита</button></div>
  <div id="seriesTrack"></div><p id="seriesLeft"></p>
  <progress id="attemptClock" max="${ATTEMPT_SECONDS}"></progress>
  <small id="seriesHint"></small>
  <button id="nextSeries">Ещё 5 попыток</button>
</div></div>
<section class="instruments">
<button id="sensorDetails" aria-expanded="false" aria-controls="sense-inputs">${cosIcon('aim', 16)} Сенсоры <span></span><b>Все входы ▾</b></button>
<div id="sense-inputs"></div></section>
<div id="sense-actions"></div><small id="drivePower"></small>
<details id="memoryView" hidden><summary>GRU · память юнита</summary>
<canvas id="statePlot" width="460" height="120" style="width:100%;height:60px"></canvas>
<small>Сверху — значения ячеек. Бирюзовые выше нуля, сиреневые ниже. Светлые полоски показывают, сколько прежнего состояния сохраняется. Линия — средняя величина сигналов за 48 решений.</small>
<button id="forget">Обнулить память юнита</button><small>Веса и опыт вида сохранятся.</small></details>
<button id="tankEyes">◉ Глазами юнита</button>
<div class="sense-controls"><button id="demonstrate"></button><button id="senseExit" title="Вернуться к общему виду">Обзор</button></div>
<small id="rewardBlind" hidden></small><div id="lessonTools" hidden>
<div id="lessonAudit"></div><div class="teach-title"><b>Обучение вида</b><span id="lessonState"></span></div>
<div id="lessonKeys"></div>
<label><input id="recordLesson" type="checkbox">Учить на моих действиях</label>
<label><input type="checkbox" id="autoReview">Повторять после показа</label>
<label><input id="protect" type="checkbox">Бессмертие</label>
<div id="lessonCount"></div>
<section id="repeatPlan">
<b id="repeatMode"></b>
<div id="repeatEditor"><label>Обновлений<input type="number" min="1" max="5000" inputmode="numeric" placeholder="Авто" id="repeatCount" aria-describedby="repeatHint"></label>
<button id="repeatAuto" aria-label="Вернуть автоматическое число обновлений">Авто</button></div>
<small id="repeatHint"></small>
<div id="replayLive" hidden><span id="replayText"></span><button id="stopReplay">Остановить</button><progress id="replayBar" aria-label="Выполнено обновлений сети"></progress></div>
</section>
<details id="methodSettings"><summary>Настроить обучение</summary><div id="methodControls"></div></details><small id="correctHint">Удерживай C для короткой поправки</small>
<section id="trainingReport" hidden>
<div class="reportHead"><b id="reportTitle"></b><span id="reportGain"></span></div>
<div id="reportStages"></div><small>Показывает, насколько близко сеть повторила твои команды. Доставки считаются отдельно.</small>
<div id="reportStats"></div><small id="pairNote" hidden></small><small id="reportWarning" hidden></small>
<details><summary>Как считали сходство</summary>
<div id="reportBreakdown"></div>
<p>Сравниваем команды сети без случайного шума с тем, что ты делал в тех же ситуациях. Движение и поворот ближе к 100%, когда направление и сила совпадают. У кнопок учитываем пропуски и лишние нажатия.</p>
<p>Покой не добавляет баллов. Это проверка по записи. Успех на новой карте проверяй отдельно.</p>
</details>
</section>
<details id="wallTrials"><summary>Обход стены</summary>
<p>Копия сети на отдельной карте. Покажи путь к метке вокруг стены. Отражения берутся из настроек показа вида. Чтобы учить обходу только с одной стороны, выключи их.</p>
<button id="wallLab">Создать карту для показа</button>
<small id="wallTip">После показа здесь можно сравнить сеть до и после обучения.</small>
<div id="wallExam"><p>100 попыток по 10 с с пяти позиций. Цель — подойти к метке ближе 32 ед. Веса заморожены. Касание считается один раз за попытку.</p>
<label><input id="longWall" type="checkbox">Удлинить стену со 160 до 288 ед.</label><button id="wallCompare">Проверить обход</button><small id="wallScore" aria-live="polite"></small></div>
</details>
<details id="lessonSettings"><summary>Настройки показа</summary>
<label>Передача примеров показа, с<input id="interval" type="number" min=".5" max="30" step=".5"></label>
<label>Штраф за смерть<input id="lessonPenalty" type="number" step=".5" min="0" max="20"></label>
<label><input type="checkbox" id="augment">Повороты при повторе</label>
<label><input type="checkbox" id="mirror">Зеркальные отражения</label>
<small id="rotationNote"></small>
<label>Память, примеров <select id="memoryLimit"><option>1024</option><option>4096</option><option>16384</option></select></label>
<small>Вид получает опыт во время игры. После показа сеть может сама повторить записи в выбранном режиме.</small>
</details>
<details id="practice"><summary>История показов <span id="historySize"></span></summary>
<select id="lessonList" aria-label="Записи вида"></select>
<button id="review"></button><small id="reviewProgress"></small>
<div id="copyPanel"><select id="copySource" aria-label="Совместимый вид"></select><button id="copyLessons">Скопировать уроки</button></div>
<button id="undoLesson" hidden>Вернуть веса до показа</button>
</details>
<details id="deliveryTrials"><summary>Испытания курьера</summary>
<label><input type="checkbox" id="success">Запоминать удачные доставки</label>
<div id="comparePanel"><p>До и после показа · 4 одинаковые карты, по 3 агента, 60 с. Обучение в тесте выключено.</p><select id="testDensity" aria-label="Материал в испытании"><option value="64">64 материала</option><option value="6">6 материалов</option></select>
<button id="compare">Сравнить доставку</button><small id="comparison"></small></div>
<details><summary>Новый учебный мир</summary>
<p>Копия вида без истории уроков. После 5 попыток карта встанет на паузу. Попытка длится до доставки или 18 секунд. На карте можно снять лимит.</p>
<label>Старт от базы <input id="distance" type="number" min="60" max="200" value="100"></label>
<label><input type="checkbox" id="loaded" checked>Старт с грузом</label>
<label><input type="checkbox" id="harder" checked>Дальше после 4 успехов из 5</label>
<button id="newDrill">Создать учебный мир</button>
<button id="flashDrill">Серия показов по 0,5 с</button>
<small>Серия чередует пустой и загруженный старт. Для каждой сцены отпустите WASD и выберите направление заново. Время ожидания не записывается. 240 сцен дают 2 минуты записи. У этой серии нет лимита. Нажми «Завершить показ», когда закончишь.</small></details>
</details>
</div>
</div>`
document.getElementById('hud')!.append(panel)
const hideTip = attachTankHelp(panel)
const elements = new Map<string, HTMLElement>()
function get(s: string) {
  if (!elements.has(s)) elements.set(s, panel.querySelector<HTMLElement>(s)!)
  return elements.get(s)!
}
const button = get('#demonstrate') as HTMLButtonElement
let lastWorld = ''
function drillChanged(id: string) {
  const changed = id !== lastWorld
  lastWorld = id
  return changed
}
let correcting: number | undefined
function releaseCorrection() {
  if (correcting !== undefined) window.arena.send({ op: 'teach', id: correcting, on: false })
  correcting = undefined
}
window.addEventListener('keydown', (e) => {
  if (
    e.code !== 'KeyC' ||
    e.repeat ||
    e.ctrlKey ||
    e.altKey ||
    e.metaKey ||
    !latest ||
    latest.mode !== 'train' ||
    latest.teacher != null ||
    latest.piloting ||
    !panel.getClientRects().length ||
    !document.getElementById('editor')!.hidden ||
    !document.getElementById('monitor')!.hidden ||
    (e.target as Element)?.matches('input,select,textarea,[contenteditable]')
  )
    return
  const id = latest.telemetry?.id
  if (id == null) return
  correcting = id
  window.arena.send({ op: 'teach', id, on: true })
})
window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyC') releaseCorrection()
})
window.addEventListener('blur', releaseCorrection)
function currentGroup() {
  const tank = latest?.tanks.find((t) => t.id === latest?.telemetry?.id)
  return tank && latest?.species[tank.species]
}
function configure(settings: Record<string, number | boolean>) {
  const group = currentGroup()
  if (group) window.arena.send({ op: 'practice', index: group.index, ...settings })
}
for (const [id, key] of [
  ['augment', 'augment'],
  ['mirror', 'mirror'],
  ['autoReview', 'auto'],
  ['success', 'success'],
])
  field(id).onchange = () => configure({ [key]: field(id).checked })
field('memoryLimit').onchange = () => configure({ limit: Number(field('memoryLimit').value) })
field('lessonList').onchange = () => configure({ selected: Number(field('lessonList').value) })
get('#stopReplay').onclick = () => configure({ remaining: 0 })
const repeatCount = field('repeatCount')
function setRepeatCount(steps?: number) {
  const group = currentGroup()
  if (!group) return
  repeatCount.value = steps == null ? '' : String(steps)
  window.arena.send({ op: 'practice', index: group.index, options: { steps } })
}
repeatCount.onchange = () => {
  const n = repeatCount.valueAsNumber
  setRepeatCount(Number.isFinite(n) ? Math.min(5000, Math.max(1, Math.round(n))) : undefined)
}
get('#repeatAuto').onclick = () => setRepeatCount()
get('#review').onclick = () =>
  configure(currentGroup()?.demo.practice.remaining ? { remaining: 0 } : { review: true })
get('#wallLab').onclick = () => {
  const g = currentGroup()
  if (g) window.arena.send({ op: 'wallLab', index: g.index })
}
get('#wallCompare').onclick = () => {
  const g = currentGroup()
  if (g)
    window.arena.send({
      op: 'compare',
      index: g.index,
      wall: true,
      longWall: field('longWall').checked,
      materials: g.demo.comparison === 'Сравнение…' ? 0 : 1,
    })
}
get('#compare').onclick = () => {
  const g = currentGroup()
  if (g)
    window.arena.send({
      op: 'compare',
      index: g.index,
      materials: g.demo.comparison === 'Сравнение…' ? 0 : Number(field('testDensity').value),
    })
}
get('#copyLessons').onclick = () => {
  const g = currentGroup()
  const [from, species] = field('copySource').value.split('/').map(Number)
  if (g) window.arena.send({ op: 'copyLessons', index: g.index, from, species })
}
get('#newDrill').onclick = () => drillStart(false)
get('#flashDrill').onclick = () => drillStart(true)
function drillStart(flash: boolean) {
  const g = currentGroup()
  if (g)
    window.arena.send({
      op: 'drill',
      flash,
      index: g.index,
      distance: Number(field('distance').value),
      loaded: field('loaded').checked,
      auto: field('harder').checked,
    })
}
const gauges = get('#sense-inputs')
const labels = panel.querySelectorAll('.sense-summary output')
const sensorDetails = get('#sensorDetails')
sensorDetails.onclick = () => {
  const full = gauges.classList.toggle('expanded')
  sensorDetails.setAttribute('aria-expanded', String(full))
  get('#sensorDetails b').textContent = full ? 'Свернуть ▴' : 'Все входы ▾'
  if (latest) showSensors(latest)
}
for (const option of panel.querySelectorAll<HTMLButtonElement>('[data-limited]')) {
  option.onclick = () => window.arena.send({ op: 'series', limited: option.dataset.limited === 'yes' })
}
get('#nextSeries').onclick = () => window.arena.send({ op: 'start' })
function showSeries(s: Snapshot) {
  const d = s.drill
  get('#trialSeries').hidden = !d || d.flash
  if (!d || d.flash) return
  const series = d.series,
    done = seriesFinished(d)
  const n = series?.length ?? 0
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-limited]')) {
    b.setAttribute('aria-pressed', String((b.dataset.limited === 'yes') === !!series))
  }
  const track = get('#seriesTrack')
  track.hidden = !series
  if (series && track.dataset.key !== series.join('/') + ';' + n) {
    track.dataset.key = series.join('/') + ';' + n
    track.replaceChildren(
      ...Array.from({ length: SERIES_LENGTH }, (_, i) => {
        const dot = document.createElement('span')
        const result = series[i]
        dot.className = i === n ? 'current' : result ? 'win' : result === false ? 'timeout' : ''
        dot.textContent = result ? '✓' : result === false ? '–' : String(i + 1)
        dot.title =
          'Попытка ' + (i + 1) + (result ? ' · доставил' : result === false ? ' · время вышло' : '')
        return dot
      }),
    )
  }
  const left = Math.max(0, ATTEMPT_SECONDS - (s.time - d.start))
  const clock = get('#attemptClock') as HTMLProgressElement
  clock.value = left
  clock.hidden = done
  get('#seriesLeft').textContent = done
    ? 'Серия завершена · доставлено ' + series!.filter(Boolean).length + ' из ' + SERIES_LENGTH
    : (series ? 'Попытка ' + (n + 1) + ' из ' + SERIES_LENGTH : 'Без лимита') +
      ' · осталось ' +
      Math.ceil(left) +
      ' с'
  get('#seriesHint').textContent = done
    ? s.teacher != null
      ? 'Карта на паузе. Заверши показ или продолжи его в следующей серии.'
      : 'Карта на паузе. Можно запустить следующую серию.'
    : 'Попытка длится до доставки или ' +
      ATTEMPT_SECONDS +
      ' с. ' +
      (series ? 'После пятой карта встанет на паузу.' : 'Останови карту кнопкой «Пауза».')
  get('#nextSeries').hidden = !done
}
function drawActions(actions: NonNullable<Snapshot['telemetry']>['actions']) {
  const host = get('#sense-actions')
  if (host.childElementCount !== actions.length) {
    host.replaceChildren(
      ...actions.map(() => {
        const row = document.createElement('div')
        row.innerHTML = '<span></span><i></i><b></b>'
        return row
      }),
    )
  }
  actions.forEach(({ label, value }, i) => {
    const row = host.children[i] as HTMLElement
    row.firstElementChild!.textContent = label.replace(/^сила /i, 'Тяга ')
    row.lastElementChild!.textContent = fmt(value)
    row.style.setProperty('--extent', Math.min(1, Math.abs(value)) * 50 + '%')
    row.classList.toggle('negative', value < 0)
  })
}
let previous = '',
  latest: Snapshot | undefined
function compact(value: boolean) {
  panel.classList.toggle('compact', value)
  document.body.classList.toggle('sensing', !value && !panel.hidden)
  get('#senseToggle').textContent = value ? 'Сенсоры' : 'Рейтинг'
}
get('#senseToggle').onclick = () => {
  compact(!panel.classList.contains('compact'))
  if (latest) showSensors(latest)
}
get('#senseExit').onclick = () => {
  if (latest?.teacher != null) window.arena.send({ op: 'teach', id: latest.teacher, on: false })
  window.arena.showWholeWorld()
}
button.onclick = () => {
  const id = latest?.telemetry?.id
  if (id == null) return
  if (latest?.teacher === id && window.followedTankId !== id) window.arena.followTank(id)
  window.arena.send({ op: 'teach', id, on: latest?.teacher !== id })
  button.blur()
}
function field(id: string) {
  return get('#' + id) as HTMLInputElement
}
field('recordLesson').onchange = () =>
  window.arena.send({ op: 'lesson', record: field('recordLesson').checked })
field('protect').onchange = () => window.arena.send({ op: 'lesson', immortal: field('protect').checked })
field('interval').onchange = () =>
  window.arena.send({ op: 'lesson', interval: Number(field('interval').value) || 2 })
field('lessonPenalty').onchange = () =>
  window.arena.send({ op: 'lesson', penalty: Number(field('lessonPenalty').value) })
get('#undoLesson').onclick = () => {
  const tank = latest?.tanks.find((t) => t.id === latest?.telemetry?.id)
  if (
    tank &&
    confirm(
      'Восстановить сеть вида до начала показа? Индивидуальный опыт и буфер примеров этого вида будут сброшены.',
    )
  )
    window.arena.send({ op: 'rollback', index: tank.species })
}
const fmt = (n: number) => String(+n.toFixed(2))
function showResults(report: Report | undefined, teaching: boolean) {
  const card = get('#trainingReport')
  card.hidden = teaching || !report
  if (!report || teaching) return
  const r = report
  const signature = JSON.stringify({ ...r, steps: r.state === 'running' ? 0 : r.steps })
  if (card.dataset.last === signature) return
  card.dataset.last = signature
  const final = r.after ?? r.shown
  const gain =
    final?.score != null && r.before.score != null
      ? Math.round(final.score * 100) - Math.round(r.before.score * 100)
      : null
  get('#reportTitle').textContent = r.shown ? 'Сходство с показом' : 'Сходство с записью'
  const change = get('#reportGain')
  change.textContent =
    final?.score != null && r.before.score != null
      ? Math.round(r.before.score * 100) + '% → ' + Math.round(final.score * 100) + '%'
      : ''
  change.dataset.sign = String(Math.sign(gain ?? 0))
  const stages = get('#reportStages')
  stages.replaceChildren()
  function row(label: string, n: number | null) {
    const line = document.createElement('div'),
      bar = document.createElement('i'),
      value = document.createElement('b')
    line.textContent = label
    bar.style.setProperty('--level', Math.round((n ?? 0) * 100) + '%')
    value.textContent = n == null ? '—' : Math.round(n * 100) + '%'
    line.append(bar, value)
    stages.append(line)
  }
  if (r.before.score !== null) {
    row(r.shown ? 'До показа' : 'До повтора', r.before.score)
    if (r.shown) row('После показа', r.shown.score)
    if (r.after) row(r.state === 'stopped' ? 'При остановке' : 'После повтора', r.after.score)
  } else stages.textContent = 'В выборке нет активных команд. Покажи движение или действие.'
  const stats = get('#reportStats')
  const status = {
    shown: 'Без повтора',
    running: 'Идёт повтор',
    done: 'Повтор завершён',
    stopped: 'Повтор остановлен',
  }[r.state]
  stats.textContent = [
    r.examples + ' прим.',
    r.ticks === null ? '' : fmt(r.ticks / 60) + ' с',
    status + (r.steps && r.state !== 'running' ? ' · ' + r.steps + ' шагов' : ''),
    r.peers ? 'Получили ' + r.sent + ' из ' + r.peers : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const note = get('#pairNote')
  note.hidden = !r.directions?.opposite
  note.textContent = r.directions?.opposite
    ? 'В похожих ситуациях ты ехал в разные стороны · ' +
      r.directions.opposite +
      ' из ' +
      r.directions.pairs +
      ' пар. Проверь, видит ли сеть всё, что учитываешь ты.'
    : ''
  const warning = get('#reportWarning')
  warning.hidden = r.before.score === null || (!r.uniform && r.checked >= 30)
  warning.textContent = r.uniform
    ? 'Почти все действия одинаковы. Проверь другие ситуации.'
    : 'Мало примеров. Оценка может сильно меняться.'
  const detail = get('#reportBreakdown')
  detail.replaceChildren()
  if (r.directions) {
    const explain = document.createElement('p')
    explain.textContent =
      'Пар с похожими входами сети — ' +
      r.directions.pairs +
      '. Для каждого движения ищем ближайший пример в выборке. Разница по каждому входу меньше 0,1. Отмечаем угол между командами больше 120°. Это подсказка, оба пути могут быть верными.'
    detail.append(explain)
  }
  for (const [i, p] of r.before.parts.entries()) {
    const line = document.createElement('div')
    line.textContent =
      p.name +
      ' · ' +
      [r.before, r.shown, r.after]
        .filter(Boolean)
        .map((s) => Math.round(s!.parts[i].value * 100) + '%')
        .join(' → ')
    detail.append(line)
  }
  detail.append('Проверено ' + r.checked + ' из ' + r.examples + ' примеров.')
}
export function showSensors(s: Snapshot) {
  latest = s
  const data = s.telemetry
  const id = s.teacher ?? (s.mode === 'manual' ? s.tanks[0]?.id : window.followedTankId)
  const tank = data && data.id === id ? s.tanks.find((t) => t.id === id) : null
  if (!data || !tank) {
    hideTip()
    panel.hidden = true
    document.body.classList.remove('sensing')
    previous = ''
    return
  }
  const memory = data.memory
  const view = get('#memoryView') as HTMLDetailsElement
  view.hidden = !memory || (!!window.colonyLimits && !window.colonyLimits.ids.includes('memory'))
  if (memory && view.open) {
    const c = (get('#statePlot') as HTMLCanvasElement).getContext('2d')!
    c.clearRect(0, 0, 460, 120)
    const cell = 460 / memory.values.length
    memory.values.forEach((v, i) => {
      c.globalAlpha = 0.16 + 0.84 * Math.abs(v)
      c.fillStyle = v >= 0 ? '#54e9c8' : '#c498ff'
      c.fillRect(i * cell, 0, cell - 3, 42)
      c.globalAlpha = 1
      c.fillStyle = '#cee5ff'
      c.fillRect(i * cell, 46, (cell - 3) * (memory.keep[i] ?? 0), 5)
    })
    c.beginPath()
    c.strokeStyle = '#54e9c8'
    c.lineWidth = 3
    memory.history.forEach((v, i) => c.lineTo(i * 9.7, 117 - v * 61))
    c.stroke()
  }
  get('#forget').onclick = () => window.arena.send({ op: 'forget', id: tank.id })
  const teaching = s.teacher === id
  const key = [s.env.id, id, s.mode].join('/')
  panel.hidden = false
  const changed = previous !== key
  if (changed) {
    if (drillChanged(s.env.id)) for (const box of panel.querySelectorAll('details')) box.open = false
    hideTip()
    previous = key
    compact(false)
    panel.scrollTop = 0
    if (document.body.classList.contains('brush-mode')) document.getElementById('brush')?.click()
  }
  const label =
    tank.name + ' · ' + (teaching ? 'Обучение' : s.mode === 'manual' ? 'Вручную' : 'Слежение')
  if (changed || get('strong').textContent !== label) {
    get('strong').textContent = label
    get('strong').title = s.species[tank.species].name
    get('strong').style.color = s.colors[tank.species]
    button.hidden = s.mode !== 'train'
    button.textContent = teaching ? 'Завершить показ' : 'Взять управление'
    get('#senseExit').hidden = s.mode === 'manual'
  }
  if (panel.classList.contains('compact') || !panel.getClientRects().length) return
  const group = s.species[tank.species]
  const d = group.demo,
    k = s.lessonSettings
  const methods = get('#methodControls'),
    audit = get('#lessonAudit')
  const ids = window.colonyLimits?.ids ?? research.map((t) => t.id)
  const state = [
    s.env.id,
    group.index,
    group.lineage,
    ids.join(),
    Object.keys(d.practice.samples).join(),
    d.trained,
  ].join('/')
  if (methods.dataset.state !== state) {
    methods.dataset.state = state
    controls(
      methods,
      ids,
      group.body.hidden,
      d.options,
      ({ mode, keep, rate, frozen, lessons }) =>
        window.arena.send({
          op: 'practice',
          index: group.index,
          options: { mode, keep, rate, frozen, lessons },
        }),
      d.practice.samples,
      d.trained,
      true,
    )
  }
  methods.hidden = teaching || !!d.practice.remaining
  const card = d.audit && auditCards.get(d.audit)
  if (card && audit.firstChild !== card) {
    audit.replaceChildren(card)
    if (!teaching && !changed)
      requestAnimationFrame(() => {
        if (!audit.hidden && !panel.hidden)
          panel.scrollTop += audit.getBoundingClientRect().top - panel.getBoundingClientRect().top - 54
      })
  }
  audit.hidden = !card || teaching
  get('#comparePanel').hidden = teaching || !d.backup
  get('#compare').textContent = d.comparison === 'Сравнение…' ? 'Остановить тест' : 'Сравнить доставку'
  get('#comparison').textContent = d.comparison?.startsWith('До →') ? '' : (d.comparison ?? '')
  const warning = get('#rewardBlind')
  const chase = s.living?.chase
  warning.hidden = chase ? !!group.body.kit?.filters?.includes('spore') : !group.demo.blindRewards.length
  warning.textContent = chase
    ? 'Для поиска выбери фильтр «' +
      filterName('spore') +
      '» для ближнего круга и подключи направление и дальность.'
    : warning.hidden
      ? ''
      : 'Награды за ' +
        group.demo.blindRewards.join(' и ') +
        ' включены, но сеть не видит этот ресурс. Проверь настройки мира.'
  const signature = lessonSignature(group.body)
  const sources = s.lessonSources.filter(
    (x) => x.signature === signature && (!x.current || x.species !== group.index),
  )
  const copySelect = get('#copySource') as HTMLSelectElement
  const hash = JSON.stringify(sources)
  if (copySelect.dataset.sig !== hash) {
    copySelect.dataset.sig = hash
    copySelect.replaceChildren(...sources.map((x) => new Option(x.name, x.from + '/' + x.species)))
  }
  get('#copyPanel').hidden = teaching || !sources.length
  const practice = d.practice,
    drill = s.drill
  const next = plan(d.options ?? {}, ids, d.trained)
  const active = teaching || !!practice.remaining
  const method = active && d.method ? d.method : next
  const running = d.report?.state === 'running'
  const done = running ? d.report!.steps : Math.max(0, 64 - practice.remaining)
  const total = done + practice.remaining
  const progress = done + ' / ' + total
  const custom = ids.includes('repeat') && Number.isFinite(d.options?.steps)
  get('#repeatPlan').hidden = teaching && !k.record && !d.recorded
  get('#repeatMode').textContent =
    practice.remaining && !running
      ? 'Удачная доставка'
      : (method.adaptive ? 'Авто · ' : '') + trainingMethods[method.mode].name
  get('#repeatEditor').hidden = !!practice.remaining || !ids.includes('repeat')
  if (changed || document.activeElement !== repeatCount)
    repeatCount.value = custom ? String(next.steps) : ''
  get('#repeatAuto').hidden = !custom
  const hint = get('#repeatHint')
  hint.hidden = !!practice.remaining
  hint.textContent = teaching
    ? practice.auto
      ? 'После показа · ' + replaySteps(method, Math.min(d.recorded, practice.limit)) + ' обновл.'
      : 'Автоповтор выключен'
    : custom
      ? 'Для показа и повтора из истории'
      : method.adaptive
        ? '64–2400 обновлений по числу примеров'
        : 'По умолчанию · ' + method.steps + ' обновл.'
  get('#correctHint').hidden = teaching || s.mode !== 'train'
  get('#practice').hidden = s.mode !== 'train'
  const lidar = group.body.wires.some((i) => (i >= 97 && i <= 106) || (i >= 139 && i<147))
  const rules = symmetry(group.body)
  const options =
    practice.remaining || teaching ? { rotate: practice.augment, mirror: practice.mirror } : next
  field('augment').disabled = !!rules.rotationBlock || !ids.includes('rotate')
  field('mirror').disabled = !!rules.mirrorBlock || !ids.includes('mirror')
  field('augment').checked = !rules.rotationBlock && options.rotate
  field('mirror').checked = !rules.mirrorBlock && options.mirror
  const note = symmetryHint(rules, options.rotate, options.mirror)
  if (get('#rotationNote').textContent !== note) get('#rotationNote').textContent = note
  get('#wallTrials').hidden = !lidar || !group.body.wires.some((i) => i >= 87 && i <= 92)
  get('#wallLab').hidden =
    teaching || (!!window.colonyLimits && !window.colonyLimits.ids.includes('walls'))
  get('#wallTip').hidden = !!d.backup && !teaching
  get('#wallExam').hidden = teaching || !d.backup
  get('#wallCompare').textContent = d.comparison === 'Сравнение…' ? 'Остановить тест' : 'Проверить обход'
  get('#wallScore').textContent = d.comparison?.startsWith('Материал') ? '' : (d.comparison ?? '')
  field('autoReview').checked = practice.auto
  field('success').checked = practice.success
  field('memoryLimit').value = String(practice.limit)
  const list = get('#lessonList') as HTMLSelectElement
  const entries = Object.entries(practice.samples)
  const sig = entries.join('|')
  if (!list.options.length || list.dataset.sig !== sig) {
    list.dataset.sig = sig
    list.replaceChildren(new Option('Все записи · ' + entries.reduce((a, [, n]) => a + n, 0), '-1'))
    for (const [id, n] of entries.reverse())
      list.add(new Option((id === '0' ? 'Успешные доставки' : 'Показ №' + id) + ' · ' + n, id))
  }
  list.value = String(practice.selected)
  const repeat = get('#review') as HTMLButtonElement
  repeat.disabled = teaching || !entries.length
  repeat.textContent = practice.remaining ? 'Остановить повторение' : 'Повторить урок'
  get('#reviewProgress').textContent = practice.remaining
    ? 'Выполнено ' + progress + (s.paused ? ' · на паузе' : '')
    : (entries.length
        ? 'К повтору · ' + replaySteps(next, selectedExamples(practice)) + ' обновл. · '
        : '') +
      'Всего выполнено ' +
      practice.steps
  get('#sceneCard').hidden = !drill
  showSeries(s)
  if (drill) {
    const direction = (id: string, q?: { x: number; y: number } | null) => {
      const arrow = get(id)
      arrow.textContent = q ? '↑' : '–'
      arrow.style.transform = q
        ? 'rotate(' + (Math.atan2(q.y - tank.y, q.x - tank.x) + Math.PI / 2) + 'rad)'
        : ''
    }
    direction('#homeBearing', s.home)
    direction('#lootBearing', s.loot[0])
    get('#recordedTime').textContent = drill.flash
      ? drill.attempts * 0.5 +
        ' с сценариев · ' +
        (drill.attempts >= 240 ? 'Можно завершить показ' : 'Удерживайте направление 0,5 с')
      : practice.remaining
        ? 'Повторение · ' + progress
        : 'Доставлено ' + fmt(s.delivered)
  }
  get('#drillProgress').textContent = drill?.flash
    ? 'Сцена ' +
      (drill.attempts + 1) +
      ' · ' +
      (s.paused
        ? 'Нажмите «Старт»'
        : drill.wait === 2
          ? 'Отпустите WASD'
          : drill.wait
            ? 'Выберите направление WASD'
            : k.record
              ? 'Запись…'
              : 'Без записи')
    : drill
      ? (drill.loaded ? 'Вернись на базу' : 'Собери и доставь') +
        ' · ' +
        drill.distance * (1 + drill.level * 0.5) +
        ' ед.'
      : ''
  get('#lessonTools').hidden = s.mode !== 'train'
  get('#methodSettings').hidden = methods.hidden
  showResults(d.report, teaching)
  const courier = !!drill || group.body.wires.some((i) => i >= 93 && i <= 96)
  get('#deliveryTrials').hidden = !courier
  get('#lessonKeys').hidden = !teaching
  get('#lessonCount').hidden = !teaching
  get('#historySize').textContent = String(entries.length)
  get('#lessonState').textContent = teaching
    ? !k.record
      ? 'Без записи'
      : s.paused
        ? 'Нажми «Старт»'
        : 'Идёт запись'
    : practice.remaining
      ? 'Повторение'
      : k.record
        ? d.report?.state === 'done'
          ? 'Повтор завершён'
          : d.report?.state === 'stopped'
            ? 'Повтор остановлен'
            : 'Готово к показу'
        : 'Без записи'
  get('#correctHint').textContent = k.record
    ? 'Удерживай C для короткой поправки'
    : 'Запись выключена. Управление без обучения.'
  get('#replayLive').hidden = !practice.remaining
  if (practice.remaining) {
    get('#replayText').textContent = (s.paused ? 'Пауза · ' : 'Выполнено ') + progress
    const bar = get('#replayBar') as HTMLProgressElement
    bar.max = total
    bar.value = done
  }
  get('#undoLesson').hidden = !d.backup || teaching
  field('protect').checked = k.immortal
  field('recordLesson').checked = k.record
  if (document.activeElement !== field('interval')) field('interval').value = String(k.interval)
  if (document.activeElement !== field('lessonPenalty')) field('lessonPenalty').value = String(k.penalty)
  if (teaching) {
    const keys: Record<string, string> = {
      fx: 'A / D',
      fy: 'W / S',
      turn: 'Мышь',
      fire: 'ЛКМ',
      boost: 'V — рывок по тяге',
      drill: 'Удерживай B (И) — пила',
      drillPower: 'Shift+B — полмощности',
      pickup: 'G — подбор',
      heal: 'F — лечение',
      bolt: 'E',
      mount1: '1',
      mount2: '2',
      mount3: '3',
      mount4: '4',
      divide: 'R',
    }
    get('#lessonKeys').textContent = data.actions.map((a) => keys[a.key]).join(' · ')
    const text = [
      'Примеры ' + ((practice.samples[practice.serial] ?? 0) + d.pending),
      'Обновления ' + d.version,
      'Получили ' + d.sent + ' из ' + Math.max(0, group.alive - 1),
      data.hz + ' решений/с',
    ]
    const counter = get('#lessonCount')
    if (counter.dataset.last !== text.join()) {
      counter.dataset.last = text.join()
      text.forEach((value, i) => {
        let el = counter.children[i] as HTMLElement | undefined
        if (!el) {
          el = document.createElement('span')
          el.tabIndex = 0
          el.dataset.help = counterHints[i]
          counter.append(el)
        }
        el.textContent = value
      })
    }
  }
  const angle = ((tank.angle * 180) / Math.PI + 360) % 360
  get('#noseArrow').setAttribute('transform', 'rotate(' + angle + ')')
  get('#motionArrow').setAttribute('d', 'M0 0L' + tank.vx / 5 + ' ' + tank.vy / 5)
  labels[0].textContent = (Math.round(angle) % 360) + '°'
  labels[1].textContent = Math.round(Math.hypot(tank.vx, tank.vy)) + ' ед/с'
  labels[2].textContent = Math.ceil(tank.hp) + ' / 100'
  labels[3].textContent =
    fmt(tank.material) + (tank.spores ? ' ◆ + ' + sampleAmount(tank.spores) : '') + ' / 12'
  const power = data.power
  let tools = document.getElementById('livingTools')
  if (!tools) {
    tools = document.createElement('div')
    tools.id = 'livingTools'
    tools.style.cssText =
      'font-size:12px;line-height:1.55;color:var(--cos-t);font-variant-numeric:tabular-nums'
    get('#drivePower').before(tools)
  }
  const readings = systemsReadout(tank, data.actions).map((row) => row.join(' '))
  if (s.deliveredSpores) readings.push('Доставлено · ' + sampleAmount(s.deliveredSpores))
  tools.hidden = !readings.length
  tools.textContent = readings.join(' · ')
  tools.style.color = tank.drillLocked || tank.gunLocked ? '#ffb071' : 'var(--cos-t)'
  drawActions(data.actions)
  get('#drivePower').textContent = power
    ? 'Расход · ' +
      fmt(power.draw) +
      ' эн/с' +
      (power.charge == null
        ? ''
        : ' · ' + Math.round(power.charge * 100) + '%' + (power.cooling ? ' · Подзарядка' : ''))
    : ''
  window.monitor.paintGauges(gauges, data)
  get('#sensorDetails span').textContent = String(gauges.childElementCount)
  if (gauges.classList.contains('expanded')) {
    for (const canvas of gauges.querySelectorAll<HTMLCanvasElement>('canvas[data-gauge]')) {
      let input = canvas.parentElement!.querySelector('pre')
      if (!input) {
        input = document.createElement('pre')
        canvas.parentElement!.append(input)
      }
      const text = canvas.dataset.readings ?? ''
      if (input.textContent !== text) input.textContent = text
    }
  }
}
const redraw = () => {
  if (latest) showSensors(latest)
}
new ResizeObserver(redraw).observe(gauges)
window.addEventListener('resize', redraw)
