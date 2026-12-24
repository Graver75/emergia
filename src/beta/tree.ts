import { expansions } from './swarm'
import { drivePowerFactor } from '../engine/design'
export const branches = [
  'Восприятие',
  'Интеллект',
  'Корпус',
  'Лаборатория',
  'Колония',
  'Оператор',
  'Обучение',
  'Ассистент',
  'Броня',
]
export const hues = [
  '#65caff',
  '#b99bff',
  '#ffbf69',
  '#4ce1ce',
  '#94dd76',
  '#ff90ac',
  '#ffe6a1',
  '#81e8ff',
  '#fca486',
]
export const tests = {
  cargo: 'Доставить 2 единицы за три минуты',
  trips: 'Выполнить 3 разгрузки за три минуты',
  sparse: 'Доставить груз при 6 источниках материала',
  lean: 'Доставить груз при нагрузке ядра до 3600 ед/с',
  light: 'Доставить груз при массе до 21',
  beacon: 'Достичь маркера с 3 из 4 направлений',
}
export type Trial = keyof typeof tests
export type Tech = {
  id: string
  name: string
  info: string
  branch: number
  tier: number
  slot: number
  cost: number
  currency?: 'material' | 'spores'
  needs: string[]
  trials: Trial[]
}
export const research: Tech[] = []
const basic: Trial[] = ['cargo', 'trips', 'beacon'],
  precision: Trial[] = ['sparse', 'lean', 'light', 'beacon']
function sector(branch: number, currency?: Tech['currency']) {
  return (
    id: string,
    name: string,
    info: string,
    cost: number,
    tier: number,
    slot: number,
    parents = '',
    trials: Trial[] = [],
  ) => {
    research.push({
      branch,
      ...(currency ? { currency } : {}),
      id,
      name,
      info,
      cost,
      tier,
      slot,
      needs: parents ? parents.split(' ') : [],
      trials,
    })
  }
}
const v = sector(0),
  n = sector(1),
  b = sector(2),
  l = sector(3),
  c = sector(4)
