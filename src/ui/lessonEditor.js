import { canInherit } from '../brain/inherit'
import { stats } from '../engine/design'
import { defaultAdaptive, metrics, actions, validateAdaptive } from '../assistant/adaptive'
import { examSettings } from '../assistant/examPolicy'
import { lessonRules, checkedScoring } from '../assistant/lessonRules'
import { escortRates, mapPresets, miningRules, requires, sections } from '../engine/rules'
import { labCapacity } from '../beta/policy'
import { cosIcon } from './cosmos'
import { command, signalBoard, routeBoard } from './mentorPanel'

function el(tag, label = '', cls = '') {
  const x = document.createElement(tag)
  x.className = cls
  x.textContent = label
  return x
}
const fmt = (n) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 8 })
const signed = (n) => (n > 0 ? '+' : '') + fmt(n)
function section(title, icon, cls = '') {
  const box = el('details', '', 'mpFold ' + cls)
  const head = el('summary')
  head.innerHTML = cosIcon(icon, 16)
  head.append(el('span', title))
  box.append(head)
  return box
}
function grid(...items) {
  const fields = el('div', '', 'mpFields')
  fields.append(...items)
  return fields
}
function field(name, value, options, change) {
  const select = options.choices
  const label = el('label', '', options.check ? 'mpToggle' : '')
  const input = el(select ? 'select' : 'input')
  if (select) {
    for (const [k, v] of Object.entries(select)) input.add(new Option(v, k))
  } else if (options.check) {
    input.type = 'checkbox'
    input.checked = !!value
  } else if (options.text) {
    input.maxLength = options.text
    input.required = !options.optional
  } else {
    input.type = 'number'
    input.step = options.step ?? 'any'
    input.min = String(options.min ?? 0)
    input.max = String(options.max)
    input.required = true
  }
  input.setAttribute('aria-label', name)
  if (!options.check) input.value = String(value ?? '')
  input.oninput = () =>
    change(options.check ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value)
  if (options.check) label.append(input, name)
  else label.append(el('span', name), input)
  return label
}
const number = (max, min = 0, step = 'any') => ({ max, min, step })
const toggle = { check: true }
const control = (obj) => (name, key, props) =>
  field(name, obj[key], props, (val) => {
    obj[key] = val
  })

export const strictness = { quick: 'Быстрый', balanced: 'Обычный', strict: 'Строгий' }
export function examLabel(setting) {
  const { min, max, threshold } = examSettings(setting)
  return min + '–' + max + ' карт · порог ' + Math.round(threshold * 100) + '%'
}
export function normalizeStage(stage) {
  const draft = structuredClone(stage)
  draft.adaptive = draft.adaptive ? validateAdaptive(draft.adaptive) : defaultAdaptive()
  draft.shows = Math.max(draft.demoOnly ? 1 : 0, draft.shows ?? 0)
  return draft
}
export function validateProgram(stages, tech) {
  return stages.map((raw) => {
    const s = structuredClone(raw)
    s.adaptive = validateAdaptive(s.adaptive, tech)
    if (!Number.isInteger(s.shows) || s.shows < (s.demoOnly ? 1 : 0) || s.shows > 20)
      throw Error('Проверь число показов для этапа «' + s.title + '».')
    if (s.scoring) s.scoring = checkedScoring(s.scoring, undefined, !!s.escort)
    const members = s.crew?.members ?? []
    if (
      members.length &&
      (!Number.isFinite(s.crew.share ?? 0.5) || (s.crew.share ?? 0.5) < 0 || s.crew.share > 1)
    )
      throw Error('Укажи долю общего фонда от 0 до 100%.')
    if (members.length >= labCapacity(tech)) throw Error('Превышен лимит участников роя.')
    if (s.adaptive.rules.some((rule) => rule.scope === 'self' && (rule.actor ?? 0) > members.length))
      throw Error('В правиле указан участник, которого нет в рое.')
    if (s.adaptive.rules.some((rule) => rule.action === 'launch' && rule.participant > members.length))
      throw Error('Для отложенного выпуска добавь напарника в рой.')
    return s
  })
}

