import { validateSpecies } from '../beta/policy'
import { stats } from '../engine/design'
import { recipe } from '../engine/maps'
import { command, type Session, type Command } from '../protocol/session'

import { lessons, type Proposal, type Goal, type Preview } from './protocol'

function parseProposal(p: Proposal): Goal {
  if (
    !p ||
    p.version !== 1 ||
    p.tool !== 'lesson' ||
    typeof p.goal !== 'string' ||
    !Object.hasOwn(lessons, p.goal) ||
    Object.keys(p).length !== 3
  )
    throw Error('Неизвестный формат урока')
  return p.goal
}

// Inspect connected channels, not the complete world or the ideal sensor configuration.
export function inspect(s: Session, index: number, goal: Goal, level?: import('../beta/tree').Access) {
  const w = s.runs[s.active],
    group = w.groups[index]
  if (!Number.isInteger(index) || !group || group.b.s.removed) throw Error('Выбери доступный вид')
  if (w.teacher !== null || w.piloting) throw Error('Сначала заверши управление')
  const spec = group.b.s
  if (level !== undefined) validateSpecies(spec, level)
  if (
    Array.isArray(level) &&
    ((goal === 'wall' && !level.includes('walls')) || (goal === 'ore' && !level.includes('procedural')))
  )
    throw Error(goal === 'wall' ? 'Нужно исследование «Препятствия»' : 'Нужно исследование «Биомы»')
  const has = (i: number) => spec.wires.includes(i)
  const warnings: string[] = []
  if (goal !== 'ore' && !['fx', 'fy'].every((k) => spec.outputs.includes(k)))
    warnings.push('Для свободного движения нужны обе оси тяги.')
  if (goal === 'wall') {
    if (!has(89) || !has(90)) warnings.push('Нет полного направления X и Y к маркеру.')
    if (!spec.wires.some((i) => i >= 97 && i < 105))
      warnings.push('Нет лучей лидара для обнаружения стены заранее.')
  } else {
    const kind = goal === 'ore' ? 0 : 3
    const bearing =
      [0, 7, 14].some((i) => has(i + kind) && has(i + 6)) ||
      [60, 69, 78].some((i) => has(i + kind) && has(i + 7) && has(i + 8))
    if (!bearing)
      warnings.push(
        'В одном слоте нужны тип «' +
          (kind ? 'Материал' : 'Руда') +
          '» и направление (угол купола или обе оси круга).',
      )
    if (goal === 'delivery') {
      if (!has(55)) warnings.push('Вход «Мешок» поможет отличить возвращение с грузом от поиска.')
      if (!has(95) || !has(96)) warnings.push('Нет полного направления X и Y на базу.')
    } else {
      if (!spec.outputs.includes('fire'))
        warnings.push('Для демонстрации выстрела нужна соответствующая команда.')
      if (!spec.outputs.includes('turn')) warnings.push('Нет команды поворота.')
    }
  }
  return {
    description: [
      spec.name,
      spec.wires.length + ' входов',
      stats(spec).hz + ' Гц',
      group.demo.count + ' примеров',
    ].join(' · '),
    warnings,
    hint: lessons[goal].hint,
  }
}

function build(goal: Goal, index: number): Command {
  switch (goal) {
    case 'delivery':
      return { op: 'drill', index, distance: 90, loaded: false, auto: true }
    case 'wall':
      return { op: 'wallLab', index }
    case 'ore':
      return { op: 'generate', index, side: 1024, recipe: { ...recipe(731), types: [1], resources: 0 } }
  }
}

// The planner can propose only. The worker binds one user confirmation to one source.
export function lessonPlanner() {
  let pending:
    | {
        ticket: string
        source: Session['runs'][number]
        group: object
        key: string
        index: number
        goal: Goal
      }
    | undefined
  function key(s: Session, index: number, level?: import('../beta/tree').Access) {
    const w = s.runs[s.active]
    return JSON.stringify([
      level,
      w.groups[index]?.b.s,
      w.groups[index]?.b.p,
      w.groups[index]?.overrides,
      w.sheet.rewards,
      w.sheet.penalties,
      s.runs.length,
    ])
  }
  return {
    preview(
      s: Session,
      index: number,
      p: Proposal,
      ticket: string,
      level?: import('../beta/tree').Access,
    ): Preview {
      pending = undefined
      const goal = parseProposal(p)
      const report = inspect(s, index, goal, level)
      const source = s.runs[s.active]
      pending = { ticket, source, group: source.groups[index], key: key(s, index, level), index, goal }
      return { ticket, ...report }
    },
    confirm(s: Session, ticket: string, level?: import('../beta/tree').Access) {
      const plan = pending
      pending = undefined
      if (
        !plan ||
        plan.ticket !== ticket ||
        plan.source !== s.runs[s.active] ||
        plan.group !== plan.source.groups[plan.index] ||
        plan.key !== key(s, plan.index, level)
      )
        throw Error('План устарел. Повтори проверку вида.')
      const { index, goal } = plan
      inspect(s, index, goal, level)
      // Stage the new world separately. A failed spawn must leave the session untouched.
      const draft = { ...s, runs: s.runs.slice() }
      draft.runs[s.active] = { ...plan.source }
      command(draft, build(goal, index))
      const next = draft.runs[draft.active]
      if (draft.active !== s.runs.length || !next.tanks.length) throw Error('Не удалось создать урок')
      if (next.teacher === null) command(draft, { op: 'teach', id: next.tanks[0].id, on: true })
      s.active = s.runs.push(next) - 1
      s.paused = true
      s.watch = null
    },
  }
}
