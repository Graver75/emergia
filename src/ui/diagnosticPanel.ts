import { atDecision, type DecisionFrame } from '../analysis/decision'
import {
  automatic,
  goalNames,
  ruleTitle,
  rule,
  hasTarget,
  type Goal,
  type GoalKind,
} from '../analysis/goals'
import { diagnose, type Report, type Finding } from '../analysis/diagnose'
import { fmt, signed, hasMaterial, isBase, probeDecision, type Probe } from '../analysis/probes'
import {
  saveDiagnosticReport,
  listDiagnosticReports,
  readDiagnosticReport,
  deleteDiagnosticReport,
} from '../assistant/diagnostics'
import type { World } from '../engine/state'
import { node, button, choice, numberField } from '../scenarios/forms'
import { trialPanel } from './diagnosticRuns'
import './diagnosticPanel.css'

function goalEditor(host: HTMLElement, goal: Goal, change: (goal: Goal) => void) {
  function refresh() {
    change(structuredClone(goal))
  }
  const add = choice(
    'Добавить условие',
    [['', 'Выбери действие'], ...(Object.entries(goalNames) as [string, string][])],
    '',
    (v) => {
      if (!v) return
      goal.rules.push(rule(v as GoalKind, v === 'return' ? 8 : 1))
      refresh()
    },
  )
  const presets = node('div', '', 'dx-row')
  for (const [text, kind] of [
    ['Авто', ''],
    ['Доставка 8 ◆', 'return'],
    ['Сбор', 'pickup'],
    ['К метке', 'marker'],
    ['Ускоритель', 'boost'],
  ] as const) {
    const btn = button(text, () =>
      change(kind ? { mode: 'all', rules: [rule(kind, kind === 'return' ? 8 : 1)] } : automatic()),
    )
    if (!goal.rules.length && !kind) btn.className = 'chosen'
    presets.append(btn)
  }
  host.replaceChildren(presets)
  if (goal.rules.length > 1)
    host.append(
      choice(
        'Выполнить',
        [
          ['all', 'Все обязательные'],
          ['any', 'Любое обязательное'],
        ],
        goal.mode,
        (v) => {
          goal.mode = v
          refresh()
        },
      ),
    )
  for (const [i, r] of goal.rules.entries()) {
    const top = node('div', '', 'dx-row')
    const remove = button('×', () => {
      goal.rules.splice(i, 1)
      refresh()
    })
    remove.setAttribute('aria-label', 'Убрать условие ' + (i + 1))
    top.append(node('b', goalNames[r.kind]), remove)
    const fields = node('div', '', 'dx-fields')
    if (hasTarget(r.kind))
      fields.append(
        numberField('Порог', r.target, 1, r.kind === 'return' ? 12 : 1000, (v) => {
          r.target = v
          refresh()
        }),
      )
    fields.append(
      numberField('Срок, с', r.seconds, 0, 60, (v) => {
        r.seconds = v
        refresh()
      }),
      choice(
        'Важность',
        [
          ['yes', 'Обязательно'],
          ['no', 'Желательно'],
        ],
        r.required ? 'yes' : 'no',
        (v) => {
          r.required = v === 'yes'
          refresh()
        },
      ),
    )
    host.append(top, fields)
  }
  if (goal.rules.length < 8) host.append(add)
  const limit = goal.rules.some((r) => r.kind === 'return')
  host.append(
    node(
      'p',
      !goal.rules.length
        ? 'Описываем поведение без оценки успеха.'
        : (limit
            ? 'Пока груза меньше порога, нужно добирать. После достижения порога — вернуться. Проверяем первую разгрузку. '
            : '') + 'Срок 0 — до конца заезда. Пожелания не обязательны для успеха.',
    ),
  )
}