// A confirmed draft is descriptive only. Never feed an inferred patch back into it.
export function chosenDesign(original, spec) {
  const patch = {}
  for (const key of ['filters', 'hull', 'radius', 'thrust'])
    if (JSON.stringify(original.kit[key]) !== JSON.stringify(spec.kit[key])) patch[key] = spec.kit[key]
  return {
    chosen: true, original, spec, patch, notes: [], reset: !canInherit(original, spec),
    before: stats(original), after: stats(spec),
  }
}

export function copyComparison(spec, setup, fresh) {
  const panel = section('Исходная версия и учебная копия', 'net', 'mpCompare')
  const after = setup.spec
  if (spec && after) {
    panel.append(signalBoard(spec.wires, after.wires))
    if (after.routes?.length || spec.routes?.length)
      panel.append(routeBoard(after.routes ?? [], after.kit?.source))
    function pair(key, from, to) {
      const row = el('div', '', 'mpCompareLine')
      row.append(el('span', key), el('span', from), el('strong', to, from !== to ? 'mpNew' : ''))
      panel.append(row)
    }
    pair('Параметр', 'Было', 'Копия')
    const specs = [
      [spec, setup.before],
      [after, setup.after],
    ]
    const stat = (title, read) => pair(title, ...specs.map(([s, d]) => read(s, d)))
    if (spec.name !== after.name) stat('Имя', (s) => s.name)
    if (spec.hidden.join() !== after.hidden.join()) stat('Слои', (s) => s.hidden.join(' × '))
    if (spec.routes?.length || after.routes?.length) stat('Связи', (_,d) => fmt(d.links))
    stat('Команды', (s) => s.outputs.map(command).join(', '))
    stat('Ядро', (s, d) => fmt(Math.ceil(d.load)) + ' / ' + fmt(s.kit.core))
    stat('Решений/с', (s, d) => fmt(d.hz))
    stat('Масса', (s, d) => fmt(+d.mass.toFixed(2)))
    stat('Обзор', (s) => fmt(s.kit.ring))
    if (setup.patch.filters)
      stat('Фильтры', (s) => (s.kit.filters ?? []).map((k) => (k === 'any' ? 'все' : k)).join(', '))
    for (const k of ['hull', 'radius', 'thrust']) {
      if (setup.patch[k] != null)
        stat({ hull: 'Корпус', radius: 'Радиус', thrust: 'Тяга' }[k], (s) => fmt(s.kit[k]))
    }
  }
  panel.append(
    el(
      'small',
      (fresh ?? setup.reset)
        ? 'Новая сеть начнёт со случайными весами. Оригинал сохранится.'
        : 'Совместимые веса переходят на копию. Память GRU, состояние оптимизатора и история показов остаются у исходной версии.',
    ),
  )
  return panel
}

