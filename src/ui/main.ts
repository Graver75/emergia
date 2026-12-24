import { ATTEMPT_SECONDS, SERIES_LENGTH, seriesFinished } from '../engine/drills'
import { visibleResearch } from '../beta/tree'
import { migoDiscovered, setDiscovery } from './discovery'
import { livingView, sporeBalance } from './livingView'
import '../../web/tank.js'
import '../../web/client.js'
import '../../web/studio.js'
import './panel.css'
import { cosIcon } from './cosmos'
import './cosmosMonitor.css'
import './decisionLab'
import { chartShade, chooseChart } from './chartLab'
import './labSpace.css'
import { lessons, type AssistantMessage, type Goal, type Preview } from '../assistant/protocol'
import { eyes } from './eyes'
import './behavior'
import './equipment'
import { updateHud } from './hud'
import { updateRoster } from './roster'
import { updateLab } from './lab'
import { showSensors } from './sensors'
import type { Command } from '../protocol/session'
import type { Snapshot } from '../protocol/snapshot'
import { sporeSpeed, type Mode, type Control } from '../engine/state'
declare global {
  interface Window {
    localArena: boolean
    arena: {
      speciesFacts: (
        row: Snapshot['species'][number],
        snap: Snapshot,
      ) => {
        grid: string[][]
        wide: string[][]
        notes: string[][]
        flags: { fire: boolean; ore: boolean; divide: boolean }
      }
      camera: (restore?: unknown) => unknown
      followTank: (id: number, frameSize?: number) => void
      showWholeWorld: () => void
      clearBrush: () => void
      brushState: () => { tool: string; index: number }
      pickBrush: (kind: string, index: number) => void
      dropBrush: (x: number, y: number) => void
      series: (index: number, rate: boolean) => number[]
      ingest: (s: Snapshot) => void
      ready: () => void
      send: (m: Command) => void
      cssToWorld: (x: number, y: number) => number[]
      overChrome: (x: number, y: number) => boolean
    }
  }
}
window.localArena = true
window.monitor.icon = cosIcon
const panel = document.createElement('section')
panel.id = 'local'
panel.innerHTML = `
<div id="bar">
<button id="toggle" type="button" disabled>Старт</button>
<div id="presets"><button>1×</button><button>5×</button><button>20×</button></div><output id="metrics">Загрузка мира…</output>
<button id="options" aria-expanded="false" aria-controls="settings">${cosIcon('adjust', 16)} Настройки</button>
</div>
<div id="settings" role="region" aria-labelledby="settingsTitle" hidden>
<div class="cos-title" id="settingsTitle">${cosIcon('adjust', 21)} Настройки лаборатории <button id="closeSettings" aria-label="Закрыть настройки">×</button></div>
<div class="settings-grid"><div><strong class="cos-label">Симуляция</strong>
<label>Режим<select id="mode">
<option value="train">Обучение PPO</option><option value="frozen">Проверка без обучения</option><option value="random">Случайные действия</option><option value="manual">Вручную</option></select></label>
<p id="hint"></p>
<label>Скорость <output id="speedLabel"></output><input id="speed" type="range" min="0" max="40" step="1"></label>
<label>Нагрузка <output id="limitLabel"></output><input id="limit" type="range" min="10" max="95" step="5"></label>
<label>Без отрисовки<input id="headless" type="checkbox"></label>
</div><div><strong class="cos-label">Сеть и карты</strong>
<label>Сеть вида<select id="model"></select></label>
<button id="chartLesson" hidden>Создать по разведке</button>
<details id="livingPractice"><summary>Живые миры · практика</summary>
<label>Сценарий<select id="livingScenario">
<option value="cradle">Колыбель · распил</option>
<option value="belt">Пояс астероидов · уклонение</option>
<option value="frontier">Чужие земли · Неизвестные существа</option>
<option value="chase">Погоня за образцами</option>
</select></label>
<p id="livingTask"></p>
<button id="openLiving">Открыть на копии вида</button>
<p>Свободная тренировка без лимита времени. Добыча останется в лаборатории.</p>
</details>
<details id="assistant"><summary>Помощник уроков</summary>
<label>Цель<select id="lessonGoal"></select></label>
<button id="previewLesson">Проверить вид</button>
<p id="lessonReport" role="status">Локальная проверка входов и команд без ИИ.</p>
<button id="confirmLesson" hidden>Создать урок на копии</button>
</details>
<div class="row"><button id="export">Скачать сеть</button><button id="checkpoint">Скачать миры</button></div>
<p id="available" hidden></p><button id="publishModel" hidden>Опубликовать версию</button>
<details id="generator"><summary>Создать учебную карту</summary>
<label>Шаблон<select id="template"></select></label>
<label>Размер<select id="mapSize"><option>1024</option><option selected>1600</option><option>2048</option><option>3072</option><option>4096</option></select></label>
<label>Зерно<input id="mapSeed" type="number" value="731" style="width:105px"></label>
<div id="biomeList"></div>
<label>Препятствия<input type="range" min="0" max="1" step=".1" value="1" id="wallDensity"></label>
<label>Ресурсы<input type="range" min="0" max="2" step=".1" value="1" id="resourceDensity"></label>
<button id="makeMap">Создать с выбранной сетью</button></details>
<button id="load">Импорт из JSON</button>
<input id="file" type="file" accept=".json" hidden>
</div></div><p class="device-note">Миры и обучение хранятся в этом браузере. При скрытии вкладки обучение приостанавливается. Скачайте копию перед очисткой данных сайта.</p>
<output id="status" role="status"></output>
<div class="row settings-actions"><button id="restart">Мир заново</button><button id="networks">Сбросить сети</button>
<button id="stop">Остановить</button><button id="save">${cosIcon('save', 16)} Сохранить</button></div>
</div>`
document.body.append(panel)
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
const model = el<HTMLSelectElement>('model'),
  mode = el<HTMLSelectElement>('mode')
