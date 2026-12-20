import './science.css'
import { research } from '../beta/tree'
import { design, route, inspectDesign, signalNames } from '../assistant/science'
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
  dialog.innerHTML = `<header><div><small>EMERGIA　/　ЛАБОРАТОРИЯ</small><h2>Научный наставник</h2></div><button id="sClose" aria-label="Закрыть">×</button></header>
 <section><select id="sThreads" aria-label="Диалог"></select><button id="sNew">＋ Диалог</button><button id="sDelete">Удалить</button></section>
 <main><article id="sLog"></article><article id="sResults"></article></main>
 <footer><output role="status"></output><div id="sRefs"></div><section id="sQuick"></section>
 <section><input id="sSearch" placeholder="@ Вид, эпизод, технология" autocomplete="off"><button id="sLocal">＋ Текущая сеть</button></section><div id="sList"></div>
 <details id="sLab"><summary>Инструменты лаборатории · бесплатно</summary><div id="sManual"></div></details>
 <textarea maxlength="2400" placeholder="Почему с полным мешком он не едет домой?"></textarea>
 <section><select id="sModels" aria-label="Модель"></select><span id="sBalance"></span><label>Лимит <input type="number" min="1" id="sLimit"></label></section>
 <small id="sInfo"></small><section><button id="sPause">Пауза</button><button id="sCancel">Стоп</button><button class="primary" id="sSend">Спросить</button></section></footer>`
  document.body.append(dialog)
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
  function preview(box, name, v, r, task = uuid()) {
    const row = node('article', '', 'card')
    row.append(node('b', labels[name]), node('small', r?.label ?? ''))
    if (name === 'episodeSummary' || name === 'measureSignal') {
      row.append(
        node(
          'p',
          '№ ' +
            v.tank +
            ' · ' +
            v.seconds +
            ' с · решений ' +
            v.decisions +
            ' · груз ' +
            (v.cargo ?? '—') +
            '\nПолный мешок ' +
            v.full +
            ' / ' +
            v.samples +
            ' замеров · скорость ниже 3 в ' +
            v.slow +
            ' замерах',
        ),
      )
      if (v.fullFrame)
        row.append(
          node(
            'small',
            'На ' +
              v.fullFrame.seconds +
              ' с · 100 HP и груз 12. Обычный материал не подбирается. Проверь направление на базу.',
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
      if (v.scope)
        row.append(
          node('p', v.scope + ' Совпало ' + v.matched + ' из ' + v.decisions),
          node(
            'p',
            v.example
              ? v.outputs
                  .slice(0, 3)
                  .map((o, i) => o + '　' + v.example.original[i] + ' → ' + v.example.masked[i])
                  .join('\n') +
                  '\nСамое сильное изменение на ' +
                  v.example.seconds +
                  ' с'
              : 'Нет совпавших решений',
          ),
        )
    } else if (name === 'researchPath') {
      row.append(
        node(
          'p',
          v.steps
            .map(
              (x) =>
                x.name +
                ' · ' +
                x.cost +
                ' ◆' +
                (x.oneOf.length ? '\nОдно из испытаний — ' + x.oneOf.join(' / ') : ''),
            )
            .join('\n') || 'Уже изучено',
        ),
        node('small', 'Всего ' + v.total + ' ◆'),
      )
      if (colony)
        row.append(
          button('Показать в исследованиях', () => {
            dialog.close()
            window.dispatchEvent(new CustomEvent('science-tech', { detail: r.id }))
          }),
        )
    } else if (name === 'planLesson' || name === 'proposeDesign') {
      const data = local.get(r.id)
      if (name === 'planLesson')
        row.append(
          node(
            'p',
            goals[v.goal] +
              (v.goal === 'delivery'
                ? ' · ' + v.distance + ' ед. · ' + (v.loaded ? '12 ◆ · мимо россыпи' : 'пустой мешок')
                : v.goal === 'ore'
                  ? ' · зерно ' + v.seed
                  : '') +
              '\n' +
              (v.repeats > 1 ? v.repeats + ' шагов повторения' : 'Обычное повторение') +
              ' · старт на паузе\n' +
              (v.criterion || '') +
              ' ' +
              (v.warning || ''),
          ),
        )
      else
        row.append(
          node(
            'p',
            Object.entries(v.patch)
              .map(([k, val]) => k + ' → ' + val)
              .join(' · ') +
              '\nМасса ' +
              v.before.mass.toFixed(1) +
              ' → ' +
              v.after.mass.toFixed(1) +
              ' · скорость ' +
              v.before.speed.toFixed(1) +
              ' → ' +
              v.after.speed.toFixed(1) +
              '\nЭнергия ' +
              v.before.energy.toFixed(1) +
              ' → ' +
              v.after.energy.toFixed(1) +
              ' · вычисления ' +
              v.before.load +
              ' → ' +
              v.after.load +
              ' · ремонт ' +
              repairQuote(v.before).price +
              ' → ' +
              repairQuote(v.after).price +
              ' ◆\n' +
              (v.reset ? 'Новая сеть со случайными весами' : 'Совместимые веса сохранятся'),
          ),
        )
      if (name === 'proposeDesign' && v.swarm)
        row.append(
          node(
            'small',
            'В пустую экспедицию поместится ' + v.capacity + ' из ' + v.swarm.count + ' особей.',
          ),
        )
      if (!data)
        row.append(
          node('small', 'Исходная копия осталась в другой сессии. Прикрепи текущую сеть заново.'),
        )
      else
        row.append(
          button(
            name === 'planLesson' ? 'Подготовить копию карты' : 'Создать дочернюю версию',
            async () => {
              const source = { index: data.index, ticket: r.id, task }
              if (name === 'planLesson') {
                const plan = await window.speciesTree.science({ ...source, plan: v, preview: true })
                const map = node('canvas')
                map.width = 600
                map.height = 300
                map.style.width = '100%'
                const ctx = map.getContext('2d')
                ctx.fillStyle = '#08141e'
                ctx.fillRect(0, 0, 600, 300)
                const center = plan.target ?? plan.start,
                  scale = plan.target
                    ? Math.min(
                        1,
                        190 / (Math.abs(center[0] - plan.start[0]) + 45),
                        210 / (Math.abs(center[1] - plan.start[1]) + 45),
                      )
                    : 270 / plan.side
                ctx.translate(300, 150)
                ctx.scale(scale, scale)
                ctx.translate(-(center[0] + plan.start[0]) / 2, -(center[1] + plan.start[1]) / 2)
                ctx.fillStyle = '#516888'
                for (const k of plan.walls)
                  ctx.fillRect(
                    (k % (plan.side / 32)) * 32,
                    Math.floor(k / (plan.side / 32)) * 32,
                    32,
                    32,
                  )
                const dot = ([x, y], size, color) => {
                  ctx.beginPath()
                  ctx.arc(x, y, size, 0, Math.PI * 2)
                  ctx.fillStyle = color
                  ctx.fill()
                }
                for (const pt of plan.loot) dot(pt, 5, '#ffcb60')
                if (plan.target) dot(plan.target, 21, '#54e0c3')
                dot(plan.start, 15, '#7baeff')
                const stage = node('section')
                stage.append(
                  map,
                  node(
                    'small',
                    'Синий — старт · бирюзовый — цель · груз ' + plan.cargo + ' ◆ · зерно ' + plan.seed,
                  ),
                  button('Открыть на паузе', async () => {
                    await window.speciesTree.science({ ...source, plan: v, approval: plan.approval })
                    dialog.close()
                  }),
                  button('Отмена', () => stage.remove()),
                )
                row.querySelector('section')?.remove()
                row.append(stage)
                $('main').scrollTop = $('main').scrollHeight
              } else {
                const { spec } = design(data.model.spec, v.patch, tech())
                const approval = await window.speciesTree.science({ ...source, spec })
                await window.speciesTree.design(
                  data.index,
                  { spec, science: r.id, task, approval },
                  () => dialog.close(),
                )
              }
            },
          ),
        )
    } else if (name === 'compareFrozen')
      row.append(
        node(
          'p',
          Object.entries(v)
            .filter(([k, x]) => Number.isFinite(x.score))
            .map(([k, x]) => k + '　' + x.score.toFixed(1) + ' / ' + x.n)
            .join('\n'),
        ),
      )
    else if (name === 'expeditionStats')
      row.append(
        node(
          'p',
          'Публикация ' +
            v.publication +
            ' · всего доставлено ' +
            (v.aggregate?.income ?? 0).toFixed(2) +
            ' ◆',
        ),
        node(
          'p',
          v.lives
            ?.map(
              (x) =>
                'Выход ' +
                x.expedition +
                ' · № ' +
                x.tank +
                ' · ' +
                x.trips +
                ' доставок · ' +
                x.delivered.toFixed(2) +
                ' ◆ · простой ' +
                x.idle.toFixed(1) +
                ' с',
            )
            .join('\n') || 'Индивидуальные замеры пока не поступили',
        ),
      )
    else if (name === 'inspectSpecies')
      row.append(
        node(
          'p',
          'Датчики · ' +
            signalNames(v.spec).join(', ') +
            '\nКоманды · ' +
            v.spec.outputs
              .map((key) => ({ fx: 'Тяга X', fy: 'Тяга Y', turn: 'Поворот' })[key] ?? 'Модуль')
              .join(', ') +
            (v.spec.wires.includes(95) && v.spec.wires.includes(96)
              ? '\nТочка · ' +
                ({ marker: 'метка Оператора', scout: 'сообщение разведчика' }[v.spec.kit?.source] ??
                  'своя база')
              : ''),
        ),
      )
    if (v.audit)
      row.append(
        node('strong', 'Аудит схемы · рекомендуемые сигналы'),
        ...v.audit.map((a) =>
          node(
            'p',
            a.task +
              ' · ' +
              (a.missing.length ? 'добавить ' + a.missing.join(', ') : '✓ сигналы подключены'),
          ),
        ),
      )
    if (v.fleet)
      row.append(
        node(
          'strong',
          'Рой с нуля · до ' + v.fleet.count + ' шт. · ограничение — ' + v.fleet.limits.join(', '),
        ),
      )
    const details = node('details')
    details.append(node('summary', 'Данные проверки'), node('pre', JSON.stringify(v, null, 2)))
    row.append(details)
    if (box === log && !['planLesson', 'proposeDesign'].includes(name)) {
      const more = node('details')
      more.append(node('summary', 'Подробнее · ' + labels[name]), row)
      box.append(more)
    } else box.append(row)
    $('main').scrollTop = $('main').scrollHeight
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
        const delta = Object.keys(v)
          .filter((k) => other.check[k])
          .map((k) => k + '　' + other.check[k].score.toFixed(1) + ' → ' + v[k].score.toFixed(1))
          .join('\n')
        answer.append(node('p', other.label + ' → ' + r.label + '\n' + delta, 'card'))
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
        button('@ ' + r.label + ' ×', () => {
          refs = refs.filter((x) => x !== r)
          render()
        }),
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
    if (!data.tasks.length)
      log.append(
        node('h3', 'Что исследуем?'),
        node(
          'p',
          'Прикрепи эпизод и проверь, как один сигнал меняет тягу. Или выбери текущую сеть и подготовь урок на копии. Показ всегда за тобой.',
        ),
      )
    for (const t of data.tasks) {
      log.append(
        node('p', t.text, 'question'),
        node(
          'small',
          t.refs
            .map(
              (x) =>
                '@ ' +
                x.label +
                (x.type === 'local' && !local.has(x.id)
                  ? ' (локальная копия недоступна)'
                  : x.type === 'episode' &&
                      items.some((y) => y.type === 'version') &&
                      !items.some((y) => y.id === x.id)
                    ? ' (запись удалена)'
                    : ''),
            )
            .join(' · '),
        ),
      )
      for (const x of t.reports) preview(log, x.name, x.report, t.refs[x.args.ref], t.id)
      if (t.answer) log.append(node('p', t.answer))
      log.append(
        node(
          'small',
          t.model.name + ' · ' + states[t.state] + ' · ' + t.spent + ' / ' + t.budget + ' кр.',
        ),
      )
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
    $('main').scrollTop = $('main').scrollHeight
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
          ...(!t.step ? { budget: t.budget, text: t.text, refs: t.refs, thread } : {}),
        })
        if (current !== id || token !== epoch) break
        if (!t.step) {
          text.value = ''
          if (!editor) refs = []
          answer.replaceChildren()
          render()
          $('#sLab').open = false
        }
        t = next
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
  $('#sClose').onclick = () => dialog.close()
  dialog.onclose = () => pause()
  addEventListener('pagehide', () => pause())
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
    else if (dialog.open) void guard(sync)()
  })
  function change(id) {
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
      const { editorIndex, ...snapshot } = editor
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