function presetRules(s) {
  if (s.goal === 'mining')
    return {
      ...miningRules(!!(s.followMarker || s.returnHome), !!s.followMarker, !!s.returnHome),
      ...(s.escort && escortRates),
    }
  if (s.checks?.some((c) => c.startsWith('beacon '))) return mapPresets.beacon
  if (s.goal === 'delivery')
    return {
      ...mapPresets.delivery,
      pointMin: (s.cargo ?? (s.loaded ? 12 : 0)) || mapPresets.delivery.pointMin,
    }
  return mapPresets[s.goal] ?? {}
}
const ruleNames = {
  escortRange: 'Сближение с кольцом оператора и удаление от него',
  escortPace: 'Движение с оператором и против его хода',
  markerToward: 'Приближение к метке',
  markerAway: 'Удаление от метки',
  markerAvoid: 'Приближение к метке',
  markerLeave: 'Удаление от метки',
  markerStay: 'Удержание дистанции до метки',
}
const settings = ['pointMin', 'searchMax', 'markerBand', 'markerRadius']
export function rewardsPanel(stage, spec, preview) {
  const baseline = preview?.rulesBaseline ?? presetRules(stage)
  const values = preview ? preview.rules : { ...baseline, ...stage.scoring }
  const fields = section(
    preview ? 'Все начисления · до и после' : 'Награды и штрафы',
    'bars',
    'mpRateTable',
  )
  fields.append(
    el(
      'small',
      preview
        ? 'Слева — стандарт карты, справа — итог урока. Ноль отключает начисление.'
        : 'Слева — стандарт карты. Измени сумму справа. Штрафы вводятся положительным числом. Очисти поле для сброса.',
    ),
  )
  const rules = [
    ...lessonRules,
    ...Object.entries(escortRates).map(([key, value]) => ({
      key,
      label: ruleNames[key],
      max: 5,
      value,
    })),
  ]
  for (const [title, keys] of Object.entries({
    ...sections,
    ...(stage.escort && { Оператор: Object.keys(escortRates) }),
  })) {
    const group = section(title, 'layer')
    let active = 0
    for (const key of keys) {
      const rule = rules.find((r) => r.key === key)
      if (!rule) continue
      const base = baseline[key] ?? 0,
        current = values[key] ?? 0
      if (current) active++
      const row = el('label', '', 'mpRate')
      const fee = rule.group === 'penalties'
      const name = ruleNames[key] ?? rule.label
      const sign = settings.includes(key) ? '' : fee ? '− ' : '+ '
      const text = el('span', sign + name, sign && (fee ? 'mpNegative' : 'mpPositive'))
      const issue = spec && requires(spec, key)
      if (issue) text.append(el('small', issue))
      row.append(text, el('span', fmt(base)))
      if (preview) row.append(el('strong', fmt(current), base !== current ? 'mpNew' : ''))
      else {
        const input = el('input')
        input.setAttribute('aria-label', sign + name)
        input.type = 'number'
        input.min = '0'
        input.max = rule.max
        input.step = 'any'
        input.value = String(current)
        input.placeholder = String(base)
        input.oninput = () => {
          if (!input.value && !input.validity.badInput) delete stage.scoring?.[key]
          else (stage.scoring ??= {})[key] = input.valueAsNumber
          row.classList.toggle('mpChanged', stage.scoring?.[key] != null)
          const enabled = keys.filter((k) => (stage.scoring?.[k] ?? baseline[k] ?? 0) > 0).length
          group.firstChild.lastChild.textContent = enabled + ' / ' + keys.length
        }
        row.classList.toggle('mpChanged', stage.scoring?.[key] != null)
        row.append(input)
      }
      group.append(row)
    }
    group.firstChild.append(el('b', String(active) + ' / ' + keys.length))
    fields.append(group)
  }
  return fields
}

