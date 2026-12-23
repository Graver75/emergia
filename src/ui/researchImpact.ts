import { starter } from '../beta/policy'
import { capacity, emptyUsage, swarmBudget } from '../beta/swarm'
import { sizeRadii } from '../beta/tree'
import type { Spec } from '../brain/net'
import { stats } from '../engine/design'
import { cosIcon } from './cosmos'
import { server, type Catalog, type Node as Version } from './speciesStore'

// Preview one change on the actual model. Earlier tiers never downgrade a better setting.
const changes: Record<string, (s: Spec) => void> = {}
const settings = {
  hull: { mass1: 8, mass2: 6, bio: 5, heavy: 24 },
  radius: sizeRadii,
  core: { core1: 2500, core2: 9000 },
  thrust: { thrust1: 375, thrust2: 450 },
  ring: { r1: 120, r2: 240, r3: 320, r4: 400 },
  hz: { hz: 20, hz2: 30 },
}
const labels = {
  hull: 'Масса корпуса',
  radius: 'Радиус',
  core: 'Ядро',
  thrust: 'Тяга',
  ring: 'Обзор',
  hz: 'Задано, Гц',
}
const fields = Object.keys(settings) as (keyof typeof settings)[]
for (const key of fields) {
  const values = settings[key]
  for (const [id, value] of Object.entries(values)) {
    const set = key === 'radius' || (key === 'hull' && id !== 'heavy') ? Math.min : Math.max
    changes[id] = (s) => {
      s.kit![key] = set(s.kit![key], value)
    }
  }
}
for (const armor of ['front', 'round', 'heavy'] as const)
  changes[armor + 'Armor'] = (s) => {
    s.kit!.armor = armor
  }
for (const id of ['turn', 'gun', 'drill', 'drillPower', 'pickup', 'heal', 'boost']) {
  changes[id] = (s) => {
    const add = (output: string) => {
      if (!s.outputs.includes(output)) s.outputs.push(output)
    }
    if (id === 'drillPower') add('drill')
    add(id === 'gun' ? 'fire' : id)
  }
}

function percentChange(before: number, after: number) {
  if (before === after) return 0
  return before ? ((after - before) / before) * 100 : null
}

function deltaLabel(delta: number | null) {
  if (delta === null) return '<span title="При исходном нуле процент не определён">—</span>'
  if (!delta) return '0%'
  const magnitude = Math.abs(delta).toFixed(1)
  const value = magnitude === '0.0' ? '&lt;0,1' : magnitude.replace('.', ',')
  return `<span class="impact-delta ${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '+' : '−'}${value}%</span>`
}

function comparison(id: string, source: Spec, tech: string[]) {
  const spec = structuredClone(source)
  changes[id](spec)
  const before = stats(source)
  const after = stats(spec)
  const rows: [string, number, number][] = [
    ['Скорость', before.speed, after.speed],
    ['Ускорение', before.acceleration, after.acceleration],
    ['Энергия', before.energy, after.energy],
    ['Масса', before.mass, after.mass],
    ['Вычисления', before.load, after.load],
    ['Частота, Гц', before.hz, after.hz],
  ]
  const field = fields.find((k) => Object.hasOwn(settings[k], id))
  if (field && field !== 'hz') rows.push([labels[field], source.kit![field], spec.kit![field]])
  let fleet = ''
  if (field === 'radius') {
    const budget = swarmBudget([...tech, 'pop7'])
    const count = (unit: typeof before) => capacity(budget, emptyUsage, 0, unit).count
    fleet = `<div class="impact-fleet">
      <span>С «Расширением VII»<small>С текущими бонусами роя</small></span>
      <b>${count(before)} → ${count(after)} из ${budget.count}</b>
    </div>`
  }
  const changed = rows.some(([, a, b]) => a !== b)
  const note =
    /^r[1-4]$/.test(id) && !before.sensors.some((s) => s.key === 'ring' && s.count)
      ? 'Ближний круг не подключён к этой сети.'
      : after.load > after.core
        ? 'Мощности ядра не хватает для этой схемы.'
        : after.hz < spec.kit!.hz
          ? 'Частота ограничена мощностью ядра.'
          : !changed
            ? 'Расчётные показатели останутся прежними.'
            : ''
  return `<table class="tech-impact${changed ? '' : ' same'}">
    <thead><tr><th scope="col">Параметр</th><th scope="col">Было</th><th scope="col">Станет</th><th scope="col" title="Изменение относительно исходного значения">± %</th></tr></thead>
    <tbody>${rows
      .map(
        ([label, a, b]) => `<tr class="${a === b ? 'same' : ''}"><th scope="row">${label}</th><td>${a.toFixed(1)}</td>
      <td class="${a === b ? '' : 'changed'}">${b.toFixed(1)}</td><td>${deltaLabel(percentChange(a, b))}</td></tr>`,
      )
      .join('')}</tbody>
  </table>${fleet}${note ? '<small>' + note + '</small>' : ''}`
}

