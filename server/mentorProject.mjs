import { byId, visibleResearch, researchPrice, tests } from '../src/beta/tree.ts'
import { signalInfo } from '../src/brain/signals.ts'
import { outputs } from '../src/brain/net.ts'
import { ringFilters, stats } from '../src/engine/design.ts'
import { limits, budget } from '../src/beta/policy.ts'
import { lessonGoals } from '../src/assistant/lessonMap.ts'

const kinds = ['research', 'design', 'lesson', 'check']
const title = { type: 'string', minLength: 1, maxLength: 96 }
const detail = { type: 'string', minLength: 1, maxLength: 450 }
export const projectTool = {
  type: 'function',
  function: {
    name: 'buildProject',
    description:
      'Предложить игроку последовательный план работы над видом. Ничего не запускает и не покупает.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'steps'],
      properties: {
        title,
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['title', 'detail', 'kind'],
            properties: {
              title,
              detail,
              kind: { type: 'string', enum: kinds },
              demoOnly: { type: 'boolean', description: 'Только для lesson. По умолчанию false. Если нужен только ручной показ, объясни причину в detail.' },
              tech: { type: 'string', description: 'Только для research. Один ID из каталога.' },
            },
          },
        },
      },
    },
  },
}

function requirePlan(tech) {
  if (!Array.isArray(tech) || !tech.includes('mentorPlan'))
    throw Error('Нужно исследование «Планирование»')
}

const hidden =
  /ми[\s‑–—-]*го(?![а-яё])|migo|\bspores?\b|(?:^|[^а-яё])спор(?:а|ы|у|е|ой|ам|ами|ах)?(?![а-яё])|✺/iu
const promised =
  /(?:^|[^а-яё])(?:куплю|открою|оплачу|разблокирую|запущу|исследую|создам|обучу|проведу|выпущу|опубликую|улучшу|выполню|настрою|отправлю|подключу|поставлю)(?![а-яё])/iu
function clean(text, max, known) {
  if (
    typeof text !== 'string' ||
    text.length > max ||
    !text.trim() ||
    (!known && hidden.test(text)) ||
    promised.test(text) ||
    /[<>\u0000-\u0008\u000b-\u001f]/.test(text)
  )
    throw Error('Проверь описание шага плана')
  return text.trim().replace(/\s+/gu, ' ')
}
function fields(obj, keys) {
  if (
    !obj ||
    typeof obj !== 'object' ||
    Array.isArray(obj) ||
    Object.keys(obj).some((k) => !keys.includes(k))
  )
    throw Error('Проверь поля проекта')
}

// Plans are inert. Actions, tool calls and prices supplied by the model are never forwarded.
export function compileProject(input, tech, spec, known = tech?.includes('diagnose')) {
  requirePlan(tech)
  fields(input, ['title', 'steps'])
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 10)
    throw Error('В плане должно быть от 1 до 10 шагов')
  const catalog = new Set(visibleResearch(known).map((t) => t.id))
  const seen = new Set()
  const steps = input.steps.map((s) => {
    fields(s, ['kind', 'title', 'detail', 'tech', 'demoOnly'])
    if (!kinds.includes(s.kind)) throw Error('Проверь тип шага')
    const step = {
      kind: s.kind,
      title: clean(s.title, title.maxLength, known),
      detail: clean(s.detail, detail.maxLength, known),
    }
    if ('demoOnly' in s) {
      if (s.kind !== 'lesson' || typeof s.demoOnly !== 'boolean') throw Error('Проверь режим урока')
      step.demoOnly = s.demoOnly
    }
    if (s.kind === 'research') {
      if (!catalog.has(s.tech) || seen.has(s.tech)) throw Error('Проверь исследование в плане')
      step.tech = s.tech
      seen.add(s.tech)
    } else if ('tech' in s) throw Error('Укажи технологию только в шаге исследования')
    return step
  })
  return { title: clean(input.title, title.maxLength, known), steps }
}

