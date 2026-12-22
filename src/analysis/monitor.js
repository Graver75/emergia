import { evaluate, unitName, goals, indices } from './results'
import { explainCommand, explainRuns, peakExample, skillMark } from './influence'
import { cosIcon } from '../ui/cosmos'
import { migoDiscovered } from '../ui/discovery'

export const showFunctions = import.meta.env.VITE_NEURO_ANALYSIS !== 'off'
export async function inspectNetwork(input, options = {}) {
  if (!showFunctions || !migoDiscovered) return
  const { show } = await import('./panel')
  return show(input, null, options)
}

// The expedition monitor lives in an iframe. Its controls belong to that frame,
// but the worker, report cache and full screen always belong to the game tab.
export function bindMonitor(w, load) {
  if (!showFunctions) return
  w.neuroMount = function mount(net, toolbar, getWatch) {
    if (!migoDiscovered) {
      // The toolbar is built once, but this callback runs on every monitor
      // update. A delivery in an open monitor can enable it without a reload.
      let reset
      return (next) => {
        if (!migoDiscovered) return
        reset ??= mount(net, toolbar, getWatch)
        reset(next)
      }
    }
    const doc = net.ownerDocument
    function make(tag, text, cls = '') {
      const n = doc.createElement(tag)
      n.textContent = text
      n.className = cls
      return n
    }
    const toggle = make('button', 'Функции')
    toggle.title = 'Влияние нейронов на копии сети'
    toggle.setAttribute('aria-pressed', 'false')
    toolbar.querySelector('h3')?.after(toggle)
    const box = make('div', '', 'na-quick'),
      guide = make('div', '', 'na-guide'),
      note = make('div', '', 'na-reading'),
      example = make('div', '', 'na-example'),
      actions = make('div', '', 'na-actions'),
      check = make('button', 'Проверить в заездах', 'na-race'),
      open = make('button', 'Весь анализ ↗')
    note.setAttribute('role', 'status')
    note.setAttribute('aria-atomic', 'true')
    box.hidden = guide.hidden = example.hidden = check.hidden = true
    check.insertAdjacentHTML('afterbegin', cosIcon('play', 14))
    actions.append(check, open)
    box.append(note, example, actions, guide)
    net.append(box)
    let generation = 0,
      key,
      job,
      source,
      table,
      canCheck = false
    const focus = () => {
      const d = net.querySelector('.neuron[data-kind="hid"][aria-pressed="true"]')?.dataset
      return d ? 'n' + d.layer + '.' + d.index : null
    }
    const clear = () => {
      for (const item of net.querySelectorAll('.neuron[data-effect]')) {
        delete item.dataset.effect
        delete item.dataset.inspected
        item.removeAttribute('aria-description')
        item.removeAttribute('title')
        item.parentElement.style.removeProperty('--influence')
      }
      guide.hidden = check.hidden = example.hidden = true
    }
    function close() {
      generation++
      box.hidden = true
      toggle.setAttribute('aria-pressed', 'false')
      job = null
      source = null
      key = null
      table = null
      canCheck = false
      clear()
    }
    function showExample(effect) {
      const sample = peakExample(effect)
      example.hidden = !sample
      if (!sample) return
      const pair = (label, value) => {
        const col = make('div')
        col.append(make('span', label), make('b', value))
        return col
      }
      example.replaceChildren(
        make('small', 'Пример · ' + sample.label),
        pair('С нейроном', sample.before),
        pair('Без него', sample.after),
      )
    }
    function draw() {
      if (!job || box.hidden) return
      if (job.status !== 'done') {
        note.textContent =
          'Снимок сети · ' +
          (job.status === 'paused'
            ? 'Пауза'
            : job.status === 'running'
              ? 'Анализ…'
              : 'Настрой проверку на копии')
        return
      }
      const effects = new Map(job.report.effects.filter((e) => e[0][0] === 'n').map((e) => [e[0], e]))
      const best = [...effects.values()].filter((e) => e[1]).sort((a, b) => b[3] - a[3])[0]
      if (!best) {
        note.textContent = 'Не хватило решений. Открой весь анализ и проверь выбранные старты.'
        return
      }
      key = key || focus() || best[0]
      const runs = (id) =>
        [...(table?.get(id)?.values() || [])].filter((x) => x.goal === job.goal && x.count)
      const marks = new Set()
      const labels = {
        '+': 'больше успехов с нейроном',
        '−': 'больше без него',
        '±': 'результаты расходятся',
        '=': 'поровну',
      }
      for (const item of net.querySelectorAll('.neuron[data-kind="hid"]')) {
        const id = 'n' + item.dataset.layer + '.' + item.dataset.index
        const row = effects.get(id)
        if (!row?.[1]) continue
        const mark = skillMark(runs(id))
        if (mark) marks.add(mark)
        // This attribute is also a visible label in older monitor frames.
        item.dataset.effect = mark
        item.toggleAttribute('data-inspected', id === key)
        item.parentElement.style.setProperty(
          '--influence',
          (best[3] ? (100 * row[3]) / best[3] : 0) + '%',
        )
        const mean = row[3].toLocaleString('ru-RU', { maximumFractionDigits: 5 })
        item.title =
          unitName(id) + ' · среднее изменение команды ' + mean + (mark ? ' · ' + labels[mark] : '')
        item.setAttribute('aria-description', item.title)
      }
      guide.hidden = false
      guide.replaceChildren(
        make('span', 'Длина полоски — влияние на команды'),
        make('span', 'Число — текущий сигнал'),
        ...[...marks].map((mark) => make('span', mark + ' ' + labels[mark], 'na-key')),
        ...(!focus() ? [make('strong', 'Выбери нейрон на схеме')] : []),
      )
      const effect = effects.get(key)
      const stats = runs(key)
      const { layer, index } = indices(key)
      const head = make('div', '', 'na-unit-name')
      head.append(
        make('strong', 'Нейрон №' + index),
        make('small', 'Слой ' + layer),
        make('small', stats.length ? goals[job.goal] : 'Решений · ' + (effect?.[1] || 0)),
      )
      head.insertAdjacentHTML('afterbegin', cosIcon('net', 17))
      note.replaceChildren(
        head,
        make('div', stats.length ? explainRuns(stats) : explainCommand(effect, job.goal)),
      )
      showExample(stats.length ? null : effect)
      check.hidden = !canCheck || !!stats.length || job.mode === 'deep'
      if (stats.length) {
        note.append(
          make(
            'small',
            job.only ? 'Отключали только у выбранного юнита.' : 'Отключали у всей группы этой версии.',
          ),
        )
      } else {
        note.append(
          make(
            'small',
            !canCheck
              ? 'Чтобы сравнить заезды, изучи «Поведенческий анализ».'
              : job.mode === 'deep'
                ? 'Нет подходящих заездов для этой задачи.'
                : 'Задача для проверки · ' + goals[job.goal],
          ),
        )
      }
    }
    toggle.onclick = async () => {
      if (!box.hidden) return close()
      const token = ++generation
      toggle.setAttribute('aria-pressed', 'true')
      box.hidden = false
      open.disabled = true
      note.textContent = 'Готовим снимок…'
      try {
        const [input, api] = await Promise.all([load({ ...getWatch() }), import('./controller')])
        if (token !== generation) return
        source = input
        open.disabled = false
        canCheck = api.allowed(input, 'standard')
        if (!api.allowed(input, 'express')) {
          note.textContent = 'Изучи «Карту влияния» в древе Ассистента.'
          return
        }
        const j = await api.prepare(input, { mode: 'express' })
        if (token !== generation) return
        source = j.source
        job = j
        note.textContent = 'Проверяем команды на копии сети…'
        if (j.status === 'ready' || j.status === 'running') await api.run(j)
        if (token !== generation || j !== job) return
        table = evaluate(j.report)
        draw()
      } catch (e) {
        if (token === generation) note.textContent = e.message
      }
    }
    net.addEventListener('click', (e) => {
      if (box.hidden) return
      if (e.target.closest('.io-ball[data-kind="hid"] .io-val')) {
        e.target.closest('.io-ball').querySelector('.neuron').click()
      } else if (e.target.closest('.neuron')) {
        key = focus()
        draw()
      }
    })
    async function openPanel(trial) {
      const token = generation
      const { show } = await import('./panel')
      if (token !== generation) return
      void show(source, trial ? null : job, {
        mode: trial ? 'standard' : job?.mode,
        goal: job?.goal,
        only: job?.only,
        focus: key || focus() || undefined,
        onBack: (j, selected) => {
          if (token !== generation || !j || (job?.status === 'done' && j.status !== 'done')) return
          job = j
          table = evaluate(job.report)
          clear()
          key = selected?.startsWith('n') ? selected : focus()
          if (key && key !== focus() && net.querySelector('.neuron[aria-pressed=true]')) {
            const { layer, index } = indices(key)
            const dot = net.querySelector(
              '.neuron[data-layer="' + (layer - 1) + '"][data-index="' + (index - 1) + '"]',
            )
            if (dot) return dot.click()
          }
          draw()
        },
      })
    }
    open.onclick = () => openPanel(false)
    check.onclick = () => openPanel(true)
    let identity
    return (next) => {
      if (next !== identity) {
        identity = next
        close()
      }
    }
  }
}
