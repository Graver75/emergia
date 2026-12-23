import { escortRates, mapPresets, miningRules } from '../engine/rules'
import { checkedScoring, scoringSchema } from './lessonRules'
import {
  kinds,
  pickupPreset,
  availableObjects,
  checkLayout,
  initialCargo,
  lessonGoals,
  miningRequest,
  type MapGoal,
} from './lessonMap'
import { labCapacity } from '../beta/policy'
import { checkSchema, examTurns } from './checks'
import { escortRequest, escortSchema, escortDefaults, escortStage, validateEscortPlan, type EscortConfig } from './escort'
import { oneLesson } from './course'
type Item = Parameters<typeof checkLayout>[0][number]
type Route = { scoring?: Record<string,number>; escort?:Partial<EscortConfig>; returnHome?: boolean; followMarker?: boolean; cargo?: number; checks?: string[] }
type Plan = Route & { goal?: MapGoal; loaded: boolean; distance: number; layout?: Item[] }
export const mapTool = {
  type: 'function',
  function: {
    name: 'buildMap',
    description: 'Собрать и проверить учебную карту одной пачкой команд',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['commands'],
      properties: {
        commands: { type: 'array', items: { type: 'string' }, maxItems: 40 },
        goal: { type: 'string', enum: ['delivery', 'pickup', 'wall', 'mining', 'ore'] },
        distance: { type: 'integer', minimum: 60, maximum: 200 },
        scoring: scoringSchema,
        repeats: { type: 'integer', minimum: 1, maximum: 20 },
        unavailable: {
          type: 'string',
          description: 'Почему урок не собрать, если нет подходящих инструментов',
        },
        edit: { type: 'boolean' },
        loaded: {
          type: 'boolean',
          description: 'Только полный мешок. Для точного количества используй cargo.',
        },
        cargo: { type: 'integer', minimum: 0, maximum: 12 },
        checks: checkSchema,
        escort: escortSchema,
        returnHome: { type: 'boolean' },
        followMarker: { type: 'boolean' },
        more: { type: 'boolean' },
      },
    },
  },
}
export function lessonTool(ids: string[], outputs?: string[], previous?: Plan) {
  const tool = structuredClone(mapTool)
  const props = tool.function.parameters.properties
  props.goal.enum = lessonGoals(ids, outputs)
  if(!['mentorMaps','mentorPlan','operator','drill'].every(id=>ids.includes(id))) Reflect.deleteProperty(props,'escort')
  else {
    if (!ids.includes('receptor')) props.escort.properties.mode.enum=['follow','local']
    // The course prepares an independent copy with the saw and the missing sensors.
    if (!props.goal.enum.includes('mining')) props.goal.enum.push('mining')
  }
  if (!props.goal.enum.includes('mining')) Reflect.deleteProperty(props, 'returnHome')
  if (!props.goal.enum.includes('mining') || !ids.includes('receptor'))
    Reflect.deleteProperty(props, 'followMarker')
  if (!previous?.layout?.length) Reflect.deleteProperty(props, 'edit')
  if (!availableObjects(ids).length) {
    props.commands.maxItems = 0
    Reflect.deleteProperty(props, 'more')
    Reflect.deleteProperty(props, 'edit')
  }
  if (!ids.includes('repeat')) Reflect.deleteProperty(props, 'repeats')
  if (!ids.includes('mentorPlan') || !ids.includes('mentorMaps')) {
    Reflect.deleteProperty(props, 'checks')
    return tool
  }
  const stage = structuredClone(props)
  for (const key of ['edit', 'more', 'unavailable']) Reflect.deleteProperty(stage, key)
  Object.assign(props, {
    stages: {
      type: 'array',
      minItems: 2,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['commands', 'goal'],
        properties: { ...stage, demoOnly:{type:'boolean',description:'Только показ игрока, без начисления наград. По умолчанию false. Если нужно, объясни причину в названии этапа.'}, turns: {type:'array', minItems:3, maxItems:3, items:{type:'integer', minimum:0, maximum:3}, description:'Для зачёта выбери три разных поворота всей карты на 0, 1, 2 или 3 четверти оборота.'}, title: { type: 'string', maxLength: 64 } },
      },
    },
  })
  return tool
}
export function withoutHome(text: string) {
  return /без\s+(?:своей\s+)?базы|(?:убер[иём]+|удали)\s+базу|без\s+возврат[а-яё]*|баз[ау]\s+не\s+нуж/i.test(
    text,
  )
}
export function mapContext(text: string) {
  return (
    withoutHome(text) ||
    /карт|урок|стен|постав|размест|добав|убер|перенес|сдвин|груз|мешок|метк|старт|руд|жил|добы|пил|россып|текстур|материал|объезд|препятств/i.test(
      text,
    )
  )
}
// Only an unambiguous single edit can reuse the previous layout without a model call.
export function simplePickupEdit(text: string, previous?: Plan) {
  if (
    !previous?.layout?.some((p) => p.kind === 'material') ||
    !/^(?:нет[, ]+)?(?:без базы|убери базу|удали базу)(?:[, ]+(?:чисто |только )?(?:урок )?(?:объезда? (?:стены|препятствия) и )?подбора? материала)?[.! ]*$/i.test(
      text.trim(),
    )
  )
    return
  if (/объезд/.test(text.toLowerCase()) && !previous.layout.some((p) => p.kind === 'wall')) return
  return {
    goal: 'pickup' as const,
    loaded: false,
    distance: previous.distance,
    layout: previous.layout.filter((p) => p.kind !== 'home'),
  }
}
export function wantsMap(text: string, previous: boolean) {
  if(escortRequest(text)) return true
  if (
    /объясни|почему|можно ли|как мне|как (создать|сделать)|как (?:мне )?научить|что такое|не (?:создавай|делай)/i.test(
      text,
    )
  )
    return false
  if (
    /^(?:мне |хочу |нужен |давай |сделай |подготовь |составь |создай |собери |пожалуйста[, ]+)*(?:урок|тренировк[ау]|упражнение|учебную карту)(?:[\s:,.!—-]|$)/i.test(
      text.trim(),
    )
  )
    return true
  if (
    /^(?:хочу[, ]+чтобы|пусть|научи|тренируй)\s+(?:мой |моего )?(?:юнит|вид|рой|курьер)/i.test(
      text.trim(),
    )
  )
    return true
  if (
    /^(?:поиск и добыча|добыча руды|подбор материала|обход стены|возврат на базу)[. !]*$/i.test(
      text.trim(),
    )
  )
    return true
  if (previous && /настрой|измени|увелич|добав|убери|сниз|выстав|постав/i.test(text) && /наград|штраф|поощр/i.test(text)) return true
  if (miningRequest(text) && /урок|упражнение|тренир|научи|хочу|пусть|^поиск|^добыча/i.test(text.trim()))
    return true
  if (withoutHome(text) && (previous || /урок|карта|карту|подбор|стен|препятств/i.test(text)))
    return true
  if (
    /урок|тренир|упражнен/i.test(text) &&
    /создай|сделай|составь|подготовь|перегенерируй|переделай/i.test(text) &&
    /подбор|объезд|обход|препятств|стен/i.test(text)
  )
    return true
  return (
    /перегенерируй|переделай|измени|поменяй|смести|сделай|создай|подготовь|поставь|построй|добавь|нарисуй|собери|убери|удали|перемести|перенеси|сдвинь|размести|расставь|составь/i.test(
      text,
    ) &&
    (/карт|полигон|расставь|поставь стен|размести|спавн/i.test(text) ||
      (previous &&
        /стен|старт|груз|мешок|метк|точк|материал|руд|жил|текстур|баз|лёд|песок|мох|объект/i.test(text)))
  )
}
export function compactMap(plan?: Plan) {
  return (
    plan?.layout
      ?.map((p, i) => [i + 1, p.kind, p.x, p.y, p.size ?? 1, p.vertical ? 'v' : 'h'].join(' '))
      .join('\n') ?? ''
  )
}
export function mapPrompt(ids: string[], plan?: Plan, outputs: string[] = []) {
  const available = availableObjects(ids)
  const goals = lessonGoals(ids, outputs)
  return [
    ['mentorMaps','mentorPlan','operator','drill'].every(id=>ids.includes(id)) &&
      'Для сопровождения своего оператора майнером используй commands=[], goal=mining, escort={mode}. Без layout, checks, cargo и других флагов. Режимы follow — держаться на ходу, local — затем распил и сбор рядом с оператором.'+
      (ids.includes('receptor')?' signal — только добыча у метки, switch — сопровождение, добыча у оператора, затем добыча у метки и возврат к оператору после выключения сигнала, delivery — как switch, с полной разгрузкой перед возвратом.':'')+
      ' В escort можно задать min и max дистанции, speed скорости, hold секунд рядом, delay секунд до метки после подбора, axis поворот всей схемы по часовой стрелке от 0 до 3 четвертей. Нельзя менять объекты. Награды и штрафы настраивай через scoring. Не подменяй оператора меткой.',
    'Сам выбери цель и собери урок по описанию через buildMap за один вызов. Не проси выбрать тему. Выходы схемы: ' +
      outputs.join(', ') +
      '. При ошибке повтори исправленную пачку. Если цель или обязательный объект недоступны, верни commands=[] и unavailable с короткой причиной, без подмены задачи.',
    ids.includes('mentorPlan') &&
      ids.includes('mentorMaps') &&
      'Если несколько навыков проще освоить по очереди, за один вызов передай commands=[] и stages из 2–4 самостоятельных упражнений. У каждого title на русском, goal, commands и настройки. Сначала отдельные навыки, затем совместное применение. Для простой задачи или просьбы «всё сразу» создай одну карту без stages.',
    'Для готового упражнения передай commands=[] и goal. distance от 60 до 200. goal=delivery для сбора и доставки. loaded=true для возврата с полным мешком. При своей расстановке укажи все нужные объекты. Стартовый материал укажи числом cargo: 0..12 для delivery, 0..11 для mining, иначе 0. Не ставь loaded при заданном cargo. Для доставки с пустым мешком на своей карте нужен материал. Сохраняй исходные числа задачи.',
    goals.includes('mining') &&
      'goal=mining для поиска и добычи руды пилой (выход drill). По умолчанию пустой мешок. Для доставки после заполнения мешка добавь returnHome=true, иначе базы нет. Стандартный урок с тремя жилами: commands=[], distance=60. Для своей расстановки обязательно добавь ore, если разрешено.',
    goals.includes('mining') &&
      ids.includes('receptor') &&
      'Только для mining можно добавить followMarker=true для движения по метке к жиле.',
    available.includes('wall') &&
      'Для прохода в стене используй gate X Y N GAP [v]. X Y центр прохода, N=1..12 клеток по каждую сторону от него, GAP ширина 96..320. Для вертикальной стены с проходом ниже прямого пути подходит gate 0 128 10 128 v, старт слева, база справа. Перекрой прямой путь и проведи юнита через центр зазора.',
    ids.includes('mentorPlan') &&
      'Для проверки на одной карте доступен checks — массив из 1..8 строк, выполняются по порядку одним юнитом без ручного управления. Не путай с commands расстановки. via X Y R — проехать через свободную точку с радиусом 16..120 на своей карте. collect N — подобрать ещё N материала. deliver N — разгрузить не менее N за рейс, в конце доставки. Не используй checks для wall и ore. Для прохода с грузом укажи via в зазоре, затем deliver.',
    ids.includes('mentorPlan') &&
      ids.includes('receptor') &&
      ids.includes('mentorStarts') &&
      'Для разведки со снятием сигнала используй goal=delivery, cargo=0, команды базы и одного старта, checks=["beacon X Y","home"]. Сигнал гаснет при подходе, возвращение на базу без груза. Можно добавить via по пути.',
    ids.includes('mentorPlan') &&
      goals.includes('mining') &&
      'В mining один распил даёт от 1 до 3 материалов. Для добычи N единиц задай cut 1, затем collect N. Не путай число фрагментов и объём груза. Другой cut N допустим только при явной просьбе распилить N фрагментов. При followMarker поставь marker перед cut. При returnHome последняя проверка deliver 12. При редактировании без изменения целей не передавай checks повторно.',
    goals.includes('ore') &&
      'goal=ore для наблюдения за рудным биомом без задания на добычу, только commands=[].',
    goals.includes('pickup') &&
      'goal=pickup для подбора без базы с пустым мешком. По умолчанию одна частица, для своей карты добавь material.',
    goals.includes('wall') &&
      'goal=wall для объезда без подбора и базы. Для объезда с подбором используй pickup и добавь wall и material, если разрешены.',
    'Правила новых учебных карт по умолчанию (без наследования прошлой карты, неуказанные коэффициенты равны 0): '+JSON.stringify(mapPresets)+'. Для delivery pointMin равен начальному грузу, если он задан. beacon заменяет набор при управлении меткой по пути.',
    goals.includes('mining') && 'По умолчанию распил без сбора '+JSON.stringify(miningRules(false,false,false))+
      '. У метки или с оператором '+JSON.stringify(miningRules(true,true,false))+
      '. С возвратом '+JSON.stringify(miningRules(true,true,true))+
      '. Без метки markerToward и markerAway равны нулю. fullPickup за каждый контакт с отдельным кусочком при 12/12, drillFull в секунду пиления при 12/12 с учётом мощности. Без возврата оба выключены. Не включай их без явного запроса.',
    ids.includes('operator') && 'Только при сопровождении есть дополнительные коэффициенты '+JSON.stringify(escortRates)+'. Действуют на приближение к кольцу и движение с оператором, в обратном направлении штраф. В режиме follow только они.',
    plan?.scoring && 'Уже заданные изменения правил '+JSON.stringify(plan.scoring),
    'Предусмотри показ и самообучение. В scoring каждого урока можно изменить любые доступные правила вида. Штрафы положительными числами, 0 отключает. Пропущенные ключи сохраняют набор урока. Учитывай входы и команды. Для сопровождения scoring допустим вместе с escort. Не придумывай отсутствующие правила.',
    ids.includes('repeat') && 'repeats от 1 до 20 — обновления сети после показа.',
    available.length
      ? 'Для своей карты разрешены только ' +
        available.join(' ') +
        '. Центр 0 0, вправо +X, вниз +Y, целые ±720. По умолчанию старт слева в -distance 0 без базы, справа в distance 0 с базой. До ' +
        labCapacity(ids) +
        ' стартов. Зазоры от старта 80. Команда KIND X Y [N] [v]. N=1..12 длина ряда горизонтально (v вертикально) или радиус текстуры. Шаг стены 32, ресурсов 16. pair KIND X Y [N] [v] зеркально по X. ring KIND X Y R COUNT по окружности. corridor X Y N GAP [v] две стены. До 40 объектов.'
      : 'Своя расстановка закрыта. Используй только готовые упражнения.',
    plan
      ? 'Предыдущая схема, дистанция ' +
        plan.distance +
        ', цель ' +
        (plan.goal ?? 'delivery') +
        ', груз ' +
        (plan.cargo ?? (plan.loaded ? 12 : 0)) +
        ', маршрут ' +
        JSON.stringify({
          returnHome: plan.returnHome,
          followMarker: plan.followMarker,
          checks: plan.checks,
        }) +
        '\n' +
        (plan.layout?.length
          ? 'Для правки edit=true, сохраняй все остальные объекты и условия: move ID X Y, copy ID X Y, del ID. Для новой карты не используй edit.\n' +
            compactMap(plan)
          : 'Готовое упражнение. При изменении создай новое без edit.')
      : 'Это новая карта. Создай её с нуля.',
  ]
    .filter(Boolean)
    .join('\n')
}
export function compileLesson(
  input: Route &
    Omit<Parameters<typeof compileMap>[0], 'goal'> & {
      goal?: MapGoal | 'ore'
      distance?: number
      repeats?: number
    },
  ids: string[],
  previous?: Plan,
  text = '',
) {
  const { goal, distance, repeats } = input
  const scoring = input.scoring === undefined ? undefined : checkedScoring(input.scoring)
  if (
    !Array.isArray(input.commands) ||
    !ids.includes('mentorMaps') ||
    (goal !== undefined && !lessonGoals(ids).includes(goal))
  )
    throw Error('Проверь доступные цели урока')
  if (
    (distance !== undefined && (!Number.isInteger(distance) || distance < 60 || distance > 200)) ||
    (repeats !== undefined &&
      (!ids.includes('repeat') || !Number.isInteger(repeats) || repeats < 1 || repeats > 20)) ||
    [input.loaded, input.edit, input.more, input.returnHome, input.followMarker].some(
      (v) => v !== undefined && typeof v !== 'boolean',
    ) ||
    (input.loaded && goal && goal !== 'delivery')
  )
    throw Error('Проверь параметры урока')
  if(input.escort!==undefined){
    if(!input.escort||typeof input.escort!=='object'||Array.isArray(input.escort)||!input.escort.mode||
      input.commands.length||input.edit||input.loaded||input.more||input.cargo||input.checks||input.returnHome||input.followMarker||
      distance!==undefined||repeats!==undefined||goal!=='mining')
      throw Error('Проверь параметры сопровождения. У него своя расстановка и цели')
    const config={...escortDefaults,...input.escort}
    validateEscortPlan({goal, escort:config,followMarker:!['local','follow'].includes(config.mode),returnHome:config.mode==='delivery'},ids,0)
    const {title,...stage}=escortStage(config)
    return scoring ? { ...stage, scoring } : stage
  }
  if(escortRequest(text)) throw Error('Нужен сценарий с оператором. Укажи escort или сообщи, каких условий не хватает')
  if (!previous?.layout?.length) {
    if (input.commands.some((c) => typeof c === 'string' && /^\s*(move|copy|del)\s/i.test(c)))
      throw Error('Нужна новая карта с координатами объектов. Перемещать пока нечего.')
    if (input.edit) input = { ...input, edit: false }
  }
  const effective = goal ?? (input.edit ? previous?.goal : undefined)
  const home = input.returnHome ?? (input.edit && effective === 'mining' && previous?.returnHome)
  const marker = input.followMarker ?? (input.edit && effective === 'mining' && previous?.followMarker)
  if ((home || marker) && (effective !== 'mining' || !lessonGoals(ids).includes('mining')))
    throw Error('Проверь настройки маршрута добычи')
  if (marker && !ids.includes('receptor')) throw Error('Нужен «Рецептор» для движения по метке')
  if (home && withoutHome(text)) throw Error('Нужен урок без базы')
  if (
    miningRequest(text) &&
    !/достав|возвра|на базу/i.test(text) &&
    (goal ?? (input.edit ? previous?.goal : null)) !== 'mining'
  )
    throw Error('Нужен урок поиска и добычи руды')
  const same = input.edit && previous?.goal === effective
  const cargo =
    input.cargo !== undefined
      ? input.cargo
      : same && input.loaded === undefined
        ? previous?.cargo
        : undefined
  let checks = input.checks === undefined && same ? previous?.checks : input.checks
  // Material picked up while cutting cannot be picked up twice. A quantity of cargo does
  // not imply an equal number of cuts (a fragment drops between one and three items).
  if (
    effective === 'mining' &&
    !input.edit &&
    text &&
    Array.isArray(checks) &&
    checks.some((s) => typeof s === 'string' && /^collect /.test(s)) &&
    !/(?:распил|разруш|среж|пропил|слом|пробур|добуд)[а-яё]*\s+(?:ровно\s+)?(?:\d+|[а-яё]+)\s+(?:фрагмент|куск|кусоч|част|блок|клет)/i.test(
      text,
    )
  )
    checks = checks.map((s) =>
      typeof s === 'string' && /^cut [2-9]$|^cut 1[0-8]$/.test(s) ? 'cut 1' : s,
    )
  if (cargo !== undefined) initialCargo(effective ?? 'delivery', input.loaded ?? false, cargo)
  const options = {
    ...((scoring || (same && previous?.scoring)) && { scoring: { ...(same && previous?.scoring), ...scoring } }),
    ...(cargo !== undefined ? { cargo, loaded: cargo === 12 } : {}),
    ...(checks !== undefined ? { checks } : {}),
    ...(home ? { returnHome: true } : {}),
    ...(marker ? { followMarker: true } : {}),
    ...(distance !== undefined ? { distance } : {}),
    ...(repeats !== undefined ? { repeats } : {}),
  }
  if (input.commands.length === 0 && !input.edit) {
    if (!goal) throw Error('Нужна цель урока')
    if (goal === 'pickup')
      return {
        goal,
        distance: distance ?? 90,
        loaded: false,
        layout: pickupPreset(distance ?? 90),
        ...options,
      }
    if (goal === 'delivery' && withoutHome(text)) throw Error('Нужен урок без базы')
    return { goal, distance: goal === 'mining' ? 60 : 90, loaded: input.loaded ?? false, ...options }
  }
  if (goal === 'ore') throw Error('Нужна генерация рудного поля без расстановки')
  return { ...compileMap({ ...input, goal, returnHome: home }, ids, previous, text), ...options }
}
export function compileStages(
  input: { stages?: unknown; commands?: unknown; more?: boolean; edit?: boolean },
  ids: string[],
  text = '',
) {
  if (!ids.includes('mentorPlan')) throw Error('Нужно исследование планирования')
  if (
    !Array.isArray(input.stages) ||
    input.stages.length < 2 ||
    input.stages.length > 4 ||
    input.edit ||
    input.more ||
    (input.commands !== undefined && (!Array.isArray(input.commands) || input.commands.length)) ||
    oneLesson(text)
  )
    throw Error('Проверь количество этапов и задания')
  return input.stages.map((s: Parameters<typeof compileLesson>[0] & { title?: string; turns?:number[]; demoOnly?:boolean }) => {
    if (
      !s ||
      !s.goal ||
      s.edit ||
      s.more ||
      'stages' in s ||
      (s.demoOnly!==undefined && (typeof s.demoOnly!=='boolean'||(s.demoOnly && s.scoring))) ||
      (s.title !== undefined && (typeof s.title !== 'string' || s.title.length > 64))
    )
      throw Error('Проверь параметры этапа')
    return { ...compileLesson(s, ids), ...(s.demoOnly && {demoOnly:true}), ...(s.turns && {turns:examTurns(s.turns)}), ...(s.title?.trim() ? { title: s.title.trim() } : {}) }
  })
}
export function compileMap(
  input: Route & {
    commands: string[]
    goal?: MapGoal
    loaded?: boolean
    edit?: boolean
    more?: boolean
  },
  ids: string[],
  previous?: Plan,
  text = '',
) {
  if (
    !input ||
    !Array.isArray(input.commands) ||
    (!input.commands.length &&
      !(
        input.edit &&
        (input.goal || input.cargo !== undefined || input.checks !== undefined || withoutHome(text))
      )) ||
    (input.goal !== undefined && !['delivery', 'pickup', 'wall', 'mining'].includes(input.goal)) ||
    input.commands.length > 40 ||
    ['loaded', 'edit', 'more'].some(
      (k) => k in input && typeof input[k as keyof typeof input] !== 'boolean',
    )
  )
    throw Error('Проверь пакет команд')
  if (input.edit && !previous?.layout) throw Error('Нет предыдущей схемы, создай новую')
  const items: (Item | null)[] = input.edit ? structuredClone(previous!.layout!) : []
  const add = (kind: Item['kind'], x: number, y: number, size = 1, vertical = false) => {
    if (items.length >= 40) throw Error('Лимит 40 объектов')
    items.push({ kind, x, y, size, vertical })
  }
  for (const [i, raw] of input.commands.entries()) {
    const fail = (): never => {
      throw Error('Проверь команду ' + (i + 1))
    }
    if (typeof raw !== 'string' || raw.length > 100) fail()
    const parts = raw.trim().toLowerCase().split(/\s+/)
    const vertical = parts.at(-1) === 'v'
    if (vertical || parts.at(-1) === 'h') parts.pop()
    const op = parts.shift()
    const kind = (op === 'pair' || op === 'ring' ? parts.shift() : op) as Item['kind']
    if (!parts.every((x) => /^-?\d{1,4}$/.test(x))) fail()
    const [x, y, a = 1, b = 0] = parts.map(Number)
    if (op === 'move' || op === 'copy' || op === 'del') {
      const item = items[x - 1]
      if (!item || parts.length !== (op === 'del' ? 1 : 3)) return fail()
      if (op === 'del') items[x - 1] = null
      else if (op === 'move') items[x - 1] = { ...item, x: y, y: a }
      else add(item.kind, y, a, item.size, item.vertical)
    } else if (op === 'gate') {
      if (parts.length !== 4 || a < 1 || a > 12 || b < 96 || b > 320) fail()
      // Match the tile centres used by the simulator even when the requested centre is not on-grid.
      const offset = 16 * a + Math.ceil(b / 64) * 32
      for (const sign of [-1, 1])
        add('wall', x + (vertical ? 0 : sign * offset), y + (vertical ? sign * offset : 0), a, vertical)
    } else if (op === 'corridor') {
      if (parts.length !== 4 || b < 96 || b > 1200) fail()
      for (const d of [-1, 1])
        add(
          'wall',
          x + (vertical ? d : 0) * Math.round(b / 2),
          y + (vertical ? 0 : d) * Math.round(b / 2),
          a,
          vertical,
        )
    } else if (op === 'ring') {
      if (!kinds.includes(kind) || parts.length !== 4 || a < 32 || b < 2 || b > 40) fail()
      for (let j = 0; j < b; j++)
        add(
          kind,
          x + Math.round(a * Math.cos((2 * Math.PI * j) / b)),
          y + Math.round(a * Math.sin((2 * Math.PI * j) / b)),
        )
    } else {
      if (!kinds.includes(kind) || parts.length < 2 || parts.length > 3) fail()
      add(kind, x, y, a, vertical)
      if (op === 'pair' && x !== 0) add(kind, -x, y, a, vertical)
    }
  }
  let goal = input.goal ?? (input.edit ? previous?.goal : undefined) ?? 'delivery'
  if (
    goal !== 'mining' &&
    (withoutHome(text) || (goal === 'wall' && items.some((p) => p?.kind === 'material')))
  ) {
    goal = items.some((p) => p?.kind === 'material') || /материал|подбор/i.test(text) ? 'pickup' : 'wall'
  }
  const layout = checkLayout(
    items.filter(
      (p): p is Item =>
        p !== null &&
        (goal === 'delivery' || (goal === 'mining' && input.returnHome === true) || p.kind !== 'home'),
    ),
    ids,
  )
  return {
    goal,
    loaded: goal === 'delivery' && (input.loaded ?? (input.edit ? previous?.loaded : false) ?? false),
    distance: input.edit ? (previous?.distance ?? 120) : 120,
    layout,
  }
}