export function crewEditor(stages, { unit, tech, lead, roster, run, changed }) {
  const crew = stages[0].crew ?? { members: [], share: 0.5 }
  const members = crew.members.slice()
  const cap = labCapacity(tech)
  const panel = section('Состав роя', 'col', 'mpCrew')
  const names = el('div', '', 'mpCrewList')
  const share = el('div')
  const list = roster.filter((x) => x.index !== lead)
  const status = el('small')
  const labels = () => [
    unit,
    ...members.map(
      (n, i) =>
        run?.crewState?.members?.[i + 1]?.name ??
        list.find((x) => x.index === n)?.name ??
        'Участник ' + (i + 2),
    ),
  ]
  const update = () => {
    for (const stage of stages) {
      if (members.length) stage.crew = { members: [...members], share: crew.share ?? 0.5 }
      else delete stage.crew
    }
    changed(true)
  }
  const draw = () => {
    status.textContent = members.length + 1 + ' / ' + cap + ' · Один состав для всех этапов'
    names.replaceChildren(el('b', '01　' + unit + ' · ведущий'))
    if (run) {
      labels()
        .slice(1)
        .forEach((name, i) => names.append(el('span', String(i + 2).padStart(2, '0') + '　' + name)))
      names.append(el('small', 'Состав уже зафиксирован. Для другого состава создай новый план.'))
    } else {
      for (const item of list) {
        const n = members.indexOf(item.index)
        const label =
          (n < 0 ? '' : String(n + 2).padStart(2, '0') + '　') +
          item.name +
          (item.version ? ' · v' + item.version : ' · вид ' + (item.index + 1))
        const choice = field(label, n >= 0, toggle, (on) => {
          if (on) members.push(item.index)
          else {
            members.splice(n, 1)
            for (const s of stages)
              for (const r of s.adaptive.rules) {
                if (r.participant > n + 1) r.participant--
                else if (r.participant === n + 1) delete r.participant
                if (r.actor > n + 1) r.actor--
                else if (r.actor === n + 1) r.actor = -1
              }
          }
          update()
          draw()
        })
        choice.firstChild.disabled = n < 0 && members.length + 1 >= cap
        names.append(choice)
      }
      names.append(
        el('small', 'Чтобы выбрать другую версию, сначала добавь её на карту из «Моих видов».'),
      )
    }
    share.hidden = !members.length
    share.replaceChildren(
      field('В общий фонд, %', Math.round((crew.share ?? 0.5) * 100), number(100, 0, 1), (v) => {
        crew.share = v / 100
        update()
      }),
      el('small', 'Эту долю очков каждого юнита рой делит поровну. Остальное остаётся у участника.'),
    )
  }
  panel.append(status, names, share)
  draw()
  return { panel, labels }
}