export function openDiagnostics(
  original: DecisionFrame,
  title: string,
  initial: World | undefined,
  apply: (p: Probe, at: DecisionFrame) => void,
) {
  if (document.querySelector('dialog.dx-modal[open]')) return
  const root = node('dialog', '', 'dx-modal')
  root.setAttribute('aria-label', 'Диагностика решения')
  root.innerHTML = `
    <header><div><small>ДИАГНОСТИКА　/　ИСХОДНОЕ РЕШЕНИЕ</small><h2></h2></div><button class="dx-back" autofocus>К схеме</button></header>
    <div class="dx-body">
      <main>
        <nav aria-label="Глубина проверки"></nav>
        <div class="dx-info"></div>
        <div class="dx-trials" hidden></div>
        <div class="dx-list"></div>
        <details class="dx-more"><summary></summary><section></section></details>
      </main>
      <aside>
        <h3>Как меняется тяга</h3><div class="dx-signals"></div>
        <details class="dx-target"><summary></summary><div></div></details>
        <div class="dx-tools"></div>
        <details class="dx-archive" hidden><summary>Сохранённые отчёты</summary><div></div></details>
      </aside>
    </div>
    <footer><span role="status"></span><button class="dx-study chosen">Создать урок ↗</button></footer>`
  const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!
  let frame = original,
    world = initial
  const copy = original.decisionCopy
  const { uid, net, tech, version, lineage, telemetry } = copy
  const status = (s: string) => (q('footer span').textContent = s)
  const warn = (e: unknown) => status((e as Error).message || String(e))
  const host = window as any
  const heading = () => {
    const data = frame.decisionCopy
    q('h2').textContent =
      title + ' · ' + (data.decision != null ? 'решение №' + data.decision : 'такт ' + (data.tick ?? 0))
  }
  heading()
  q('.dx-back').onclick = () => root.close()
  let goal = automatic(),
    depth = 0,
    report: Report,
    trial: Finding | undefined
  const buildTrials = () =>
    trialPanel(
      q('.dx-trials'),
      frame,
      world,
      () => goal,
      (result) => {
        trial = result
        renderReport()
      },
      warn,
    )
  let trials = buildTrials()
  root.addEventListener('keydown', (e) => e.stopPropagation())
  root.onclose = () => {
    trials.stop()
    root.remove()
  }
  function context() {
    const selected = frame
    return {
      frame: selected,
      title,
      goal,
      report,
      world,
      version: version ?? lineage,
      tech,
      uid,
      probe: (p: Probe) => probeDecision(selected, p),
      run: (p: Probe) => {
        if (selected !== frame || !root.open) throw Error('Открой исходный разбор заново.')
        stage(2, p)
      },
    }
  }
  function selectProbe(p: Probe) {
    root.close()
    apply(p, frame)
  }
  const picks = telemetry?.history
  if (picks && picks.length > 1) {
    const select = choice(
      'Момент',
      picks
        .slice()
        .reverse()
        .map((s) => [
          String(s.tick),
          '№' +
            s.decision +
            ' · ' +
            fmt((s.tick - picks[0].tick) / 60, 2) +
            ' с · тяга ' +
            fmt(Math.hypot(s.fx, s.fy), 2) +
            (s.delivered ? ' · разгрузка' : s.boostStarted ? ' · рывок' : s.wall ? ' · стена' : ''),
        ]),
      String(copy.tick),
      (value) => {
        try {
          frame = atDecision(original, Number(value))
          world = frame === original ? initial : undefined
          heading()
          trials.stop()
          trial = undefined
          trials = buildTrials()
          stage(depth)
          signals()
          status(
            frame === original
              ? 'Исходное решение.'
              : 'История ограничена выбранным моментом. Расстановка в редакторе будет приближённой.',
          )
        } catch (e) {
          warn(e)
        }
      },
    )
    select.className = 'dx-moment'
    q('header div').after(select)
  }
  function card(f: Finding, archive = false) {
    const panel = node('article', '', 'dx-card')
    const label = { snapshot: 'Снимок', history: 'История', trial: 'Заезды' }[f.level]
    const head = node('div', '', 'dx-row')
    head.append(node('h3', f.title), node('small', label))
    if (f.severity >= 70) panel.classList.add('notable')
    panel.append(head, node('p', f.text))
    if (f.evidence.length) {
      const why = node('details')
      why.append(node('summary', 'Измерения · ' + f.evidence.length))
      for (const line of f.evidence) why.append(node('p', line))
      panel.append(why)
    }
    const step = node('div', f.next, 'dx-next')
    panel.append(step)
    const p = f.probe
    if (p && !archive) {
      const tools = node('div', '', 'dx-row')
      if (!['memory', 'link', 'removeMaterial'].includes(p.kind))
        tools.append(button('Показать на схеме', () => selectProbe(p)))
      tools.append(button('Сравнить в заезде', () => stage(2, p)))
      panel.append(tools)
    }
    return panel
  }
  function renderReport() {
    report = diagnose(frame, title, structuredClone(goal), depth > 0)
    if (trial && depth === 2) report.findings.unshift(trial)
    const n = report.findings.length
    q('.dx-info').textContent = report.summary
    q('.dx-list').replaceChildren(...report.findings.slice(0, 3).map((f) => card(f)))
    q('.dx-more').hidden = n <= 3
    q('.dx-more summary').textContent = 'Остальные наблюдения · ' + Math.max(0, n - 3)
    q('.dx-more section').replaceChildren(...report.findings.slice(3).map((f) => card(f)))
  }
  function stage(i: number, p?: Probe) {
    depth = i
    q('nav').replaceChildren(
      ...['1　Снимок', '2　История', '3　Заезды'].map((s, k) => {
        const b = button(s, () => stage(k))
        b.setAttribute('aria-pressed', String(k === i))
        return b
      }),
    )
    q('.dx-trials').hidden = i !== 2
    renderReport()
    if (i === 2) trials.show(p)
    q('main').scrollTop = q('.dx-body').scrollTop = 0
  }
  function setGoal(next: Goal) {
    goal = next
    trial = undefined
    trials.reset()
    q('.dx-target summary').textContent =
      'Цель · ' + (goal.rules.map(ruleTitle).join(goal.mode === 'all' ? ' и ' : ' или ') || 'Авто')
    goalEditor(q('.dx-target div'), structuredClone(goal), setGoal)
    stage(depth)
  }
  function signals() {
    const area = q('.dx-signals')
    area.replaceChildren()
    const material = hasMaterial(net),
      base = isBase(net)
    const options: Probe[] = []
    if (material) options.push({ kind: 'material' })
    if (base) options.push({ kind: 'base' })
    if (material && base) options.push({ kind: 'both' })
    if (!options.length) {
      area.append(
        node(
          'p',
          'Нужны подключённые входы материала или базы. Остальные входы можно проверить на схеме.',
        ),
      )
      return
    }
    const table = node('div', '', 'dx-table')
    for (const text of ['Сигналы', 'X', 'Y', 'Тяга', 'Δ тяги']) table.append(node('small', text))
    for (const p of [undefined, ...options]) {
      const { before, after } = probeDecision(frame, p ?? options[0])
      const name =
        p?.kind === 'material' ? 'Без материала' : p?.kind === 'base' ? 'Без базы' : 'Без обоих'
      const d = p ? after : before
      const diff = node('span', p ? signed(d.thrust - before.thrust) : '—')
      if (p && Math.abs(d.thrust - before.thrust) > 0.0005)
        diff.style.color = d.thrust > before.thrust ? '#69f1d7' : '#ffc083'
      table.append(
        p ? button(name, () => selectProbe(p)) : node('b', 'Исходные'),
        node('span', signed(d.x)),
        node('span', signed(d.y)),
        node('b', fmt(d.thrust)),
        diff,
      )
    }
    area.append(
      table,
      node(
        'p',
        'Δ показывает изменение длины тяги после ограничения до 1. Нажми на название, чтобы убрать сигнал на схеме. Предметы останутся на месте.',
      ),
    )
  }
  q('.dx-study').onclick = async () => {
    try {
      await host.openDiagnosticScenario(context())
    } catch (e) {
      warn(e)
    }
  }
  const tools = q('.dx-tools')
  if (uid) {
    const save = button('Сохранить отчёт', async () => {
      save.disabled = true
      try {
        await saveDiagnosticReport(context())
        status('Отчёт сохранён в колонии.')
        if (archive.open) await list()
      } catch (e) {
        warn(e)
      } finally {
        save.disabled = false
      }
    })
    tools.append(save)
    const archive = q<HTMLDetailsElement>('.dx-archive')
    archive.hidden = false
    const box = q('.dx-archive div')
    async function list() {
      try {
        box.replaceChildren(node('p', 'Загружаем…'))
        const rows = await listDiagnosticReports()
        box.replaceChildren()
        if (!rows.length) box.append(node('p', 'Сохранённых отчётов пока нет.'))
        for (const row of rows) {
          const item = node('div', '', 'dx-row')
          const read = button(
            row.title + ' · ' + new Date(row.created).toLocaleString('ru'),
            async () => {
              try {
                const old = await readDiagnosticReport(row.id)
                const view = node('dialog', '', 'dx-modal dx-past')
                view.append(
                  button('Закрыть', () => view.close()),
                  node('h2', old.title),
                  node('p', old.summary),
                  node('p', old.goal.rules.map(ruleTitle).join(' · ') || 'Без заданной цели'),
                  ...old.findings.map((f: Finding) => card(f, true)),
                )
                view.onclose = () => view.remove()
                document.body.append(view)
                view.showModal()
              } catch (e) {
                warn(e)
              }
            },
          )
          const drop = button('Удалить', async () => {
            if (drop.textContent !== 'Подтвердить') {
              drop.textContent = 'Подтвердить'
              return
            }
            try {
              await deleteDiagnosticReport(row.id)
              await list()
            } catch (e) {
              warn(e)
            }
          })
          item.append(read, drop)
          box.append(item)
        }
      } catch (e) {
        box.textContent = 'Ошибка чтения.'
        warn(e)
      }
    }
    archive.ontoggle = () => {
      if (archive.open) void list()
    }
  }
  if (host.openDiagnosticAssistant && (!uid || tech?.includes('diagnose')))
    tools.append(
      button('Обсудить с Ассистентом', async () => {
        try {
          await host.openDiagnosticAssistant(context())
        } catch (e) {
          warn(e)
        }
      }),
    )
  status((telemetry?.history.length ?? 0) + ' решений в записи · Проверки работают на копии.')
  document.body.append(root)
  root.showModal()
  setGoal(goal)
  signals()
}
