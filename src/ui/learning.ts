import { methods, plan, type Options } from '../training/method'
export const auditCards = new Map<string, HTMLElement>()
export function controls(
  el: HTMLElement,
  tech: string[],
  layers: number[],
  opts: Options = {},
  change: (o: Options) => void,
  samples: Record<string, number> = {},
  trained = true,
) {
  let o = { ...opts }
  const has = (id: string) => tech.includes(id)
  function render() {
    const p = plan(o, tech, trained)
    el.innerHTML =
      '<label>Режим показа <select><option value="auto">Авто</option>' +
      Object.entries(methods)
        .map(
          ([id, m]) =>
            '<option value="' +
            id +
            '" ' +
            (has(id) ? '' : 'disabled') +
            '>' +
            m.name +
            (has(id) ? '' : ' · 🔒') +
            '</option>',
        )
        .join('') +
      '</select></label><small style="display:block;color:#81dace">' +
      methods[p.mode].name +
      ' · ' +
      p.steps +
      ' обновлений' +
      (p.keep ? ' · прежние примеры ' + p.keep + '%' : '') +
      '</small>' +
      (p.mode === 'retrain' && trained
        ? '<small style="color:#ffb374">Сильное изменение. Возможна потеря навыков.</small>'
        : '')
    const select = el.querySelector('select')!
    select.value = o.mode && has(o.mode) ? o.mode : 'auto'
    select.onchange = () => {
      o = { mode: select.value as Options['mode'], lessons: o.lessons, frozen: o.frozen }
      change(o)
      render()
    }
    function number(
      key: 'rate' | 'keep' | 'steps',
      name: string,
      min: number,
      max: number,
      step: number,
    ) {
      const label = document.createElement('label')
      label.textContent = name
      const i = document.createElement('input')
      i.type = 'number'
      i.min = String(min)
      i.max = String(max)
      i.step = String(step)
      i.value = String(p[key])
      i.style.width = '85px'
      i.onchange = () => {
        o = { ...o, [key]: Math.max(min, Math.min(max, i.valueAsNumber || 0)) }
        change(o)
        render()
      }
      label.append(i)
      el.append(label)
    }
    if (has('plastic')) number('rate', 'Шаг обучения ', 0.00005, 0.005, 0.00005)
    if (has('stability') && trained) number('keep', 'Прежний опыт, % ', 0, 90, 1)
    if (has('repeat')) number('steps', 'Обновлений ', 1, 5000, 1)
    function checks(key: 'lessons' | 'frozen', ids: number[], label: string) {
      for (const id of ids) {
        const l = document.createElement('label'),
          i = document.createElement('input')
        i.type = 'checkbox'
        i.checked = !!o[key]?.includes(id)
        i.onchange = () => {
          const set = new Set(o[key])
          if (i.checked) set.add(id)
          else set.delete(id)
          o = { ...o, [key]: [...set] }
          change(o)
        }
        l.append(
          i,
          label +
            (key === 'frozen' ? id + 1 : id) +
            (key === 'frozen' ? ' · ' + layers[id] + ' нейр.' : ''),
        )
        el.append(l)
      }
    }
    if (has('freeze'))
      checks(
        'frozen',
        layers.map((_, i) => i),
        'Заморозить слой №',
      )
    if (has('consolidate')) checks('lessons', Object.keys(samples).map(Number), 'Повторять урок №')
  }
  render()
}
export function runAudit(
  el: HTMLElement,
  data: any,
  choose: (r: any) => unknown,
  ready: (r: any) => void,
) {
  const worker = new Worker(new URL('../episodes/auditWorker.js', import.meta.url), { type: 'module' })
  el.innerHTML = '<p>Проверяем навыки…</p><button>Прервать проверку</button>'
  const stop = () => {
    worker.terminate()
    el.textContent = 'Навыки не проверены'
  }
  el.querySelector('button')!.onclick = stop
  worker.onerror = stop
  worker.onmessage = ({ data: m }) => {
    if (m.progress) {
      el.querySelector('p')!.textContent = 'Проверяем навыки · ' + m.progress + '% весов урока'
      return
    }
    if (m.error) {
      stop()
      el.textContent += ' · ' + m.error
      return
    }
    worker.terminate()
    el.replaceChildren()
    function line(text: string, warn = false) {
      const l = document.createElement('div')
      l.textContent = text
      l.style.cssText = 'font-size:12px;line-height:1.55;color:' + (warn ? '#ffbf83' : '#bcd3de')
      el.append(l)
    }
    line('Локальные проверки · до → после')
    if (!data.tech.includes('skills')) line('Быстрый тест проверяет только возврат с грузом.')
    for (const w of m.warnings) line(w, true)
    const recommended = data.clip
      ? [...m.results].reverse().find((r) => r.after.ok && !r.risk.length)
      : null
    for (const r of m.results) {
      const risk = r.risk.length > 0
      r.training = { risk, summary: r.level + '% · ' + r.lines.join(' · ') }
      line(
        r.level +
          '% изменения' +
          (r.after?.ok != null ? (r.after.ok ? ' · цель достигнута' : ' · цель не достигнута') : '') +
          (risk ? ' · риск потери навыков' : '') +
          (r === recommended ? ' · рекомендуем' : ''),
        risk,
      )
      const details = document.createElement('details')
      const title = document.createElement('summary')
      title.textContent = r.lines[0]
      title.style.cssText = 'cursor:pointer;color:#87c8ec;font-size:12px'
      details.append(title)
      for (const s of r.lines.slice(1)) {
        const row = document.createElement('div')
        row.textContent = s
        row.style.cssText =
          'font-size:12px;line-height:1.55;overflow-wrap:anywhere;color:' +
          (s.startsWith('⚠') ? '#ffbf83' : '#bcd3de')
        details.append(row)
      }
      details.open = risk || m.results.length === 1
      if (r.lines.length === 1) line(r.lines[0], risk)
      else el.append(details)
      if (r.level === 100) ready(r)
      if (m.results.length > 1) {
        const button = document.createElement('button')
        button.textContent = 'Выбрать ' + r.level + '%'
        button.style.cssText =
          'margin:5px 0 10px;padding:5px 12px;border:1px solid #347176;border-radius:8px;color:#72ead8;background:#163534'
        button.onclick = async () => {
          if ((await choose(r)) === false) return
          for (const b of el.querySelectorAll('button'))
            b.style.borderColor = b === button ? '#65f4cf' : '#347176'
        }
        el.append(button)
      }
    }
  }
  worker.postMessage(data)
  return worker
}
