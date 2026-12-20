import './science.css'
import { lessonRadar } from './lessonRadar'
import { playerText, returnChecks } from '../assistant/mentorLanguage'
import {
  attachment,
  costStrip,
  signalBoard,
  panel,
  metrics,
  gauge,
  line,
  architecture,
  reply,
  resizePanel,
  command,
} from './mentorPanel'
import { research } from '../beta/tree'
import { mapTools, missingMapTech } from '../assistant/lessonMap'
import { returnPatch, design, route, inspectDesign, uniqueDesignReports } from '../assistant/science'
import { repairQuote } from '../beta/economy'
const uuid = () => crypto.randomUUID()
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
  uncertain: 'Расход не подтверждён. Без автоповтора',
  limit: 'Достигнут лимит',
  error: 'Нет ответа',
}
const goals = { delivery: 'Доставка', wall: 'Обход стены', ore: 'Рудное поле' }
export function setupScience(index, colony) {
  const device = uuid(),
    local = new Map()
  const dialog = node('dialog')
  dialog.id = 'science'
  dialog.innerHTML = `<header><svg class="orbital" viewBox="0 0 52 52" aria-hidden="true">
 <g fill="none" stroke="currentColor"><circle cx="26" cy="26" r="24" opacity=".23"/><circle class="orbitTrack" cx="26" cy="26" r="21" stroke-dasharray="27 5 3 6" stroke-width="1.5"/><path d="M12 30 20 14 36 18 39 34 24 40Z M12 30 26 25 36 18 M20 14 26 25 39 34 M24 40 26 25" opacity=".72"/></g>
 <g fill="currentColor"><circle cx="12" cy="30" r="2"/><circle cx="20" cy="14" r="2.5"/><circle cx="36" cy="18" r="2"/><circle cx="39" cy="34" r="2.5"/><circle cx="24" cy="40" r="2"/><circle cx="26" cy="25" r="4"/></g></svg><div><small>EMERGIA　/　ЛАБОРАТОРИЯ</small><h2>Научный наставник</h2></div><button id="sRead" aria-pressed="false" title="Скрыть поле ввода и инструменты">Читать</button><button id="sClose" aria-label="Закрыть">×</button></header>
 <section><select id="sThreads" aria-label="Диалог"></select><button id="sNew">＋ Диалог</button><button id="sDelete">Удалить</button></section>
 <main><article id="sLog"></article><article id="sResults"></article></main>
 <footer><output role="status"></output><div id="sRefs"></div><section id="sQuick"></section>
 <section><input id="sSearch" placeholder="@ Вид, эпизод, технология" autocomplete="off"><button id="sLocal">＋ Текущая сеть</button></section><div id="sList"></div>
 <details id="sLab"><summary>Инструменты лаборатории <span>Бесплатно</span></summary><div id="sManual"></div></details>
 <textarea aria-label="Вопрос наставнику" maxlength="2400" placeholder="Почему с полным мешком он не едет домой?"></textarea>
 <section class="modelBar"><select id="sModels" aria-label="Модель"></select><span id="sBalance" title="Остаток ИИ-кредитов"></span><label>Лимит <input type="number" min="1" id="sLimit"></label></section>
 <small id="sInfo"></small><section class="sendBar"><button id="sPause">Пауза</button><button id="sCancel">Стоп</button><button class="primary" id="sSend">Спросить</button></section></footer>`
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
  const open = button('✧ Наставник', () => show())
  open.id = 'labScience'
  document.querySelector('[data-view=catalog]')?.after(open)
  let mapDraft
  let refs = [],
    editor = null,
    origin = null,
    episodes = [],
    items = [],
    thread = uuid(),
    current,
    job,
    active,
    epoch = 0,
    refreshTimer,
    tariffs = []
  const tech = () => window.colonyLimits?.ids ?? (colony ? [] : research.map((t) => t.id))
  const number = (max, v = 1) => {
    const i = node('input')
    i.type = 'number'
    i.min = 1
    i.max = max
    i.value = v
    return i
  }
  function preview(box, name, v, r, task = uuid(), building = false, auto = true) {
    const row = panel(name, labels[name], r?.label)
    if (name === 'episodeSummary' || name === 'measureSignal') {
      row.append(
        metrics([
          ['Танк', '№ ' + v.tank],
          ['Время', v.seconds + ' с'],
          ['Решения', v.decisions],
          ['Груз', v.cargo ?? '—'],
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
        row.append(line(String(i + 1).padStart(2, '0') + '　' + x.name, x.cost + ' ◆'))
        if (x.oneOf.length) row.append(node('small', 'Одно из испытаний — ' + x.oneOf.join(' / ')))
      }
      row.append(line(v.steps.length ? 'Всего' : 'Уже изучено', v.total + ' ◆', 'ok'))
      if (colony)
        row.append(
          button('Показать в исследованиях', () => {
            dialog.close()
            window.dispatchEvent(new CustomEvent('science-tech', { detail: r.id }))
          }),
        )
    } else if (name === 'planLesson' || name === 'proposeDesign') {
      const fromDraft = name === 'planLesson' && r.type === 'blueprint' && editor?.id === r.id
      const data = fromDraft ? { index: 0 } : local.get(r.id)
      if (name === 'planLesson') {
        row.append(
          node('h4', goals[v.goal]),
          line('Повторения', v.repeats > 1 ? v.repeats : 'Обычное'),
          line('Старт', 'На паузе'),
        )
        if (v.layout)
          row.append(
            line('Расстановка', 'Своя карта · без автосброса'),
            line('Груз', v.loaded ? '12 ◆' : 'Пустой мешок'),
          )
        else if (v.goal === 'delivery')
          row.append(
            line('Дистанция', v.distance + ' ед.'),
            line('Груз', v.loaded ? '12 ◆ · мимо россыпи' : 'Пустой мешок'),
          )
        if (v.goal === 'ore') row.append(line('Зерно руды', v.seed))
        if (v.criterion) row.append(node('p', v.criterion))
        if (v.warning) row.append(node('blockquote', v.warning))
      } else {
        const changes = node('details')
        changes.append(node('summary', 'Изменения конструкции'))
        changes.open = r.type === 'blueprint'
        for (const [key, value] of Object.entries(v.patch)) {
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
            'В пустую экспедицию поместится ' + v.capacity + ' из ' + v.swarm.count + ' особей.',
          ),
        )
      if (r.type === 'blueprint' && name === 'proposeDesign') {
        if (editor?.id === r.id) {
          row.append(
            node(
              'small',
              'Изменится только черновик. Для уверенного возвращения нужен показ или обучение.',
            ),
          )
          row.append(
            button('Применить к черновику', () => {
              if (editor?.id !== r.id) throw Error('Открой текущую схему заново')
              const { spec, reset } = design(editor.spec, v.patch, tech())
              editor.applyDesign(spec, reset)
              dialog.close()
            }),
          )
        } else
          row.append(
            node(
              'small',
              'Это предложение для предыдущего снимка. Открой актуальную схему в конструкторе.',
            ),
          )
      } else if (!data)
        row.append(
          node('small', 'Исходная копия осталась в другой сессии. Прикрепи текущую сеть заново.'),
        )
      else {
        const history = [v]
        let position = 0
        const refresh = button(
          name === 'planLesson' ? 'Обновить схему' : 'Создать дочернюю версию',
          async () => {
            const source = { index: data.index, ticket: r.id, task }
            if (name === 'planLesson') {
              let changed = false
              if (fromDraft) {
                if (editor?.id !== r.id) throw Error('Прикрепи актуальную схему')
                const bp = editor.lessonSource()
                if (v.loaded && v.goal === 'delivery') {
                  const patch = returnPatch(bp.spec)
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
              const editable = !building && v.goal === 'delivery' && tech().includes('mentorMaps')
              const update = async (layout) => {
                const next = { ...v, layout: layout.length ? layout : undefined }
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
                v.layout ?? [],
                tech(),
                button,
                editable ? update : null,
              )
              const stage = node('section', '', 'lessonStage')
              stage.setAttribute('aria-live', 'polite')
              stage.append(
                node(
                  'h4',
                  building ? '◈  Сборка карты · шаг ' + building : 'Схема карты · согласование',
                ),
                map,
                node(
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
                node('small', 'Жёлтый — материал · оранжевый — руда · серый — стены'),
                ...(changed
                  ? [
                      node(
                        'blockquote',
                        'Только на копии настроим мешок, направление на базу и тягу X/Y.',
                      ),
                    ]
                  : []),
                ...(plan.fresh
                  ? [node('small', 'Копия начнёт с новыми весами. Исходная схема сохранится.')]
                  : []),
                node(
                  'small',
                  'Синий — старт · бирюзовый — цель · груз ' + plan.cargo + ' ◆ · зерно ' + plan.seed,
                ),
                ...(building
                  ? [node('small', 'Наставник уточняет схему…')]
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
                        if (fromDraft) editor.lessonSource(true)
                        dialog.close()
                      }),
                      button('Отмена', () => stage.remove()),
                    ]),
              )
              row.querySelector('.lessonStage')?.remove()
              row.insertBefore(stage, refresh)
              if (building) refresh.hidden = true
              if (editable) {
                if (position || history.length > 1)
                  mapDraft = {
                    thread,
                    ref: r.id,
                    layout: v.layout,
                    loaded: v.loaded,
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
                for (const id of Object.keys(mapTools))
                  if (!tech().includes(id))
                    controls.append(
                      button('Изучить · ' + research.find((t) => t.id === id).name, () =>
                        manual({ type: 'tech', id }, 'researchPath'),
                      ),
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
          ['Танки', v.tanks],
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
  const manual = async (r, name, args = {}) => {
    let v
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
        node('p', 'Записей пока нет. В экспедиции выбери танчик и нажми «Сохранить последние 30 с».'),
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
  function quick() {
    const line = $('#sQuick')
    line.replaceChildren()
    if (colony) line.append(button('Выбрать эпизод', chooseClip))
    if (editor && refs.some((r) => r.id === editor.id)) {
      line.append(
        !tech().includes('mentorMaps')
          ? button('Изучить учебные карты', () =>
              manual({ type: 'tech', id: 'mentorMaps' }, 'researchPath'),
            )
          : button('Карта возврата', () =>
              manual(
                refs.find((r) => r.id === editor.id),
                'planLesson',
                { goal: 'delivery', loaded: true, distance: 120, repeats: 1, seed: 731 },
              ),
            ),
        button('Настроить возврат', () => {
          const patch = returnPatch(editor.spec)
          if (!Object.keys(patch).length) {
            out.textContent =
              'Мешок, направление на базу и обе команды тяги уже подключены. Теперь можно учить танчик возвращаться.'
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
              ? 'Запись показывает поведение танчика в экспедиции.'
              : net
                ? 'Проверки относятся к сети до правок. В чат попадают результаты без весов.'
                : 'Сеть до правок не прикреплена.',
        ),
      )
  }
  function render() {
    quick()
    const chips = $('#sRefs'),
      panel = $('#sManual')
    chips.replaceChildren()
    panel.replaceChildren()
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
      const add = (name) => line.append(button(labels[name], () => manual(r, name)))
      if (r.type === 'tech') add('researchPath')
      if (r.type === 'version') {
        add('inspectSpecies')
        if (r.pub != null) add('expeditionStats')
        if (tech().includes('skills')) add('compareFrozen')
      }
      if (r.type === 'blueprint') {
        add('inspectSpecies')
        const next = ['mentorKit', 'mentorFleet'].find((id) => !tech().includes(id))
        if (next)
          line.append(
            button(next === 'mentorKit' ? 'Изучить аудит схемы' : 'Изучить расчёт роя', () =>
              manual({ type: 'tech', id: next }, 'researchPath'),
            ),
          )
      }
      if (r.type === 'local') {
        add('inspectSpecies')
        if (tech().includes('skills')) add('compareFrozen')
      }
      if (r.type === 'local' || r.type === 'blueprint') {
        if (!tech().includes('mentorMaps')) {
          line.append(
            button('Как открыть карты', () =>
              manual({ type: 'tech', id: 'mentorMaps' }, 'researchPath'),
            ),
          )
          continue
        }
        const goal = node('select'),
          loaded = node('input'),
          distance = number(200, 90),
          repeats = number(20),
          seed = number(1e6, 731)
        for (const [k, v] of Object.entries(goals)) goal.add(new Option(v, k))
        loaded.type = 'checkbox'
        distance.min = 60
        const form = node('section')
        form.append(goal, 'Груз', loaded, 'Дистанция', distance)
        if (tech().includes('repeat')) form.append('Шаги', repeats)
        if (tech().includes('procedural')) form.append('Зерно руды', seed)
        form.append(
          button('План урока', () =>
            manual(r, 'planLesson', {
              goal: goal.value,
              loaded: loaded.checked,
              distance: +distance.value,
              repeats: +repeats.value,
              seed: +seed.value,
            }),
          ),
        )
        panel.append(form)
      }
      if (r.type === 'episode') {
        add('episodeSummary')
        if (!tech().includes('diagnose')) {
          line.append(
            button('Как открыть анализ восприятия', () =>
              manual({ type: 'tech', id: 'diagnose' }, 'researchPath'),
            ),
          )
          continue
        }
        const kind = node('select'),
          i = number(107),
          l = number(5),
          f = number(107)
        kind.add(new Option('Вход', 'input'))
        kind.add(new Option('Материал · группа', 'material'))
        if (tech().includes('intervention')) {
          kind.add(new Option('Нейрон', 'neuron'))
          kind.add(new Option('Связь', 'link'))
        } else
          line.append(
            button('Открыть нейроны и связи', () =>
              manual({ type: 'tech', id: 'intervention' }, 'researchPath'),
            ),
          )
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
    if (refs.length >= 8) throw Error('До восьми вложений')
    if (r.type === 'local') {
      const i = r.editorIndex ?? index(),
        stamp = epoch,
        d = await window.speciesTree.science({ index: i })
      if (stamp !== epoch || !dialog.open) return
      if (local.size >= 16) local.delete(local.keys().next().value)
      local.set(d.ticket, { ...d, index: i })
      const { name, kit, wires, outputs, hidden, activations } = d.model.spec
      r = {
        type: 'local',
        id: d.ticket,
        label: name + (r.editorIndex != null ? ' · до правок' : ' · копия'),
        spec: { name, kit, wires, outputs, hidden, activations },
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
        .filter((x) => x.label.toLowerCase().includes(q))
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
  function price() {
    const m = tariffs.find((x) => x.id === models.value)
    dialog.classList.toggle('processing', !!current)
    $('#sPause').hidden = $('#sCancel').hidden = !current
    $('#sSend').disabled = !m || !!current
    $('#sInfo').textContent = m
      ? m.description +
        ' · оценка первого шага до ' +
        Math.ceil((((16000 + text.value.length * 4) * m.input + 900 * m.output) * m.markup) / 1000) +
        ' кр. В Arion уйдут вопрос и сводки вложений. Лимит на весь вопрос.'
      : 'Ручные проверки работают без ИИ-кредитов.'
  }
  models.onchange = price
  async function sync() {
    if (!colony) return
    const token = epoch,
      selected = thread
    const data = await request({ action: 'list', thread })
    if (token !== epoch || selected !== thread || !dialog.open) return
    const old = models.value
    tariffs = data.models
    models.replaceChildren(...tariffs.map((m) => new Option(m.name, m.id)))
    if (tariffs.some((m) => m.id === old)) models.value = old
    if (!tariffs.length) models.add(new Option(data.login ? 'Закрытый тест' : 'Привяжи аккаунт', ''))
    $('#sBalance').textContent = data.balance + ' кр.'
    limit.max = data.cap
    if (!limit.value) limit.value = Math.min(data.cap, 20)
    threads.replaceChildren(...data.threads.map((x) => new Option(x.title, x.id)))
    if (!data.threads.some((x) => x.id === thread)) threads.add(new Option('Новый диалог', thread))
    threads.value = thread
    log.replaceChildren()
    if (!data.tasks.length) {
      const start = panel('reply', 'Что исследуем?', null)
      start.classList.add('mentorWelcome')
      start.append(
        node('p', 'Выбери тему, чтобы подставить вопрос. Перед отправкой его можно изменить.'),
      )
      for (const [icon, title, prompt] of [
        [
          '⌬',
          'Конструкция',
          'Какие сигналы нужны танчику, чтобы собирать материал и возвращаться на базу?',
        ],
        [
          '◷',
          'Разбор эпизода',
          'Почему танчик застрял в этом эпизоде? Какие сигналы повлияли на его решение?',
        ],
        ['✧', 'Исследования', 'Какие исследования помогут моему виду лучше обходить препятствия?'],
      ]) {
        const b = button('', () => {
          if (text.value.trim() && !confirm('Заменить набранный вопрос?')) return
          reading(false)
          text.value = prompt
          price()
          text.focus()
          if (title === 'Разбор эпизода' && !refs.some((r) => r.type === 'episode')) chooseClip()
        })
        b.className = 'topic'
        b.append(node('i', icon), node('span', title), node('i', '↗'))
        start.append(b)
      }
      log.append(start)
    }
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
      for (const x of uniqueDesignReports(t.reports, t.refs))
        preview(
          log,
          x.name,
          x.report,
          t.refs[x.args.ref],
          t.id,
          t.state === 'running' || (t.state === 'paused' && current === t.id) ? t.step + 1 : false,
          t === data.tasks.at(-1),
        )
      if (t.answer) {
        const card = reply(playerText(t.answer, t.text), t.model.name)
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
      log.append(costStrip(t, states[t.state]))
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
      if (!t.step && tech().includes('skills'))
        for (const ref of t.refs) {
          if (current !== id || token !== epoch) return
          if (['version', 'local'].includes(ref.type) && !ref.check) await manual(ref, 'compareFrozen')
        }
      while (current === id && dialog.open && !document.hidden && epoch === token) {
        out.textContent = 'Шаг ' + (t.step + 1) + ' · анализирую…'
        const next = await request({
          action: 'step',
          id,
          device,
          model: t.model.id,
          step: t.step,
          ...(!t.step
            ? {
                budget: t.budget,
                text: t.text,
                refs: t.refs,
                thread,
                ...(mapDraft?.thread === thread &&
                t.refs.some((r) => r.id === mapDraft.ref) &&
                /карт|стен|постав|размест|добав|убер|перенес|сдвин|старт|руд|россып|текстур/i.test(
                  t.text,
                )
                  ? { mapDraft }
                  : {}),
              }
            : {}),
        })
        if (current !== id || token !== epoch) break
        if (!t.step) {
          text.value = ''
          if (!editor && !refs.some((r) => r.type === 'episode')) refs = []
          answer.replaceChildren()
          render()
          $('#sLab').open = false
        }
        t = next
        if (t.reports?.some((x) => x.name === 'planLesson')) mapDraft = null
        await sync()
        if (t.state !== 'paused' || t.stop || t.duplicate) break
      }
      out.textContent = ''
    } finally {
      if (current === id) current = null
      price()
      if (token === epoch && dialog.open) await sync()
    }
  }
  $('#sSend').onclick = guard(() => {
    if (!text.value.trim() || !limit.reportValidity()) throw Error('Напиши вопрос и проверь лимит')
    const missing = missingMapTech(text.value, tech())
    if (missing) {
      out.textContent =
        'Сначала изучи «' + research.find((t) => t.id === missing).name + '». Кредиты не списаны.'
      return manual({ type: 'tech', id: missing }, 'researchPath')
    }
    return run({
      id: uuid(),
      model: { id: models.value },
      step: 0,
      budget: +limit.value,
      text: text.value,
      refs: structuredClone(refs),
    })
  })
  function pause(action = 'pause') {
    if (current) void request({ action, id: current }).catch(() => {})
    current = null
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
  dialog.onclose = () => pause()
  addEventListener('pagehide', () => pause())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
    else if (dialog.open) void guard(sync)()
  })
  function change(id) {
    reading(false)
    pause()
    thread = id
    refs = editor ? refs.filter((r) => r.type !== 'episode' && r.type !== 'tech') : []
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
  async function show(ref) {
    reading(false)
    const wasEditor = !!editor
    editor = ref?.type === 'blueprint' ? ref : null
    origin = null
    episodes = []
    if (editor || wasEditor) {
      refs = []
      answer.replaceChildren()
    }
    $('#sLocal').hidden = !!editor
    $('#sList').replaceChildren()
    search.value = ''
    const token = epoch
    render()
    if (!dialog.open) dialog.showModal()
    out.textContent = ''
    items = research.map((t) => ({ type: 'tech', id: t.id, label: 'Наука · ' + t.name }))
    if (colony) {
      const [lib, clips] = await Promise.all([
        request(undefined, 'library'),
        request({ action: 'list' }, 'episodes'),
        sync(),
      ])
      if (token !== epoch || !dialog.open) return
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
      await manual(snapshot, 'inspectSpecies')
    } else if (ref) await attach(items.find((x) => x.id === ref.id) ?? ref)
  }
  window.openScience = (r) => guard(() => show(r))()
  const clip = new URLSearchParams(location.search).get('discuss')
  if (clip && colony) window.openScience({ type: 'episode', id: clip, label: 'Эпизод' })
}