const presets = {
  deliver: ['Доставить 12 ◆', 12, 3],
  cut: ['Распилить фрагмент', 1, 1],
  outside: ['Выйти из зоны удара', 1, 2],
  tiles: ['Разведать 5 участков', 5, 1],
  hp: ['Здоровье ниже 30', 30, 0],
  custom: ['Новое условие', 1, 1],
}
const scopeLabels = { any: 'Любой участник', all: 'Каждый участник', team: 'Сумма роя' }
function ruleEditor(stage, labels, button, changed) {
  const a = stage.adaptive
  const body = el('div', '', 'mpConditions')
  const rows = el('div')
  const pick = el('select')
  pick.setAttribute('aria-label', 'Заготовка правила')
  for (const [k, [name]] of Object.entries(presets)) pick.add(new Option(name, k))
  pick.value = 'custom'
  const add = button('＋ Правило', () => {
    const [title, value, reward] = presets[pick.value]
    const rule = { title, metric: pick.value === 'custom' ? 'seconds' : pick.value, value, reward }
    if (pick.value === 'hp') Object.assign(rule, { op: '<', required: false })
    a.rules.push(validateAdaptive({ rules: [rule] }).rules[0])
    draw(a.rules.length - 1)
    changed()
  })
  const presetsBar = el('div', '', 'mpPresets')
  presetsBar.append(pick, add)
  const replace = control(a)('Зачёт только по обязательным правилам', 'replace', toggle)
  body.append(
    rows,
    presetsBar,
    replace,
    el(
      'small',
      'Включи, чтобы заменить цель карты своими условиями. Оставь выключенным, чтобы выполнить и цель карты, и обязательные правила.',
    ),
  )
  function draw(open) {
    add.disabled = a.rules.length >= 24
    rows.replaceChildren()
    a.rules.forEach((r, i) => {
      const box = section('', 'flag', 'mpCondition')
      box.open = open === i
      const edit = control(r)
      const title = box.querySelector('summary span')
      const detail = el('small')
      title.append(detail)
      const refresh = () => {
        title.textContent = i + 1 + ' · ' + r.title
        const actor = r.scope === 'self' ? '№' + ((r.actor ?? 0) + 1) : scopeLabels[r.scope]
        detail.textContent = [
          actor,
          r.after && 'после №' + r.after,
          r.while && 'пока №' + r.while,
          metrics[r.metric] + ' ' + r.op + ' ' + fmt(r.value),
          r.current && 'на финише',
          r.either && 'или «' + r.either + '»',
          r.zone && 'радиус ' + fmt(r.zone),
          r.required ? 'обязательно' : 'по желанию',
          !stage.demoOnly && r.reward ? signed(r.reward) : '',
          r.action !== 'none' && actions[r.action],
        ]
          .filter(Boolean)
          .join(' · ')
        title.append(detail)
      }
      const who = el('div')
      const launch = el('div')
      const setActor = () => {
        const choices = Object.fromEntries(labels().map((name, k) => [k, k + 1 + ' · ' + name]))
        const partners = { ...choices }
        delete partners[0]
        launch.replaceChildren(
          field(
            'Кого выпустить',
            r.participant ?? '',
            { choices: { '': 'Выбери напарника', ...partners } },
            (v) => {
              if (v) r.participant = +v
              else delete r.participant
            },
          ),
        )
        if (r.actor === -1) choices['-1'] = 'Выбери участника'
        who.replaceChildren(
          field(
            'Кто выполняет',
            r.scope === 'self' ? String(r.actor ?? 0) : r.scope,
            { choices: { ...choices, ...scopeLabels } },
            (v) => {
              if (v in scopeLabels) {
                r.scope = v
                delete r.actor
              } else {
                r.scope = 'self'
                r.actor = Number(v)
              }
            },
          ),
        )
      }
      setActor()
      who.className = 'mpWho'
      who.update = setActor
      const after = { 0: 'С начала этапа' }
      a.rules.slice(0, i).forEach((prev, j) => {
        after[j + 1] = '№' + (j + 1) + ' · ' + prev.title
      })
      const extra = section('Ветвление и зона', 'tree')
      if (i) {
        extra.append(
          field(
            'Пока действует правило',
            r.while ?? 0,
            { choices: { ...after, 0: 'Без ограничения' } },
            (v) => {
              if (+v) r.while = +v
              else delete r.while
            },
          ),
          el('small', 'Когда условие перестанет выполняться, таймер обнулится.'),
        )
      }
      const optionalNumber = (label, key, opts, placeholder) => {
        const row = field(label, r[key], opts, (v) => {
          if (Number.isNaN(v)) delete r[key]
          else r[key] = v
        })
        row.lastChild.required = false
        row.lastChild.placeholder = placeholder
        return row
      }
      extra.append(
        edit('Выполнить к моменту финиша', 'current', toggle),
        edit('Группа альтернатив', 'either', { text: 24, optional: true }),
        el('small', 'Для зачёта хватит одного обязательного правила из одноимённой группы.'),
        optionalNumber('Радиус зоны', 'zone', number(720, 1), 'Вся карта'),
        el('small', 'Учитывать только события или участников внутри зоны вокруг точки X/Y.'),
      )
      const speed = grid(
        optionalNumber('Скорость метки X', 'vx', number(120, -120), '0'),
        optionalNumber('Скорость метки Y', 'vy', number(120, -120), '0'),
      )
      const location = grid(
        edit('X от центра', 'x', number(720, -720)),
        edit('Y от центра', 'y', number(720, -720)),
      )
      const coords = () => {
        const on =
          r.zone != null ||
          ['toPoint', 'crossX', 'crossY'].includes(r.metric) ||
          [
            'marker',
            'ore',
            'material',
            'open',
            'close',
            'meteor',
            'spore',
            'nest',
            'patrol',
            'launch',
          ].includes(r.action)
        launch.hidden = r.action !== 'launch'
        if (launch.hidden) delete r.participant
        speed.hidden = r.action !== 'marker'
        if (speed.hidden) {
          delete r.vx
          delete r.vy
          for (const input of speed.querySelectorAll('input')) input.value = ''
        }
        location.hidden = !on
        for (const [j, key] of ['x', 'y'].entries()) {
          const input = location.children[j].lastChild
          input.disabled = !on
          if (on && r[key] == null) {
            r[key] = 0
            input.value = '0'
          }
        }
      }
      coords()
      box.append(
        edit('Название', 'title', { text: 70 }),
        edit('Событие или замер', 'metric', { choices: metrics }),
        grid(
          edit('Сравнение', 'op', { choices: { '>=': '≥', '<=': '≤', '==': '=', '>': '>', '<': '<' } }),
          edit('Порог', 'value', number(100000, -100000)),
        ),
        who,
        field('Когда проверять', r.after ?? 0, { choices: after }, (v) => {
          if (+v) r.after = +v
          else delete r.after
        }),
        grid(
          edit('Удерживать, с', 'hold', number(300)),
          edit('Макс. повторов', 'limit', number(100, 1, 1)),
        ),
        edit('При срабатывании', 'action', { choices: actions }),
        launch,
        location,
        speed,
        grid(
          edit('Очки, ±', 'reward', number(100, -100)),
          edit('Приоритет', 'priority', number(100, 0, 1)),
        ),
        edit('Группа конфликтов', 'group', { text: 24, optional: true }),
        el(
          'small',
          'В одной группе действует старший приоритет. Пустая группа допускает совместные начисления.',
        ),
        edit('Обязательно для зачёта', 'required', toggle),
        extra,
        button('Удалить правило', () => {
          if (a.rules.some((other) => other.after === i + 1 || other.while === i + 1))
            throw Error('Сначала измени зависимость у следующего правила.')
          a.rules.splice(i, 1)
          for (const other of a.rules) {
            if (other.after > i + 1) other.after--
            if (other.while > i + 1) other.while--
          }
          draw()
          changed()
        }),
      )
      box.oninput = () => {
        coords()
        refresh()
      }
      refresh()
      rows.append(box)
    })
  }
  draw()
  return body
}