import { limits } from '../beta/policy'
import { colonyNav } from './colonyNav'
import { loading, readyToPlay, waitingForWorld } from './boot'
loading('Готовим лабораторию…')
import { applyTechnology, setupResearch } from './research'
let initialView = true
const colony = new URLSearchParams(location.search).get('colony')
Object.assign(window, {
  async openDiagnosticScenario(ctx: Record<string, unknown> & { title: string }) {
    const { openScenario } = await import('../scenarios/editor')
    return openScenario({ ...ctx, tech: (window as any).colonyLimits?.ids ?? ctx.tech } as Parameters<
      typeof openScenario
    >[0])
  },
})
setDiscovery(colony == null)
const worker = new Worker(new URL('../worker/runtime.ts', import.meta.url), {
  type: 'module',
  name: colony != null ? 'colony-' + colony : 'sandbox',
})
import { mergeTrace, type DecisionTrace } from '../analysis/telemetry'
let decisionTrace: DecisionTrace | undefined
let diagnosticOwner: string | undefined
let startNonce = 0
;(window as any).readDiagnosticWorld = (copy: any) =>
  new Promise((resolve, reject) => {
    const unavailable = () =>
      reject(Error('Точный старт уже недоступен. Можно создать похожую ситуацию.'))
    if (!copy?.telemetry?.canReplay || !copy.telemetry.run || copy.source !== 'lab') return unavailable()
    const nonce = ++startNonce
    const listener = ({ data }: MessageEvent) => {
      if (data.type !== 'diagnosticStart' || data.nonce !== nonce) return
      clearTimeout(timer)
      worker.removeEventListener('message', listener)
      if (!data.start) return unavailable()
      resolve(data.start)
    }
    const timer = setTimeout(() => {
      worker.removeEventListener('message', listener)
      unavailable()
    }, 5000)
    worker.addEventListener('message', listener)
    worker.postMessage({
      op: 'diagnosticStart',
      nonce,
      run: copy.telemetry.run,
      id: copy.unit,
      tick: copy.tick,
    })
  })