v('r1', 'Круг I', 'Радиус ближнего круга 64 → 120', 60, 1, -1)
v('r2', 'Круг II', 'Обзор до 240 единиц', 450, 2, -2, 'r1')
v('r3', 'Круг III', 'Обзор до 320 единиц', 6400, 3, -2, 'r2', precision)
v('slot2', 'Многоканальность', 'Второй объект ближнего круга', 300, 2, -1)
v('slot3', 'Параллельное зрение', 'Третий объект ближнего круга', 2200, 3, -1, 'slot2', basic)
v('orient', 'Ориентация', 'Направление корпуса, скорость и здоровье', 220, 1, 0)
v('point', 'Навигация', 'Активность, расстояние и выбор источника точки', 320, 2, 0, 'orient')
v('receptor', 'Рецептор', 'Координаты и скорость маркера', 260, 1, 1)
v('lidar', 'Лидар', '8 направлений · стены, руда или общая преграда. Касание стены и застревание', 1650, 2, 1, 'orient')
v('scan', 'Сканирование', 'Частота каждого сенсора и дальность лидара', 5000, 3, 1, 'lidar', basic)
n('w1', 'Плотность I', 'До 8 нейронов на слой', 60, 1, -1)
n('w2', 'Плотность II', 'До 16 нейронов на слой', 460, 2, -2, 'w1')
n('w3', 'Плотность III', 'До 32 нейронов на слой', 7900, 3, -2, 'w2', precision)
n('d1', 'Глубина I', 'Второй скрытый слой', 220, 1, 0)
n('d2', 'Глубина II', 'Третий скрытый слой', 1500, 2, 0, 'd1')
n('d3', 'Глубина III', 'Четвёртый скрытый слой', 8200, 3, 0, 'd2', precision)
n('act1', 'Активации I', 'ReLU и Leaky ReLU', 350, 1, 1)
n('act2', 'Активации II', 'Sigmoid, SiLU и Linear', 2200, 2, 1, 'act1')
n(
  'gru',
  'Память GRU',
  'Рекуррентный первый слой сохраняет контекст решений',
  20000,
  3,
  -1,
  'd1 scan',
  precision,
)
n('hz', 'Частота решений', 'От 2 до 20 Гц в пределах мощности ядра', 4000, 3, 1, 'core1', basic)
b('turn', 'Маневрирование', 'Подключает команду поворота', 60, 1, -1)
b('mass1', 'Облегчение', 'Минимальная масса корпуса 8', 150, 1, 0)
b('mass2', 'Композит', 'Минимальная масса корпуса 6', 2200, 2, 0, 'mass1')
b('heavy', 'Усиление', 'Максимальная масса 24', 950, 2, 1, 'mass1')
export const sizeRadii = { size1: 14, size2: 12, size3: 10, size4: 8, size5: 6, size6: 4 }
function sizeNode(
  id: keyof typeof sizeRadii,
  name: string,
  cost: number,
  tier: number,
  parent: string,
  trials: Trial[] = [],
  currency?: Tech['currency'],
) {
  const radius = sizeRadii[id]
  const saving = Math.round((1 - drivePowerFactor(radius)) * 100)
  const info = saving
    ? `Радиус от ${radius}. На минимуме двигатель расходует на ${saving}% меньше энергии, чем при радиусе 12. Расход сенсоров и сети прежний.`
    : `Радиус от ${radius} единиц`
  sector(2, currency)(id, name, info, cost, tier, -2, parent, trials)
}
sizeNode('size1', 'Размер I', 300, 2, 'turn')
sizeNode('size2', 'Размер II', 5400, 3, 'size1', basic)
b('thrust1', 'Тяга I', 'Усиливает тягу до 375', 400, 2, -1, 'turn')
b(
  'boost',
  'Ускоритель',
  'Подключи команду «Ускоритель» в Конструкторе. Рывок по направлению тяги до тройной скорости на 0,6 с, затем 5 с перезарядки. Доступен вход «Ускоритель готов». При показе нажми V на ходу.',
  1600,
  3,
  -2,
  'thrust1',
)
b('thrust2', 'Тяга II', 'Усиливает тягу до 450', 5500, 3, -1, 'thrust1', precision)
b('core1', 'Ядро I', 'Вычисления до 2500 ед/с', 210, 1, 1)
b('core2', 'Ядро II', 'Регулировка до 9000 ед/с с шагом 100', 5100, 3, 1, 'core1', basic)
l('gain', 'Чувствительность', 'Множитель каждого входа от 0,25 до 4', 60, 1, -1)
l('threshold', 'Порог слоя', 'Сдвиг активации обычного слоя от −1 до +1', 1200, 2, -2, 'gain')
l('mirror', 'Симметрия', 'Включение и отключение отражений при повторе', 180, 1, 0)
l('rotate', 'Повороты', 'Ручная настройка поворотов примеров', 420, 2, -1, 'mirror')
l('repeat', 'Повторение', 'Выбор числа повторов урока', 1600, 2, 0, 'mirror')
l('interval', 'Передача опыта', 'Регулировка интервала передачи опыта', 1100, 3, 0, 'repeat')
l('density', 'Ресурсы', 'Настройка плотности материала и руды', 225, 1, 1)
l('geometry', 'Геометрия', 'Размеры учебных карт от 1024 до 4096', 330, 2, 1, 'density')
l('walls', 'Препятствия', 'Редактор стен и карты с препятствиями', 500, 2, 2, 'density')
l('procedural', 'Биомы', 'Выбор биомов и зерна генератора', 6500, 3, 2, 'geometry walls', basic)
l(
  'parallel',
  'Параллельные опыты',
  'Одновременная симуляция нескольких миров',
  6100,
  3,
  1,
  'geometry',
  precision,
)
l(
  'memory',
  'Анализ памяти',
  'Динамика вентилей и состояния GRU в мониторе',
  20000,
  3,
  -2,
  'gru',
  precision,
)
c('pop1', 'Расширение I', '4 юнита и увеличенный бюджет', 180, 1, 0)
c('pop2', 'Расширение II', '5 юнитов и увеличенный бюджет', 1800, 2, 0, 'pop1', basic)
c('pop3', 'Расширение III', '8 юнитов и увеличенный бюджет', 5800, 3, 0, 'pop2', precision)
c(
  'marker',
  'Маяк',
  'Ставь метку в зоне обзора Оператора.',
  270,
  1,
  1,
  'receptor operator',
)
c('mass', 'Грузоподъёмность', '+15% к общей массе экспедиции', 4200, 2, 1, 'pop1', basic)
c('energy', 'Энергоснабжение', '+15% к общему бюджету энергии', 4500, 2, -1, 'pop1', basic)
c('compute', 'Вычисления', '+15% к общему бюджету вычислений', 5000, 3, 1, 'energy', precision)
c(
  'mixed',
  'Смешанный рой',
  'Одновременный выпуск разных версий и раздельный отзыв',
  22000,
  3,
  -1,
  'pop2 parallel',
  ['beacon', 'lean', 'sparse'],
)
const op = sector(5)
op(
  'operator',
  'Оператор',
  'Выпуск с базы и прямое управление. Обзор 560, скорость 150. Сенсор «Оператор» передаёт юнитам направление, расстояние и скорость. Для метки нужен Маяк.',
  150,
  1,
  0,
)
op('optics1', 'Оптика I', 'Радиус обзора Оператора 560 → 800', 450, 2, -1, 'operator')
op('optics2', 'Оптика II', 'Радиус обзора Оператора 800 → 1152', 2400, 3, -1, 'optics1 r2')
op('drive1', 'Привод I', 'Скорость Оператора 150 → 190 ед/с', 500, 2, 1, 'operator')
op('drive2', 'Привод II', 'Скорость Оператора 190 → 240 ед/с', 2600, 3, 1, 'drive1 thrust1')
sector(5, 'spores')(
  'relay',
  'Ретрансляция',
  'С «Маяком» можно ставить метку удалённо в зоне обзора базы, своих юнитов или Оператора.',
  48,
  3,
  0,
  'optics1 drive1 slot2 pop1',
)
const learn = sector(6)
learn('learning', 'Обучение', 'Уроки из эпизодов и сравнение до и после', 200, 1, 0, '')
learn('correct', 'Точечная коррекция', 'Бережное исправление поведения', 300, 1, 1, 'learning')
learn('extend', 'Дообучение', 'Обучение дополнительным навыкам', 850, 2, 2, 'correct')
learn('retrain', 'Переобучение', 'Интенсивная смена поведения', 2200, 2, 3, 'extend repeat')
learn(
  'plastic',
  'Пластичность сети',
  'Регулировка скорости изменения весов',
  4500,
  3,
  4,
  'retrain',
  precision,
)
learn('retain', 'Закрепление опыта', 'Добавляет решения исходной сети в показ', 400, 1, 5, 'learning')
learn('stability', 'Устойчивость навыков', 'Выбор доли прежних примеров', 1200, 2, 6, 'retain')
learn('freeze', 'Избирательное обучение', 'Заморозка скрытых слоёв', 3500, 2, 7, 'stability d1')
learn(
  'consolidate',
  'Консолидация памяти',
  'Совместное повторение выбранных уроков',
  8500,
  3,
  8,
  'freeze repeat',
  precision,
)
const mentor = sector(7, 'spores')
mentor(
  'diagnose',
  'Ассистент',
  'Открывает чат с ИИ в лаборатории для привязанного аккаунта. Сравнивай решения с сигналом и без него. Ручные проверки бесплатны, ответы моделей расходуют ИИ-кредиты.',
  1,
  1,
  9,
  'learning orient',
)
mentor(
  'intervention',
  'Влияние нейронов',
  'Отключай нейрон или связь на копии решения из эпизода',
  1,
  2,
  14,
  'diagnose',
)
mentor('skills', 'Контроль навыков', 'Подробные результаты проверок поведения', 1, 2, 10, 'diagnose')
mentor(
  'transfer',
  'Перенос опыта',
  'Дополнительные карты с разной плотностью ресурсов',
  1,
  2,
  11,
  'skills geometry',
)
mentor(
  'exams',
  'Личные экзамены',
  'До восьми обязательных проверок из эпизодов на вид',
  1,
  2,
  12,
  'transfer',
)
mentor(
  'tuneLesson',
  'Подбор интенсивности',
  'Сравнение 25, 50, 75 и 100% обновления весов',
  1,
  3,
  13,
  'exams stability plastic',
  precision,
)
mentor(
  'mentorKit',
  'Аудит схемы',
  'Проверка входов и команд для сбора, возврата и движения к метке в конструкторе',
  1,
  1,
  15,
  'diagnose',
)
mentor(
  'mentorFleet',
  'Расчёт роя',
  'Сколько корпусов поместится в экспедицию и какой ресурс ограничивает численность',
  1,
  2,
  16,
  'mentorKit pop1',
)
mentor(
  'mentorMaps',
  'Учебные карты',
  'Подготовка урока на копии сети. Проверь схему перед открытием карты на паузе.',
  1,
  1,
  17,
  'diagnose',
)
mentor(
  'mentorStarts',
  'Точки старта',
  'Выбери положение базы и расставь до восьми юнитов одной версии.',
  1,
  2,
  18,
  'mentorMaps',
)
mentor(
  'mentorResources',
  'Россыпи и руда',
  'Расставляй материал и руду по одному или рядами на схеме урока.',
  1,
  2,
  19,
  'mentorMaps density',
)
mentor(
  'mentorWalls',
  'Стены полигона',
  'Прокладывай стены и проходы на схеме урока.',
  1,
  2,
  20,
  'mentorMaps walls',
)
mentor(
  'mentorSurface',
  'Текстуры карты',
  'Обозначай участки льда, песка и мха. Цвет поверхности не меняет физику.',
  1,
  3,
  21,
  'mentorWalls procedural',
)
// Append to preserve the established order of research and icon indexes.
for (const [i, t] of expansions.entries()) {
  c(
    t.id,
    'Расширение ' + t.level,
    'До ' +
      t.count +
      ' юнитов. Базовые лимиты — масса ' +
      t.mass +
      ', энергия ' +
      t.energy +
      ', вычисления ' +
      t.compute +
      '. Реальная численность зависит от конструкции. Бонусы колонии действуют дополнительно.',
    t.cost,
    4 + i,
    0,
    i ? expansions[i - 1].id : 'pop3',
  )
}
// Keep older icon indexes, save files and legacy grants independent of the rollout.
const env = (globalThis as { process?: { env?: Record<string, string> } }).process?.env
if (
  import.meta.env?.VITE_NEURO_ANALYSIS !== 'off' &&
  env?.VITE_NEURO_ANALYSIS !== 'off' &&
  env?.NEURO_ANALYSIS !== 'off'
) {
  mentor(
    'neuroMap',
    'Карта влияния',
    'Экспресс-анализ в Мониторе покажет, как каждый нейрон меняет команды юнита. В разделе «Функции» можно посмотреть примеры решений.',
    1,
    3,
    22,
    'intervention',
  )
  mentor(
    'neuroTrial',
    'Поведенческий анализ',
    'Стандартный режим в Мониторе сравнит заезды с нейроном и без него. Проверь, как изменятся подбор, возврат на базу и другие навыки.',
    1,
    4,
    23,
    'neuroMap skills',
  )
  mentor(
    'neuroDeep',
    'Взаимодействие нейронов',
    'Глубокий анализ в Мониторе проверяет связи и пары нейронов. Выбери объём проверок и сравни совместное отключение с одиночными.',
    1,
    5,
    24,
    'neuroTrial',
  )
}
// Equipment is optional. No material-funded capability depends on alien research.
v(
  'filters',
  'Фильтры круга',
  'Выбор типа цели для каждого объекта ближнего круга. Заряд и здоровье первой цели.',
  360,
  3,
  0,
  'r1',
)
v(
  'risk',
  'Метеорадар',
  'Время до удара, дальность и направление к месту падения метеорита.',
  280,
  3,
  2,
  'orient',
)
b(
  'drill',
  'Пила',
  'Зубчатый диск вокруг корпуса режет руду при касании любой стороной. При перегреве останавливается. Выстрелы руду не разрушают.',
  200,
  1,
  0,
)
b(
  'drillPower',
  'Мощность пилы',
  'Отдельная команда меняет скорость вращения и добычи. На половине мощности пила вращается вдвое медленнее.',
  800,
  2,
  0,
  'drill',
)
b(
  'pickup',
  'Управляемый подбор',
  'Касания, состав мешка и команда «Подбор». Без команды сбор при касании остаётся автоматическим.',
  200,
  1,
  0,
)
b(
  'heal',
  'Лечение',
  'Расход материала из мешка по команде сети. Без команды лечение автоматическое.',
  480,
  2,
  0,
  'pickup',
)
b(
  'gun',
  'Курсовая пушка',
  'Команда «Огонь», нагрев, блокировка и перезарядка. Ствол направлен вдоль корпуса.',
  420,
  2,
  0,
  'turn',
)
const armor = sector(8)
armor(
  'armor',
  'Броня',
  'Открывает две линии защиты от таранов и выстрелов. Выбери один комплект в Конструкторе.',
  220,
  1,
  0,
)
armor(
  'roundArmor',
  'Круговая броня',
  'Поглощает 25% урона со всех сторон. Масса +6.',
  360,
  2,
  -1,
  'armor',
)
armor(
  'frontArmor',
  'Лобовая броня',
  'Поглощает 50% урона в секторе 120° перед носом. Масса +6.',
  360,
  2,
  1,
  'armor',
)
armor(
  'heavyArmor',
  'Тяжёлая броня',
  'Поглощает 50% урона со всех сторон. Масса +14.',
  1200,
  3,
  -1,
  'roundArmor',
)