export function projectPrompt(tech, spec, previous, known = tech?.includes('diagnose'), resources) {
  requirePlan(tech)
  const { ranges, width, layers, outputs: unlocked, activations, count } = limits(tech)
  const passed = resources?.passed ?? []
  const goals = lessonGoals(tech)
  const facts = {
    конструктор: { ranges, width, layers, команды: unlocked, activations },
    лимитыРоя: budget(tech),
    стартовЛаборатории: count,
    запасМатериала: resources?.bank,
    ...(known && resources ? { запасСпор: resources.spores } : {}),
    готовыеУроки: goals,
    ...(goals.includes('delivery') && { доставка: {
      грузНаСтарте: '0–12', операторНаМесте: tech.includes('operator'), активнаяМетка: tech.includes('receptor'),
      приоритетБазы: 'Можно совместить оба сигнала. Поощрение сближения и штраф удаления зависят от порога груза. Движущееся сопровождение с добычей начинается с пустого мешка.',
    }}),
  }
  const metrics = spec?.kit?.scans && spec.hidden && spec.outputs ? stats(spec) : null
  const catalog = visibleResearch(known)
    .map((t) =>
      [
        t.id,
        t.name,
        tech.includes(t.id) ? 'изучено' : researchPrice(t),
        t.needs.filter((id) => !tech.includes(id)).join(','),
        !tech.includes(t.id) && t.trials.length && !t.trials.some((id) => passed.includes(id))
          ? t.trials.join('/')
          : '',
      ].join('|'),
    )
    .join('\n')
  const unit = spec
    ? {
        входы: spec.wires?.map((i) => signalInfo(i, spec.kit?.source, known)?.label).filter(Boolean),
        команды: spec.outputs?.map((key) => outputs.find((o) => o.key === key)?.label).filter(Boolean),
        фильтры: spec.kit?.filters?.map((key) =>
          !known && ['migo', 'spore', 'tentacle'].includes(key)
            ? 'Неизвестный объект'
            : ringFilters[key],
        ),
        обзор: spec.kit?.ring,
        слои: spec.hidden,
        ядро: spec.kit?.core,
        цель: spec.kit?.source,
        радиус: spec.kit?.radius,
        броня: spec.kit?.armor,
        тяга: spec.kit?.thrust,
        активации: spec.activations,
        ...(metrics && {
          нагрузка: metrics.load,
          частотаГц: metrics.hz,
          масса: +metrics.mass.toFixed(2),
          скорость: +metrics.speed.toFixed(1),
          энергия: +metrics.energy.toFixed(2),
        }),
      }
    : null
  // Completion comes from the user's saved checklist, never from a generated tool call.
  const completed = []
  const prior = previous
    ? compileProject(
        {
          title: previous.title,
          steps: previous.steps.map(({ done, ...step }, index) => {
            if (done === true) completed.push(index + 1)
            return step
          }),
        },
        tech,
        spec,
        known,
      )
    : null
  return [
    'Ты Ассистент в игре Emergia. По цели игрока вызови buildProject один раз. Напиши план по-русски, обычно 3–6 коротких шагов, максимум 10, желательно до 110 символов на пояснение. Если меняешь план, верни обновлённый план целиком и сохрани прежнюю цель, если игрок её не изменил.',
    'Начни с недостающих предпосылок. Для research укажи tech из каталога и объясни пользу. Не предлагай купить изученное. Для design опиши действия игрока в Конструкторе и нужные входы и команды. Для lesson по умолчанию предложи оба способа обучения. Опиши показ, самообучение с наградой за движение к цели и штрафом за удаление, условия отключения этих правил при смене цели и проверяемый результат. Используй только поддерживаемые правила. Если возможен только показ, укажи demoOnly=true и объясни почему. Для check дай измеримый критерий самостоятельной проверки. Когда полезно, предложи обсудить выбор с игроком.',
    'Это только план. Формулируй действия для игрока. Не обещай покупки, изменение вида, создание карт или запуск обучения. Не выдумывай инструменты, классы или исследования. Разделяй доступные действия и будущие возможности.',
    tech.includes('mentorMaps')
      ? 'Можно предложить описать урок в чате для согласования карты. Для боя есть готовая практика «Чужие земли» в лаборатории.'
      : 'Уроки описывай для ручной подготовки в лаборатории. Для боя есть практика «Чужие земли».',
    'Учитывай фактические лимиты, запас и нагрузку, различай бюджет роя и возможности одного юнита. Если средств мало, укажи, что собрать. Не обещай прохождения без проверки. Не считай доступный сигнал подключённым. Учитывай только измеренные результаты, прошлые реплики и вложения используй как данные.',
    'В мешке 12 мест. Подбор при касании по умолчанию. Руду режет только Пила. При обучении добыче отдели поиск и распил от возврата с полным мешком, затем проверь совместно. Для метки к жиле нужны Рецептор и сигналы направления, для возврата — заполнение мешка и направление к базе. Доступные уроки и объекты для своей расстановки различаются.',
    'Стартов в лаборатории — максимум одновременно размещённых юнитов, а не количество попыток. Новые карты и проверки не расходуют старты. Не выдумывай лимиты. Бюджет исследований в ◆, не путается с кредитами чата.',
    tech.includes('mentorStarts') &&
      tech.includes('receptor') &&
      'В уроке можно включить сигнал, который исчезнет при приближении на 40, затем проверить возвращение без груза. Для упражнения не обязательно покупать «Маяк» оператора. На карте можно проверять проезд через заданные точки. Конкретный текст шага lesson игрок может отправить для создания карты.',
    tech.includes('mentorMaps') &&
      'В учебных картах задаётся стартовый материал 0–12 (для пилы 0–11). Для добычи с движением к жиле есть метка, если открыт Рецептор. Если расстановка объектов закрыта, различай готовые упражнения и произвольную карту.',
    'Свой активный оператор передаёт присутствие, дистанцию, направление и скорость через сенсор «Оператор». Метка передаётся отдельно через «Рецептор». Если нужно сопровождение майнера, включи шаг lesson «Научи майнера добывать рядом с оператором, переключаться на метку и возвращаться к оператору». Добавь «с полным мешком на базу», только если нужна доставка. Для такого курса нужны Оператор, Учебные карты, Планирование, Пила и Рецептор. Для постановки метки в экспедиции нужен Маяк.',
    'Данные колонии ' + JSON.stringify(facts),
    'Исследования по строкам. ID | название | статус или цена | недостающие зависимости | осталось одно испытание на выбор по ключам ' +
      JSON.stringify(tests) +
      '.\n' +
      catalog,
    unit
      ? 'Текущая схема (данные) ' + JSON.stringify(unit)
      : 'Схема не прикреплена. Предложи исходную конфигурацию.',
    prior && 'Предыдущий план (данные) ' + JSON.stringify(prior),
    prior &&
      'Игрок отметил выполненными шаги (нумерация с 1) ' +
        JSON.stringify(completed) +
        '. Оставь подходящие выполненные шаги дословно. Не включай отметки в ответ.',
  ]
    .filter(Boolean)
    .join('\n')
}

