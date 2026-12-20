import { createBrushes } from './brushes'
import type { Snapshot } from '../protocol/snapshot'
import './hud.css'
declare global {
  interface Window {
    studio: {
      dirty?: () => boolean
      open: (name: string) => void
      openNet: (kind: 'tank' | 'species', id: number) => void
    }
  }
}
const paths = {
  catalog: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  edit: 'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4',
  world: 'M2 12h20 M12 2a10 10 0 1 0 .01 0 M12 2C6 7 6 17 12 22C18 17 18 7 12 2',
  monitor: 'M2 12h5l3-9 4 18 3-9h5',
  sun: 'M12 7a5 5 0 1 0 .01 0 M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2',
  moon: 'M20 15A9 9 0 0 1 9 4 9 9 0 1 0 20 15Z',
  focus: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  chart: 'M3 18l6-8 4 4 8-10M3 22h18',
  brush: 'M10 14 19 3q4-1 2 3L12 16M10 14Q5 12 5 17q0 3-3 4 10 1 10-5z',
}
function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[name]}"/></svg>`
}
const hud = document.createElement('div')
hud.id = 'hud'
hud.innerHTML = `<header>
<div id="brand"><svg width="32" height="32" viewBox="0 0 32 32" fill="#55dfc8"><path fill-rule="evenodd" d="M16 1 29 8.5v15L16 31 3 23.5v-15ZM16 5 6.5 10.5v11L16 27l9.5-5.5v-11Z"/><circle cx="16" cy="16" r="5"/></svg>Diep<span>Evolve</span></div>
<nav>${(['catalog', 'edit', 'world', 'monitor'] as const).map((name, i) => `<button data-view="${name}" title="${['Каталог', 'Редактор вида', 'Мир', 'Монитор'][i]}">${icon(name)}<span>${['Каталог', 'Редактор', 'Мир', 'Монитор'][i]}</span></button>`).join('')}</nav>
<div id="context"><span id="env"></span><time></time><button id="theme"></button><button id="focus" title="Скрыть или вернуть панели">${icon('focus')}</button></div></header>
<aside id="stats"><div id="statHead"><strong>${icon('chart')} Рейтинг</strong><button id="brush">${icon('brush')} Кисти</button></div>
<div id="graphs"><div class="tabs"><button>Счёт</button><button>Темп / мин</button><button>Сравнить</button></div><div id="scores"></div></div></aside>`
document.body.append(hud)
const get = (id: string) => hud.querySelector<HTMLElement>(id)!
const body = document.body
for (const button of hud.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  button.onclick = () => {
    const view = button.dataset.view!
    const wasHidden = body.classList.contains('focus')
    body.classList.remove('focus')
    get('#focus').setAttribute('aria-pressed', 'false')
    const close = document.querySelector<HTMLButtonElement>('#dock.catalog:not([hidden]) .icon-x')
    if (view === 'catalog' && close && !wasHidden) close.click()
    else window.studio.open(view)
  }
}
function field(light: boolean) {
  document.documentElement.dataset.field = light ? 'light' : 'dark'
  get('#theme').innerHTML = icon(light ? 'moon' : 'sun')
  get('#theme').title = light ? 'Тёмное поле' : 'Светлое поле'
}
field(localStorage.getItem('arena.field') === 'light')
get('#theme').onclick = () => {
  field(document.documentElement.dataset.field !== 'light')
  localStorage.setItem('arena.field', document.documentElement.dataset.field!)
}
get('#focus').onclick = () => {
  if (body.classList.contains('brush-mode')) get('#brush').click()
  get('#focus').setAttribute('aria-pressed', String(body.classList.toggle('focus')))
}
const brushes = createBrushes(get('#stats'))
get('#brush').onclick = () => {
  const active = body.classList.toggle('brush-mode')
  brushes.toggle(active, current)
  get('#statHead strong').innerHTML = active ? icon('brush') + ' Кисти' : icon('chart') + ' Рейтинг'
  get('#brush').innerHTML = active ? icon('chart') + ' Рейтинг' : icon('brush') + ' Кисти'
  get('#brush').setAttribute('aria-pressed', String(active))
}
let tab = 0,
  last = 0,
  current: Snapshot | undefined
function graph(values: number[], id: number) {
  const min = Math.min(...values),
    range = Math.max(...values) - min
  const points = values
    .map(
      (v, i) =>
        ((i * 240) / (values.length - 1)).toFixed(1) +
        ',' +
        (range ? 32 - (29 * (v - min)) / range : 18).toFixed(1),
    )
    .join(' ')
  return `<svg viewBox="0 0 240 38" preserveAspectRatio="none"><defs><linearGradient id="line${id}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".24"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><polygon points="0,38 ${points} 240,38" fill="url(#line${id})"/><polyline points="${points}" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linejoin="round"/></svg>`
}
function scores(s: Snapshot) {
  const rows = s.species
    .filter((x) => !x.gone)
    .map((x) => {
      const values = window.arena.series(x.index, tab === 1)
      if (!tab) values.push(x.score)
      return { x, values, value: values.at(-1) }
    })
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity))
  get('#scores').replaceChildren(
    ...rows.map(({ x, values, value }, i) => {
      const row = document.createElement('div')
      row.style.color = x.color
      row.innerHTML = `<div><small>${i + 1}</small><b></b><output>${value === undefined ? '—' : Math.abs(value) < 0.05 ? value.toFixed(3).replace(/^-?0\.000$/, '0.0') : value.toFixed(1)}</output></div>${graph(values.length > 1 ? values : [0, 0], x.index)}`
      row.querySelector('b')!.textContent = x.name
      return row
    }),
  )
}
const tabs = hud.querySelectorAll<HTMLButtonElement>('.tabs button')
tabs.forEach(
  (b, i) =>
    (b.onclick = () => {
      tab = i
      tabs.forEach((t, j) => t.setAttribute('aria-pressed', String(i === j)))
      body.classList.toggle('compare', i === 2)
      if (current && i !== 2) scores(current)
    }),
)
tabs[0].click()
export function updateHud(s: Snapshot) {
  current = s
  brushes.update(s)
  get('#env').textContent = s.env.name + ' · ' + s.arena + ' × ' + s.arena
  get('time').textContent =
    Math.floor(s.time / 60) + ':' + String(Math.floor(s.time % 60)).padStart(2, '0')
  if (tab !== 2 && (s.paused || performance.now() - last > 400 || !last)) {
    scores(s)
    last = performance.now()
  }
}