const senses = sector(0, 'spores')
senses('r4', 'Круг IV', 'Радиус ближнего круга до 400 вместо 320.', 12, 4, -2, 'r3')
senses('far', 'Дальний лидар', 'Дальность лучей до 512 вместо 384.', 18, 4, 1, 'scan')
senses(
  'swift',
  'Быстрый обзор',
  'Частота сенсоров до 30 Гц вместо 20. Частота решений настраивается отдельно.',
  15,
  4,
  2,
  'scan',
)
sector(1, 'spores')(
  'hz2',
  'Частота решений II',
  'До 30 Гц вместо 20 в пределах мощности ядра. При сканировании в 10 Гц свежий замер будет раз в три решения.',
  18,
  4,
  1,
  'hz',
)
sector(2, 'spores')('bio', 'Биокомпозит', 'Минимальная масса корпуса 5 вместо 6.', 15, 3, 0, 'mass2')
sizeNode('size3', 'Размер III', 8500, 4, 'size2')
sizeNode('size4', 'Размер IV', 12000, 5, 'size3')
sizeNode('size5', 'Размер V', 12, 6, 'size4', [], 'spores')
sizeNode('size6', 'Размер VI', 24, 7, 'size5', [], 'spores')
c(
  'split',
  'Разделение роя',
  'Отправляй отряды на разные карты открытых миров. Места, масса, энергия и вычисления общие. Разные версии требуют «Смешанного роя».',
  3200,
  3,
  -2,
  'pop2',
)
mentor(
  'mentorPlan',
  'Планирование',
  'Опиши цель для вида. Ассистент составит план исследований, подготовки юнита и уроков. Вместе вы сможете оценить результаты.',
  1,
  2,
  25,
  'diagnose',
)

