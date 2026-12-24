import { spans } from '../src/engine/design.ts'
import { catalogBase } from '../src/brain/net.ts'
import { route } from '../src/assistant/science.js'

const [first, end] = spans.lidar
export const beams = (wires) => wires.filter((i) => (i >= first && i < end - 2) || (i >= 131 && i < 147))

export function requestsLidar(text) {
  return (
    /лидар|lidar/i.test(text) &&
    /созда[йт]|сдела[йт]|собер|постав|установ|оснаст|подключ|добав|включ|настрой|хочу|нужен|давай|собрать|создать|build|add|install/i.test(
      text,
    ) &&
    !/без\s+(?:лидар|lidar)|убер|отключ|сними|не\s+(?:добав|подключ|став|нуж|надо|хочу)|урок|карт[уаы]|тренир|упражнен|как\s+(?:открыть|изучить|подключить)/i.test(
      text,
    )
  )
}

// A kit contains default ranges and frequencies even for sensors with no inputs.
// Never give the model inactive hardware settings as evidence of installed sensors.
export function describeEquipment(spec) {
  const { kit, wires } = spec
  const active = new Set(wires.map((i) => catalogBase.wires[i]?.group))
  const visible = {
    ...kit,
    source: undefined,
    scans: Object.fromEntries(Object.entries(kit?.scans ?? {}).filter(([key]) => active.has(key))),
  }
  for (const key of ['ring', 'lidar', 'dome']) if (!active.has(key)) delete visible[key]
  if (!active.has('dome')) delete visible.arc
  return { ...spec, kit: visible }
}

export function lidarStatus(tech) {
  if (tech.includes('lidar')) return 'Изучен. Смотри подключённые лучи в каждой схеме отдельно.'
  const path = route('lidar', tech)
  return (
    'Закрыт. Сначала изучи ' +
    path.steps.map((s) => '«' + s.name + '»').join(' → ') +
    ' за ' +
    path.total +
    ' ◆.'
  )
}

export function missingLidarAnswer(tech, proposed = false) {
  const tail = proposed ? ' В предложенной конфигурации нет лучей лидара.' : ''
  if (tech.includes('lidar'))
    return 'У этой схемы нет подключённых лучей. Технология «Лидар» уже доступна. Запроси новую конфигурацию в конструкторе.'
  return (
    '**Лидар ещё не изучен.**' +
    tail +
    ' ' +
    lidarStatus(tech).replace('Закрыт. ', '') +
    '\n\nЗатем запроси конфигурацию ещё раз. До этого можно собрать юнит без лидара.'
  )
}

// Keep past designs intact, but correct old replies which claimed a default range was a sensor.
export function equipmentHistory(task, tech) {
  if (task.state !== 'done' || !requestsLidar(task.text)) return task
  const designs = (task.reports ?? []).filter((r) => r.name === 'proposeDesign')
  if (
    !designs.length ||
    designs.some((r) => beams(r.report.patch.wires ?? task.refs[r.args.ref]?.spec?.wires ?? []).length)
  )
    return task
  return { ...task, answer: missingLidarAnswer(tech, true), researchId: 'lidar' }
}
