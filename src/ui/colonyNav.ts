import './cosmos.css'
import './colonyNav.css'
import { cosIcon } from './cosmos'

export function colonyNav(lab: boolean) {
  const root = document.createElement('div')
  root.id = 'colonyBar'
  root.innerHTML = `<strong><img alt="" src="./emergia.svg" width="35" height="35">EMERGIA</strong>
 <nav id="colonyNav" aria-label="Разделы колонии">
 <button id="openMap">${cosIcon('map')}Карта</button><button id="openLab">${cosIcon('lab')}Лаборатория</button><button id="openTech">${cosIcon('tech')}Исследования</button></nav>
 <div class="colony-meta"><span id="network" role="status"></span><b title="Материал на базе">◆ <span id="balance">—</span></b>
 <details><summary aria-label="Настройки" title="Настройки">${cosIcon('settings', 21)}</summary><div><a href="./index.html?sandbox" target="_blank" rel="noopener">Песочница ↗</a><small>Свободная игра в отдельной вкладке</small></div></details></div>`
  document.body.prepend(root)
  document.body.classList.add(lab ? 'gameLab' : 'gameMap')
  const menu = root.querySelector('details')!
  document.addEventListener('pointerdown', (e) => {
    if (!menu.contains(e.target as Node)) menu.open = false
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') menu.open = false
  })
  function active(id: string) {
    root
      .querySelectorAll('button')
      .forEach((b) => b.setAttribute('aria-current', b.id === id ? 'page' : 'false'))
    document.title = 'Emergia · ' + document.getElementById(id)!.textContent
  }
  active(lab ? 'openLab' : 'openMap')
  return { active, root }
}
