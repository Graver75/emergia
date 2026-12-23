import { diagnosticRef, resolveProbes } from '../assistant/diagnostics'
import { line, panel } from './mentorPanel'
import { checkLayout } from '../assistant/lessonMap'
import { ruleTitle } from '../analysis/goals'

const fmt = (n) => (Number.isFinite(n) ? Number(n.toFixed(3)).toString().replace('.', ',') : '—')
const names = {
  material: 'Сигнал материала',
  base: 'Направление к базе',
  both: 'Обе группы',
  boost: 'Готовность ускорителя',
  input: 'Вход',
  neuron: 'Нейрон',
  link: 'Связь',
  memory: 'Память GRU',
  removeMaterial: 'Убрать россыпь',
}

// Keep the live callbacks and all training data in the opening window only.
// Persisted conversation cards remain readable if the user closed the monitor.
export function diagnosticChat({ button, node, dialog, text, answer, tech, price, render, refs }) {
  const contexts = new Map()
  async function attach(ctx) {
    contexts.clear()
    const id = crypto.randomUUID()
    const copy = { ...ctx }
    contexts.set(id, copy)
    // Let a follow-up like “move only the base” target the same layout
    // that the player will see. Never send a replay or a copy of the world.
    const access = ctx.tech ?? tech()
    if (access.includes('mentorMaps') && !copy.lesson?.layout && copy.frame?.decisionCopy?.net) {
      const { fromContext, sceneDraft, personal } = await import('../scenarios/scene')
      const net = copy.frame.decisionCopy.net
      const { lesson, scene } = sceneDraft(fromContext(copy, personal, { spec: net.s }))
      copy.lesson = lesson
      copy.scene = scene
    }
    return reference(copy, id, access)
  }
  function reference(ctx, id, access = tech()) {
    const r = diagnosticRef(ctx, id)
    const { lesson } = r.diagnostic
    if (lesson.layout) {
      try {
        checkLayout(lesson.layout, access)
      } catch {
        delete lesson.layout
      }
    }
    return r
  }
  function prepare(message) {
    text.value = message
    text.focus()
    price()
  }
  const allowedMap = () => tech().includes('mentorMaps')
  const active = (r) => contexts.get(r.id)
  function update(r, next) {
    const ctx = active(r)
    if (!ctx) return
    Object.assign(ctx, next)
    const draft = reference(ctx, r.id).diagnostic
    // Keep the original measured goal and the edited scene separate.
    for (const ref of refs()) if (ref.type === 'diagnostic' && ref.id === r.id) ref.diagnostic = draft
  }
  async function edit(r, proposal) {
    const ctx = active(r)
    if (!ctx || !allowedMap()) throw Error('Открой разбор из монитора с доступом к учебным картам.')
    const lesson = { ...ctx.lesson, ...proposal }
    const goal = lesson.goal ?? ctx.scene?.goal ?? ctx.goal
    const scene = ctx.scene && {
      ...ctx.scene,
      duration: Math.max(ctx.scene.duration, ...(goal?.rules ?? []).map((r) => r.seconds)),
    }
    const onSave = ({ scene, lesson: saved }) => {
      update(r, { scene, lesson: saved })
      render()
    }
    const open = window.openDiagnosticScenario ?? (await import('../scenarios/editor')).openScenario
    await open({ ...ctx, goal, scene, lesson, onSave })
  }
  function runs(r, args) {
    const ctx = active(r)
    if (!ctx?.run) throw Error('Для заездов открой снимок в мониторе.')
    const { ref, ...options } = args
    dialog.close()
    return ctx.run(options)
  }
  function measurement(card, v) {
    if (v.pending) return card.append(node('small', 'Ожидаем расчёт на устройстве.'))
    if (v.missing) return card.append(node('small', v.missing))
    card.append(node('b', v.label))
    for (const [k, name] of [
      ['thrust', 'Тяга'],
      ['x', 'Тяга X'],
      ['y', 'Тяга Y'],
      ['boost', 'Запрос рывка'],
    ]) {
      if (v.before[k] == null || v.after[k] == null) continue
      const format = (n) => (k === 'boost' ? Math.round(n * 100) + '%' : fmt(n))
      card.append(line(name, format(v.before[k]) + ' → ' + format(v.after[k])))
    }
  }
  function sample(history) {
    if (history?.missing || !history)
      return node(
        'small',
        history?.missing ?? 'Нет сопоставимой истории. Подожди несколько решений в мониторе.',
      )
    const box = node('div')
    box.append(
      line('Проверено решений', String(history.seen)),
      line('Других похожих решений', String(history.matches)),
      line('С тягой ниже 0,1', String(history.weak)),
      node(
        'small',
        'Такты ' + history.start + '–' + history.end + (history.gaps ? ' · есть пропуски' : ''),
      ),
    )
    if (history.different)
      box.append(
        line('Контрпример №' + history.different.decision, 'Тяга ' + fmt(history.different.thrust)),
      )
    return box
  }
  function showReport(card, d) {
    card.append(node('p', d.report.summary))
    if (d.report.findings.length) {
      const details = node('details')
      details.append(node('summary', 'Наблюдения · ' + d.report.findings.length))
      for (const f of d.report.findings)
        details.append(node('b', f.title), node('p', f.text), node('small', f.evidence.join(' · ')))
      card.append(details)
    }
  }
  const quick = (row, r) => {
    if (!active(r)) return
    if (!text.hidden) {
      row.append(
        button('Объяснить решение', () =>
          prepare('Разбери это решение. Что подтверждено и какую альтернативу стоит проверить?'),
        ),
      )
      row.append(
        button('Найти похожие', () =>
          prepare('Проверь, как часто встречаются похожие решения. Есть ли контрпример?'),
        ),
      )
      if (allowedMap())
        row.append(
          button('Подготовить урок', () =>
            prepare('Подготовь урок по этому решению. Сохрани груз, исходную цель и состояние модулей.'),
          ),
        )
    }
    if (allowedMap()) row.append(button('Открыть в редакторе', () => edit(r)))
  }
  const controls = (row, r) => {
    const ctx = active(r)
    if (!ctx) return
    const show = (name) => {
      const card = panel('diagnostic', name, r.label)
      answer.replaceChildren(card)
      return card
    }
    row.append(button('Что обнаружено', () => showReport(show('Наблюдения'), r.diagnostic)))
    row.append(button('Похожие решения', () => show('История').append(sample(r.diagnostic.history))))
    if (ctx.probe && r.diagnostic.available.length) {
      const select = node('select')
      select.ariaLabel = 'Изменение сигнала'
      for (const k of r.diagnostic.available) select.add(new Option(names[k], k))
      row.append(
        select,
        button('Проверить сигнал', async () => {
          const v = await ctx.probe({ kind: select.value })
          const card = show('Изменение команды')
          measurement(card, v)
          if (!text.hidden)
            card.append(
              button('Обсудить результат', () =>
                prepare('Проверь на этом снимке «' + v.label + '» и объясни изменение команды.'),
              ),
            )
        }),
      )
      if (ctx.run) row.append(button('План заездов', () => runs(r, { kind: select.value })))
    }
  }
  function result(log, t) {
    const r = t.refs.find((x) => x.type === 'diagnostic')
    const card = panel('diagnostic', 'Разбор решения', r.label)
    const ctx = active(r)
    for (const { name, args, report: v } of t.reports) {
      if (name === 'readDiagnostic') showReport(card, r.diagnostic)
      if (name === 'findDecisionCases') card.append(sample(v))
      if (name === 'probeDecision') {
        if (v.pending && t.state === 'limit')
          card.append(node('small', 'Лимит исчерпан до расчёта. Проверь сигнал вручную.'))
        else measurement(card, v)
      }
      if (name === 'planPairedRuns') {
        card.append(node('p', names[args.kind] + ' · ' + v.status))
        if (ctx?.run) card.append(button('План заездов', () => runs(r, args)))
      }
      if (name === 'planLesson') {
        card.append(node('b', 'Черновик урока'))
        if (v.goal?.rules.length)
          card.append(
            node(
              'p',
              v.goal.rules
                .map((g) => (g.required ? '' : 'Желательно · ') + ruleTitle(g))
                .join(v.goal.mode === 'all' ? ' и ' : ' или '),
            ),
          )
        if (v.initial.material != null) card.append(line('В мешке', fmt(v.initial.material) + ' ◆'))
        if (v.initial.spores) card.append(line('Споры', String(v.initial.spores)))
        if (v.initial.boostTicks != null && r.diagnostic.outputs.includes('boost'))
          card.append(line('До готовности ускорителя', fmt(v.initial.boostTicks / 60) + ' с'))
        if (v.layout) card.append(line('Объектов на карте', String(v.layout.length)))
        if (ctx && allowedMap()) card.append(button('Открыть в редакторе', () => edit(r, v)))
      }
    }
    if (!ctx) card.append(node('small', 'Чтобы провести новый опыт, открой снимок в мониторе.'))
    log.append(card)
  }
  return {
    attach,
    quick,
    controls,
    result,
    welcome(log, r) {
      const card = panel('diagnostic', 'Разбор выбранного решения', r.label)
      showReport(card, r.diagnostic)
      card.append(
        node(
          'p',
          'Выбери вопрос ниже или напиши свой. Проверка сигнала на копии доступна без ИИ-кредитов.',
        ),
      )
      log.append(card)
    },
    probes: (t) => resolveProbes(t, contexts),
    ready(t) {
      const row = t.reports?.findLast((x) => x.name === 'planLesson')
      if (!row || t.stop || t.state !== 'done') return
      const r = t.refs[row.args.ref],
        ctx = active(r)
      if (ctx) update(r, { lesson: { ...ctx.lesson, ...row.report } })
    },
    tech: (r) => r && active(r)?.tech,
    clear: () => contexts.clear(),
  }
}