export function lessonEditor(stage, { button, spec, labels, changed, run, tech }) {
  const a = stage.adaptive
  const panel = section('Настроить этап', 'adjust', 'mpEditor')
  const summary = el('small')
  panel.querySelector('summary span').append(summary)
  const update = () => {
    summary.textContent = [
      'Правил ' + a.rules.length,
      strictness[a.strictness] + ' экзамен',
      stage.demoOnly ? 'только показ' : a.hints ? 'с подсказками' : 'без подсказок',
    ].join(' · ')
  }
  update()
  panel.ontoggle = () => {
    if (!panel.open || panel.children.length > 1) return
    const edit = control(a)
    const exam = section('Экзамен', 'aim')
    const policy = el('small', examLabel(a.strictness))
    const duration = field('Лимит на карту, с', a.duration, number(600, 10, 1), (v) => {
      if (Number.isNaN(v)) delete a.duration
      else a.duration = v
    })
    duration.lastChild.required = false
    duration.lastChild.placeholder = 'Авто'
    exam.append(
      grid(
        field('Строгость', a.strictness, { choices: strictness }, (v) => {
          a.strictness = v
          policy.textContent = examLabel(v)
        }),
        duration,
      ),
      policy,
      el(
        'small',
        'Свежие карты без обучения и подсказок. При спорном результате добавим проверки до лимита.',
      ),
    )
    const safety = section('Защита и подсказки', 'eye')
    safety.append(
      edit('Защита от повторного начисления', 'guard', toggle),
      edit('Предел бонуса за приближение', 'cap', number(100)),
      edit('Временная помощь в поиске ресурсов', 'hints', toggle),
      edit('Свести помощь к нулю за, с', 'fade', number(600, 1)),
      el(
        'small',
        'В начале поиска вид получает бонус за новые участки, пока ресурс вне обзора. Бонус постепенно исчезает. На показах и экзаменах он отключён.',
      ),
    )
    const rates = rewardsPanel(stage, spec)
    const mode = field(
      'Как учится копия',
      stage.demoOnly ? 'demo' : 'mixed',
      { choices: { mixed: 'Показ + самообучение', demo: 'Только показ' } },
      (v) => {
        stage.demoOnly = v === 'demo'
        if (stage.demoOnly && !stage.shows) stage.shows = 1
        panel.closest('li')?.querySelector('.mpDemos')?.mode(stage)
        const method = panel.closest('li')?.querySelector('.mpBody small')
        if (method)
          method.textContent =
            (run ? 'Черновик · ' : '') +
            (stage.demoOnly ? 'Только показ · награды выключены' : 'Показ + самообучение')
        render()
      },
    )
    const note = el('small')
    const render = () => {
      rates.hidden = safety.hidden = !!stage.demoOnly
      note.textContent = stage.demoOnly
        ? 'Все награды и штрафы выключены. Требуется хотя бы один ручной показ.'
        : 'Ноль показов разрешает сразу перейти к самообучению.'
    }
    render()
    const conditions = section('Условия, события и приоритеты', 'flag')
    conditions.open = true
    conditions.append(
      ruleEditor(stage, labels, button, () => {
        update()
        changed()
      }),
    )
    panel.append(mode, note)
    if (tech.includes('mentorStarts')) {
      const hp = field('Здоровье ведущего на старте', a.initialHp, number(100, 1, 1), (v) => {
        if (Number.isNaN(v)) delete a.initialHp
        else a.initialHp = v
      })
      hp.lastChild.required = false
      hp.lastChild.placeholder = '100'
      panel.append(hp)
    }
    if (tech.includes('repeat'))
      panel.append(
        field('Обновлений сети после показа', stage.repeats ?? 1, number(20, 1, 1), (v) => {
          stage.repeats = v
        }),
      )
    panel.append(
      conditions,
      rates,
      safety,
      exam,
      el(
        'small',
        run
          ? 'Изменения вступят в силу на новой карте. Веса сохранятся.'
          : 'Проверь настройки на схеме карты. Обучение запускаешь ты.',
      ),
    )
    panel.oninput = () => {
      update()
      changed()
    }
  }
  return panel
}

