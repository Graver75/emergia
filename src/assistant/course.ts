import { validateAdaptive } from './adaptive'
import { escortRequest, escortProposal, escortRequired, type EscortConfig } from './escort'
import { lessonGoals, miningRequest, pickupPreset, type MapGoal, type Placement } from './lessonMap'

type Stage = {
  escort?: EscortConfig
  title: string
  goal: MapGoal
  distance: number
  loaded: boolean
  cargo?: number
  checks?: string[]
  returnHome?: boolean
  followMarker?: boolean
  layout?: Placement[]
}

export function oneLesson(text: string) {
  return /вс[её]\s+сразу|за\s+раз(?:\s|$)|(?:од(?:ин|на|но|ном|ной|ну|ним)|един(?:ом|ой|ую))\s+(?:учебн[а-яё]+\s+)?(?:урок|карт|полигон|этап|упражнен)|без\s+(?:этап|разби|деления)|не\s+(?:дели|разбив)/i.test(
    text,
  )
}

// Requests for a new build or a revision of an existing plan. Don't turn
// ordinary questions, map commands or an acknowledgement into a new project.
export function wantsProject(text: string, previous = false) {
  const q = text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()
  if (buildAndTeach(q)) return false
  if (escortRequest(q)) return false
  // A concrete lesson takes priority over words like «юнит» in its description.
  if (/(?:создай|сделай|построй|подготовь|составь|собери|нарисуй|хочу|нужна?) (?:[а-яё-]+ ){0,3}(?:карту|карта|урок|полигон|упражнение|тренировку)(?:$|[^а-я])/.test(q) &&
      !/(?:план|проект)(?:$|[^а-я])/.test(q)) return false
  if (
    !q ||
    /^(?:а |ну |и |привет[, ]+|подскажи[, ]+|скажи[, ]+)*(?:что|где|почему|зачем|когда|сколько|како|каки|чем|как |можно ли|расскажи|объясни|покажи|стоит ли|хочу (?:узнать|понять|посмотреть))/.test(
      q,
    )
  )
    return false
  if (
    /не (?:создавай|делай|планируй|составляй)|(?:создай|сделай|составь|подготовь|собери|хочу|нуж(?:на|ен)?) (?:мне )?(?:учебн[а-я]+ )?(?:карт|полигон|урок|тренировк|упражнен)|^(?:урок|тренировка|упражнение|учебная карта)/.test(
      q,
    )
  )
    return false
  if (
    previous &&
    /(?:^|[^а-я])(?:давай|лучше|вместо|замени|убер|исключи|добав|поменяй|измен|передел|доработ|уточни|исправ|обнови|упрост|расширь|сократи|поправ|разбей|учти|включи|предложи друг|больше|меньше|дешевле|без |пусть|не (?:хочу|нуж|надо)|хочу |нуж[еан]|сделай|теперь |нет[, ]|а если )/.test(
      q,
    )
  )
    return true
  if (
    /(?:составь|предложи|спланируй|разработай|нужен|хочу|сделай|создай|давай) (?:мне |подробный )?план(?: |$)/.test(
      q,
    )
  )
    return true
  const object =
    /(?:^|[^а-я])(?:юнит|танк|танчи|вид(?:а|у|ом|ы)?(?:$|[^а-я])|ро[йяю]|машин|разведчик|бойц|воин|штурмов|атакующ|боев|защитник|добытчик|шахтер|рудокоп|курьер|перевозчик|сборщик|охотник|истребител|охранник|майнер|сапер|снайпер|дрон|бот(?:а|у|ом|ы)?(?:$|[^а-я]))/.test(
      q,
    )
  const intent =
    /(?:^|[^а-я])(?:хочу|нуж(?:ен|на|но|ны)|надо|давай|помоги|придумай|спланируй|разработай|спроектируй|собери|сделай|создай|настрой|подбери|прокачай|улучши|развей|преврати|переделай|собрать|создать|сделать|научить|обучить)/.test(
      q,
    )
  return object && intent
}


export function buildAndTeach(text: string) {
  return /создай|собери|подготовь|сделай|научи/i.test(text) &&
    /урок|трениров|обуч/i.test(text) && /вид|юнит|танчик|бойц/i.test(text) &&
    !/не (?:создавай|делай)|план |почему|объясни|[?]/i.test(text)
}

export function markerCombat(text: string) {
  return buildAndTeach(text) && /метк|маркер|маяк/i.test(text) &&
    /стрел|атак|огонь/i.test(text) && /враг|противник|ми-?го/i.test(text) &&
    !/без |не стрел|союз|прикры|оператор|руд|добы|достав|стен|патр[уо]лир|уничтож|убив|движущ|подвижн|[0-9]/i.test(text)
}

export const combatResearch = ['mentorMaps','mentorPlan','diagnose','receptor','turn','gun','filters']

