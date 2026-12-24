import type { Snapshot } from '../protocol/snapshot'
import { cosIcon } from './cosmos'

/** One toolbar for pointer dragging, tap-to-select and keyboard selection.
 * Painting stays in the renderer so a stroke uses the current camera and grid. */
export function createBrushes(host: HTMLElement) {
  const panel = document.createElement('section')
  panel.id = 'labBrushes'
  panel.hidden = true
  panel.innerHTML = `
    <label class="cos-label" for="brushWorld">Учебная среда</label>
    <select id="brushWorld"></select>
    <label>Среда включена<input type="checkbox"></label>
    <div><button data-add="empty">${cosIcon('plus', 16)}Пустая среда</button>
    <button data-add="arena" hidden>Арена</button></div>
    <details><summary>Другие среды</summary><div id="otherWorlds"></div></details>
    <strong class="cos-label">Инструменты</strong>
    <div id="brushGrid"></div>
    <p id="brushHelp"></p>
    <button id="brushScenario">${cosIcon('adjust', 16)}Редактор сценариев</button>
    <button id="brushChart" hidden>${cosIcon('map',16)}Создать по разведке</button>
    <button id="brushSettings">${cosIcon('adjust', 16)}Настройки мира</button>`
  host.append(panel)
  const grid = panel.querySelector<HTMLElement>('#brushGrid')!
  const select = panel.querySelector('select')!
  const power = panel.querySelector('input')!
  const others = panel.querySelector<HTMLElement>('#otherWorlds')!
  const help = panel.querySelector('p')!
  panel.querySelector<HTMLButtonElement>('#brushScenario')!.onclick = () =>
    (window as any).openDiagnosticScenario({ title: 'Сценарии' })
  const send = (args: { key?: string; enabled?: boolean; add?: string; name?: string }) =>
    window.arena.send({ op: 'env', ...args })
  select.onchange = () => send({ key: select.value })
  power.onchange = () => send({ key: select.value, enabled: power.checked })
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-add]')) {
    b.onclick = () =>
      send({ add: b.dataset.add, name: b.dataset.add === 'empty' ? 'Пустая' : undefined })
  }
  panel.querySelector<HTMLButtonElement>('#brushSettings')!.onclick = () => window.studio.open('world')
  let signature = ''
  function active() {
    const { tool, index } = window.arena.brushState()
    for (const button of grid.querySelectorAll('button')) {
      button.setAttribute(
        'aria-pressed',
        String(
          button.dataset.tool === tool && (tool !== 'tank' || Number(button.dataset.index) === index),
        ),
      )
    }
    help.textContent =
      tool === 'lure'
        ? 'Веди курсор по карте. Юниты увидят приманку как частицу материала. Esc выключит её.'
        : 'Перетащи объект на карту или выбери инструмент и нажми на поле. Для наблюдения выбери «Осмотр».'
  }
  function toolButton(kind: string, title: string, icon: string, color: string, index = 0) {
    const b = document.createElement('button')
    b.type = 'button'
    b.dataset.tool = kind
    b.dataset.index = String(index)
    b.innerHTML = cosIcon(icon, 22)
    b.style.setProperty('--ink', color)
    const span = document.createElement('span')
    span.textContent = title
    b.title = title
    b.append(span)
    function choose() {
      window.arena.pickBrush(kind, index)
      active()
    }
    b.onclick = choose
    b.onpointerdown = (e) => {
      if (e.button !== 0) return
      choose()
      if (kind === 'look' || kind === 'lure') return
      b.setPointerCapture(e.pointerId)
      b.onpointerup = (up) => {
        b.onpointerup = null
        const view = document.querySelector('#view')!
        if (document.elementFromPoint(up.clientX, up.clientY) !== view) return
        const rect = view.getBoundingClientRect()
        window.arena.dropBrush(up.clientX - rect.left, up.clientY - rect.top)
      }
      b.onpointercancel = () => {
        b.onpointerup = null
      }
    }
    grid.append(b)
  }
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && !panel.hidden) queueMicrotask(active)
  })
  function update(s: Snapshot) {
    if (panel.hidden) return
    const cap = window.colonyLimits
    const species = s.species.filter((x) => !x.gone)
    const key = JSON.stringify([
      s.envs,
      s.env.id,
      cap?.ids,
      species.map((x) => [x.name, x.color, x.index]),
    ])
    if (signature === key) return
    signature = key
    window.arena.clearBrush()
    select.replaceChildren(...s.envs.map((env) => new Option(env.name, env.id)))
    select.value = s.env.id
    power.checked = !!s.envs.find((env) => env.id === select.value)?.on
    panel.querySelector<HTMLButtonElement>('[data-add="arena"]')!.hidden =
      !!cap || s.envs.some((env) => env.id === 'arena')
    others.replaceChildren()
    const parallel = !cap || cap.ids.includes('parallel')
    const count = s.envs.filter(env => env.id !== s.env.id && env.on).length
    panel.querySelector('summary')!.textContent = count ? `Другие среды · в фоне ${count}` : 'Другие среды · фон выключен'
    if (parallel && s.envs.length > 1)
      others.append('Отметь среды для совместного запуска. При переходе в отмеченную среду или перезагрузке её фоновый запуск отключится.')
    for (const env of s.envs) {
      if (env.id === s.env.id) continue
      const label = document.createElement('label')
      const box = document.createElement('input')
      box.type = 'checkbox'
      box.checked = parallel && env.on
      box.disabled = !parallel
      box.onchange = () => send({ key: env.id, enabled: box.checked })
      label.append(env.name, box)
      others.append(label)
    }
    panel.querySelector('details')!.hidden = !others.childElementCount
    if (!parallel)
      others.append('Одновременно запускать миры можно после исследования «Параллельные опыты».')
    grid.replaceChildren()
    toolButton('look', 'Осмотр', 'eye', 'var(--cos-t)')
    for (const x of species) toolButton('tank', x.name, 'hex', x.color, x.index)
    toolButton('material', 'Материал', 'box', 'var(--cos-g)')
    toolButton('lure', 'Приманка', 'aim', 'var(--cos-b)')
    if (!cap || cap.ids.includes('walls')) toolButton('wall', 'Стена', 'grid', 'var(--cos-b)')
    toolButton('ore', 'Руда', 'layer', '#ffab61')
    toolButton('erase', 'Ластик', 'cross', 'var(--cos-r)')
    active()
  }
  return {
    update,
    toggle(on: boolean, s?: Snapshot) {
      panel.hidden = !on
      if (s && on) update(s)
      if (!on) window.arena.clearBrush()
      if (on) active()
    },
  }
}