function send(m: Command) {
  // Two clicks before the next worker snapshot request the same visible action.
  if (m.op === 'pause' && snap && m.paused == null) m = { op: 'pause', paused: !snap.paused }
  // A teaching snapshot always follows the teacher. Keep telemetry on the first autonomous frame.
  if (m.op === 'teach' && m.on === false && window.followedTankId === m.id) {
    focused = m.id
    worker.postMessage({ op: 'focus', id: focused })
  }
  worker.postMessage(m)
}
import { setupTuning } from './tuning'
setupTuning(worker)
import { setupLibrary } from './speciesTree'
import { versionLabel } from '../beta/versionLabel'
const shelf = setupLibrary(
  worker,
  () => snap,
  (v, num) => {
    published = v
    publishedLabel = v ? 'v' + num : 'заводскую версию'
    returnToMap()
  },
)
import { trackCourses, trackLesson } from './mentorPlan'
import { paintDemoGuide, updateDemoGuide } from './demoGuide'
Object.assign(window, { paintDemoGuide })
import { setupScience } from './science'
function enableScience() {
  setupScience(() => Number(model.value || 0), colony !== null)
}
if (migoDiscovered) enableScience()
window.arena.send = send
const goal = el<HTMLSelectElement>('lessonGoal')
for (const [id, item] of Object.entries(lessons)) goal.add(new Option(item.name, id))
const lessonReport = el('lessonReport')
const confirmLesson = el<HTMLButtonElement>('confirmLesson')
let preview: Preview | undefined
function resetPreview() {
  preview = undefined
  confirmLesson.hidden = true
  lessonReport.textContent = 'Локальная проверка входов и команд без ИИ.'
}
model.addEventListener('change', resetPreview)
goal.onchange = resetPreview
el('previewLesson').onclick = () => {
  resetPreview()
  worker.postMessage({
    op: 'previewLesson',
    index: model.selectedIndex < 0 ? -1 : Number(model.value),
    proposal: { tool: 'lesson', version: 1, goal: goal.value as Goal },
  } satisfies AssistantMessage)
}
confirmLesson.onclick = () => {
  if (!preview) return
  worker.postMessage({ op: 'confirmLesson', ticket: preview.ticket } satisfies AssistantMessage)
  resetPreview()
}
function headless(value: boolean) {
  input('headless').checked = value
  document.body.classList.toggle('headless', value)
  el('view').hidden = value
  worker.postMessage({ op: 'render', enabled: !value })
}
input('headless').onchange = () => headless(input('headless').checked)
function settings(open: boolean) {
  el('settings').hidden = !open
  el('options').setAttribute('aria-expanded', String(open))
}
function status(text: string, error = false) {
  el('status').textContent = text
  el('status').classList.toggle('error', error)
  if (error) settings(true)
}
const presets = panel.querySelectorAll<HTMLButtonElement>('#presets button')
presets.forEach((b) => (b.onclick = () => send({ op: 'speed', speed: parseInt(b.textContent!) })))
el('restart').onclick = () => {
  if (confirm('Начать этот мир заново?')) send({ op: 'restart' })
}
el('networks').onclick = () => {
  if (confirm('Заменить обученные веса всех видов этого мира случайными?'))
    void shelf
      .backup()
      .then(() => send({ op: 'networks' }))
      .catch((e) => alert(String(e)))
}
el('closeSettings').onclick = () => {
  settings(false)
  el('options').focus()
}
el('options').onclick = () => settings(el('settings').hidden)
el('toggle').onclick = () => send({ op: 'pause' })
el('save').onclick = () => send({ op: 'save' })
el('stop').onclick = () => send({ op: 'stop' })
import { biomes, templates, recipe } from '../engine/maps'
import type { WorldId } from '../beta/worlds'
const scenario = el<HTMLSelectElement>('livingScenario')
function describeScenario() {
  scenario.options[2].text = migoDiscovered
    ? 'Чужие земли · Ми-Го'
    : 'Чужие земли · Неизвестные существа'
  scenario.options[3].text = migoDiscovered ? 'Погоня за спорами' : 'Погоня за образцами'
  const outputs = model.selectedIndex < 0 ? undefined : snap?.species[Number(model.value)]?.body.outputs
  const tasks: Record<WorldId | 'chase', string> = {
    chase:
      (migoDiscovered ? 'Поймай три розовые споры' : 'Собери три розовых образца') +
      ` и отвези их на базу внизу. Они убегают со скоростью до ${sporeSpeed} ед/с. ` +
      (outputs?.includes('pickup') ? 'Удерживай G при касании.' : 'Для подбора достаточно касания.') +
      ' Здесь нет врагов и метеоритов.',
    cradle: outputs?.includes('drill')
      ? 'Езжай вправо и удерживай B у руды. В центре большой жилы ' +
        (migoDiscovered ? 'спрятана учебная спора.' : 'есть неизвестный образец.') +
        ' Если мешок полон, разгрузись на базе внизу и вернись по тоннелю.' +
        ' Жила восстановится через 15 с после добычи последнего фрагмента, когда образец подобран и проход свободен.'
      : 'У этого вида нет команды «Пила». Добавь её в Конструкторе или собери россыпь слева и доставь на базу внизу.',
    belt: 'До падения 3 секунды. Выйди за внешнее кольцо. В центре удар снимет 40 HP, кольцо только отбросит юнита.',
    frontier: !migoDiscovered
      ? 'Остерегайся неизвестных существ. Уклоняйся от выстрелов, подбери образец и доставь его на базу.'
      : outputs?.includes('fire')
        ? 'Турель сверху, гнездо справа. Направь корпус на ядро, стреляй левой кнопкой мыши и доставь споры на базу.'
        : 'Дождись поворота турели и доберись до россыпи слева. Для боя добавь команду «Огонь» в Конструкторе.',
  }
  el('livingTask').textContent = outputs
    ? tasks[scenario.value as keyof typeof tasks]
    : 'Сначала выпусти вид в лаборатории.'
  el<HTMLButtonElement>('openLiving').disabled = !outputs
}
scenario.onchange = describeScenario
if (colony != null) {
  for (const key of ['brushChart', 'chartLesson']) {
    const button = el<HTMLButtonElement>(key)
    if (!button) continue
    button.hidden = false
    button.onclick = () =>
      chooseChart(model, (chart, index) => {
        headless(false)
        send({ op: 'chartLab', chart, index })
        settings(false)
      })
  }
}
model.addEventListener('change', describeScenario)
el('openLiving').onclick = () => {
  const chase = scenario.value === 'chase'
  send({
    op: 'livingLab',
    index: model.selectedIndex < 0 ? -1 : Number(model.value),
    worldId: chase ? 'frontier' : (scenario.value as WorldId),
    chase,
  })
  settings(false)
}
el<HTMLSelectElement>('template').replaceChildren(...templates.map((t) => new Option(t, t)))
el('biomeList').innerHTML = biomes
  .map((b, i) => '<label>' + b + '<input type="checkbox" checked value="' + i + '"></label>')
  .join('')
