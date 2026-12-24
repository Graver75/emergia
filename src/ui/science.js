import { scoringSummary } from '../assistant/lessonRules'
import {cosIcon} from './cosmos'
import scienceStyles from './science.css?inline'
import mentorStyles from './mentorPanel.css?inline'
import { courseCard, projectCard, courseShortcut } from './mentorPlan'
import { chosenDesign, copyComparison, rewardsPanel, examLabel } from './lessonEditor'
import lessonStyles from './lessonEditor.css?inline'
import { planCourse, wantsProject } from '../assistant/course'
import { escortDefaults, escortRequired, escortTitles } from '../assistant/escort'
import { lessonChecks, lessonRadar } from './lessonRadar'
import { diagnosticChat } from './diagnosticChat'
import { playerText, returnChecks } from '../assistant/mentorLanguage'
import {
  analysisPanel,
  attachment,
  costStrip,
  signalBoard,
  routeBoard,
  panel,
  metrics,
  gauge,
  line,
  architecture,
  reply,
  resizePanel,
  command,
} from './mentorPanel'
import { analysisOptions, availableModes, describeAnalysis } from '../analysis/chat.js'
import { research } from '../beta/tree'
import { migoDiscovered } from './discovery'
import { crewRequest, mapContext, wantsMap } from '../assistant/mapCommands'
import { lessonFacts } from '../assistant/lessonFacts'
import { asksCapabilities, capabilities } from '../assistant/capabilities'
import { missingMapTech, lessonGoals, miningPreset, miningRequest, pickupPreset } from '../assistant/lessonMap'
import { returnPatch, courseDesign, design, route, inspectDesign, uniqueDesignReports } from '../assistant/science'
import { repairQuote } from '../beta/economy'
const uuid = () => crypto.randomUUID()
const analysisEnabled = import.meta.env?.VITE_NEURO_ANALYSIS !== 'off'
const node = (tag, text = '', cls = '') => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
async function request(body, path = 'mentor') {
  if (body?.refs) body = { ...body, refs: body.refs.map(({ parent, pub, ...ref }) => ref) }
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          keepalive: body.action === 'pause',
        }
      : {},
  )
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Нет соединения')
  return data
}
const labels = {
  planLesson: 'Программа урока',
  proposeDesign: 'Конструкция',
  inspectSpecies: 'Архитектура',
  episodeSummary: 'События',
  expeditionStats: 'Экспедиции',
  researchPath: 'Путь исследования',
  measureSignal: 'Влияние на решение',
  compareFrozen: 'Проверка навыков',
  previewWorld: 'Учебный мир',
}
const states = {
  done: 'Готово',
  running: 'Идёт расчёт',
  paused: 'Пауза',
  cancelled: 'Остановлено',
  uncertain: 'Ответ не получен',
  limit: 'Достигнут лимит',
  error: 'Нет ответа',
}
const goals = { mining: 'Поиск и добыча руды', delivery: 'Доставка', pickup: 'Подбор без базы', wall: 'Обход стены', ore: 'Рудное поле' }
const escortExample = 'Научи майнера держаться рядом с оператором, добывать руду возле него и у метки, после снятия метки возвращаться к оператору.'
const initialCargo = (lesson) => lesson.cargo ?? (lesson.loaded ? 12 : 0)
export function setupScience(index, colony) {
  if ((colony && !migoDiscovered) || window.openScience) return
  const device = uuid(),
    local = new Map()
  const dialog = node('dialog')
  dialog.id = 'science'
  dialog.innerHTML = `<header><svg class="orbital" viewBox="0 0 52 52" aria-hidden="true">
 <g fill="none" stroke="currentColor"><circle cx="26" cy="26" r="24" opacity=".23"/><circle class="orbitTrack" cx="26" cy="26" r="21" stroke-dasharray="27 5 3 6" stroke-width="1.5"/><path d="M12 30 20 14 36 18 39 34 24 40Z M12 30 26 25 36 18 M20 14 26 25 39 34 M24 40 26 25" opacity=".72"/></g>
 <g fill="currentColor"><circle cx="12" cy="30" r="2"/><circle cx="20" cy="14" r="2.5"/><circle cx="36" cy="18" r="2"/><circle cx="39" cy="34" r="2.5"/><circle cx="24" cy="40" r="2"/><circle cx="26" cy="25" r="4"/></g></svg><div><small>EMERGIA　/　ЛАБОРАТОРИЯ</small><h2>Ассистент</h2></div><button id="sRead" aria-pressed="false" title="Скрыть поле ввода и инструменты">Читать</button><button id="sClose" aria-label="Закрыть">×</button></header>
 <section><select id="sThreads" aria-label="Диалог"></select><button id="sNew">＋ Диалог</button><button id="sDelete">Удалить</button></section>
 <main><article id="sLog"></article><article id="sResults"></article></main>
 <footer><output role="status"></output><div id="sRefs"></div><section id="sQuick"></section>
 <section><input id="sSearch" placeholder="@ Вид, эпизод, технология" autocomplete="off"><button id="sLocal">＋ Текущая сеть</button></section><div id="sList"></div>
 <details id="sLab"><summary>Инструменты лаборатории <span>Бесплатно</span></summary><div id="sManual"></div></details>
 <textarea aria-label="Вопрос ассистенту" maxlength="12000" placeholder="Почему с полным мешком он не едет домой?"></textarea>
 <section class="modelBar"><select id="sModels" aria-label="Модель"></select><span id="sBalance" title="Остаток ИИ-кредитов"></span><label>Лимит <input type="number" min="1" id="sLimit"></label></section>
 <small id="sInfo"></small><section class="sendBar"><button id="sPause" title="Получить ответ на текущий шаг и приостановить следующие">Пауза</button><button id="sCancel">Стоп</button><button class="primary" id="sSend">Спросить</button></section></footer>`
  const styles = node('style', scienceStyles + mentorStyles + lessonStyles)
  if (index) document.head.append(styles)
  document.body.append(dialog)
  resizePanel(dialog)
  for (const key of ['keydown', 'keyup']) dialog.addEventListener(key, (e) => e.stopPropagation())
  const $ = (s) => dialog.querySelector(s),
    out = $('output'),
    log = $('#sLog'),
    answer = $('#sResults'),
    search = $('#sSearch'),
    models = $('#sModels'),
    limit = $('#sLimit'),
    text = $('textarea'),
    threads = $('#sThreads')
  const guard = (fn) => async () => {
    try {
      await fn()
    } catch (e) {
      out.textContent = e.message
    }
  }
  const button = (label, fn) => {
    const b = node('button', label)
    b.onclick = guard(fn)
    return b
  }
  const open = button('', () => show())
  open.title = 'Ассистент'
  open.innerHTML = cosIcon('spark',16)+'<span>Ассистент</span>'
  open.id = 'labScience'
  if (index) document.querySelector('#context')?.prepend(open)
  let replay
  let courseCopy
  let mapDraft
  let lessonMode = false, projectMode = false, hasProject = false, coachTarget
  const canProject = () => colony && !diagnostic() && tech().includes('mentorPlan')
  const reviewing = () => !lessonMode && !projectMode && !editor && !diagnostic() && index && tech().includes('mentorMaps') &&
      (coachTarget || (/штраф|награ[дж]|поощр|разбери (итог|проверк|результат)|за что (сня|минус)/i.test(text.value) &&
        !/созда|составь|сгенерир|нов[уюый]+ (карт|урок)|план обучен|научи|собери/i.test(text.value) &&
        !refs.some(r=>r.type==='episode'||r.type==='version')))
  const planning = () => canProject() && !lessonMode && (projectMode ||
    (!(crewRequest(text.value) && wantsMap(text.value, !!mapDraft)) && wantsProject(text.value, hasProject)))
  const lessonSource = () => refs.find(r => r.type === 'blueprint') ?? refs.find(r => r.type === 'local')
  const canPlan = () => colony && !diagnostic() && tech().includes('mentorMaps') && !!(index || lessonSource())
  const composing = () => canPlan() && !planning() && (lessonMode || wantsMap(text.value, !!mapDraft))
  const saw = r => r?.spec?.outputs.includes('drill') && tech().includes('drill')
  let refs = [],
    editor = null,
    origin = null,
    episodes = [],
    items = [],
    thread = uuid(),
    current,
    consulting = false,
    awaitingReply,
    job,
    active,
    epoch = 0,
    refreshTimer,
    tariffs = []
  const diagnostic = () => refs.find((r) => r.type === 'diagnostic')
  let serverTech, resources, selectedProject, recentProject
  const tech = () => serverTech ?? replay?.tech ?? diagnostics.tech(diagnostic()) ?? window.colonyLimits?.ids ?? (colony ? [] : research.map((t) => t.id))
  const diagnostics = diagnosticChat({button,node,dialog,text,answer,tech,price,render,refs:()=>refs})
  let analysisOwner = colony ? null : 'sandbox'
  let freshAnalysis
  const analysisAllowed = () => analysisEnabled && analysisOwner && tech().includes('neuroMap')
  const analysis = analysisPanel({
    dialog,
    button,
    tech,
    async source(ref) {
      if (!analysisAllowed()) throw Error('Для анализа нужна «Карта влияния»')
      const base = { uid: analysisOwner, online: colony, tech: tech() }
      if (ref.type === 'local') {
        const model = local.get(ref.id)?.model
        if (!model?.weights) throw Error('Копия недоступна. Прикрепи текущую сеть заново.')
        return { ...base, model }
      }
      const clip = ref.type === 'episode' ? episodes.find((e) => e.id === ref.id) : null
      const version = items.find((v) => v.type === 'version' && v.id === (clip?.parent ?? ref.id))
      if (!version || (ref.type === 'episode' && !clip)) throw Error('Эта версия или запись недоступна.')
      const data = { ...base, node: version.id, pub: version.pub }
      if (clip) return { ...data, episode: clip.id }
      return { ...data, model: await request({ action: 'read', id: version.id }, 'library') }
    },
    discuss:
      colony &&
      (async (ref, report) => {
        if (text.value.trim() && !confirm('Заменить введённый вопрос?')) return
        if (ref.type === 'local') {
          // Keep the exact copy, even if the player selected another species since.
          if (local.has(ref.id) && !refs.some((x) => x.id === ref.id) && refs.length < 8) {
            refs.push({ ...ref })
            render()
          }
        } else {
          const item = items.find((x) => x.type === ref.type && x.id === ref.id)
          if (item) await attach(item)
        }
        text.value = 'Объясни этот результат и его ограничения. ' + describeAnalysis(report)
        $('#sLab').open = false
        reading(false)
        text.focus()
        price()
      }),
  })
  const number = (max, v = 1) => {
    const i = node('input')
    i.type = 'number'
    i.min = 1
    i.max = max
    i.value = v
    return i
  }
  function episodeReports(checks, ref) {
    // All measurements for the same recording and question share one disclosure.
    const group = node('details', '', 'episodeChecks')
    const summary = node('summary', 'Разбор записи · № ' + checks[0].report.tank)
    const tabs = node('section')
    const content = node('div')
    const n = checks.filter((x) => x.name === 'measureSignal').length
    if (n) summary.append(node('span', 'Замеров · ' + n))
    group.append(summary, tabs, content)
    const choices = checks.map(({ name, report: v, args: a }) => {
      const { kind, index, layer = 0, from = 0 } = v.probe ?? a
      const label =
        name === 'episodeSummary'
          ? 'События'
          : kind === 'material'
            ? 'Материал'
            : kind === 'input'
              ? 'Вход ' + (index + 1)
              : kind === 'neuron'
                ? 'Нейрон ' + (layer + 1) + '.' + (index + 1)
                : 'Связь ' + (layer + 1) + ' · ' + (from + 1) + ' → ' + (index + 1)
      const sec = (x) => String(x).replace('.', ',')
      const start = a.start ?? 0,
        end = a.end ?? 30
      const range =
        start === 0 && end === 30
          ? 'вся запись'
          : start === end
            ? sec(start) + ' с'
            : sec(start) + '–' + sec(end) + ' с'
      const tab = button(label + (name === 'episodeSummary' ? '' : ' · ' + range), () => select(tab))
      tabs.append(tab)
      return tab
    })
    function select(tab) {
      const current = checks[choices.indexOf(tab)]
      for (const b of choices) b.setAttribute('aria-pressed', String(tab === b))
      content.replaceChildren()
      // Older reports have only the material delta. Recompute on demand with
      // the free instrument, leaving the saved reply and the wallet untouched.
      if (
        current.report.conflict?.opposite &&
        !current.report.conflict.example &&
        ref?.type === 'episode'
      ) {
        const refresh = button('Сравнить оба сигнала · бесплатно', async () => {
          refresh.disabled = true
          try {
            const { report } = await request({
              action: 'manual',
              refs: [{ type: 'episode', id: ref.id }],
              name: 'measureSignal',
              args: { ...current.args, ref: 0 },
            })
            current.report = report
            if (refresh.isConnected) select(tab)
          } finally {
            refresh.disabled = false
          }
        })
        content.append(refresh)
      }
      preview(content, current.name, current.report, ref)
    }
    tabs.hidden = choices.length === 1 && !n
    group.ontoggle = () => {
      if (group.open && !content.childElementCount) select(choices[0])
    }
    log.append(group)
  }
  function rulePreview(plan,v,spec) {
    if (plan.rewardsEnabled === false)
      return node('div','Только показ · начисление наград и штрафов отключено.','mpRulePanel')
    const fee = (n,unit)=>n ? '−'+n.toLocaleString('ru-RU')+' '+unit : 'выкл.'
    const note = node('small','Полный мешок · подбор '+fee(plan.rules.fullPickup,'за кусочек')+' · пила '+fee(plan.rules.drillFull,'в секунду на полной мощности'))
    const panel = node('div','','mpRulePanel')
    panel.append(note,rewardsPanel(v,spec,plan))
    return panel
  }
  function preview(box, name, v, r, task = uuid(), building = false, auto = true, setup, routeOnly = false) {
    const row = panel(name, labels[name], r?.label)
    if (name === 'episodeSummary' || name === 'measureSignal') {
      row.append(
        metrics([
          ['Юнит', '№ ' + v.tank],
          ['Время', v.seconds + ' с'],
          ['Решения', v.decisions],
          ['Груз', v.spores ? v.material + ' ◆ + ' + v.spores + ' ✺' : v.cargo ?? '—'],
        ]),
        gauge('Полный мешок', v.full, v.samples, ' замеров'),
        gauge('Скорость ниже 3', v.slow, v.samples, ' замеров'),
      )
      if (v.fullFrame)
        row.append(
          node(
            'small',
            'На ' +
              v.fullFrame.seconds +
              ' с мешок полон (12 из 12), здоровье полное. Ещё одну частицу в этот момент подобрать нельзя.',
          ),
        )
      if (!v.samples) row.append(node('small', 'На этом отрезке нет отсчётов положения.'))
      if (v.directionChanges >= 2)
        row.append(
          node(
            'p',
            'Смен направления тяги относительно ближайшего материала — ' +
              v.directionChanges +
              '. Частица могла смениться.',
          ),
        )
      if (v.comparison?.some((x) => !x.samePublication))
        row.append(node('p', 'В записи другая публикация. Замер относится к версии из эпизода.'))
      if (v.conflict)
        row.append(
          node(
            'p',
            'Противоположное влияние материала и направления на точку в ' +
              v.conflict.opposite +
              ' из ' +
              v.conflict.tested +
              ' решений.',
          ),
        )
      if (v.conflict?.example) {
        const sample = v.conflict.example
        const signed = (n) => (n > 0 ? '+' : '') + n.toFixed(4).replace('.', ',')
        const pair = (xy) => 'X ' + signed(xy[0]) + '   Y ' + signed(xy[1])
        row.append(
          node(
            'h4',
            'Сигналы расходятся · ' + sample.seconds + ' с · ' + Math.round(sample.angleDegrees) + '°',
          ),
          line('Тяга', pair(sample.original)),
          line('Влияние материала', pair(sample.materialDelta)),
          line('Направление · ' + v.navigation, pair(sample.directionDelta)),
          node(
            'small',
            'Каждый сигнал отключали отдельно на том же кадре. Показана разница между исходной тягой и тягой без него.',
          ),
        )
      }
      if (v.scope) {
        row.append(
          node('p', v.scope),
          gauge('Совпало ' + v.matched + ' решений', v.matched, v.decisions, ' решений'),
        )
        if (v.example) {
          row.append(node('h4', 'Максимальное изменение · ' + v.example.seconds + ' с'))
          v.outputs
            .slice(0, 3)
            .forEach((o, i) =>
              row.append(line(command(o), v.example.original[i] + ' → ' + v.example.masked[i])),
            )
        } else row.append(node('small', 'Нет совпавших решений'))
      }
    } else if (name === 'researchPath') {
      for (const [i, x] of v.steps.entries()) {
        row.append(line(String(i + 1).padStart(2, '0') + '　' + x.name, x.cost + (x.currency === 'spores' ? ' ✺' : ' ◆')))
        if (x.oneOf.length) row.append(node('small', 'Одно из испытаний — ' + x.oneOf.join(' / ')))
      }
      row.append(line(v.steps.length ? 'Всего' : 'Уже изучено', v.total + ' ◆' + (v.spores ? ' + ' + v.spores + ' ✺' : ''), 'ok'))
      if (colony)
        row.append(
          button('Показать в исследованиях', () => {
            dialog.close()
            replay?.leave()
            window.dispatchEvent(new CustomEvent('science-tech', { detail: r.id }))
          }),
        )
    } else if (name === 'planLesson' || name === 'proposeDesign') {
      const fromDraft = name === 'planLesson' && r.type === 'blueprint' && editor?.id === r.id
      const data = fromDraft ? { index: 0 } : local.get(r.id)
      const escort = v.escort
      const chain = v.checks?.length ? lessonChecks(v.checks, escort) : null
      if (name === 'planLesson') {
        const homeRoute = v.goal === 'delivery' && v.checks?.includes('home')
        row.append(
          node(
            'h4',
            escort ? escortTitles[escort.mode]
              : v.goal === 'pickup' && v.layout?.some((p) => p.kind === 'wall')
              ? 'Объезд стены и подбор без базы'
              : homeRoute ? 'Маршрут с возвратом на базу' : goals[v.goal],
          ),
          line(
            'Карта',
            v.crew || v.layout || homeRoute || v.goal !== 'delivery'
              ? 'Свободная · останови кнопкой «Пауза»'
              : '5 попыток до паузы · до 18 с на каждую',
          ),
          line('Обновлений сети после показа', v.repeats > 1 ? v.repeats : 'По режиму обучения'),
          line('Старт', 'На паузе'),
        )
        if (v.scoring) row.append(line('Изменения правил', scoringSummary(v.scoring)))
        const cargo = initialCargo(v)
        if (escort) {
          const { min, max, hold, speed, delay, mode } = escort
          row.append(line('Оператор', 'Движется по маршруту · ' + speed + ' ед/с'))
          if (mode !== 'signal') row.append(line('Сопровождение', min + '–' + max + ' ед. · ' + hold + ' с подряд'))
          if (mode === 'signal') row.append(line('Метка', 'Активна со старта'))
          if (mode === 'switch' || mode === 'delivery') {
            row.append(line('Метка', (delay ? 'Через ' + delay + ' с' : 'Сразу') + ' после подбора у оператора'))
            row.append(line('Снятие метки', mode === 'delivery' ? 'После разгрузки на базе' : 'После подбора у метки'))
          }
          if (mode !== 'signal') row.append(line('Без метки', 'Двигайся рядом с оператором'))
          if (v.checks.includes('marker')) row.append(line('По метке', 'Езжай к отмеченной жиле и добывай там'))
          if (v.returnHome) row.append(line('Мешок полон', 'Сдай 12 ◆ на базе'))
          if (mode !== 'follow') row.append(line('Работа пилы', 'Для зачёта распили руду в нужной зоне'))
          row.append(node('small', 'Зачёт получает только юнит, который сам выполнил цели по порядку. Условия действуют на учебной копии.'))
        } else if (v.layout) row.append(line('Расстановка', 'Своя карта · без автосброса'))
        else if (v.goal === 'delivery' && !homeRoute) row.append(line('Дистанция', v.distance + ' ед.'))
        if (!chain && (v.layout || v.goal === 'delivery' || v.goal === 'mining')) {
          const scatter = v.goal === 'delivery' && !v.layout && cargo === 12
          row.append(line('Груз на старте', cargo + ' из 12 ◆' + (scatter ? ' · мимо россыпи' : '')))
        }
        if (v.goal === 'mining' && !escort) {
          if (!v.layout) row.append(line('Жилы', '3 · первая в ' + v.distance + ' ед.'))
          if (v.followMarker) row.append(line('Метка', 'На первой жиле'))
          if (!chain && v.returnHome) row.append(line('До полного мешка', 'Собрать ещё ' + (12 - cargo) + ' ◆'))
          row.append(node('small', 'Правила действуют на учебной копии. Исходная сеть и её настройки сохранятся.'))
        }
        if (v.goal === 'ore') row.append(line('Зерно руды', v.seed))
        if (chain) {
          const values = [...row.querySelectorAll(':scope > .readout, :scope > small:not(.teleSub)')]
          const settings = node('details','','lessonRules')
          settings.append(node('summary','Условия урока и награды'),...values)
          const supply = node('div','','lessonSupply')
          const gauge = node('span','','lessonHold')
          gauge.setAttribute('aria-hidden','true')
          for(let i=0;i<12;i++)gauge.append(node('i','',i<cargo?'filled':''))
          supply.append(node('span','На старте'),gauge,node('b',cargo+' из 12 ◆'))
          if (v.returnHome) supply.append(node('strong','Собрать ещё '+(12-cargo)+' ◆'))
          else if (homeRoute) supply.append(node('strong','Возврат без груза'))
          if (escort?.mode !== 'follow') row.append(supply)
          row.append(settings, chain.root)
        }
        else if (v.goal === 'mining' && v.returnHome) {
          const target = v.followMarker ? 'достичь метки, распилить' : 'распилить'
          row.append(node('p', 'Для зачёта нужно ' + target + ' хотя бы один фрагмент руды и привезти на базу 12 ◆ за один рейс.'))
        } else if (v.criterion) row.append(node('p', v.criterion))
        if (v.warning) row.append(node('blockquote', v.warning))
      } else {
        const changes = node('details')
        changes.append(node('summary', 'Изменения конструкции'))
        changes.open = r.type === 'blueprint'
        for (const [key, value] of Object.entries(v.patch)) {
          if(key==='routes'){
            changes.append(routeBoard(value, v.patch.source ?? r.spec.kit?.source))
            continue
          }
          if (key === 'wires') {
            changes.append(signalBoard(r.spec.wires, value))
            continue
          }
          const label = {
            source: 'Цель',
            hull: 'Корпус',
            radius: 'Радиус',
            thrust: 'Тяга',
            core: 'Ядро',
            hz: 'Частота',
            ring: 'Обзор',
            hidden: 'Нейроны',
            activations: 'Активации',
            outputs: 'Команды',
          }[key]
          changes.append(
            line(
              label ?? key,
              key === 'source'
                ? 'Своя база'
                : key === 'outputs'
                  ? value.map(command).join(', ')
                  : String(value),
            ),
          )
        }
        row.append(changes)
        for (const [title, key] of [
          ['Параметр'],
          ['Масса', 'mass'],
          ['Скорость', 'speed'],
          ['Энергия', 'energy'],
          ['Вычисления', 'load'],
          ['Ремонт', 'repair'],
        ]) {
          const tr = node('div', '', 'compareLine')
          const format = (d) =>
            key === 'repair' ? repairQuote(d).price + ' ◆' : d[key].toFixed(key === 'load' ? 0 : 1)
          tr.append(
            node('span', title),
            node('span', key ? format(v.before) : 'Было'),
            node('strong', key ? format(v.after) : 'Стало'),
          )
          row.append(tr)
        }
        row.append(
          node(
            'blockquote',
            v.reset ? 'Новая сеть со случайными весами' : 'Совместимые веса сохранятся',
          ),
        )
      }
      if (name === 'proposeDesign' && v.swarm)
        row.append(
          node(
            'small',
            'В пустую экспедицию поместится ' + v.capacity + ' из ' + v.swarm.count + ' юнитов.',
          ),
        )
      if (r.type === 'blueprint' && name === 'proposeDesign') {
        const stale =
          'Снимок устарел. Открой Ассистента из конструктора ещё раз и запроси новую конфигурацию.'
        if (editor?.id === r.id) {
          const result = node('div')
          result.setAttribute('role', 'status')
          const apply = button('Применить к черновику', () => {
            try {
              if (editor?.id !== r.id) throw Error(stale)
              const { spec, reset } = design(editor.spec, v.patch, tech())
              if (editor.applyDesign(spec, reset)) {
                dialog.close()
                return
              }
              result.textContent = 'Эта конфигурация уже в черновике. Изменений нет.'
            } catch (e) {
              result.textContent = 'Не удалось применить. ' + e.message
            }
            apply.disabled = true
            result.scrollIntoView({ block: 'nearest' })
          })
          row.append(
            node(
              'small',
              v.patch.routes
                ? 'Изменится только черновик. В обученной копии новые связи начнут с нулевым весом. Удаление пути или смена условия может сразу изменить команды.'
                : 'Изменится только черновик. Для закрепления навыка нужен показ или обучение.',
            ),
            apply,
            result,
          )
        } else row.append(node('blockquote', stale))
      } else if (!data) {
        const attached = editor || refs.find((x) => x.type === 'local' && local.has(x.id))
        if (name === 'planLesson' && attached)
          row.append(
            button('Проверить с текущей схемой', () => {
              answer.querySelector('.planLesson')?.remove()
              preview(answer, name, v, attached)
            }),
          )
        else row.append(node('small', 'Открой диалог из конструктора или прикрепи текущую сеть заново.'))
      } else {
        const history = [v]
        let position = 0
        const refresh = button(
          name === 'planLesson' ? 'Обновить схему' : 'Создать дочернюю версию',
          async () => {
            const source = { index: data.index, ticket: r.id, task }
            if (name === 'planLesson') {
              let changed = false
              if (fromDraft || setup?.notes.length) {
                if (fromDraft && editor?.id !== r.id) throw Error('Прикрепи актуальную схему')
                const bp = fromDraft ? editor.lessonSource() : { index:data.index, spec:structuredClone(data.model.spec) }
                if (!setup?.chosen && (setup || (v.goal === 'delivery' && initialCargo(v) > 0))) {
                  const patch = setup?.patch ?? returnPatch(bp.spec)
                  if (Object.keys(patch).length) {
                    const result = design(bp.spec, patch, tech())
                    bp.spec = result.spec
                    if (result.reset) bp.weights = undefined
                    changed = true
                  }
                }
                source.blueprint = bp
              }
              const shown = v
              const plan = await window.speciesTree.science({ ...source, plan: shown, preview: true })
              if (!row.isConnected || !dialog.open) return
              const layout = v.layout ?? (!escort && v.goal === 'mining' && tech().includes('mentorResources') && tech().includes('density') ? miningPreset() : undefined)
              const editable =
                !building && !routeOnly && !escort && (v.goal === 'delivery' || layout) && tech().includes('mentorMaps')
              const update = async (layout) => {
                if (v.goal !== 'delivery' && !layout.length)
                  throw Error('Для этого урока нужна расстановка')
                const next = structuredClone(v)
                next.layout = layout.length ? layout : undefined
                if (next.course && !next.course.retry) next.course.program[next.course.index].layout = next.layout
                await window.speciesTree.science({ ...source, plan: next, preview: true })
                history.splice(position + 1)
                history.push(next)
                position++
                v = next
                await refresh.onclick()
              }
              const map = lessonRadar(
                plan,
                source.blueprint?.spec ?? r.spec,
                layout ?? [],
                tech(),
                button,
                editable ? update : null,
                chain,
                v,
              )
              const stage = node('section', '', 'lessonStage')
              if (routeOnly) {
                stage.classList.add('withRoute')
                stage.append(node('h4','Пример со старта · без обучения'), map,
                  button('Закрыть маршрут', () => row.remove()))
                row.insertBefore(stage, refresh)
                refresh.hidden = true
                map.scrollIntoView({block:'center'})
                return
              }
              stage.setAttribute('aria-live', 'polite')
              stage.append(
                node(
                  'h4',
                  building ? '◈  Сборка карты · шаг ' + building : escort ? 'Полигон · предпросмотр' : 'Схема карты · согласование',
                ),
                map,
                rulePreview(plan,v,source.blueprint?.spec ?? r.spec),
                ...(v.adaptive ? [
                  node('small','До экзамена · показов '+v.shows+' · '+examLabel(v.adaptive.strictness)),
                  node('small',[
                    v.adaptive.guard?'Защита включена':'Без защиты от повторов',
                    v.adaptive.hints && !v.demoOnly?'Подсказки до '+v.adaptive.fade+' с':'Без подсказок',
                    v.demoOnly?'Только показ':'Показ + самообучение',
                  ].join(' · ')),
                  ...(plan.crew ? [node('small','Рой · '+plan.crew.members.map((m,i)=>(i+1)+' '+m.name).join(' · ')+
                    ' · в общий фонд '+Math.round((v.crew.share??0.5)*100)+'%')] : []),
                  ...v.adaptive.rules.map((rule,i)=>node('small',(i+1)+' · '+rule.title+(rule.required?' · обязательно':''))),
                ] : []),
                ...(setup ? [copyComparison(setup.original ?? r.spec,setup,plan.fresh)] : []),
                ...(setup?.editCopy ? [button(setup.chosen ? 'Редактировать копию' : 'Применить',
                  () => setup.editCopy(v.course.program,setup))] : []),
                ...(!building && !v.course && canProject() && index && v.goal!=='ore' && !(v.goal==='wall' && v.layout)
                  ? [button('Настроить в редакторе',()=>localCourse(r,v))] : []),
                ...(escort ? [] : [node(
                  'small',
                  'Стартов ' +
                    plan.starts.length +
                    ' · стен ' +
                    plan.walls.length +
                    ' · руды ' +
                    plan.ore.length +
                    ' · материала ' +
                    plan.loot.length,
                ),
                node('small', 'Жёлтый — материал · оранжевый — руда · серый — стены')]),
                ...(changed
                  ? [
                      node(
                        'blockquote',
                        setup ? 'Изменения в копии · ' + setup.notes.join(', ') + '.' : 'Только на копии настроим мешок, направление на базу и тягу X/Y.',
                      ),
                    ]
                  : []),
                ...(plan.fresh
                  ? [node('small', 'Копия начнёт с новыми весами. Исходная схема сохранится.')]
                  : []),
                ...(escort ? [] : [node(
                  'small',
                  'Синий — старт · ' +
                    (plan.home ? 'бирюзовая база' : 'без базы') + (plan.marker ? ' · сиреневая метка' : '') +
                    ' · груз ' +
                    plan.cargo +
                    ' ◆ · зерно ' +
                    plan.seed,
                )]),
                ...(building
                  ? [node('small', 'Ассистент уточняет схему…')]
                  : [
                      button('Открыть на паузе', async () => {
                        if (fromDraft) {
                          if (editor?.id !== r.id) throw Error('Обнови схему')
                          editor.lessonSource()
                          await window.speciesTree.saveLessonDraft()
                        }
                        await window.speciesTree.science({
                          ...source,
                          plan: shown,
                          approval: plan.approval,
                        })
                        replay?.leave()
                        if (fromDraft) {
                          editor.lessonSource(true)
                          courseCopy = undefined
                        }
                        dialog.close()
                      }),
                      button('Отмена', () => stage.remove()),
                    ]),
              )
              if(chain && !building) {
                stage.classList.add('withRoute')
                const actions = node('div','','lessonLaunch')
                actions.append(...stage.querySelectorAll(':scope > button'))
                stage.append(actions)
              }
              row.querySelector('.lessonStage')?.remove()
              row.insertBefore(stage, refresh)
              if (building) refresh.hidden = true
              if (editable) {
                if (position || history.length > 1)
                  mapDraft = {
                    thread,
                    ref: r.id,
                    goal: v.goal,
                    returnHome:v.returnHome,
                    followMarker:v.followMarker,
                    layout: v.layout,
                    loaded: initialCargo(v) === 12,
                    ...(v.cargo != null ? { cargo: v.cargo } : {}),
                    ...(v.checks ? { checks: v.checks } : {}),
                    distance: v.distance,
                  }
                const controls = node('div', '', 'radarActions')
                if (position > 0)
                  controls.append(
                    button('↶ Отменить', () => {
                      v = history[--position]
                      return refresh.onclick()
                    }),
                  )
                if (position < history.length - 1)
                  controls.append(
                    button('↷ Вернуть', () => {
                      v = history[++position]
                      return refresh.onclick()
                    }),
                  )
                stage.append(controls)
              }
              if (box === answer || auto) stage.scrollIntoView({ block: 'nearest' })
            } else {
              const { spec } = design(data.model.spec, v.patch, tech())
              const approval = await window.speciesTree.science({ ...source, spec })
              await window.speciesTree.design(data.index, { spec, science: r.id, task, approval }, () =>
                dialog.close(),
              )
            }
          },
        )
        row.append(refresh)
        if (name === 'planLesson' && auto)
          queueMicrotask(() => {
            if (row.isConnected && dialog.open) refresh.click()
          })
      }
    } else if (name === 'compareFrozen') {
      for (const [k, x] of Object.entries(v)) {
        if (!Number.isFinite(x.score)) continue
        row.append(
          x.income
            ? line(k, x.score.toFixed(1) + ' ◆ · ' + x.n + ' проверок')
            : gauge(k, x.score.toFixed(1), x.n),
        )
      }
    } else if (name === 'expeditionStats') {
      row.append(
        metrics([
          ['Публикация', v.publication],
          ['Всего доставлено', (v.aggregate?.income ?? 0).toFixed(2) + ' ◆'],
        ]),
      )
      if (!v.lives?.length) row.append(node('small', 'Индивидуальные замеры пока не поступили'))
      for (const x of v.lives ?? []) {
        row.append(
          line('Выход ' + x.expedition + ' · № ' + x.tank, x.delivered.toFixed(2) + ' ◆'),
          node('small', 'Доставок ' + x.trips + ' · простой ' + x.idle.toFixed(1) + ' с'),
        )
      }
    } else if (name === 'inspectSpecies') architecture(row, v)
    else if (name === 'previewWorld')
      row.append(
        metrics([
          ['Сторона карты', v.side],
          ['Юниты', v.tanks],
        ]),
      )
    const details = node('details')
    details.append(node('summary', 'Данные проверки'), node('pre', JSON.stringify(v, null, 2)))
    row.append(details)
    if (box === log && !['planLesson', 'proposeDesign'].includes(name)) {
      const more = node('details')
      more.append(node('summary', 'Подробнее · ' + labels[name]), row)
      box.append(more)
    } else {
      box.append(row)
      if (box === answer) row.scrollIntoView({ block: 'start' })
    }
  }
  function architectureIntro(snapshot) {
    const intro = node('div', '', 'architectureIntro')
    intro.dataset.thread = thread
    intro.dataset.ref = snapshot.id
    preview(intro, 'inspectSpecies', { spec:snapshot.spec, world:snapshot.world, ...inspectDesign(snapshot.spec,tech()) }, snapshot)
    return intro
  }
  const manual = async (r, name, args = {}) => {
    const intro = log.querySelector('.architectureIntro')
    if (name === 'inspectSpecies' && intro?.dataset.ref === r.id) {
      intro.scrollIntoView({block:'start'})
      return
    }
    let v
    if (colony && !tech().includes('diagnose') && name !== 'researchPath') {
      out.textContent = 'Для проверок открой «Ассистент» за споры Ми-Го.'
      return
    }
    if (r.type === 'tech') v = route(r.id, tech())
    else if (['blueprint', 'local'].includes(r.type) && name === 'inspectSpecies')
      v = { spec: r.spec, world: r.world, ...inspectDesign(r.spec, tech()) }
    else if (['version', 'local'].includes(r.type) && name === 'compareFrozen') {
      const data =
        r.type === 'version'
          ? { model: await request({ action: 'read', id: r.id }, 'library'), tech: tech() }
          : local.get(r.id)
      if (!data || !tech().includes('skills'))
        throw Error('Прикрепи копию после исследования контроля навыков')
      out.textContent = 'Проверяю копию без обучения…'
      job?.terminate()
      const w = (job = new Worker(new URL('./scienceCheck.js', import.meta.url), { type: 'module' }))
      v = await new Promise((ok, no) => {
        const timer = setTimeout(() => {
          w.terminate()
          no(Error('Проверка прервана'))
        }, 30000)
        w.onmessage = (e) => {
          clearTimeout(timer)
          ok(e.data)
        }
        w.onerror = () => {
          clearTimeout(timer)
          no(Error('Проверка прервана'))
        }
        w.postMessage(data)
      })
      w.terminate()
      r.check = v
      out.textContent = 'Результаты прикреплены'
      for (const other of refs.filter((x) => x !== r && x.check)) {
        const delta = panel('compareFrozen', 'Сравнение навыков', other.label + ' → ' + r.label)
        for (const [k, x] of Object.entries(v))
          if (other.check[k]) {
            const suffix = x.income ? ' ◆' : ' / ' + x.n
            delta.append(line(k, other.check[k].score.toFixed(1) + ' → ' + x.score.toFixed(1) + suffix))
          }
        answer.append(delta)
      }
    } else if (!colony && name === 'planLesson') v = args
    else
      v = (
        await request({
          action: 'manual',
          refs: [r, ...(r.type === 'episode' ? refs.filter((x) => x.type === 'version') : [])],
          name,
          args: { ...args, ref: 0 },
        })
      ).report
    if (name === 'planLesson') answer.querySelector('.planLesson')?.remove()
    preview(answer, name, v, r)
  }
  function chooseClip() {
    const list = $('#sList')
    list.replaceChildren()
    const matches = origin ? episodes.filter((e) => e.parent === origin.id) : episodes
    if (!matches.length)
      list.append(
        node('p', 'Записей пока нет. В экспедиции выбери юнита и нажми «Сохранить последние 30 с».'),
      )
    for (const e of matches) {
      list.append(
        button(e.label, async () => {
          await attach(e)
          $('#sLab').open = false
          await manual(e, 'episodeSummary')
          text.focus()
        }),
      )
    }
    if (origin && episodes.length > matches.length)
      list.append(
        button('Все записи колонии', () => {
          search.value = 'Эпизод ·'
          filter()
        }),
      )
    list.scrollIntoView({ block: 'nearest' })
  }
  function showCapabilities(explicit) {
    log.querySelector('.mentorWelcome')?.remove()
    const card = panel('reply', 'Что я умею', 'Доступно твоей колонии')
    card.classList.add('mentorWelcome')
    card.append(node('p', 'Выбери задачу. Открытие инструментов бесплатно. Вопросы модели оплачиваются отдельно.'))
    const icons = { project:'☷', design: '⌬', episode: '◷', stats: '↗', research: '✧', kit: '✓', fleet: '◈', skills: '◎', map: '◇', analysis: '∿' }
    for (const [id, title, description] of capabilities(tech(), analysisAllowed())) {
      const b = button('', () => startCapability(id))
      b.className = 'topic'
      const copy = node('span')
      copy.append(node('b', title), node('small', description))
      b.append(node('i', icons[id]), copy, node('i', '›'))
      card.append(b)
    }
    log.append(card)
    if (explicit) {
      reading(false)
      $('#sLab').open = false
      $('#sList').replaceChildren()
      out.textContent = 'Справка · 0 кр.'
      card.scrollIntoView({ block: 'start' })
    }
  }
  async function startCapability(id) {
    reading(false)
    out.textContent = ''
    if (id === 'project') return toggleProject(true)
    if (id === 'map' && canPlan()) return toggleLesson(true)
    if (id === 'research' || id === 'design') {
      lessonMode = false
      if (text.value.trim() && !confirm('Заменить набранный вопрос?')) return
      text.value = id === 'design'
        ? 'Какие сигналы нужны юниту, чтобы собирать материал и возвращаться на базу?'
        : 'Какие исследования помогут моему виду лучше обходить препятствия?'
      price()
      text.focus()
      return
    }
    if (id === 'episode') {
      const clip = refs.find(r => r.type === 'episode')
      return clip ? manual(clip, 'episodeSummary') : chooseClip()
    }
    const eligible = r => {
      if (id === 'stats') return r.type === 'version' && r.pub != null
      if (id === 'map') return r.type === 'blueprint' || r.type === 'local'
      if (id === 'analysis' && r.type === 'episode') return true
      if (id !== 'skills' && id !== 'analysis' && r.type === 'blueprint') return true
      return r.type === 'local' || r.type === 'version'
    }
    const runFor = async r => {
      if (id === 'map') return toggleLesson(true)
      $('#sLab').open = false
      if (id === 'analysis') return analysis.show(answer, r, analysisOptions(r, tech()), true)
      return manual(r, id === 'stats' ? 'expeditionStats' : id === 'skills' ? 'compareFrozen' : 'inspectSpecies')
    }
    const source = refs.find(eligible)
    if (source) return runFor(source)
    const list = $('#sList')
    list.replaceChildren()
    if (id !== 'stats' && index && !editor)
      list.append(button('Текущая сеть', async () => {
        await attach({ type: 'local' })
        const copy = refs.find(eligible)
        if (copy) await runFor(copy)
      }))
    for (const r of items.filter(eligible))
      list.append(button(r.label, async () => {
        await attach(r)
        await runFor(refs.find(x => x.id === r.id))
      }))
    if (!list.childElementCount)
      list.append(node('p', id === 'stats' ? 'Сначала опубликуй версию вида для экспедиции.' : 'Открой Ассистента из лаборатории и прикрепи текущую сеть.'))
    list.scrollIntoView({ block: 'nearest' })
  }
  function toggleProject(on) {
    selectedProject = undefined
    projectMode = on
    lessonMode = false
    reading(false)
    $('#sLab').open = false
    $('#sList').replaceChildren()
    price()
    text.focus()
  }
  function toggleLesson(on) {
    projectMode = false
    lessonMode = on
    $('#sLab').open = false
    $('#sList').replaceChildren()
    price()
    text.focus()
  }
  function quick() {
    const line = $('#sQuick')
    line.replaceChildren()
    if (colony && !tech().includes('diagnose')) return
    if (colony)
      line.append(button('Что ты умеешь?', () => showCapabilities(true)))
    if (diagnostic() && tech().includes('diagnose')) {
      diagnostics.quick(line,diagnostic())
      return
    }
    if (replay && refs.some((r) => r.id === replay.id))
      line.append(
        button('Спросить о моменте', () => {
          const question = text.value.trim().replace(/^На отметке [\d.,]+ с записи\s*/, '')
          replay.selected = replay.offset()
          replay.prefix = 'На отметке ' + (replay.selected / 60).toFixed(1) + ' с записи '
          text.value = (replay.prefix + (question || 'почему юнит так поступил?')).slice(
            0,
            text.maxLength,
          )
          text.focus()
          price()
        }),
      )
    if (canProject()) {
      const plan = button('Планирование', () => toggleProject(!projectMode))
      plan.id = 'sPlan'
      line.append(plan)
    }
    if (canPlan()) {
      if (canProject() && index) {
        const edit = button('Редактор урока',async ()=>{
          if (!lessonSource()) await attach({type:'local'})
          if (!dialog.open || !lessonSource()) return
          $('#sLab').open = true
          $('#sManual .lessonPreset')?.scrollIntoView({block:'center'})
          $('#sManual .lessonPreset select')?.focus()
        })
        edit.id='sLessonEditor'
        edit.insertAdjacentHTML('afterbegin',cosIcon('adjust',15))
        line.append(edit)
      }
      const compose = button('Урок по описанию', () => toggleLesson(!lessonMode))
      compose.id = 'sCompose'
      line.append(compose)
      if (escortRequired(escortDefaults).every(id => tech().includes(id))) {
        const preset = button('Добыча с оператором', () => {
          if (text.value.trim() && text.value !== escortExample && !confirm('Заменить текст вопроса примером урока?')) return
          text.value = escortExample
          toggleLesson(true)
        })
        preset.title = 'Вставить пример запроса. Его можно изменить перед отправкой.'
        preset.insertAdjacentHTML('afterbegin', cosIcon('pilot', 14))
        preset.id = 'sEscort'
        line.append(preset)
      }
      if (saw(lessonSource())) {
        line.append(button('Поиск и добыча руды', () => manual(lessonSource(), 'planLesson', {
          goal: 'mining', loaded: false, distance: 60, repeats: 1, seed: 731,
        })))
      }
    }
    if (colony) line.append(button('Выбрать эпизод', chooseClip))
    if (editor && refs.some((r) => r.id === editor.id)) {
      line.append(
        ...(tech().includes('mentorMaps') && !saw(editor) ? [button('Карта возврата', () =>
              manual(
                refs.find((r) => r.id === editor.id),
                'planLesson',
                { goal: 'delivery', loaded: true, distance: 120, repeats: 1, seed: 731 },
              ),
            )] : []),
        button('Настроить возврат', () => {
          const patch = returnPatch(editor.spec)
          if (!Object.keys(patch).length) {
            out.textContent =
              'Мешок, направление на базу и обе команды тяги уже подключены. Теперь можно учить юнит возвращаться.'
            return
          }
          const { before, after, reset } = design(editor.spec, patch, tech())
          answer.querySelector('.proposeDesign')?.remove()
          preview(answer, 'proposeDesign', { before, after, reset, patch }, editor)
        }),
      )
    }
    const sources = new Set(
      refs
        .filter((r) => r.type === 'episode')
        .map((r) => r.parent)
        .filter(Boolean),
    )
    for (const source of sources) {
      const version = items.find((r) => r.type === 'version' && r.id === source)
      if (!version || refs.some((r) => r.id === source)) continue
      line.append(
        button(
          'Прикрепить версию из эпизода' + (sources.size > 1 ? ' · ' + version.label : ''),
          async () => {
            await attach(version)
            $('#sLab').open = false
            await manual(version, 'inspectSpecies')
          },
        ),
      )
    }
    const net = refs.find((r) => r.type === 'local') ?? refs.find((r) => r.type === 'version')
    if (net && tech().includes('skills'))
      line.append(
        button('Проверить сеть', async () => {
          await manual(net, 'compareFrozen')
          out.textContent = 'Проверка завершена. Веса не изменились.'
        }),
      )
    if (origin && origin.pub != null && refs.some((r) => r.id === origin.id))
      line.append(button('Итоги экспедиций', () => manual(origin, 'expeditionStats')))
    if (editor)
      line.append(
        node(
          'small',
          editor.editorIndex == null
            ? 'Новая схема без обученной сети.'
            : !refs.some((r) => r.type === 'local') && refs.some((r) => r.type === 'episode')
              ? 'Запись показывает поведение юнита в экспедиции.'
              : net
                ? 'Проверки относятся к сети до правок. В чат попадают результаты без весов.'
                : 'Сеть до правок не прикреплена.',
        ),
      )
  }
  function render() {
    quick()
    price()
    const chips = $('#sRefs'),
      panel = $('#sManual')
    chips.replaceChildren()
    panel.replaceChildren()
    if (colony && !tech().includes('diagnose')) {
      panel.append(node('small','Изучи «Ассистент» за споры Ми-Го. После этого проверки в лаборатории доступны без ИИ-кредитов.'))
      return
    }
    if (!refs.length) panel.append(node('small', 'Прикрепи объект через @ или выбери текущую сеть.'))
    for (const r of refs) {
      chips.append(
        attachment(
          r,
          button('', () => {
            refs = refs.filter((x) => x !== r)
            render()
          }),
        ),
      )
      const line = node('section')
      panel.append(node('small', r.label), line)
      if (r.type === 'diagnostic') {
        diagnostics.controls(line,r)
        continue
      }
      const add = (name) => line.append(button(labels[name], () => manual(r, name)))
      if (analysisAllowed() && ['version', 'episode', 'local'].includes(r.type)) {
        line.append(
          button('Карта влияния', () => {
            $('#sLab').open = false
            analysis.show(answer, r, analysisOptions(r, tech()), true)
          }),
        )
      }
      if (r.type === 'tech') add('researchPath')
      if (r.type === 'version') {
        add('inspectSpecies')
        if (r.pub != null) add('expeditionStats')
        if (tech().includes('skills')) add('compareFrozen')
      }
      if (r.type === 'blueprint') {
        add('inspectSpecies')
      }
      if (r.type === 'local') {
        add('inspectSpecies')
        if (tech().includes('skills')) add('compareFrozen')
      }
      if (r.type === 'local' || r.type === 'blueprint') {
        if (!tech().includes('mentorMaps')) continue
        const goal = node('select'),
          cargo = number(12, 0),
          loaded = node('input'),
          returnHome = node('input'),
          distance = number(200, 90),
          repeats = number(20),
          seed = number(1e6, 731)
        const choices = lessonGoals(tech(), canProject() ? undefined : r.spec.outputs)
        goal.setAttribute('aria-label', 'Готовое упражнение')
        for (const k of choices) goal.add(new Option(goals[k], k))
        if (saw(r)) goal.value = 'mining'
        cargo.min = 0
        cargo.required = true
        cargo.inputMode = 'numeric'
        loaded.type = returnHome.type = 'checkbox'
        cargo.oninput = () => { loaded.checked = cargo.valueAsNumber === 12 }
        loaded.onchange = () => { cargo.value = loaded.checked ? 12 : 0 }
        distance.min = 60
        const form = node('section')
        const field = (title, input) => {
          const label = node('label', title + ' ')
          label.append(input)
          return label
        }
        form.className = 'lessonPreset'
        const cargoField = field('Груз на старте', cargo)
        const fullBag = field('Полный мешок', loaded)
        const withReturn = field('С возвратом', returnHome)
        form.append(goal, cargoField, field('Дистанция', distance))
        if (tech().includes('repeat')) form.append(field('Шаги', repeats))
        const seedField = field('Зерно руды', seed)
        if (choices.includes('ore')) form.append(seedField)
        goal.onchange = () => {
          const mining = goal.value === 'mining'
          cargoField.hidden = !(mining || goal.value === 'delivery')
          cargo.max = mining ? 11 : 12
          if (cargoField.hidden || cargo.valueAsNumber > +cargo.max) cargo.value = 0
          loaded.checked = cargo.valueAsNumber === 12
          fullBag.remove()
          withReturn.remove()
          if (!cargoField.hidden) cargoField.after(mining ? withReturn : fullBag)
          distance.parentNode.hidden = ['ore', 'wall'].includes(goal.value)
          seed.parentNode.hidden = goal.value !== 'ore'
          distance.value = mining ? 60 : 90
        }
        goal.onchange()
        const plan = (edit) => {
            if (!cargoField.hidden && !cargo.reportValidity()) return
            const stage = {
              goal: goal.value,
              ...(goal.value === 'pickup' ? { layout: pickupPreset(+distance.value) } : {}),
              ...(!cargoField.hidden ? { cargo: cargo.valueAsNumber } : {}),
              ...(goal.value === 'mining' && returnHome.checked ? { returnHome: true } : {}),
              loaded: goal.value === 'delivery' && cargo.valueAsNumber === 12,
              distance: +distance.value,
              repeats: +repeats.value,
              seed: goal.value === 'ore' ? +seed.value : 731,
            }
            if (edit || (stage.goal==='mining' && !saw(r) && canProject())) return localCourse(r,stage)
            return manual(r, 'planLesson',stage)
        }
        form.append(button('План урока', () => plan(false)))
        if (index && canProject()) form.append(button('Настроить этап',()=>plan(true)))
        panel.append(form)
      }
      if (r.type === 'episode') {
        add('episodeSummary')
        const kind = node('select'),
          i = number(124),
          l = number(5),
          f = number(124)
        kind.add(new Option('Вход', 'input'))
        kind.add(new Option('Материал · группа', 'material'))
        if (tech().includes('intervention')) {
          kind.add(new Option('Нейрон', 'neuron'))
          kind.add(new Option('Связь', 'link'))
        }
        const probe = node('section')
        const start = number(30, 0),
          end = number(30, 30)
        start.min = 0
        const fields = () => {
          probe.replaceChildren(kind)
          if (kind.value !== 'material') probe.append('№', i)
          if (['link', 'neuron'].includes(kind.value)) probe.append('Слой', l)
          if (kind.value === 'link') probe.append('Из', f)
          probe.append(
            'От',
            start,
            'до',
            end,
            'с',
            button('Измерить', () =>
              manual(r, 'measureSignal', {
                kind: kind.value,
                index: i.value - 1,
                layer: l.value - 1,
                from: f.value - 1,
                start: +start.value,
                end: +end.value,
              }),
            ),
          )
        }
        kind.onchange = fields
        fields()
        panel.append(probe)
      }
    }
  }
  async function attach(r) {
    if (refs.length >= 8 && !refs.some(x=>x.id===r.id)) throw Error('До восьми вложений')
    if (r.type === 'local') {
      const i = r.editorIndex ?? index(),
        stamp = epoch,
        d = await window.speciesTree.science({ index: i })
      if (stamp !== epoch || !dialog.open) return
      if (local.size >= 16) local.delete(local.keys().next().value)
      local.set(d.ticket, { ...d, index: i })
      const { name, kit, wires, outputs, hidden, activations, routes, cuts } = d.model.spec
      r = {
        type: 'local',
        id: d.ticket,
        label: name + (r.editorIndex != null ? ' · до правок' : ' · копия'),
        spec: { name, kit, wires, outputs, hidden, activations, ...(routes?.length ? {routes}:{}), ...(cuts?.length ? {cuts}:{}) },
        world: d.world,
      }
    }
    if (!refs.some((x) => x.id === r.id)) refs.push({ ...r })
    search.value = ''
    $('#sList').replaceChildren()
    render()
    $('#sLab').open = true
  }

  function filter() {
    const q = search.value.replace(/^@/, '').toLowerCase()
    $('#sList').replaceChildren(
      ...items
        .filter((x) => (x.type !== 'tech' || tech().includes(x.id)) && x.label.toLowerCase().includes(q))
        .slice(0, 40)
        .map((x) => button(x.label, () => attach(x))),
    )
  }
  search.oninput = search.onfocus = filter
  text.oninput = () => {
    price()
    if (text.value.endsWith('@')) {
      text.value = text.value.slice(0, -1)
      search.focus()
    }
  }
  $('#sLocal').onclick = guard(() => attach({ type: 'local', editorIndex: editor?.editorIndex }))
  function localCourse(ref,stage) {
    if (stage.goal==='ore') throw Error('Для экзамена выбери упражнение с измеримой целью.')
    const stages=[{...stage,title:stage.title ?? goals[stage.goal]}]
    const setup=courseDesign(ref.spec,stages,tech())
    const t={id:uuid(),refs:[ref],text:stages[0].title}
    const card=planPanel(t,{name:'planCourse',args:{ref:0},report:{stages,setup}})
    answer.replaceChildren()
    log.append(card)
    reading(true)
    card.querySelector('.mpEditor').open=true
    card.scrollIntoView({block:'start'})
  }
  // Return to the same plan (including local unsaved stages), with a new
  // blueprint stamp and no approval from a preview of the old configuration.
  function returnToPlan(t, x, planThread, stages, next) {
    const { editorIndex, applyDesign, lessonSource, ...snapshot } = next
    const source = lessonSource()
    design(source.spec,{},tech())
    if (!['fx','fy'].every(key=>next.spec.outputs.includes(key)))
      throw Error('Для уроков нужны обе команды тяги. Включи силу X и силу Y.')
    if (stages.some(s=>s.goal==='mining') && !next.spec.outputs.includes('drill'))
      throw Error('Для добычи руды подключи команду «Пила».')
    thread = planThread
    editor = next
    courseCopy = {task:t.id,thread,editor,stages,snapshot,
      fresh:editorIndex==null && !source.versionId && !source.weights}
    refs = [snapshot,...refs.filter(item=>item.type!=='blueprint').slice(0,7)]
    $('#sLocal').hidden = true
    answer.replaceChildren()
    render()
    const previous = [...log.querySelectorAll('.mentorPlan')].find(card=>card.dataset.task===t.id)
    const updated = planPanel(t,x)
    if (previous) previous.replaceWith(updated)
    else log.append(updated)
    if (!dialog.open) dialog.showModal()
    reading(true)
    updated.querySelector('.mpCompare').open=true
    updated.querySelector('.mpActions button')?.focus({preventScroll:true})
    updated.querySelector('.mpActions')?.scrollIntoView({block:'center'})
  }
  function planPanel(t,x) {
    const report = x.report
    const edit = () => {
      if (x.name === 'project') {
        toggleProject(true)
        selectedProject = t.id
      }
      else {
        reading(false)
        if (!text.value.trim()) text.value = t.text
        toggleLesson(true)
      }
    }
    const showTech = id => {
      dialog.close()
      window.dispatchEvent(new CustomEvent('science-tech', {detail:id}))
    }
    if (x.name==='project') return projectCard(t,report,{
      button,tech:tech(),resources,edit,study:showTech,
      toggle:async (i,done)=>{
        const id = thread
        await request({action:'projectStep',id:t.id,thread:id,index:i,done})
        if(dialog.open && thread===id) {
          report.steps[i].done=done
          const old = [...log.querySelectorAll('.mentorPlan')].find(card=>card.dataset.task===t.id)
          old?.replaceWith(planPanel(t,x))
        }
      },
      draft:s=>{
        if(text.value.trim() && !confirm('Заменить набранный текст заданием урока?'))return
        text.value=('Собери урок. '+s.title+'. '+s.detail).slice(0,text.maxLength)
        toggleLesson(true)
      },
      build: index && window.studio && (() => {
        dialog.close()
        if (!editor) window.studio.open('edit')
      }),
      train: index && !editor && (() => {
        dialog.close()
        const scenario = document.getElementById('livingScenario')
        if(document.getElementById('settings').hidden) document.getElementById('options').click()
        scenario.value='frontier'
        scenario.dispatchEvent(new Event('change'))
        const details = document.getElementById('livingPractice')
        details.open=true
        details.scrollIntoView({block:'center'})
      }),
    })
    const ref = t.refs[x.args.ref]
    const bound = courseCopy?.task === t.id && courseCopy.thread === thread && courseCopy.editor === editor
    const roster = window.speciesTree?.lessonRoster?.() ?? []
    const lead = editor ? editor.editorIndex : (local.get(ref.id)?.index ?? index?.())
    const stages = bound ? courseCopy.stages : report.stages
    let setup = report.setup
    if (bound) {
      setup = chosenDesign(ref.spec,editor.spec)
      setup.reset ||= courseCopy.fresh
    } else {
      try { setup = courseDesign(ref.spec,stages,tech(),report.setup?.equipment) } catch { /* Older plans can reference locked research. */ }
    }
    const program = { ...report,stages,setup }
    const editCopy = index && window.studio?.editLesson && setup.spec && ((draftStages, proposal=setup) => {
      if (current) throw Error('Дождись завершения текущего вопроса.')
      if (bound) {
        courseCopy.stages = draftStages
        answer.replaceChildren()
        dialog.close()
        return
      }
      if (editor) editor.lessonSource()
      const row = roster.find(item=>item.index===lead)
      const sameSource = row?.name === ref.spec.name && ref.type === 'local'
      if (!editor && !sameSource && !confirm('Исходная сеть не прикреплена. Открыть учебную копию с новыми весами?')) return
      if (editor && editor.id !== ref.id && JSON.stringify(editor.spec) !== JSON.stringify(ref.spec) &&
          !confirm('Заменить текущую схему в конструкторе на учебную копию из этого плана?')) return
      const planThread = thread
      const { spec, reset } = proposal
      design(spec,{},tech())
      window.studio.editLesson({
        spec, reset, index:sameSource ? lead : null,
        back:next => returnToPlan(t,x,planThread,courseCopy?.task===t.id ? courseCopy.stages : draftStages,next),
      })
      answer.replaceChildren()
      dialog.close()
    })
    return courseCard(t,program,{
      button, edit, editCopy, unit:setup.spec?.name ?? ref.spec.name,
      source:ref.spec, lead, roster, tech:tech(),
      dirty:stages=>{
        if (bound && courseCopy?.task===t.id) courseCopy.stages = stages
        answer.querySelector('.planLesson')?.remove()
      },
      show:async member=>{
        dialog.close()
        await window.speciesTree.train(member)
      },
      back:run=>{
        dialog.close()
        if(!run.active) {
          window.arena.send({op:'stop'})
          window.arena.send({op:'env',key:run.env})
        }
      },
      coach:run=>{
        if (text.value.trim() && !confirm('Заменить текст вопроса разбором этапа?')) return
        text.value = 'Разбери результаты проверки текущего урока. Что получилось, какие штрафы включены и что стоит изменить? Предложи нужный повтор.'
        coachTarget = run.env
        reading(false)
        toggleLesson(false)
      },
      stage:async (stage,i,retry,stages,revise,routeOnly)=>{
        if (!index) throw Error('Открой этот диалог из лаборатории')
        if ((i || retry) && editor) throw Error('Заверши редактирование и вернись к учебной карте')
        const id = thread
        if (bound && (courseCopy?.task!==t.id || courseCopy.editor!==editor))
          throw Error('Открой актуальную учебную копию в конструкторе.')
        let r = bound ? courseCopy.snapshot : editor && refs.find(r=>r.id===editor.id)
        if (!r) {
          window.arena.send({op:'stop'})
          const at = i || retry ? 0 : (local.get(ref.id)?.index ?? index())
          const d = await window.speciesTree.science({index:at})
          if (id!==thread || !dialog.open) return
          if(local.size>=16)local.delete(local.keys().next().value)
          local.set(d.ticket,{...d,index:at})
          r={type:'local',id:d.ticket,spec:d.model.spec,label:d.model.spec.name+' · копия'}
        }
        if (!bound && !i && !retry && r.spec.name!==ref.spec.name)
          throw Error('Открой вид «'+ref.spec.name+'» в конструкторе или на учебной карте')
        const firstSetup = i===0 && !retry
          ? { ...(bound ? setup : courseDesign(r.spec,stages,tech(),report.setup?.equipment)), editCopy }
          : null
        answer.replaceChildren()
        reading(true)
        preview(answer,'planLesson',{...stage,...(revise && {revise:true}),course:{thread,index:i,count:stages.length,program:stages,...(retry && {retry:retry.env})}},
          r,t.id,false,true,firstSetup,routeOnly)
        answer.scrollIntoView({block:'start'})
      },
    })
  }
  if (index) courseShortcut(open,button,async run=>{
    if (!run) return
    thread=run.thread
    text.value=''
    await show()
    let card=[...log.querySelectorAll('.mentorPlan')].find(x=>x.dataset.task===run.id)
    if (!card && run.programStages?.length && canProject()) {
      const spec=window.speciesTree.lessonRoster().find(v=>v.index===0)?.spec
      if (spec) {
        const t={id:run.id,text:run.programStages[run.index].title,refs:[{type:'local',spec}]}
        card=planPanel(t,{name:'planCourse',args:{ref:0},report:{stages:run.programStages,setup:{notes:[]}}})
        log.append(card)
      }
    }
    if(card) {
      reading(true)
      card.scrollIntoView({block:'start'})
    } else out.textContent='Диалог плана недоступен. Учебная карта сохранена.'
  })
  function price() {
    const m = tariffs.find((x) => x.id === models.value)
    dialog.classList.toggle('processing', !!current)
    $('#sPause').hidden = $('#sCancel').hidden = !current
    const help = tech().includes('diagnose') && asksCapabilities(text.value)
    const compose = !reviewing() && composing() && !help
    const plan = !reviewing() && planning() && !help
    $('#sPlan')?.setAttribute('aria-pressed',String(projectMode))
    $('#sCompose')?.setAttribute('aria-pressed', String(lessonMode))
    text.placeholder = plan ? hasProject ? 'Что изменить в плане? Например, разбей боевую проверку на два шага.' : 'Какого юнита хочешь создать? Например, бойца, который уклоняется и стреляет.'
      : canPlan()
      ? saw(lessonSource()) ? 'Например, сделай урок поиска и добычи руды. Начни с близкой жилы.'
        : lessonMode ? 'Опиши задачу, обстановку и что юнит должен сделать'
          : 'Опиши урок своими словами или задай вопрос о юните'
      : 'Почему с полным мешком он не едет домой?'
    $('#sSend').disabled = !!current || (!m && !help)
    $('#sSend').textContent = help ? 'Показать возможности' : reviewing() ? 'Разобрать урок' : plan ? hasProject ? 'Уточнить план' : 'Составить план' : compose ? 'Собрать урок' : 'Спросить'
    if (help) {
      $('#sInfo').textContent = 'Бесплатно · вопрос не отправляется модели'
      return
    }
    if (compose && !crewRequest(text.value) && planCourse(text.value,tech())) {
      $('#sInfo').textContent = 'Готовые упражнения · без списания ИИ-кредитов'
      return
    }
    if (plan) {
      $('#sInfo').textContent = 'План · не более ' + limit.value + ' кр. В Arion могут уйти цель, контекст диалога, сводки вложений, исследования и запасы колонии.'
      return
    }
    if (m && (compose || reviewing())) {
      $('#sInfo').textContent = (compose ? 'Урок' : 'Разбор') + ' · не более ' + limit.value +
        ' кр. В Arion могут уйти вопрос, сведения о юните, названия и команды участников роя, условия урока, события и итоги проверок. Веса остаются на устройстве.'
      return
    }
    const extra = diagnostic() ? new TextEncoder().encode(JSON.stringify(diagnostic().diagnostic)).length : 0
    $('#sInfo').textContent = m
      ? (compose ? (lessonSource() ? 'Урок · ' + lessonSource().label : 'Прикреплю текущую сеть') : m.description || 'Ответ модели') +
        ' · оценка первого шага до ' +
        Math.min(+limit.value, Math.ceil((((16000 + extra + text.value.length * 4) * m.input + 4096 * m.output) * m.markup) / 1000)) +
        ' кр. В Arion уйдут вопрос и сводки вложений. Лимит на весь вопрос.'
      : (models.dataset.reason || '') + ' Ручные проверки работают без ИИ-кредитов.'
  }
  limit.oninput = price
  models.onchange = price
  async function sync() {
    if (!colony) return
    const token = epoch,
      selected = thread
    const data = await request({ action: 'list', thread })
    if (token !== epoch || selected !== thread || !dialog.open) return
    serverTech = data.researchIds
    resources = data.resources
    dialog.classList.toggle('mentorLocked', !tech().includes('diagnose'))
    if (analysisOwner !== data.analysisOwner) {
      analysis.clear()
      analysisOwner = data.analysisOwner
    }
    const old = models.value
    tariffs = data.models
    models.replaceChildren(...tariffs.map((m) => new Option(m.name, m.id)))
    if (tariffs.some((m) => m.id === old)) models.value = old
    models.dataset.reason = !data.login
      ? 'Привяжи аккаунт для чата с моделью.'
      : data.needsResearch
        ? 'Открой узел «Ассистент» за споры Ми-Го в исследованиях колонии.'
        : 'Сейчас нет доступных моделей.'
    if (!tariffs.length) models.add(new Option(!data.login ? 'Привяжи аккаунт' : data.needsResearch ? 'Изучи «Ассистент»' : 'Модели недоступны', ''))
    $('#sBalance').textContent = data.balance + ' кр.'
    limit.max = data.cap
    // A running question temporarily reserves its whole budget. Don't use
    // that temporary balance to shrink the next question's limit.
    const holding = current || data.tasks.some(t => t.state === 'running')
    const ceiling = !holding && data.balance > 0 ? Math.min(data.balance, data.cap) : data.cap
    if (!limit.value || +limit.value > ceiling) limit.value = Math.min(ceiling, 50)
    limit.title = 'На весь вопрос, до ' + data.cap + ' кр.'
    threads.replaceChildren(...data.threads.map((x) => new Option(x.title, x.id)))
    if (!data.threads.some((x) => x.id === thread)) threads.add(new Option('Новый диалог', thread))
    threads.value = thread
    const intro = log.querySelector('.architectureIntro')
    log.replaceChildren()
    recentProject = data.tasks.findLast(t => t.reports?.some(x=>x.name==='project'))?.id
    hasProject = !!recentProject
    if (!tech().includes('diagnose')) {
      log.append(node('p', 'Изучи «Ассистент» за 1 спору в дереве исследований.'))
      return
    }
    // The automatic blueprint belongs to the opening of an empty conversation.
    // Keep it above messages during refresh, never append it as a new reply.
    if (editor) {
      if (intro?.dataset.thread === thread && intro.dataset.ref === editor.id) log.append(intro)
      else if (!data.tasks.length) log.append(architectureIntro(editor))
    }
    if (!data.tasks.length && diagnostic()) diagnostics.welcome(log,diagnostic())
    else if (!data.tasks.length && tech().includes('diagnose')) showCapabilities(false)
    for (const t of data.tasks) {
      const question = node('article', '', 'question')
      question.append(node('p', t.text))
      if (t.refs.length) {
        const samples = node('div', '', 'historyRefs')
        for (const x of t.refs)
          samples.append(
            attachment(
              x,
              null,
              x.type === 'local' && !local.has(x.id)
                ? ' (копия недоступна)'
                : x.type === 'episode' &&
                    items.some((y) => y.type === 'version') &&
                    !items.some((y) => y.id === x.id)
                  ? ' (запись удалена)'
                  : '',
            ),
          )
        question.append(samples)
      }
      log.append(question)
      if (t.diagnostic && t.reports?.length && t.state !== 'cancelled')
        diagnostics.result(log,t)
      const reports = uniqueDesignReports(t.reports, t.refs)
      const episodeCheck = (x) => ['measureSignal', 'episodeSummary'].includes(x.name)
      const attached = new Set()
      for (const x of reports) {
        if (t.diagnostic) continue
        if (x.name === 'reviewLesson') {
          if (!tech().includes('mentorMaps')) continue
          const v = x.report
          const pane = node('div','','mpReview')
          pane.append(node('b', {passed:'Зачёт',retry:'Рекомендуется повтор',unknown:'Разбор настроек'}[v.verdict]))
          if (Object.keys(v.scoring).length) {
            pane.append(node('p', scoringSummary(v.scoring)))
            const apply = button('Применить к уроку',async ()=>{
              await window.speciesTree.science({lessonContext:true,env:v.env,task:v.task,index:v.index,before:v.before,patchRules:v.scoring})
              apply.disabled=true
              apply.textContent='Изменения применены'
            })
            pane.append(apply)
          }
          if (v.turns && v.task) pane.append(button('Проверить · '+v.turns.map(n=>n*90+'°').join(' / '),
            ()=>window.speciesTree.science({exam:true,task:v.task,env:v.env,turns:v.turns})))
          log.append(pane)
          continue
        }
        if (x.name === 'planCourse' || x.name === 'project') {
          if (canProject()) log.append(planPanel(t,x))
          continue
        }
        if (x.name === 'analyzeNetwork') {
          if (
            analysisAllowed() &&
            availableModes(tech()).includes(x.report.mode) &&
            t.state !== 'cancelled'
          ) {
            analysis.show(log, t.refs[x.args.ref], x.report, freshAnalysis === t.id)
            if (freshAnalysis === t.id) freshAnalysis = undefined
          }
          continue
        }
        if (episodeCheck(x)) {
          const id = x.args.ref
          if (!attached.has(id))
            episodeReports(
              reports.filter((y) => episodeCheck(y) && y.args.ref === id),
              t.refs[id],
            )
          attached.add(id)
          continue
        }
        preview(
          log,
          x.name,
          x.report,
          t.refs[x.args.ref],
          t.id,
          t.state === 'running' || (t.state === 'paused' && current === t.id) ? t.step + 1 : false,
          t === data.tasks.at(-1),
        )
      }
      if (t.answer) {
        const card = reply(playerText(t.answer, t.text), t.researchId && !t.spent ? 'Проверка лаборатории' : t.model.name)
        if (t.researchId === 'lidar' && !tech().includes('lidar'))
          card.append(button('Показать «Лидар» в исследованиях', () => {
            dialog.close()
            replay?.leave()
            window.dispatchEvent(new CustomEvent('science-tech', { detail: 'lidar' }))
          }))
        const checks = returnChecks(t.text, t.refs)
        if (checks.length) {
          card.append(
            node('h4', 'Возврат · проверка в лаборатории'),
            node(
              'small',
              'Старт в 180 единицах от базы с полным мешком. Цель — доставить материал за 7 секунд.',
            ),
          )
          for (const c of checks) card.append(gauge(c.label, c.score, c.n, ' доставок'))
        }
        log.append(card)
      }
      const calculating = current===t.id && t.state==='paused' && !t.stop
      const progress = t.lessonRepairs
        ? (t.checkingEquipment ? 'Проверяю оснащение копии' : 'Исправляю урок')
        : 'Анализирую'
      const status = t.lessonRepairs && t.state==='done' && t.reports?.length
        ? 'Готово · автокоррекций ' + t.lessonRepairs : states[t.state]
      log.append(costStrip(t, calculating ? progress+' · шаг '+(t.step+1) : status))
      if (t.state === 'uncertain') {
        const reason = t.timedOut ? 'Истекло время ожидания ответа.' : 'Сервис не подтвердил выполнение запроса.'
        const charge = t.spent ? `За предыдущие шаги списано ${t.spent} кр.` : 'Кредиты не списаны.'
        log.append(node('p', reason + ' ' + charge + ' Автоматического повтора не будет.'))
      }
      if ((t.state === 'uncertain' || (t.state === 'cancelled' && t.stop === 'pause')) && !t.answer && !current) {
        log.append(node('p', 'Можно вернуть текст вопроса и проверить вложения перед повторной отправкой.'),
          button('Вернуть вопрос', () => {
            if (text.value.trim() && text.value !== t.text && !confirm('Заменить текст в поле ввода исходным вопросом?')) return
            reading(false)
            text.value = t.text
            price()
            text.focus()
          }))
      }
      if (t.state === 'paused' && !current)
        log.append(
          button('Продолжить', () => run(t)),
          button('Завершить', async () => {
            await request({ action: 'cancel', id: t.id })
            await sync()
          }),
        )
      if (t.answer && !t.rating)
        for (const rating of [1, -1])
          log.append(
            button(rating > 0 ? 'Помогло' : 'Не помогло', async () => {
              await request({ action: 'rate', id: t.id, rating })
              await sync()
            }),
          )
    }
    price()
    const area = $('main')
    area.scrollTop = data.tasks.length || answer.childElementCount ? area.scrollHeight : 0
    const newest = data.tasks.at(-1)
    if (newest?.reports?.some(x=>x.name==='planCourse'||x.name==='project'))
      log.querySelectorAll('.mentorPlan').item(log.querySelectorAll('.mentorPlan').length-1)?.scrollIntoView({block:'start'})
    const latest = log.querySelector('.reply:last-of-type')
    if (
      latest &&
      latest.offsetHeight > area.clientHeight &&
      !answer.childElementCount &&
      data.tasks.at(-1)?.answer
    )
      latest.scrollIntoView({ block: 'start' })
    clearTimeout(refreshTimer)
    if (data.tasks.some((x) => x.state === 'running') && !current)
      refreshTimer = setTimeout(guard(sync), 2500)
  }
  async function run(t) {
    if (current) return
    const id = t.id,
      token = epoch
    current = id
    price()
    try {
      if (!t.step && !t.lesson && !t.project && !t.coach && tech().includes('skills'))
        for (const ref of t.refs) {
          if (current !== id || token !== epoch) return
          if (['version', 'local'].includes(ref.type) && !ref.check) await manual(ref, 'compareFrozen')
        }
      // Finish the remote call in flight when switching tabs. Only a recording
      // consultation may start another step while the page is hidden.
      if (current !== id || token !== epoch) return
      consulting =
        t.refs.some((r) => r.type === 'episode' || r.type === 'diagnostic') &&
        !t.refs.some((r) => r.type === 'local' || r.type === 'blueprint')
      while (current === id && dialog.open && (!document.hidden || consulting) && epoch === token) {
        out.textContent = 'Шаг ' + (t.step + 1) + ' · анализирую…'
        const step = t.step
        const probes = t.diagnostic ? await diagnostics.probes(t) : undefined
        if (current !== id || token !== epoch) break
        awaitingReply = id
        const next = await request({
          action: 'step',
          id,
          device,
          model: t.model.id,
          step: t.step,
          ...(probes ? { probes } : {}),
          ...(!t.step
            ? {
                budget: t.budget,
                ...(t.coach ? {coach:t.coach} : {}),
                ...(t.lessonFacts ? {lessonFacts:t.lessonFacts} : {}),
                analysis: !!analysisAllowed(),
                text: t.text,
                ...(t.lesson ? { lesson: true } : {}),
                ...(t.project ? { project: true, projectId: t.projectId } : {}),
                refs: t.refs,
                thread,
                ...(mapDraft?.thread === thread &&
                t.refs.some((r) => r.id === mapDraft.ref) &&
                mapContext(t.text)
                  ? { mapDraft }
                  : {}),
              }
            : {}),
        }).catch(async (error) => {
          // A lost response must never replay a paid call. Read back the committed
          // step of this question, and only advance if it really completed.
          if (current !== id || token !== epoch) throw error
          const { tasks } = await request({ action: 'list', thread })
          const saved = tasks.find((x) => x.id === id)
          if (!saved || saved.step !== step + 1 || saved.state === 'running') throw error
          return saved
        }).finally(() => {
          if (awaitingReply === id) awaitingReply = undefined
        })
        if (current !== id || token !== epoch) break
        if (!t.step) {
          if (text.value === t.text) text.value = ''
          lessonMode = projectMode = false
          selectedProject = undefined
          if (!t.project && !t.lesson && !editor && !diagnostic() && !refs.some((r) => r.type === 'episode')) refs = []
          answer.replaceChildren()
          render()
          $('#sLab').open = false
        }
        t = next
        if (t.diagnostic) diagnostics.ready(t)
        if (
          !t.stop &&
          !t.duplicate &&
          t.state === 'done' &&
          t.reports?.some((x) => x.name === 'analyzeNetwork' && !x.report.summary)
        )
          freshAnalysis = t.id
        if (t.reports?.some((x) => x.name === 'planLesson')) mapDraft = null
        if (t.state !== 'paused' || t.stop || t.duplicate || t.step !== step + 1) break
        // Updating the visible history is optional between read-only measurements.
        // The next step only depends on the verified server task and its budget.
        if (!consulting) await sync()
      }
      out.textContent = ''
    } finally {
      if (current === id) {
        current = null
        consulting = false
      }
      price()
      if (token === epoch && dialog.open) await sync()
    }
  }
  $('#sSend').onclick = guard(async () => {
    if (tech().includes('diagnose') && asksCapabilities(text.value)) {
      text.value = ''
      price()
      return showCapabilities(true)
    }
    if (!text.value.trim()) throw Error('Напиши вопрос ассистенту.')
    if (!limit.value || !limit.checkValidity()) throw Error('Укажи лимит от 1 до ' + limit.max + ' кр. на вопрос.')
    const wantsCoach = reviewing()
    const activeLesson = wantsCoach ? await window.speciesTree.science({lessonContext:true,index:coachTarget?0:index()}) : undefined
    const coach = activeLesson && {
      ...lessonFacts(activeLesson), index:activeLesson.index, env:activeLesson.env, course:activeLesson.course,
    }
    if (coachTarget && wantsCoach && coach?.env!==coachTarget) throw Error('Открой карту проверяемого этапа')
    coachTarget = undefined
    const project = !coach && planning()
    const lesson = !coach && composing()
    const missing = !coach && !project && missingMapTech(text.value, tech(), lesson)
    if (missing) {
      out.textContent =
        'Сначала изучи «' + research.find((t) => t.id === missing).name + '». Кредиты не списаны.'
      return manual({ type: 'tech', id: missing }, 'researchPath')
    }
    if (lesson && !lessonSource()) {
      if (refs.length) throw Error('Для урока прикрепи текущую сеть или открой Ассистента из конструктора.')
      await attach({ type: 'local' })
      if (!dialog.open || !lessonSource()) return
      $('#sLab').open = false
    }
    if (lesson && miningRequest(text.value) && !saw(lessonSource()) &&
        !(canProject() && tech().includes('drill')))
      throw Error('Подключи выход «Пила» в конструкторе и снова открой Ассистента. Кредиты не списаны.')
    let facts
    if (lesson && tech().includes('mentorPlan')) {
      const source = lessonSource()
      const lead = source.type==='blueprint' ? editor?.editorIndex : (local.get(source.id)?.index ?? index?.())
      const roster = (window.speciesTree?.lessonRoster?.() ?? []).map(({index,name,spec}) =>
        ({index,name,outputs:spec?.outputs}))
      let context
      if (lead != null) {
        try {
          context = await window.speciesTree.science({lessonContext:true,index:lead})
        } catch {
          // A detached draft can still be planned from the current roster.
        }
      }
      facts = lessonFacts({ ...context, roster:context?.roster ?? roster },lead)
    }
    return run({
      coach,lessonFacts:facts,
      lesson,
      project,
      projectId: selectedProject ?? recentProject,
      id: uuid(),
      model: { id: models.value },
      step: 0,
      budget: +limit.value,
      text: text.value,
      refs: structuredClone(refs).map((r) =>
        r.type === 'episode' &&
        replay?.id === r.id &&
        replay.prefix &&
        text.value.startsWith(replay.prefix)
          ? { ...r, frame: replay.selected }
          : r,
      ),
    })
  })
  function pause(action = 'pause') {
    freshAnalysis = undefined
    analysis.pause()
    if (current) void request({ action, id: current }).catch(() => {})
    current = null
    consulting = false
    job?.terminate()
    out.textContent = ''
    epoch++
    clearTimeout(refreshTimer)
    price()
  }
  $('#sPause').onclick = guard(() => {
    pause()
    return sync()
  })
  $('#sCancel').onclick = guard(() => {
    pause('cancel')
    return sync()
  })
  const reading = (on) => {
    dialog.classList.toggle('reading', on)
    const b = $('#sRead')
    b.setAttribute('aria-pressed', String(on))
    b.textContent = on ? 'К чату' : 'Читать'
    b.title = on ? 'Вернуть поле ввода и инструменты' : 'Скрыть поле ввода и инструменты'
  }
  $('#sRead').onclick = () => reading(!dialog.classList.contains('reading'))
  $('#sClose').onclick = () => dialog.close()
  dialog.onclose = () => {
    coachTarget = undefined
    pause()
    replay = null
    diagnostics.clear()
    refs = refs.filter((r) => r.type !== 'diagnostic')
  }
  addEventListener('pagehide', () => pause())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (!consulting && (!current || awaitingReply !== current)) pause()
    } else if (dialog.open && !current) void guard(sync)()
  })
  function change(id) {
    reading(false)
    pause()
    analysis.clear()
    thread = id
    recentProject = undefined
    hasProject = false
    lessonMode = projectMode = false
    selectedProject = undefined
    refs = diagnostic() ? [diagnostic()] : editor
      ? refs.filter((r) => r.type !== 'episode' && r.type !== 'tech')
      : replay
        ? refs.filter((r) => r.type === 'episode' && r.id === replay.id)
        : []
    text.value = ''
    answer.replaceChildren()
    render()
    return sync()
  }
  threads.onchange = guard(() => change(threads.value))
  $('#sNew').onclick = guard(() => change(uuid()))
  $('#sDelete').onclick = guard(async () => {
    if (confirm('Удалить диалог и его отчёты?')) {
      await request({ action: 'delete', id: thread })
      await change(uuid())
    }
  })
  async function show(ref, context) {
    replay = context && { ...context, id: ref.id }
    $('header small').textContent = replay ? 'EMERGIA　/　ЭПИЗОДЫ' : 'EMERGIA　/　ЛАБОРАТОРИЯ'
    if (replay && !refs.some((r) => r.type === 'episode' && r.id === ref.id)) {
      refs = []
      thread = uuid()
      text.value = ''
      answer.replaceChildren()
    }
    reading(false)
    serverTech = undefined
    lessonMode = projectMode = false
    selectedProject = undefined
    const wasEditor = !!editor
    editor = ref?.type === 'blueprint' ? ref : null
    if (courseCopy?.editor !== editor) courseCopy = undefined
    origin = null
    episodes = []
    if (editor || wasEditor) {
      refs = []
      answer.replaceChildren()
    }
    if (ref?.type === 'diagnostic') {
      thread = uuid()
      text.value = ''
      answer.replaceChildren()
      refs = [ref]
      $('header small').textContent = 'EMERGIA　/　РАЗБОР РЕШЕНИЯ'
      if (!styles.isConnected) document.head.append(styles)
    }
    $('#sLocal').hidden = !!editor || !index
    $('#sList').replaceChildren()
    search.value = ''
    const token = epoch
    render()
    if (!dialog.open) {
      if (replay) replay.dock(dialog, styles.cloneNode(true))
      else dialog.showModal()
    }
    out.textContent = ''
    items = research.map((t) => ({ type: 'tech', id: t.id, label: 'Наука · ' + t.name }))
    if (colony) {
      const [lib, clips] = await Promise.all([
        request(undefined, 'library'),
        request({ action: 'list' }, 'episodes'),
        sync(),
      ])
      if (token !== epoch || !dialog.open) return
      if (!tech().includes('diagnose')) return
      episodes = clips.map((x) => ({
        type: 'episode',
        id: x.id,
        parent: x.meta.parent,
        label:
          'Эпизод · ' +
          x.meta.name +
          ' №' +
          x.meta.tank +
          ' · ' +
          x.meta.title +
          ' · ' +
          new Date(x.created).toLocaleString('ru-RU'),
      }))
      items.unshift(
        ...episodes,
        ...lib.nodes.map((x) => ({
          type: 'version',
          pub: x.pub,
          id: x.id,
          label: x.spec.name + ' · v' + x.num + (x.pub != null ? ' · публикация ' + x.pub : ''),
        })),
      )
    } else {
      dialog.querySelector('header+section').hidden = true
      for (const x of [text, models.parentNode, $('#sSend').parentNode]) x.hidden = true
      log.textContent = 'Песочница · локальные проверки без отправки данных'
      $('main').scrollTop = 0
    }
    render()
    if (editor) {
      const { editorIndex, applyDesign, lessonSource, ...snapshot } = editor
      await attach(snapshot)
      if (editorIndex != null) {
        try {
          await attach({ type: 'local', editorIndex })
          if (token !== epoch || !dialog.open) return
          const id = local.get(refs.find((r) => r.type === 'local').id)?.lineage
          origin = items.find(
            (r) => r.type === 'version' && (r.id === id || (r.pub != null && 'pub:' + r.pub === id)),
          )
          if (origin) await attach(origin)
        } catch (e) {
          out.textContent = 'Сеть не прикреплена. ' + e.message
        }
      }
      $('#sLab').open = false
      if (!colony) log.prepend(architectureIntro(snapshot))
    } else if (ref?.type === 'diagnostic') {
      $('#sLab').open = false
    } else if (ref) {
      await attach(items.find((x) => x.id === ref.id) ?? ref)
      if (replay && !index) $('#sLab').open = false
    }
  }
  window.openScience = (r, context) => guard(() => show(r, context))()
  window.openDiagnosticAssistant = async (ctx) => {
    if (current) throw Error('Дождись завершения текущего вопроса.')
    if (colony && !(ctx.tech ?? window.colonyLimits?.ids)?.includes('diagnose'))
      throw Error('Сначала изучи «Ассистент».')
    return show(await diagnostics.attach(ctx))
  }
  const clip = new URLSearchParams(location.search).get('discuss')
  if (clip && colony) window.openScience({ type: 'episode', id: clip, label: 'Эпизод' })
}