const materialResearch = research.filter((t) => t.currency !== 'spores')
export function visibleResearch(migoDiscovered = false) {
  return migoDiscovered === true ? research : materialResearch
}
export function researchInfo(t: Tech, migoDiscovered = false) {
  if (migoDiscovered === true) {
    if (t.id === 'drill') return t.info + ' В центре крупной жилы иногда скрыта спора.'
    if (t.id === 'heal') return t.info + ' Споры сохраняются.'
  }
  return t.info
}
export function researchBalance(t: Tech, p: { bank: number; spores?: number }) {
  return t.currency === 'spores' ? (p.spores ?? 0) : p.bank
}
export function researchPrice(t: Tech, amount = t.cost) {
  return amount.toLocaleString('ru-RU') + (t.currency === 'spores' ? ' ✺' : ' ◆')
}
export const byId = new Map(research.map((t) => [t.id, t]))
export function ancestors(id: string, path = new Set<string>()): Set<string> {
  const node = byId.get(id)
  if (!node || path.has(id)) throw Error('Ошибка зависимости ' + id)
  const next = new Set([...path, id])
  return new Set<string>([id, ...node.needs.flatMap((k) => [...ancestors(k, next)])])
}
if (byId.size !== research.length) throw Error('Неверный каталог')
for (const t of research) ancestors(t.id)
export type Access = number | string[]
export function legacy(level: number) {
  const rows = [
    '',
    'receptor marker orient pop1 core1 w1 d1',
    'r2 point lidar turn size2 w2 pop2 core2',
    'pop3 d2',
    'gru',
    'mass2 heavy thrust2',
    'scan r3',
    'hz act2 w3 d3',
  ]
  return [
    ...new Set(
      rows
        .slice(0, level + 1)
        .join(' ')
        .split(' ')
        .filter(Boolean)
        .flatMap((k) => [...ancestors(k)]),
    ),
  ]
}
export function ready(t: Tech, ids: string[], passed: string[]) {
  return (
    t.needs.every((id) => ids.includes(id)) &&
    (!t.trials.length || t.trials.some((id) => passed.includes(id)))
  )
}

// A pinned goal stays visible even when another node is cheaper.
export function researchGoal(ids: string[], passed: string[], pin?: string, migoDiscovered = false) {
  const catalog = visibleResearch(migoDiscovered)
  const preferred = pin && catalog.find((t) => t.id === pin)
  if (preferred && !ids.includes(preferred.id)) return preferred
  const options = catalog.filter((t) => !ids.includes(t.id) && t.needs.every((id) => ids.includes(id)))
  return options.sort(
    (a, b) =>
      Number(ready(b, ids, passed)) - Number(ready(a, ids, passed)) ||
      Number(a.currency === 'spores') - Number(b.currency === 'spores') ||
      a.cost - b.cost,
  )[0]
}