export function lessonTelemetry(run, button, show) {
  const panel = el('div', '', 'mpTelemetry')
  const progress = el('div')
  const totals = el('div')
  panel.append(progress, totals)
  if (run.crewState && run.active) {
    const choices = el('div', '', 'mpPresets')
    const target = el('select')
    target.setAttribute('aria-label', 'За кого показать')
    run.crewState.members.forEach((m, i) => target.add(new Option(i + 1 + ' · ' + m.name, i)))
    choices.append(
      target,
      button('Показать самому', () => show(+target.value)),
    )
    panel.append(choices)
  }
  panel.refresh = ({ adaptive, adaptiveState: state, crewState: crew }) => {
    progress.replaceChildren()
    for (const [i, r] of (adaptive?.rules ?? []).entries()) {
      const row = el('div', '', 'mpSensor')
      const p = state?.progress?.[i]
      const count = p?.count ?? 0
      row.append(
        el('span', r.title),
        el(
          'b',
          p?.blocked
            ? 'точка занята'
            : count && p?.satisfied === false
              ? 'условие нарушено'
              : count
                ? '✓ ×' + count
                : r.hold
                  ? fmt(p?.seconds ?? 0) + ' / ' + r.hold + ' с'
                  : r.required
                    ? 'ожидается'
                    : '—',
        ),
      )
      progress.append(row)
    }
    for (const ev of state?.log?.slice(-3) ?? [])
      progress.append(el('small', fmt(+(ev.tick / 60).toFixed(1)) + ' с · ' + ev.title))
    totals.replaceChildren()
    if (crew) {
      totals.append(el('b', 'Общий фонд · ' + signed(crew.pool)))
      for (const [i, m] of crew.members.entries()) {
        const events = Object.entries(m.events)
          .filter(([k, v]) => metrics[k] && v)
          .map(([k, v]) => metrics[k] + ' ' + fmt(+v.toFixed(2)))
        const row = el('div', '', 'mpSensor')
        row.append(
          el('span', i + 1 + ' · ' + m.name + ' · показов ' + (m.demonstrations ?? 0)),
          el(
            'span',
            signed(+m.personal.toFixed(2)) + ' лично · ' + signed(+m.shared.toFixed(2)) + ' от роя',
          ),
        )
        totals.append(row, el('small', events.join(' · ')))
      }
    }
  }
  panel.refresh(run)
  return panel
}
