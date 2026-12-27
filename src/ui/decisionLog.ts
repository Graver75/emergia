import { project, type Reading } from './perception'
import type { Camera } from './cockpit'

type Signals = {
  inputs: Reading[]
  arc: number
  actions: { key?: string; label: string; value: number }[]
}
const directions = [
  'вправо',
  'вправо и вниз',
  'вниз',
  'влево и вниз',
  'влево',
  'влево и вверх',
  'вверх',
  'вправо и вверх',
]
export function decision(data: Signals, heading?: number) {
  const value = (key: string) => data.actions.find((a) => a.key === key)?.value ?? 0
  const x = value('fx'),
    y = value('fy'),
    turn = value('turn')
  const commands: string[] = []
  const hasDrive = data.actions.some((a) => a.key === 'fx' || a.key === 'fy')
  const strength = Math.hypot(x, y)
  const target = project('point', data.inputs)[0]?.dirs
  const seen = ['ring', 'dome'].flatMap((key) => project(key, data.inputs, data.arc))[0]
  // Radar bearings use nose-up coordinates. Thrust is in world coordinates.
  const bearing = seen?.dirs.length === 1 ? seen.dirs[0] + Math.PI / 2 : null
  if (hasDrive) {
    if (strength < 0.05) commands.push(strength === 0 ? 'Не даю тягу' : 'Почти не даю тяги')
    else {
      const angle = Math.atan2(y, x)
      const aligned = target?.length === 1 && Math.cos(angle - target[0]) > 0.94
      const base = data.inputs.some((i) => i.group === 'point' && /баз/i.test(i.name))
      const toward = heading != null && bearing != null && Math.cos(angle - heading - bearing) > 0.94
      const dir = directions[(Math.round((angle * 4) / Math.PI) + 8) % 8]
      commands.push(
        aligned
          ? 'Направляю тягу ' + (base ? 'к базе' : 'к ориентиру') + ' — ' + dir + ' по карте'
          : toward
            ? 'Направляю тягу к ' +
              (seen.name.toLowerCase() === 'материал' ? 'материалу' : 'объекту') +
              ' — ' +
              dir +
              ' по карте'
            : 'Даю тягу ' + dir + ' по карте',
      )
    }
  }
  if (Math.abs(turn) > 0.1) commands.push(turn > 0 ? 'Поворачиваю вправо' : 'Поворачиваю влево')
  const verbs: Record<string, string> = {
    fire: 'Подаю команду на выстрел',
    drill: 'Включаю пилу',
    heal: 'Запрашиваю лечение',
    pickup: 'Включаю подбор',
    boost: 'Запрашиваю ускорение',
    divide: 'Подаю команду на деление',
    bolt: 'Запрашиваю молнию',
  }
  for (const a of data.actions) if (a.key && verbs[a.key] && a.value > 0.5) commands.push(verbs[a.key])
  let observation = ''
  if (seen) {
    const direction =
      bearing == null
        ? 'Рядом'
        : Math.cos(bearing) > 0.85
          ? 'Впереди'
          : Math.cos(bearing) < -0.85
            ? 'Позади'
            : Math.sin(bearing) > 0
              ? 'Справа'
              : 'Слева'
    observation = direction + ' — ' + seen.name.toLowerCase() + '.'
  } else if (data.inputs.some((i) => i.group === 'ring' || i.group === 'dome'))
    observation = 'Датчики обзора не отмечают целей.'
  const touch = data.inputs.filter((i) => i.group === 'touch' && i.value > 0)
  if (touch.length)
    observation = 'Чувствую касание — ' + touch.map((i) => i.name.toLowerCase()).join(', ') + '.'
  return {
    observation,
    command: commands.join('. ') + (commands.length ? '.' : 'Сейчас нет активных команд.'),
    x,
    y,
  }
}

export function decisionLog(list: HTMLElement) {
  let previous = '',
    sensor = '',
    last = -Infinity,
    hp: number | undefined,
    load: number | undefined
  function line(label: string, msg: string) {
    const follow = list.scrollHeight - list.clientHeight - list.scrollTop < 35
    const item = document.createElement('div')
    const who = document.createElement('b'),
      body = document.createElement('span')
    who.textContent = label
    body.textContent = msg
    item.append(who, body)
    list.append(item)
    if (list.childElementCount > 60) list.firstElementChild?.remove()
    if (follow) list.scrollTop = list.scrollHeight
  }
  return {
    reset() {
      list.replaceChildren()
      previous = sensor = ''
      hp = load = undefined
      last = -Infinity
    },
    update(data: Signals, cam: Camera | undefined, pilot: boolean) {
      const now = performance.now()
      const d = decision(data, cam?.angle)
      if (cam) {
        if (hp !== undefined && Math.ceil(cam.hp) < hp && now - last > 500)
          line('Корпус', 'Получаю урон. Здоровье — ' + Math.ceil(cam.hp) + ' из 100.')
        if (load !== undefined && Math.abs(cam.load - load) > 0.09)
          line(
            'Груз',
            (cam.load > load ? 'Груз увеличился' : 'Груз уменьшился') +
              '. Везу ' +
              Number(cam.load.toFixed(1)) +
              ' из 12.',
          )
        hp = Math.ceil(cam.hp)
        load = cam.load
      }
      const label = pilot ? 'Пилот' : 'Юнит'
      if (now - last > 1100 || !previous.startsWith(label)) {
        if (d.observation && sensor !== d.observation) line('Сенсоры', d.observation)
        if (previous !== label + d.command) line(label, d.command)
        if (previous !== label + d.command || sensor !== d.observation) last = now
        previous = label + d.command
        sensor = d.observation
      }
      return d
    },
  }
}
