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
  live = false,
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
      (live ? '' : ' · ' + p.steps + ' обновлений сети') +
      (p.keep ? ' · доля прежних примеров ' + p.keep + '%' : '') +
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
    if (!live && has('repeat')) number('steps', 'Обновлений ', 1, 5000, 1)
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
    if (!data.clip) {
      showLabAudit(el, m, choose, ready)
      return
    }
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

type AuditChoice = {
  level: number
  risk: string[]
  lines: string[]
  delivery: { before: number; after: number; total: number }
  training?: { risk: boolean; summary: string }
}

function showLabAudit(
  el: HTMLElement,
  { results, warnings }: { results: AuditChoice[]; warnings: string[] },
  choose: (choice: AuditChoice) => unknown,
  ready: (choice: AuditChoice) => void,
) {
  const first = results.find((r) => r.level === 100)!
  let applied = first
  const best = results
    .filter((r) => !r.risk.length && r.delivery.after >= r.delivery.before)
    .sort((a, b) => b.delivery.after - a.delivery.after || a.level - b.level)[0]
  const names: Record<number, string> = {
    100: 'Полностью',
    75: 'Три четверти',
    50: 'Половину',
    25: 'Четверть',
  }
  el.className = 'lab-audit'
  el.innerHTML = `
    <div class="audit-title"><b>Возврат с грузом</b><span></span></div>
    <div class="delivery-score"><div>До показа<b></b></div>→<div>После показа<b></b></div></div>
    <p>Сколько раз юнит с полным мешком успел доставить груз на базу за 7 секунд.</p>
    <section><b>Сколько изменений оставить?</b>
    <p>100% сохраняет все изменения весов. При 50% сеть получает половину каждой поправки.</p>
    <div class="strengths"></div><p class="advice"></p><button class="apply"></button></section>
    <p class="audit-risk" role="status"></p><details><summary>Все проверки и сигналы</summary></details>`
  const block = el.querySelector('section')!
  block.hidden = results.length === 1
  const details = el.querySelector('details')!
  const apply = el.querySelector<HTMLButtonElement>('.apply')!
  const options = el.querySelector('.strengths')!
  const risk = el.querySelector<HTMLElement>('.audit-risk')!
  const advice = el.querySelector('.advice')!
  const rows = el.querySelectorAll('.delivery-score b')
  const score = (n: number) => n + ' из ' + first.delivery.total
  rows[0].textContent = score(first.delivery.before)
  let current = first
  const paint = () => {
    rows[1].textContent = score(current.delivery.after)
    el.querySelector('.audit-title span')!.textContent =
      current === applied ? 'На карте' : 'Предпросмотр'
    const gain = current.delivery.after - current.delivery.before
    rows[1].className = gain < 0 ? 'lower' : gain > 0 ? 'higher' : ''
    Array.from(options.children).forEach((btn, i) =>
      btn.setAttribute('aria-pressed', String(results[i] === current)),
    )
    advice.textContent = best
      ? 'При ' +
        best.level +
        '% юнит справился в ' +
        score(best.delivery.after) +
        ' стартах. Это самая мягкая поправка с таким результатом без замеченных потерь навыков.'
      : 'Сравни результаты. Безопасный вариант подобрать не удалось.'
    risk.textContent = current.risk.length ? 'Есть риск потерять навык · ' + current.risk.join(', ') : ''
    risk.hidden = !current.risk.length
    apply.disabled = current === applied
    apply.textContent =
      current === applied
        ? 'Применено · ' + current.level + '%'
        : 'Оставить ' + current.level + '% изменений'
    details.replaceChildren(details.firstElementChild!)
    for (const text of [...current.lines, ...warnings]) {
      const row = document.createElement('p')
      row.textContent = text
      if (text.startsWith('⚠') || warnings.includes(text)) row.className = 'caution'
      details.append(row)
    }
  }
  for (const r of results) {
    r.training = { risk: !!r.risk.length, summary: r.level + '% · ' + r.lines.join(' · ') }
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.innerHTML = '<span></span><small></small><i></i><b></b>'
    btn.firstElementChild!.textContent = names[r.level]
    btn.querySelector('small')!.textContent = r.level + '%'
    const { after, total } = r.delivery
    btn.querySelector('i')!.style.setProperty('--wins', (after / total) * 100 + '%')
    btn.querySelector('i')!.style.setProperty('--trials', String(total))
    btn.lastElementChild!.textContent = after + '/' + total
    btn.classList.toggle('caution', !!r.risk.length || after < r.delivery.before)
    btn.setAttribute('aria-label', 'Выбрать ' + r.level + '% · ' + score(after) + ' доставок')
    btn.onclick = () => {
      current = r
      paint()
    }
    options.append(btn)
  }
  apply.onclick = async () => {
    const choice = current
    if (choice === applied) return
    apply.disabled = true
    for (const button of options.querySelectorAll('button')) button.disabled = true
    try {
      if ((await choose(choice)) !== false) applied = choice
    } finally {
      for (const button of options.querySelectorAll('button')) button.disabled = false
      paint()
    }
  }
  ready(first)
  paint()
}