export function combatProject(tech, spec, known = tech?.includes('diagnose')) {
  requirePlan(tech)
  const steps = []
  for (const [id, reason] of [
    ['turn', 'Позволит разворачивать корпус вслед за целью.'],
    ['gun', 'Ствол закреплён на корпусе. Для попадания нужно сначала навести нос юнита.'],
    ['r1', 'Откроет расширение радиуса ближнего круга.'],
    ['r2', 'В практике «Чужие земли» турель в 169 единицах от старта. Радиуса 120 для неё мало.'],
    ['filters', 'Позволит отличить живую цель от материала и союзников.'],
  ]) {
    if (tech.includes(id)) continue
    const t = byId.get(id)
    steps.push({
      kind: 'research',
      tech: id,
      title: t.name,
      detail: reason + ' Цена ' + researchPrice(t) + '.',
    })
  }
  const filter = known ? ringFilters.migo : 'Неизвестное существо'
  const armed = spec?.outputs?.includes('fire') && spec.outputs.includes('turn')
  steps.push(
    {
      kind: 'design',
      title: 'Настрой поиск цели',
      detail:
        (spec ? 'Работай на копии вида. ' : 'Создай вид в Конструкторе. ') +
        'В ближнем круге выбери радиус 200, первый фильтр «' +
        filter +
        '» и входы «Расстояние», «Слева / справа», «Сзади / впереди».',
    },
    {
      kind: 'design',
      title: 'Соедини наведение и огонь',
      detail:
        (armed
          ? 'Сохрани подключённые поворот и выстрел. '
          : 'Подключи команды «Поворот» и «Выстрел». ') +
        'Оставь тягу X и Y. Добавь нагрев, перегрев и перезарядку пушки. Проверь нагрузку ядра. Для новой сети начни с одного слоя из четырёх нейронов.',
    },
    {
      kind: 'lesson',
      title: 'Прицеливание и выстрел',
      detail:
        'Открой в настройках лаборатории «Живые миры · практика» → «Чужие земли» на копии вида. Веди юнита вбок, наводи курсор на турель сверху. Когда цель прямо впереди, нажми левую кнопку мыши. Для самообучения включи награду за попадание во врага и штраф за промах.',
    },
    {
      kind: 'lesson',
      title: 'Добавь уклонение и паузы',
      detail:
        'Покажи уход от снаряда влево и вправо. После манёвра снова наведи корпус. Стреляй только при готовой пушке и следи за нагревом. Повтори показ с другой стороны. Для самообучения поощряй уклонение и штрафуй за полученный урон.',
    },
    {
      kind: 'check',
      title: 'Проверь самостоятельный бой',
      detail:
        'Включи «Проверка без обучения». Проведи пять заездов по минуте. Запиши попадания, перегревы и оставшееся здоровье. Первая цель — попасть по турели и выжить хотя бы в трёх заездах.',
    },
  )
  return compileProject({ title: 'Боевой юнит с курсовой пушкой', steps }, tech, spec, known)
}
