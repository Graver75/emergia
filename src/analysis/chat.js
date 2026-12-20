import { goals, modes, required, summary } from './results.js'

// Shared between the assistant endpoint and the panel. Only the player can
// change the scope or request an exhaustive search, never a tool call.
export function availableModes(tech) {
  return tech.includes('neuroMap')
    ? Object.keys(modes).filter((mode) => tech.includes(required[mode]))
    : []
}

export function analysisOptions(ref, tech, { mode = 'express', skill = 'home' } = {}) {
  if (!availableModes(tech).includes(mode)) throw Error('Сначала открой исследование для этого режима')
  if (typeof skill !== 'string' || !Object.hasOwn(goals, skill))
    throw Error('Выбери задачу для проверки')
  if (ref.type === 'blueprint')
    throw Error('У снимка схемы нет весов. Прикрепи сеть или готовую версию.')
  if (!['local', 'version', 'episode'].includes(ref.type)) throw Error('Прикрепи версию сети или эпизод')
  if (skill !== 'home' && !tech.includes('skills')) throw Error('Сначала открой «Контроль навыков».')
  return { mode, goal: skill, only: true, full: false }
}

// A confirmation belongs to the exact plan that was visible when the button
// was drawn. A replaced plan or a second click cannot consume the same approval.
export function confirmation(job) {
  return JSON.stringify([
    job.id,
    job.owner,
    job.node,
    job.hash,
    job.mode,
    job.goal,
    job.only,
    job.full,
    job.total,
    job.pairCount,
    job.scenarios.map(({ id, goal, episode, start, end, seed }) => [
      id,
      goal,
      episode,
      start,
      end,
      seed,
    ]),
  ])
}

export function analysisRunner() {
  const active = new Map()
  const attempted = new Set()
  const identity = (job) => job.key ?? job.id
  function stop(job) {
    const task = active.get(identity(job))
    if (!task || task.stopped) return
    task.stopped = true
    task.api.pause(task.job)
  }
  return {
    stop,
    close() {
      for (const { job } of active.values()) stop(job)
    },
    async start(api, job, update, approval) {
      const key = identity(job)
      if (active.has(key) || !['ready', 'paused', 'error'].includes(job.status)) return
      if (approval !== undefined) {
        if (confirmation(job) !== approval) throw Error('План изменился. Проверь объём ещё раз.')
      } else if (
        job.status !== 'ready' ||
        job.mode !== 'express' ||
        job.full ||
        job.only === false ||
        !(job.total > 0 && job.total <= 128) ||
        job.scenarios.length > 10 ||
        attempted.has(key)
      )
        return
      attempted.add(key)
      const task = { api, job }
      active.set(key, task)
      try {
        await api.run(job, update)
      } finally {
        active.delete(key)
        update(job)
      }
    },
  }
}

export function chatSummary(data) {
  const report = summary(data)
  for (const { example } of report.top) {
    const scenario = data.scenarios[example.scenario]
    example.source = scenario?.episode ? 'episodes' : 'tests'
    example.goal = scenario?.goal
    // The full simulator command also includes turning and discrete actions.
    example.original = example.original.slice(0, 2)
    example.changed = example.changed.slice(0, 2)
  }
  return report
}

export function describeAnalysis(report, withTitle = true) {
  const facts = [
    ...(withTitle ? [modes[report.mode] + ' · ' + goals[report.goal] + '.'] : []),
    'Решений проверено ' + report.valid + ', пропущено ' + report.skipped + '.',
  ]
  const top = report.top[0]
  if (!top) return [...facts, 'Нет данных, чтобы оценить влияние нейронов.'].join(' ')
  const ex = top.example
  const vector = (pair) => pair.map((n) => Number(n.toFixed(3))).join(', ')
  facts.push('Слой ' + top.layer + ', нейрон №' + top.index + '.')
  if (ex)
    facts.push(
      (ex.source === 'episodes' ? 'Эпизод' : 'Испытание') +
        ' · ' +
        goals[ex.goal ?? report.goal] +
        ', шаг ' +
        ex.tick +
        '. Тяга X, Y до отключения (' +
        vector(ex.original) +
        '), после (' +
        vector(ex.changed) +
        ').',
    )
  const skills = top.skills.filter((s) => s.goal === report.goal && s.count > 0)
  if (!skills.length) facts.push('Влияние на исход заезда не проверено.')
  for (const s of skills) {
    facts.push(
      (s.source === 'episodes' ? 'Эпизоды' : 'Испытания') +
        ' · ' +
        s.count +
        '. Отключение ухудшило результат в ' +
        s.wins +
        ', улучшило в ' +
        s.losses +
        ', без изменения в ' +
        s.ties +
        '.',
    )
  }
  return facts.join(' ')
}