export function setupImpact() {
  const root = document.createElement('div')
  root.className = 'impact-preview'
  root.innerHTML = `<strong>${cosIcon('chart', 15)} Эффект для вида<button type="button" class="impact-toggle" aria-expanded="false">Все параметры</button></strong>
    <div class="impact-source">
      <label>Вид<select id="impactFamily"></select></label>
      <label>Версия<select id="impactVersion"></select></label>
    </div><div class="impact-values" aria-live="polite"></div>`
  const toggle = root.querySelector<HTMLButtonElement>('.impact-toggle')!
  toggle.onclick = () => {
    const expanded = root.classList.toggle('show-all')
    toggle.setAttribute('aria-expanded', String(expanded))
    toggle.textContent = expanded ? 'Только изменения' : 'Все параметры'
  }
  const families = root.querySelector<HTMLSelectElement>('#impactFamily')!
  const versions = root.querySelector<HTMLSelectElement>('#impactVersion')!
  const output = root.querySelector<HTMLElement>('.impact-values')!
  const groups = new Map<string, Version[]>()
  let unlocked: string[] = []
  let tech = '',
    key = '',
    revision = 0

  function update(save = false) {
    const selected = groups.get(families.value)?.find((n) => n.id === versions.value)
    if (save && selected) {
      try {
        localStorage.setItem(key, selected.id)
      } catch {
        /* Session only. */
      }
    }
    output.innerHTML = comparison(tech, selected?.spec ?? starter.spec, unlocked)
  }
  function fillVersions(saved?: string) {
    const nodes = groups.get(families.value) ?? []
    versions.replaceChildren()
    for (const n of nodes) {
      const status = n.arch ? 'архив' : n.pub === 0 ? 'заводская' : n.active ? 'опубликована' : ''
      versions.add(new Option(['v' + n.num, n.spec.name, status].filter(Boolean).join(' · '), n.id))
    }
    versions.value =
      (nodes.find((n) => n.id === saved) ?? nodes.find((n) => !n.arch) ?? nodes[0])?.id ?? ''
  }
  families.onchange = () => {
    fillVersions()
    update(true)
  }
  versions.onchange = () => update(true)
  async function load(storageKey: string) {
    const token = ++revision
    key = storageKey
    groups.clear()
    families.replaceChildren(new Option('Загрузка…'))
    versions.replaceChildren()
    families.disabled = versions.disabled = true
    output.textContent = ''
    try {
      const data: Catalog = await server()
      if (token !== revision) return
      let saved: string | null = null
      try {
        saved = localStorage.getItem(key)
      } catch {
        /* Session only. */
      }
      const selected = data.nodes.find((n) => n.id === saved) ?? data.nodes.find((n) => n.pub === 0)
      for (const n of data.nodes) {
        if (!n.spec.kit) continue
        if (!groups.has(n.family)) groups.set(n.family, [])
        groups.get(n.family)!.push(n)
      }
      for (const nodes of groups.values()) nodes.sort((a, b) => b.num - a.num)
      const list = data.families
        .filter((f) => groups.has(f.id))
        .sort(
          (a, b) =>
            Number(!!a.arch) - Number(!!b.arch) ||
            Number(!!b.fav) - Number(!!a.fav) ||
            a.name.localeCompare(b.name, 'ru'),
        )
      if (!list.length) throw Error()
      families.replaceChildren()
      const seen = new Map<string, number>()
      for (const f of list) {
        const order = (seen.get(f.name) ?? 0) + 1
        seen.set(f.name, order)
        const label =
          (f.fav ? '★ ' : '') + f.name + (order > 1 ? ' · ' + order : '') + (f.arch ? ' · архив' : '')
        families.add(new Option(label, f.id))
      }
      if (selected && groups.has(selected.family)) families.value = selected.family
      fillVersions(selected?.id)
      families.disabled = versions.disabled = false
    } catch {
      if (token !== revision) return
      families.replaceChildren(new Option('Курьер'))
      versions.replaceChildren(new Option('Заводская'))
      const retry = document.createElement('button')
      retry.textContent = 'Загрузить мои виды'
      retry.onclick = () => {
        retry.remove()
        void load(key)
      }
      root.append(retry)
    }
    update()
  }
  return {
    reset() {
      revision++
      key = ''
      root.querySelector(':scope > button')?.remove()
    },
    display(host: HTMLElement, id: string, scope: string, ids: string[]) {
      if (!changes[id]) return
      tech = id
      unlocked = ids
      host.append(root)
      const storageKey = 'research-example:' + scope
      if (key !== storageKey) void load(storageKey)
      else if (!families.disabled || output.innerHTML) update()
    },
  }
}