function guardCourse(single: boolean) {
  function stage(title: string, x: number, y: number, combat: boolean, patrol = false) {
    const approach = { title:'Подойти к метке на 70 ед.', metric:'toMarker', op:'<=', value:70, reward:2 }
    return {
      title, goal:'delivery' as const, loaded:false, distance:160,
      layout:[{kind:'marker' as const, x,y}],
      scoring:{markerToward:2, markerLeave:1, pointProgress:0, delivery:0, material:0,
        enemy:combat?3:0, miss:combat?0.15:0.3},
      adaptive:validateAdaptive({replace:true,rules:combat ? [
        {title:patrol?'Появится патруль':'Появится турель',metric:'seconds',value:0,
          action:patrol?'patrol':'nest',x:x-80,y,required:false},
        approach,
        {title:'Попасть во врага в радиусе 120 ед. от метки',metric:'hit',value:1,x,y,zone:120,reward:5},
      ] : [{...approach,action:'marker',x:80,y:160},
        {...approach,title:'Проследовать за новой меткой',after:1}]})
    }
  }
  const last = stage('Бой у метки · патруль',-180,120,true,true)
  return {stages:single?[last]:[stage('Следование за меткой',-160,0,false),
    stage('Огонь по турели у метки',-160,0,true),last],
    warning:'Для зачёта в бою подойди к метке и попади по врагу рядом с ней. Выстрел в пустоту не засчитывается.'}
}

// Only compose standard exercises locally. Specific layouts, counts and unusual
// constraints belong to the planner, which can explicitly report limitations.
export function planCourse(
  text: string,
  ids: string[],
): { stages: Stage[]; warning: string } | undefined {
  if (/наград|штраф|поощр|коэффициент|scoring|метеорит|опасност|перегрев|здоровь|потер[ия]|спор[аыуе]|командн|совместн|вдво[её]м|ускорител|после двух|секунд|показ[аоу]|приоритет|услови|аварийн|щит[ау]?|буксир|радио|переда(?:ть|ёт|ет) груз/i.test(text)) return
  if (markerCombat(text) && combatResearch.every(id => ids.includes(id))) return guardCourse(oneLesson(text))
  if(escortRequest(text)) {
    const proposal=escortProposal(text,oneLesson(text))
    if(proposal && proposal.stages.every(stage=>escortRequired(stage.escort).every(id=>ids.includes(id)))) return proposal
    return
  }
  const goals = lessonGoals(ids)
  if (
    !goals.length ||
    /\d|[?]|почему|объясни|можно ли|как (?:мне )?научить|убери|измен|передел|сдвин|добав|перенес|спавн|проход|контрольн|координат|смести|сдвин|расста|размест|постав|расстоян|лев[ао]|прав[ао]|сверху|снизу|коридор|текстур|песо|мох|(?:^|[^а-яё])л[её]д|несколько|пару |две |три |враг|стрел|атак|ускорител|затор|застре|без (?:пил|добыч|руд)|не (?:создавай|делай|добыва)/i.test(
      text,
    )
  )
    return
  const mining = miningRequest(text)
  const wall = /стен|препятств/i.test(text)
  const marker = /марк[её]р|метк|меточк|маяк/i.test(text) && !/без (?:маркера|метки|маяка)/i.test(text)
  const home =
    /достав|домой|баз[уе]|возвра|верн[ыу]|прив[ое][зс]/i.test(text) &&
    !/без (?:своей )?(?:базы|возврат|доставк)|не (?:возвращ|доставл)/i.test(text)
  const pickup =
    /материал|кусоч|частиц/i.test(text) && /подб|подоб|сбор|соб[ие]|собр|искать|поиск|найти/i.test(text)
  const stages: Stage[] = []
  let warning = ''
  const returnTrip: Stage = {
    title: 'Возврат с полным мешком',
    goal: 'delivery',
    loaded: true,
    distance: 120,
  }
  if (mining && !wall && goals.includes('mining') && (home || marker)) {
    const follow = marker && ids.includes('receptor')
    if (marker && !follow)
      warning = 'Для движения по метке изучи «Рецептор». Пока карта собрана без метки.'
    const first: Stage = { title: 'Поиск и добыча руды', goal: 'mining', loaded: false, distance: 60 }
    stages.push(first)
    if (home) stages.push(returnTrip)
    if (home || follow)
      stages.push({
        ...first,
        title: follow ? (home ? 'Метка, добыча и доставка' : 'Добыча у метки') : 'Добыча и доставка',
        ...(home ? { returnHome: true } : {}),
        ...(follow ? { followMarker: true } : {}),
      })
  } else if (!mining && !marker && pickup && goals.includes('pickup') && (wall || home)) {
    if (wall && !goals.includes('wall')) return
    stages.push({
      title: 'Подбор материала',
      goal: 'pickup',
      loaded: false,
      distance: 90,
      layout: pickupPreset(90),
    })
    if (wall) stages.push({ title: 'Объезд стены', goal: 'wall', loaded: false, distance: 90 })
    if (home) stages.push(returnTrip)
    const barrier: Placement = { kind: 'wall', x: home ? 64 : 0, y: 0, size: 5, vertical: true }
    stages.push({
      title: wall ? (home ? 'Доставка в обход стены' : 'Подбор за стеной') : 'Сбор и доставка',
      goal: home ? 'delivery' : 'pickup',
      loaded: false,
      distance: 160,
      ...(wall ? { layout: [barrier, { kind: 'material' as const, x: home ? 230 : 120, y: 0 }] } : {}),
    })
  } else return
  return { stages: !ids.includes('mentorPlan') || oneLesson(text) ? stages.slice(-1) : stages, warning }
}