el('makeMap').onclick = () =>
  send({
    op: 'generate',
    index: Number(model.value),
    side: Number(input('mapSize').value),
    recipe: {
      ...recipe(
        input('mapSeed').valueAsNumber,
        templates[el<HTMLSelectElement>('template').selectedIndex],
      ),
      density: input('wallDensity').valueAsNumber,
      resources: input('resourceDensity').valueAsNumber,
      types: Array.from(el('biomeList').querySelectorAll('input:checked'), (x) =>
        Number((x as HTMLInputElement).value),
      ),
    },
  })
let leaving = false,
  confirmed = false,
  published = -1,
  publishedLabel = '',
  stepButton: HTMLButtonElement | undefined
let labKey = ''
function saveLabView() {
  if (labKey && snap)
    sessionStorage.setItem(
      labKey,
      JSON.stringify({ env: snap.env.id, model: model.value, camera: window.arena.camera() }),
    )
}
window.addEventListener('pagehide', saveLabView)
function returnToMap() {
  if (leaving) return
  if (
    window.studio.dirty?.() &&
    !confirm('В конструкторе остались несохранённые изменения. Вернуться на карту без них?')
  )
    return
  if (!snap) {
    location.assign('./')
    return
  }
  leaving = true
  el('openMap').textContent = 'Сохраняю…'
  send({ op: 'leaveLab' })
}
if (colony != null) {
  const { active } = colonyNav(true)
  el('brand').textContent = 'Лаборатория'
  const world = document.querySelector<HTMLElement>('[data-view=world]')!
  world.parentElement!.prepend(world)
  document.body.dataset.version = 'Учебная карта'
  for (const [key, name] of Object.entries({
    catalog: 'Мои виды',
    edit: 'Конструктор',
    world: 'Учебная карта',
    monitor: 'Монитор сети',
  })) {
    const b = document.querySelector<HTMLButtonElement>('[data-view=' + key + ']')!
    b.title = name
    b.querySelector('span')!.textContent = name
  }
  window.addEventListener('lesson-controls', () => {
    const t = snap?.tanks[0]
    if (t) {
      window.arena.followTank(t.id)
      document.querySelectorAll<HTMLDetailsElement>('#sensors details').forEach((d) => {
        if (d.querySelector('#mirror,#interval,#lessonList,#methodControls')) d.open = true
      })
    } else status('Выбери вид и выпусти юнита для показа', true)
  })
  const cacheResearch = setupResearch(() => send({ op: 'syncAccess' }), active)
  el('openMap').onclick = returnToMap
  const refreshBank = async () => {
    if (document.hidden) return
    try {
      const r = await fetch('/api/me')
      if (!r.ok) throw Error()
      const p = await r.json()
      cacheResearch(p)
      el('balance').textContent = p.bank.toFixed(2)
      const discovered = p.migoDiscovered === true
      const changed = discovered !== migoDiscovered
      sporeBalance(p.spores, discovered)
      if (changed) {
        describeScenario()
      }
      el('network').textContent = '● На связи'
      if (window.colonyLimits && (changed || window.colonyLimits.ids.join() !== p.tech?.join()))
        send({ op: 'syncAccess' })
    } catch {
      el('network').textContent = 'Нет связи · повтор через 5 с'
    }
  }
  void refreshBank()
  setInterval(refreshBank, 5000)
  stepButton = document.createElement('button')
  stepButton.id = 'labStep'
  stepButton.hidden = true
  document.body.append(stepButton)
  window.addEventListener('beforeunload', (event) => {
    if (!confirmed && window.studio.dirty?.()) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload()
  })

  el('load').hidden = true
  el('publishModel').hidden = false
  el('publishModel').onclick = () => shelf.publish(Number(model.value))
}
if (colony == null && location.search.includes('sandbox')) {
  const a = document.createElement('a')
  a.textContent = '← Главное меню'
  a.href = './'
  a.style.cssText =
    'position:fixed;left:16px;bottom:15px;z-index:90;color:#5ee1ca;background:#112130;border:1px solid #335164;padding:9px;border-radius:8px;text-decoration:none'
  document.body.append(a)
}
el('export').onclick = () => send({ op: 'export', index: Number(model.value) })
el('checkpoint').onclick = () => send({ op: 'checkpoint' })
el('load').onclick = () => input('file').click()
input('file').onchange = async () => {
  const file = input('file').files?.[0]
  if (!file) return
  input('file').value = ''
  try {
    const text = await file.text()
    if (
      JSON.parse(text).kind === 'checkpoint' &&
      !confirm('Заменить текущие миры и состояние обучения данными из файла?')
    )
      return
    headless(false)
    send({ op: 'import', text })
  } catch {
    status('Не удалось прочитать JSON.', true)
  }
}
mode.onchange = () => {
  if (mode.value === 'manual') headless(false)
  send({ op: 'mode', mode: mode.value as Mode })
  mode.blur()
}
input('speed').oninput = () => send({ op: 'speed', speed: input('speed').valueAsNumber })
input('limit').oninput = () => send({ op: 'budget', speed: input('limit').valueAsNumber })
let snap: Snapshot | undefined,
  signature = '',
  fps = 0,
  frames = 0,
  stamp = performance.now()
