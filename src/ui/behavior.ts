import { sections, requires, deliveryPreset, drillPreset } from '../engine/rules'
import { dt } from '../engine/state'
import type { Snapshot } from '../protocol/snapshot'
import type { Spec } from '../brain/net'
import { addSelfLearning } from './selfLearning'
import './lab.css'
const live = new WeakMap<
  HTMLElement,
  { snapshot: Snapshot; self?: ReturnType<typeof addSelfLearning> }
>()
type Design = {
  spec: Pick<Spec, 'outputs' | 'wires' | 'kit'>
  overrides: Record<string, number>
  copy: () => void
}
const presets: Record<string, number[]> = {
  Следовать: [1, 0, 0, 0.5, 0],
  Избегать: [0, 1, 0.5, 0, 0],
  'Держать дистанцию': [0.25, 0, 0, 0, 1],
}
const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '') => {
  const el = document.createElement(tag)
  el.textContent = text
  return el
}
const labels: Record<string, string> = {
  pointProgress: 'К точке / от точки за 100 ед.',
  pointMin: 'Учитывать путь при грузе от',
  searchMax: 'Поощрять поиск при грузе до',
  delivery: 'На базе за единицу груза',
  hurt: 'Голод и отдача за 1 HP',
  hitLoss: 'Урон · множитель',
  healGain: 'Лечение · множитель',
  cruise: 'Ход без материала · теряет HP',
  markerRadius: 'Дистанция, ед.',
  markerBand: 'Допуск, ед.',
  ore: 'Разрушение фрагмента',
  drillProgress: 'Доля работы за фрагмент',
  drillIdle: 'Вхолостую · за секунду',
  drillFull: 'Полный мешок · за секунду',
}
function render(host: HTMLElement, s: Snapshot, draft?: Design, focus?: string) {
  const selfOpen = !!host.querySelector('.self-learning details[open]')
  const open = new Set(
    Array.from(host.querySelectorAll('details[open]'), (d) => d.querySelector('summary')?.textContent),
  )
  if (!draft && host.dataset.rulesEnv !== s.env.id) {
    host.dataset.rulesEnv = s.env.id
    const lesson = s.courseResults.find(r => r.active)
    host.dataset.selected = lesson || s.escort ? '0' : '-1'
    if ((lesson?.goal === 'mining' || s.escort) && s.escort?.mode !== 'follow') open.add('Руда и пила')
  }
  const selected = Number(host.dataset.selected ?? -1)
  const group = s.species.find((x) => x.index === selected && !x.gone)
  if (!group && !draft) host.dataset.selected = '-1'
  const spec = draft?.spec ?? group?.body
  const own = draft?.overrides ?? group?.overrides
  const rows = [...s.sheet.rewards, ...s.sheet.penalties]
  const drilling = Object.entries(drillPreset).filter(([key]) => !spec || !requires(spec, key))
  function drillLabel() {
    const applied = drilling.every(([key, n]) => {
      if (own) return own[key] === n
      const row = rows.find((x) => x.key === key)!
      return row.on && row.value === n
    })
    return applied ? 'Распил ✓' : 'Применить «Распил»'
  }
  host.replaceChildren()
  host.className = 'behavior'
  const head = element('div')
  head.append(element('strong', 'Обучение'))
  if (!draft) {
    const select = element('select')
    select.setAttribute('aria-label', 'Правила обучения')
    select.add(new Option('Весь мир', '-1'))
    for (const g of s.species) if (!g.gone) select.add(new Option(g.name, String(g.index)))
    select.value = String(group?.index ?? -1)
    select.onchange = () => {
      host.dataset.selected = select.value
      render(host, live.get(host)?.snapshot ?? s)
    }
    head.append(select)
  }
  host.append(head)
  if (!draft) {
    const label = element('label', 'Награды и штрафы во всём мире')
    label.className = 'world-reward-toggle'
    const toggle = element('input')
    toggle.type = 'checkbox'
    toggle.checked = s.rewardsEnabled
    toggle.onchange = () => window.arena.send({ op: 'rewardsEnabled', on: toggle.checked })
    label.prepend(toggle)
    host.append(label)
    const snapshot = live.get(host)?.snapshot ?? s
    live.set(host, { snapshot, self: group && addSelfLearning(host, group, selfOpen) })
    if (!group && s.species.some((g) => !g.gone)) {
      const hint = element(
        'small',
        'Чтобы настроить ускоренное самообучение, выберите вид вместо «Весь мир».',
      )
      hint.className = 'self-hint'
      host.append(hint)
    }
    if (group) {
      const rule = element('label', 'Не снижать доставку при передаче опыта')
      rule.className = 'world-reward-toggle'
      const protect = element('input')
      protect.type = 'checkbox'
      protect.dataset.protectDelivery = ''
      protect.checked = group.sharing.protectDelivery
      protect.onchange = () =>
        window.arena.send({ op: 'protectDelivery', index: group.index, on: protect.checked })
      rule.prepend(protect)
      host.append(rule)
      const speedRule = element('label', 'Учитывать время разгрузки · бонус до 20%')
      speedRule.className = 'world-reward-toggle'
      const timed = element('input')
      timed.type = 'checkbox'
      timed.dataset.timedDelivery = ''
      timed.checked = group.sharing.timedDelivery
      timed.disabled = !protect.checked
      timed.onchange = () =>
        window.arena.send({
          op: 'protectDelivery',
          index: group.index,
          on: protect.checked,
          timed: timed.checked,
        })
      speedRule.prepend(timed)
      host.append(speedRule)
    }
  }
  if (draft && spec && !spec.outputs.includes('turn'))
    host.append(element('small', 'Без команды «Поворот» нос всегда направлен вверх карты (270°).'))
  if (
    draft &&
    spec &&
    spec.outputs.includes('turn') &&
    spec.outputs.some((x) => x === 'fx' || x === 'fy') &&
    spec.wires.some((i) => i < 42 || (i >= 60 && i < 87)) &&
    !(spec.wires.includes(56) && spec.wires.includes(57))
  ) {
    const note = element(
      'p',
      'Чтобы связать направление обзора с осями карты, добавьте «нос X» и «нос Y».',
    )
    const copy = element('button', 'Создать копию с ориентацией')
    copy.onclick = draft.copy
    host.append(note, copy)
  }
  if (!draft) host.append(element('small', 'Срабатывания и сумма очков за последние 60 с симуляции'))
  function write(key: string, n: number | null) {
    const row = rows.find((x) => x.key === key)!
    if (own) {
      if (n == null) delete own[key]
      else own[key] = n
      if (group && !draft) window.arena.send({ op: 'rules', index: group.index, key, value: n })
    } else {
      row.on = n !== 0 && n != null
      if (n) row.value = n
      window.arena.send({
        op: 'world',
        group: row.group as 'rewards' | 'penalties',
        key,
        value: row.value,
        on: row.on,
      })
    }
  }
  const source = spec?.kit?.source ?? 'home'
  const canNavigate = !spec || !requires(spec, 'pointProgress')
  const canSearch = !spec || !requires(spec, 'aim')
  const route = element('details')
  route.className = 'route'
  route.open = open.has('Маршрут') || focus === 'Точка' || focus === 'Материал'
  route.append(element('summary', 'Маршрут'))
  const tabs = element('div')
  tabs.className = 'route-tabs'
  const stages = [
    {
      name: 'Материал',
      label: 'Поиск',
      keys: sections.Материал,
      available: true,
      note: 'Порог ограничивает поощрения за движение к материалу и штрафы за уход. Если включён штраф за подбор при полном мешке, на 12/12 поощрения и штрафы за поиск отключаются автоматически.',
    },
    {
      name: 'Точка',
      label: 'Путь',
      keys: sections.Точка.filter((x) => x !== 'delivery'),
      available: canNavigate,
      note: 'Ближе к цели — плюс, дальше — минус. Учитывается только движение юнита. Без порога груза правило действует всегда.',
    },
    {
      name: 'База',
      label: 'Сдача',
      keys: ['delivery'],
      available: true,
      note: 'В радиусе 40 ед. от базы груз сдаётся автоматически. Очки начисляются за фактический объём.',
    },
  ].filter((x) => x.available)
  const active =
    stages.find((x) => x.name === focus) ??
    stages.find((x) => x.name === host.dataset.stage) ??
    stages[0]
  for (const stage of stages) {
    const button = element('button', stage.label)
    button.setAttribute('aria-pressed', String(stage === active))
    button.onclick = () => {
      host.dataset.stage = stage.name
      render(host, s, draft)
    }
    tabs.append(button)
  }
  host.dataset.stage = active.name
  if (spec && canNavigate && canSearch && spec.wires.includes(55) && source === 'home') {
    const applied = Object.entries(deliveryPreset).every(([key, n]) => own?.[key] === n)
    const preset = element('button', applied ? 'Доставка ✓' : 'Применить «Доставка»')
    preset.className = 'route-preset'
    preset.onclick = () => {
      for (const [key, n] of Object.entries(deliveryPreset)) write(key, n)
      render(host, s, draft, 'Материал')
    }
    const reset = element('button', 'Как в мире')
    reset.onclick = () => {
      for (const key of Object.keys(deliveryPreset)) write(key, null)
      render(host, s, draft)
    }
    const actions = element('div')
    actions.className = 'rule-presets'
    actions.append(preset, reset)
    route.append(
      element(
        'p',
        'Набор для вида · до 0,01 груза поощряется поиск, затем путь к базе. Сдача +5 за единицу.',
      ),
      actions,
    )
  } else {
    route.append(
      element(
        'p',
        spec
          ? 'Для набора «Доставка» нужны материал в обзоре, груз и расстояние или направление точки с источником «База».'
          : 'Здесь задаются общие правила. Для набора «Доставка» выберите вид.',
      ),
    )
  }
  const warning = element('small', 'Базы нет. Поставьте её через «Рой → База».')
  warning.dataset.missingBase = ''
  warning.hidden = !!s.home
  route.append(warning, tabs, element('p', active.note))
  if (focus === 'Материал' || focus === 'Точка') route.dataset.focused = 'true'
  const sectionsToShow: Record<string, string[]> = { Маршрут: active.keys, ...sections }
  delete sectionsToShow.Материал
  delete sectionsToShow.Точка
  for (const [name, keys] of Object.entries(sectionsToShow)) {
    if (spec && keys.every((k) => requires(spec, k))) continue
    const box = name === 'Маршрут' ? route : element('details')
    if (box !== route) {
      box.open = open.has(name) || focus === name
      if (focus === name) box.dataset.focused = 'true'
      box.append(element('summary', name))
    }
    if (name === 'Маркер' && (!spec || !requires(spec, 'marker'))) {
      const choices = element('div')
      choices.className = 'rule-presets'
      for (const [label, vals] of Object.entries(presets)) {
        const button = element('button', label)
        button.onclick = () => {
          vals.forEach((v, i) => write(keys[i], v))
          render(host, s, draft, name)
        }
        choices.append(button)
      }
      box.append(choices)
    }
    if (name === 'Руда и пила' && (!spec || spec.outputs.includes('drill'))) {
      box.classList.add('drill-rules')
      const actions = element('div')
      actions.className = 'rule-presets'
      const apply = element('button', drillLabel())
      apply.className = 'drill-preset'
      apply.onclick = () => {
        for (const [key, amount] of drilling) write(key, amount)
        render(host, s, draft, name)
      }
      actions.append(apply)
      if (own) {
        const reset = element('button', 'Как в мире')
        reset.onclick = () => {
          for (const key of keys) write(key, null)
          render(host, s, draft, name)
        }
        actions.append(reset)
      }
      box.append(
        actions,
        element(
          'p',
          'Пила разбивает фрагмент за 0,6 с на полной мощности. Очки за работу делятся по вкладу. Бонус за разрушение получает тот, кто закончил.',
        ),
      )
      if (spec) {
        const missing = [
          !spec.wires.includes(113) && '«Руда под пилой» для контакта',
          !spec.wires.includes(111) && '«Нагрев пилы» для охлаждения',
          !spec.wires.includes(55) && '«Заполнение мешка» для возврата',
        ].filter(Boolean)
        if (missing.length) box.append(element('small', 'Можно добавить ' + missing.join(', ') + '.'))
      }
    }
    for (const key of keys) {
      const item = rows.find((x) => x.key === key)!
      const reason = spec ? requires(spec, key) : ''
      const line = element('div')
      line.className = 'rule-line'
      line.dataset.rule = key
      const unit = ['markerRadius', 'markerBand', 'pointMin', 'searchMax'].includes(key)
      const sign = key === 'pointProgress' ? '±' : unit ? '' : item.group === 'penalties' ? '−' : '+'
      const label = labels[key] ?? item.label
      const accessibleLabel = name === 'Руда и пила' ? label : item.label
      const title = element('span', sign + ' ' + label)
      line.append(title)
      if (reason) continue
      const mode = element('select')
      mode.setAttribute('aria-label', accessibleLabel + ' · источник')
      if (own) mode.add(new Option('Мир', 'inherit'))
      mode.add(new Option(own ? 'Своё' : 'Вкл', 'own'))
      mode.add(new Option('Выкл', 'off'))
      const inherited = !!own && own[key] == null
      const value = own?.[key] ?? (item.on ? item.value : 0)
      mode.value = inherited ? 'inherit' : value ? 'own' : 'off'
      const input = element('input')
      input.type = 'range'
      input.min = String(item.min)
      input.max = String(item.max)
      input.step = String(item.step)
      input.value = String(value || item.value)
      input.setAttribute('aria-label', accessibleLabel)
      const output = element('output', String(value))
      const stat = element('small')
      if (!unit && !draft) stat.dataset.total = key
      input.oninput = () => {
        output.textContent = input.value
        mode.value = input.valueAsNumber ? 'own' : 'off'
        write(key, input.valueAsNumber)
        const drill = box.querySelector<HTMLButtonElement>('.drill-preset')
        if (drill) drill.textContent = drillLabel()
        const button = host.querySelector<HTMLButtonElement>('.route-preset')
        if (button)
          button.textContent = Object.entries(deliveryPreset).every(([k, n]) => own?.[k] === n)
            ? 'Доставка ✓'
            : 'Применить «Доставка»'
      }
      mode.onchange = () => {
        write(
          key,
          mode.value === 'inherit' ? null : mode.value === 'off' ? 0 : input.valueAsNumber || item.step,
        )
        render(host, s, draft)
      }
      line.append(mode, input, output, stat)
      box.append(line)
      if (key === 'drillIdle')
        box.append(element('small', 'Без контакта с жилой. На половине мощности штраф вдвое меньше.'))
      if (key === 'drillOverheat')
        box.append(element('small', 'Один раз при нагреве до 100%. Охлаждение без штрафа.'))
      if (key === 'drillFull')
        box.append(
          element(
            'small',
            'На 12/12 распил руды штрафуется по мощности и все бонусы за руду отключаются. Для прокладки тоннелей выключи этот штраф.',
          ),
        )
      if (key === 'fullPickup')
        box.append(
          element(
            'small',
            'При включённом штрафе на 12/12 отключаются бонусы и штрафы за поиск материала, включая потерю HP. За попытку подбора штраф начисляется один раз за касание каждого кусочка, даже при автолечении.',
          ),
        )
    }
    host.append(box)
  }
  if (!draft) update(host, live.get(host)!.snapshot)
}
function update(host: HTMLElement | null, s: Snapshot) {
  const toggle = host?.querySelector<HTMLInputElement>('.world-reward-toggle input')
  if (toggle) toggle.checked = s.rewardsEnabled
  if (!host) return
  const warning = host.querySelector<HTMLElement>('[data-missing-base]')
  if (warning) warning.hidden = !!s.home
  const selected = Number(host.dataset.selected ?? -1)
  const group = s.species.find((g) => g.index === selected && !g.gone)
  const current = live.get(host)
  if (current) {
    const changedWorld = s.env.id !== current.snapshot.env.id
    current.snapshot = s
    if (changedWorld || (selected !== -1 && !group)) {
      host.dataset.selected = '-1'
      return render(host, s)
    }
    if (group) current.self?.(s, group)
  }
  const protect = host.querySelector<HTMLInputElement>('[data-protect-delivery]')
  if (protect) protect.checked = group?.sharing.protectDelivery ?? true
  const timed = host.querySelector<HTMLInputElement>('[data-timed-delivery]')
  if (timed) {
    timed.checked = group?.sharing.timedDelivery ?? true
    timed.disabled = !protect?.checked
  }
  for (const label of host.querySelectorAll<HTMLElement>('[data-total]')) {
    const key = label.dataset.total!
    let sum = 0,
      count = 0
    for (const g of s.species)
      if (!g.gone && (selected === -1 || selected === g.index)) {
        sum += g.totals[key]?.sum ?? 0
        count += g.totals[key]?.count ?? 0
      }
    const continuous = ['drillProgress', 'drillFull', 'drillIdle'].includes(key)
    const amount = continuous ? (count * dt).toFixed(2) + ' с' : count + ' ×'
    const text = count ? amount + '  ·  ' + (sum > 0 ? '+' : '') + sum.toFixed(3) : 'Нет начислений'
    if (label.textContent !== text) label.textContent = text
  }
}
Object.assign(window, { behavior: { render, update } })
