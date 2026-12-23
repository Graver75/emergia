import type { DecisionFrame } from '../analysis/decision'
import type { Goal } from '../analysis/goals'
import type { Finding } from '../analysis/diagnose'
import { fmt, isBase, hasMaterial, probeName, type Probe } from '../analysis/probes'
import { outcome, type Plan, type PairRow } from '../analysis/paired'
import { readDiagnosticClip } from '../analysis/telemetry'
import type { World } from '../engine/state'
import { node, button, choice, numberField } from '../scenarios/forms'

// Completed pairs stay local. The key includes all parameters that can change a standard run,
// including personal weights (two versions with the same label need not be the same policy).
async function storageKey(plan: Plan) {
  const copy = plan.frame.decisionCopy
  const serial = JSON.stringify([
    4,
    copy.uid,
    copy.lineage,
    copy.version,
    copy.net.s,
    copy.net.p,
    copy.telemetry?.worldId,
    copy.telemetry?.current?.material,
    plan.goal,
    plan.count,
    plan.seconds,
    plan.probe,
  ])
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(serial))
  return (
    'emergia-pairs-' + Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
  )
}
function checkpoint(key: string, rows?: PairRow[]) {
  return new Promise<PairRow[]>((resolve, reject) => {
    const req = indexedDB.open('emergia-paired-trials', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('rows')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('rows', rows ? 'readwrite' : 'readonly')
      const store = tx.objectStore('rows')
      const op = rows ? store.put(rows, key) : store.get(key)
      tx.oncomplete = () => {
        db.close()
        resolve(rows ?? op.result ?? [])
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}
export function compareRows(plan: Plan, rows: PairRow[]): Finding {
  const variants = rows.flatMap((r) => (r.pair ? [r.pair] : []))
  const outcomeList = variants.map((p) => outcome(plan.goal, p))
  const count = (x: number | null) => outcomeList.filter((r) => r === x).length
  const label = plan.world
    ? 'Старт лаборатории'
    : plan.source
      ? 'Запись экспедиции'
      : 'Стандартные старты'
  const totals = (key: 'delivered' | 'idle' | 'boosts') =>
    ['before', 'after']
      .map((_, k) => {
        const values = variants.map((v) => (k ? v.after : v.before)[key])
        return values.length && values.every((x) => x != null)
          ? fmt(
              values.reduce<number>((s, n) => s + n!, 0),
              2,
            )
          : '—'
      })
      .join(' → ')
  const valid = variants.length
  const skipped = rows.length - valid
  const missing = count(null)
  const timing = variants.map((p) => p.before.seconds)
  const elapsed = timing.length ? ' · до ' + fmt(Math.max(...timing), 2) + ' с' : ''
  const details = rows.map(({ index, pair, error }) => {
    if (!pair) return '№' + (index + 1) + ' · ' + error
    const render = (m: typeof pair.before) =>
      fmt(m.delivered ?? NaN, 2) +
      ' ◆' +
      (m.firstDelivery != null ? ' за ' + fmt(m.firstDelivery, 2) + ' с до первой разгрузки' : '')
    return '№' + (index + 1) + ' · ' + render(pair.before) + ' → ' + render(pair.after)
  })
  return {
    id: 'paired',
    level: 'trial',
    severity: 80,
    title: probeName(plan.frame.decisionCopy.net, plan.probe),
    text:
      label +
      ' · ' +
      valid +
      ' из ' +
      plan.count +
      '. ' +
      (valid
        ? 'Лучше ' +
          count(1) +
          ' · без изменений ' +
          count(0) +
          ' · хуже ' +
          count(-1) +
          (missing ? ' · без оценки ' + missing : '') +
          '. Доставлено ' +
          totals('delivered') +
          ' ◆.'
        : '') +
      (skipped ? ' Пропущено ' + skipped + '. ' + rows.find((r) => r.error)?.error : ''),
    evidence: [
      'Исходные → с изменением · ' +
        (plan.goal.rules.length ? 'по заданным условиям' : 'сравнение объёма доставки') +
        elapsed,
      'Простой, с · ' + totals('idle') + ' · рывки · ' + totals('boosts'),
      ...details,
    ],
    next:
      valid === 0
        ? 'Попробуй другой старт или создай похожую ситуацию в редакторе.'
        : valid < 3
          ? 'Единичное наблюдение. Проверь на разных стартах.'
          : count(1) && count(-1)
            ? 'Эффект зависит от старта. Сравни удачный и неудачный случаи.'
            : count(1)
              ? 'Проверь, сохранится ли эффект после обучения копии.'
              : 'Улучшения по выбранному критерию не обнаружено.',
  }
}

export function trialPanel(
  host: HTMLElement,
  frame: DecisionFrame,
  world: World | undefined,
  goal: () => Goal,
  report: (f?: Finding) => void,
  warn: (error: unknown) => void,
) {
  const copy = frame.decisionCopy,
    b = copy.net
  const variants: Probe[] = []
  if (hasMaterial(b)) variants.push({ kind: 'material' })
  if (isBase(b)) variants.push({ kind: 'base' })
  if (variants.length === 2) variants.push({ kind: 'both' })
  if (b.s.wires.includes(124)) variants.push({ kind: 'boost', value: 1 }, { kind: 'boost', value: 0 })
  if (b.s.activations[0] === 'gru') variants.push({ kind: 'memory' })
  variants.push({ kind: 'removeMaterial' })
  for (const { index } of frame.inputs) variants.push({ kind: 'input', index, value: 0 })
  b.s.hidden.forEach((n, layer) => {
    for (let index = 0; index < n; index++) variants.push({ kind: 'neuron', index, layer })
  })
  const mode: [string, string][] = [['standard', '7 разных стартов']]
  if (world) mode.unshift(['world', 'Копия лаборатории'])
  if (copy.source === 'expedition' && copy.telemetry?.current)
    mode.unshift(['clip', 'Эпизод экспедиции'])
  let select = mode[0][0],
    probe = variants[0],
    seconds = 10
  let worker: Worker | undefined,
    rows: PairRow[] = [],
    ticket = 0,
    busy = false,
    key = ''
  function stop() {
    ++ticket
    worker?.terminate()
    worker = undefined
    busy = false
  }
  function reset() {
    stop()
    rows = []
    key = ''
  }
  function clear() {
    reset()
    report()
    show()
  }
  function label(p: Probe) {
    return p.kind === 'input'
      ? 'Обнулить · ' + frame.inputs.find((i) => i.index === p.index)?.name
      : probeName(b, p)
  }
  async function run() {
    if (busy) {
      stop()
      show()
      return
    }
    const id = ++ticket
    busy = true
    show()
    try {
      const plan: Plan = {
        frame,
        goal: structuredClone(goal()),
        probe,
        count: select === 'standard' ? 7 : 1,
        seconds,
      }
      if (select === 'world') plan.world = world
      if (select === 'clip') plan.source = await readDiagnosticClip(copy)
      if (select === 'standard') {
        const checkpointKey = await storageKey(plan).catch(() => '')
        const previous = checkpointKey ? await checkpoint(checkpointKey).catch(() => []) : []
        if (id !== ticket) return
        key = checkpointKey
        if (previous.length > rows.length) rows = previous
      }
      if (id !== ticket) return
      if (rows.length === plan.count) {
        stop()
        report(compareRows(plan, rows))
        show()
        return
      }
      const w = (worker = new Worker(new URL('../analysis/pairWorker.ts', import.meta.url), {
        type: 'module',
      }))
      w.onerror = (e) => {
        if (id === ticket) {
          stop()
          warn(Error(e.message || 'Ошибка заезда.'))
          show()
        }
      }
      w.onmessage = ({ data }: { data: PairRow }) => {
        if (id !== ticket || rows.length !== data.index) return
        rows.push(data)
        if (key)
          void checkpoint(key, rows).catch(() =>
            warn(Error('Не удалось сохранить заезды на устройстве.')),
          )
        if (rows.length === plan.count) {
          stop()
          report(compareRows(plan, rows))
        } else w.postMessage({ index: rows.length })
        show()
      }
      w.postMessage({ plan, index: rows.length })
    } catch (e) {
      if (id === ticket) {
        stop()
        warn(e)
        show()
      }
    }
  }
  function show(next?: Probe) {
    if (next) {
      reset()
      report()
      probe = next
      if (!variants.includes(next)) variants.push(next)
    }
    const group = node('fieldset')
    group.disabled = busy || !!rows.length
    group.append(
      choice('Условия', mode, select, (v) => {
        select = v
        clear()
      }),
      choice(
        'Изменение',
        variants.map((p, i) => [String(i), label(p)]),
        String(variants.indexOf(probe)),
        (v) => {
          probe = variants[Number(v)]
          clear()
        },
      ),
    )
    seconds = Math.max(seconds, ...goal().rules.map((r) => r.seconds))
    if (select !== 'clip')
      group.append(
        numberField('Секунд', seconds, 1, 60, (v) => {
          seconds = Math.max(v, ...goal().rules.map((r) => r.seconds))
          clear()
        }),
      )
    const count = select === 'standard' ? 7 : 1,
      complete = rows.length === count
    const text =
      select === 'clip'
        ? 'Сохраним эпизод и сравним до 5 с с выбранного решения. Остальные юниты повторят записанные команды.'
        : select === 'world'
          ? 'На двух копиях исходного мира. Обучение и ручное управление отключены.'
          : 'На отдельных картах с разными направлениями старта. Повторный запуск с теми же условиями продолжит сохранённую серию.'
    const actions = node('div', '', 'dx-row')
    const action = button(
      busy
        ? 'Остановить'
        : rows.length
          ? 'Продолжить'
          : select === 'clip'
            ? 'Сохранить эпизод и проверить'
            : 'Запустить сравнение',
      run,
      'chosen',
    )
    if (!complete) actions.append(action)
    if (!busy && rows.length) actions.append(button('Изменить условия', clear))
    actions.append(node('b', rows.length + ' / ' + count + (count === 1 ? ' пара' : ' пар')))
    const config = goal()
    const hard = config.rules.filter((r) => r.required)
    const issues = hard.map((r) => {
      if (r.kind === 'boost' && !b.bin.includes(14)) return 'У этой сети нет команды ускорителя.'
      if (r.kind === 'drill' && !b.bin.includes(10)) return 'У этой сети нет команды бура.'
      if (select === 'world' && world) {
        if (r.kind === 'drill' && !world.ores.length) return 'Для бурения нужна жила.'
        if (r.kind === 'detour' && !world.walls.length) return 'Для объезда нужна стена.'
        if (r.kind === 'marker' && !world.marker.active) return 'Сначала поставь метку.'
        if (['return', 'delivery', 'group'].includes(r.kind) && !world.home && !world.bases?.length)
          return 'На этом старте нет базы.'
      }
    })
    const issue = config.mode === 'all' || issues.every(Boolean) ? issues.find(Boolean) : undefined
    if (issue && !busy) {
      action.disabled = true
      actions.append(node('p', issue))
    }
    host.replaceChildren(
      group,
      node(
        'p',
        text +
          ' ' +
          (probe.kind === 'removeMaterial'
            ? 'Убираем россыпи в начале заезда. Источники остаются.'
            : 'Меняем только сеть выбранного юнита.'),
      ),
      actions,
    )
  }
  return { show, stop, reset }
}