let focused: number | null = null
function frame(now: number) {
  const target = window.followedTankId ?? null
  if (target !== focused) {
    focused = target
    worker.postMessage({ op: 'focus', id: target })
    if (snap) showSensors(snap)
  }
  frames++
  if (now - stamp >= 1000) {
    fps = Math.round((frames * 1000) / (now - stamp))
    stamp = now
    frames = 0
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
Object.assign(window, { livingView })
function render(next: Snapshot, actual: number) {
  trackCourses(next.courseResults ?? [])
  trackLesson(next.lessonProgress)
  updateDemoGuide(next)
  window.arena.ready()
  if (!input('headless').checked) window.arena.ingest(next)
  input('headless').disabled = next.mode === 'manual' || next.teacher !== null || next.piloting
  if (
    snap &&
    (snap.teacher !== next.teacher || snap.piloting !== next.piloting || snap.mode !== next.mode)
  ) {
    keys.clear()
    aim = undefined
    fire = false
    cursor = null
  }
  if (snap?.env.id !== next.env.id) resetPreview()
  const survey = next.env.id.startsWith('chart-')
  if (
    (next.drill || next.teacher != null || survey || next.env.id.startsWith('living-')) &&
    (snap?.env.id !== next.env.id || (survey && next.ticks === 0 && snap.ticks > 0)) &&
    next.tanks[0]
  )
    window.arena.followTank(
      next.teacher ?? next.tanks[0].id,
      survey || (next.living && next.ores.some((o) => o.chunks.length > 100)) ? 920 : undefined,
    )
  snap = next
  if (cursor && next.teacher != null && !next.paused) {
    const [x, y] = window.arena.cssToWorld(cursor[0], cursor[1])
    if (!aim || Math.hypot(aim.x - x, aim.y - y) > 0.4) {
      aim = { x, y }
      manual()
    }
  }
  updateLab(next)
  updateHud(next)
  updateRoster(next)
  showSensors(next)
  eye.update(next.telemetry, 'Лаборатория', next)

  const toggle = el<HTMLButtonElement>('toggle')
  const inactive = next.envs.some((env) => env.id === next.env.id && !env.on)
  const review = next.courseResults.find((course) => course.active)?.review
  const checking = review?.status === 'running' && !inactive
  toggle.title = checking
    ? next.paused
      ? 'Продолжить после проверки'
      : 'Отменить запуск после проверки'
    : inactive
      ? 'Включить эту карту и продолжить'
      : ''
  toggle.disabled = false
  toggle.dataset.state = next.paused ? 'paused' : 'active'
  toggle.textContent = seriesFinished(next.drill) ? 'Ещё 5 попыток' : next.paused ? 'Старт' : 'Пауза'
  const drill = next.drill
  const lessonStatus =
    drill && !drill.flash
      ? seriesFinished(drill)
        ? 'Серия завершена'
        : (drill.series ? 'Попытка ' + (drill.series.length + 1) + '/' + SERIES_LENGTH : 'Без лимита') +
          ' · ' +
          Math.max(0, Math.ceil(ATTEMPT_SECONDS - next.time + drill.start)) +
          ' с'
      : survey
        ? 'Копия разведки · без лимита'
        : !drill && (next.env.id.startsWith('practice-') || next.env.id.startsWith('living-'))
          ? 'Свободная карта · без лимита'
          : ''
  const performanceLabel = input('headless').checked ? Math.floor(next.time) + ' с' : fps + ' FPS'
  const stateLabel = next.paused
    ? inactive
      ? 'Карта выключена'
      : 'Пауза'
    : (actual > 0 ? actual.toFixed(1) + '×' : 'Запуск') + ' · ' + performanceLabel
  el('metrics').textContent = checking
    ? `Проверка ${review.done}/${review.total} · ${next.paused ? 'Пауза' : 'Старт после проверки'}`
    : stateLabel + (next.mode === 'frozen' ? ' · Без обучения' : '') +
      (lessonStatus ? ' · ' + lessonStatus : next.mode === 'train' ? ' · PPO ' + next.updates : '')
  el('metrics').title = next.ticks + ' шагов · последнее обновление ' + next.updateMs.toFixed(2) + ' мс'
  mode.value = next.mode
  el('hint').textContent =
    next.mode === 'manual'
      ? 'Первый агент мира. WASD — движение, мышь — направление, ЛКМ — действие, F — лечение, R — деление.'
      : next.mode === 'train'
        ? `Самообучение по наградам настраивается для каждого вида в разделе «${colony == null ? 'Мир' : 'Учебная карта'} → Обучение». Для показа выберите юнита и нажмите «Взять управление». Во время показа и управления оператором скорость ограничена до 1×.`
        : next.mode === 'frozen'
          ? 'Веса заморожены. Сеть выбирает действия без случайного шума. Мир продолжает меняться.'
          : 'Случайные решения без обновления весов.'
  input('speed').value = String(next.speed)
  const interactive = next.teacher != null || next.piloting
  input('speed').disabled = interactive
  presets.forEach((b) => {
    b.disabled = interactive
    b.setAttribute('aria-pressed', String(parseInt(b.textContent!) === (interactive ? 1 : next.speed)))
  })
  el('speedLabel').textContent = (interactive ? 1 : next.speed) + '×'
  input('limit').value = String(next.budget)
  el('limitLabel').textContent = next.budget + '%'
  const sig = JSON.stringify(next.species.map((x) => [x.name, x.gone, x.body.outputs]))
  if (sig !== signature) {
    signature = sig
    resetPreview()
    model.replaceChildren(
      ...next.species.filter((x) => !x.gone).map((x) => new Option(x.name, String(x.index))),
    )
    el<HTMLButtonElement>('export').disabled = !model.options.length
    describeScenario()
  }
  if (stepButton) {
    const trained = next.species.find(
      (x) =>
        x.index === Number(model.value) &&
        !x.gone &&
        x.demo.count > 0 &&
        !x.demo.pending &&
        !x.demo.practice.remaining,
    )
    stepButton.hidden = next.teacher != null || (published < 0 && !trained)
    if (published >= 0) {
      stepButton.textContent = 'Выбрать ' + publishedLabel + ' на карте →'
      stepButton.onclick = returnToMap
    } else if (trained) {
      stepButton.textContent =
        next.mode === 'frozen'
          ? 'Опубликовать · ' + trained.name
          : 'Проверить без обучения · ' + trained.name
      stepButton.onclick = () => {
        if (next.mode === 'frozen') shelf.publish(trained.index)
        else {
          send({ op: 'mode', mode: 'frozen' })
          send({ op: 'start' })
        }
      }
    }
  }
  if (next.notice) status(next.notice)
}
import { landscapeLayer } from './landscape'
const ground = landscapeLayer()
worker.onmessage = ({ data }) => {
  if (data.type === 'worldWait') {
    if (data.waiting) waitingForWorld(colony != null)
    else loading('Готовим лабораторию…')
    return
  }
  if (data.type === 'terrain') {
    ;(window as any).paintChartMask = data.revealed ? chartShade(data.revealed) : undefined
    ;(window as any).paintTerrain = data.regions
      ? (
          ctx: CanvasRenderingContext2D,
          walls: number[],
          side: number,
          zoom: number,
          seamless = false,
        ) => {
          ground(ctx, data.regions, walls ?? [], side, zoom, seamless)
        }
      : null
    return
  }
  if (data.type === 'lessonPreview') {
    const report: Preview = data.report
    preview = report
    lessonReport.textContent = [
      report.description,
      ...report.warnings.map((x) => '• ' + x),
      report.hint,
      'Будет создан отдельный мир с текущей копией сети на паузе. Пробел начнёт показ. ',
    ].join('\n\n')
    confirmLesson.hidden = false
    confirmLesson.scrollIntoView({ block: 'nearest' })
    return
  }
  if (data.type === 'lessonError') {
    resetPreview()
    lessonReport.textContent = data.message
    return
  }
  if (data.type === 'lessonCreated') {
    headless(false)
    settings(false)
    return
  }
  if (data.type === 'leaveReady') {
    if (data.ok) {
      confirmed = true
      location.assign(published >= 0 ? './?published=' + published : './')
    } else {
      leaving = false
      el('openMap').textContent = 'Карта'
      settings(true)
      alert(el('status').textContent || 'Не удалось сохранить лабораторию.')
    }
    return
  }
  if (data.type === 'snapshot') {
    const copy = data.data.inspect?.decisionCopy
    if (copy) {
      copy.uid = diagnosticOwner
      copy.tech = window.colonyLimits?.ids
    }
    if (copy?.telemetry?.run) {
      decisionTrace = mergeTrace(decisionTrace, copy.telemetry)
      copy.telemetry = decisionTrace
    } else decisionTrace = undefined
    shelf.sync(data.data)
    render(data.data, data.actual)
    if (initialView && colony != null && location.hash === '#monitor' && !shelf.online())
      window.studio.openNet('species', 0)
    if (initialView && labKey) {
      const stored = JSON.parse(sessionStorage.getItem(labKey) ?? 'null')
      if (stored && stored.env === data.data.env.id) {
        if (Array.from(model.options).some((o) => o.value === stored.model)) model.value = stored.model
        window.arena.camera(stored.camera)
      }
    }
    if (initialView && colony != null) {
      const url = new URL(location.href),
        id = url.searchParams.get('applyTech')
      if (id) {
        url.searchParams.delete('applyTech')
        history.replaceState(history.state, '', url)
        applyTechnology(id)
      }
    }
    if (initialView) {
      const show = () => void shelf.routeReady.then(readyToPlay)
      if (input('headless').checked) show()
      else window.addEventListener('arena-painted', show, { once: true })
    }
    initialView = false
  }
  if (data.type === 'onboarding') {
    location.replace('./')
    return
  }
  if (data.type === 'status') {
    if (data.error) loading(data.text, true)
    status(data.text, data.error)
  }
  if (data.type === 'access') {
    if (data.migoDiscovered && !migoDiscovered) {
      setDiscovery(true)
      describeScenario()
    }
    diagnosticOwner = data.uid
    shelf.access(data.uid)
    if (data.uid) {
      const button = document.getElementById('labEpisodes') ?? document.createElement('button')
      button.id = 'labEpisodes'
      button.title = 'Эпизоды'
      button.innerHTML = cosIcon('clip', 17) + '<span>Эпизоды</span>'
      button.onclick = async () => (await import('../episodes/archive.js')).archive(data.uid, data.tech)
      document.querySelector('[data-view=edit]')?.after(button)
    }
    labKey =
      (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') +
      (data.uid ? 'lab-v7:' + data.uid : 'lab:' + data.name + ':' + colony)
    const access = (window.colonyLimits = limits(data.tech))
    const has = (id: string) => access.ids.includes(id)
    if (migoDiscovered && has('diagnose')) enableScience()
    el('available').hidden = false
    const visible = visibleResearch(migoDiscovered)
    el('available').textContent =
      'Лаборатория · ' +
      data.name +
      ' · открыто ' +
      visible.filter((t) => has(t.id)).length +
      ' / ' +
      visible.length
    for (const [key, id] of Object.entries({
      mapSize: 'geometry',
      mapSeed: 'procedural',
      wallDensity: 'walls',
      resourceDensity: 'density',
      interval: 'interval',
      mirror: 'mirror',
      augment: 'rotate',
      repeatCount: 'repeat',
    })) {
      const control = input(key)
      if (!control) continue
      control.disabled = !has(id)
      control.title = has(id) ? '' : 'Открывается в исследованиях'
    }
    el('biomeList').hidden = !has('procedural')
    for (const option of el<HTMLSelectElement>('template').options)
      option.disabled = !has('walls') && !['поиск', 'доставка'].includes(option.value)
    if (el<HTMLSelectElement>('template').selectedOptions[0].disabled) input('template').value = 'поиск'
    for (const option of goal.options)
      option.disabled =
        (option.value === 'wall' && !has('walls')) || (option.value === 'ore' && !has('procedural'))
    if (goal.selectedOptions[0].disabled) goal.value = 'delivery'
    window.dispatchEvent(new Event('tech-access'))
  }
  if (data.type === 'publication') {
    void fetch('/api/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: data.text,
    })
      .then(async (res) => {
        const p = await res.json()
        if (res.ok && stepButton) {
          published = p.versions.length - 1
          publishedLabel = versionLabel(p, published)
          stepButton.hidden = false
          stepButton.textContent = 'Выбрать ' + publishedLabel + ' на карте →'
          stepButton.onclick = returnToMap
        }
        if (!res.ok) settings(true)
        status(
          res.ok ? 'Опубликована версия ' + versionLabel(p, p.versions.length - 1) : p.error,
          !res.ok,
        )
      })
      .catch(() => status('Сервер недоступен', true))
  }
  if (data.type === 'download') {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([data.text], { type: 'application/json' }))
    a.download = data.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
}
worker.onerror = (e) => {
  loading('Не удалось запустить лабораторию', true)
  status(e.message || 'Ошибка загрузки Worker', true)
}
let cursor: [number, number] | null = null
const keys = new Set<string>()
let aim: Control['aim'],
  fire = false
function manual() {
  if (!snap || (snap.mode !== 'manual' && snap.teacher == null && !snap.piloting)) return
  send({
    op: snap.mode === 'manual' ? 'manual' : 'control',
    control: {
      fx: +keys.has('KeyD') - +keys.has('KeyA'),
      fy: +keys.has('KeyS') - +keys.has('KeyW'),
      fire,
      heal: keys.has('KeyF'),
      boost: keys.has('KeyV'),
      drill: keys.has('KeyB'),
      drillPower: keys.has('ShiftLeft') || keys.has('ShiftRight') ? 0 : 1,
      pickup: keys.has('KeyG'),
      bolt: keys.has('KeyE'),
      divide: keys.has('KeyR'),
      mount1: keys.has('Digit1'),
      mount2: keys.has('Digit2'),
      mount3: keys.has('Digit3'),
      mount4: keys.has('Digit4'),
      aim,
    },
  })
}
function clear() {
  fire = false
  keys.clear()
  aim = undefined
  cursor = null
  manual()
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') settings(false)
  if (!el('editor').hidden || !el('monitor').hidden) return
  if (
    !snap ||
    (snap.mode !== 'manual' && snap.teacher == null && !snap.piloting) ||
    !/^(Key[WASDFREBGV]|Digit[1-4]|ShiftLeft|ShiftRight)$/.test(e.code) ||
    (e.target as Element)?.matches('input:not([type=checkbox]):not([type=range]),select,textarea')
  )
    return
  e.preventDefault()
  keys.add(e.code)
  manual()
})
window.addEventListener('keyup', (e) => {
  if (keys.delete(e.code)) manual()
})
window.addEventListener('blur', clear)
const eye = eyes({
  clear,
  teach: () => el('demonstrate').click(),
  pause: () => send({ op: 'pause' }),
  point: (angle, pressed, absolute) => {
    const tank = snap?.tanks.find((t) => t.id === snap?.telemetry?.id)
    if (!tank) return
    if (pressed != null) fire = pressed
    cursor = null
    aim =
      angle == null
        ? undefined
        : {
            x: tank.x + 120 * Math.cos(angle + (absolute ? 0 : tank.angle)),
            y: tank.y + 120 * Math.sin(angle + (absolute ? 0 : tank.angle)),
          }
    manual()
  },
})
el('tankEyes').onclick = eye.show
const view = el('view')
function point(e: PointerEvent) {
  if (
    (snap?.mode !== 'manual' && snap?.teacher == null) ||
    window.arena.overChrome(e.offsetX, e.offsetY)
  )
    return
  const [x, y] = window.arena.cssToWorld(e.offsetX, e.offsetY)
  cursor = [e.offsetX, e.offsetY]
  aim = { x, y }
  manual()
}
view.addEventListener('pointermove', point)
view.addEventListener('pointerdown', (e) => {
  settings(false)
  if (
    (snap?.teacher != null || snap?.mode === 'manual') &&
    e.button === 0 &&
    !window.arena.overChrome(e.offsetX, e.offsetY)
  ) {
    fire = true
    point(e)
  }
})
window.addEventListener('pointerup', () => {
  fire = false
  manual()
})
function syncVisibility() {
  worker.postMessage({ op: 'writerVisibility', visible: !document.hidden })
  if (document.hidden) {
    clear()
    send({ op: 'hidden' })
  }
}
syncVisibility()
document.addEventListener('visibilitychange', syncVisibility)
window.addEventListener('pagehide', () => send({ op: 'hidden' }))
