import { evaluate, unitName, goals } from './results'

export const showFunctions = import.meta.env.VITE_NEURO_ANALYSIS !== 'off'
export async function inspectNetwork(input, options = {}) {
  if (!showFunctions) return
  const { show } = await import('./panel')
  return show(input, null, options)
}

// The expedition monitor lives in an iframe. Its controls belong to that frame,
// but the worker, report cache and full screen always belong to the game tab.
export function bindMonitor(w, load) {
  if (!showFunctions) return
  w.neuroMount = (net, toolbar, getWatch) => {
    const doc = net.ownerDocument
    function make(tag, text) {
      const n = doc.createElement(tag)
      n.textContent = text
      return n
    }
    const toggle = make('button', 'Функции')
    toggle.title = 'Влияние нейронов на копии сети'
    toolbar.querySelector('h3')?.after(toggle)
    const box = make('div', ''),
      note = make('div', ''),
      open = make('button', 'Весь анализ ↗')
    box.className = 'na-quick'
    box.hidden = true
    box.append(note, open)
    net.append(box)
    let generation = 0,
      key,
      job,
      source,
      table
    const focus = () => {
      const d = net.querySelector('.neuron[data-kind="hid"][aria-pressed="true"]')?.dataset
      return d ? 'n' + d.layer + '.' + d.index : null
    }
    const clear = () => {
      for (const item of net.querySelectorAll('[data-effect]')) delete item.dataset.effect
    }
    function close() {
      generation++
      box.hidden = true
      toggle.setAttribute('aria-pressed', 'false')
      job = null
      source = null
      key = null
      clear()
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
      const effects = job.report.effects.filter((e) => e[0][0] === 'n')
      const best = effects.reduce((a, b) => (a && a[3] >= b[3] ? a : b), null)
      const selected = key || focus() || best?.[0]
      const influence = (id) => {
        const stats = [...(table?.get(id)?.values() || [])].filter((x) => x.goal === job.goal && x.count)
        const helps = stats.some((x) => x.delta > 0),
          hurts = stats.some((x) => x.delta < 0)
        return helps && hurts ? '±' : helps ? '+' : hurts ? '−' : stats.length ? '=' : null
      }
      for (const item of net.querySelectorAll('.neuron[data-kind="hid"]')) {
        const id = 'n' + item.dataset.layer + '.' + item.dataset.index
        const v = effects.find((e) => e[0] === id)
        if (v?.[1]) item.dataset.effect = influence(id) || (v[3] > 0 ? '•' : '=')
      }
      const e = effects.find((v) => v[0] === selected)
      const verdict = { '+': 'помогает', '−': 'мешает', '±': 'зависит от условий', '=': 'нет перевеса' }[
        influence(selected)
      ]
      const info = e?.[1]
        ? unitName(selected) +
          ' · ' +
          (verdict || 'изменение команды ' + e[3].toLocaleString('ru-RU', { maximumFractionDigits: 4 }))
        : 'Нет пригодных решений'
      note.textContent =
        'Снимок · ' + (job.mode === 'express' ? 'команды' : goals[job.goal]) + '　/　' + info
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
        if (!api.allowed(input, 'express')) {
          note.textContent = 'Изучи «Карту влияния» в древе Ассистента.'
          return
        }
        const j = await api.prepare(input, { mode: 'express' })
        if (token !== generation) return
        source = j.source
        job = j
        note.textContent = 'Проверяем команды на копии сети…'
        if (j.status === 'ready') await api.run(j)
        if (token !== generation || j !== job) return
        table = evaluate(j.report)
        draw()
      } catch (e) {
        if (token === generation) note.textContent = e.message
      }
    }
    net.addEventListener('click', (e) => {
      if (!box.hidden && e.target.closest('.neuron')) {
        key = focus()
        draw()
      }
    })
    open.onclick = async () => {
      const token = generation
      const { show } = await import('./panel')
      if (token !== generation) return
      void show(source, job, {
        focus: key || focus() || undefined,
        onBack: (j, selected) => {
          if (token !== generation || !j) return
          job = j
          table = evaluate(job.report)
          key = selected?.startsWith('n') ? selected : focus()
          clear()
          draw()
        },
      })
    }
    let identity
    return (next) => {
      if (next !== identity) {
        identity = next
        close()
      }
    }
  }
}
