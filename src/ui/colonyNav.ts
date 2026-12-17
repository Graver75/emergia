import './colonyNav.css'

export function colonyNav(lab: boolean) {
  const root = document.createElement('div')
  root.id = 'colonyBar'
  root.innerHTML = `<strong><svg width="26" height="28" viewBox="0 0 26 28" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M13 2 24 8V20L13 26 2 20V8Z"/><circle fill="currentColor" cx="13" cy="14" r="3"/></svg>EMERGIA</strong>
 <nav id="colonyNav" aria-label="Разделы колонии">
 <button id="openMap">Карта</button><button id="openLab">Лаборатория</button><button id="openTech">Исследования</button></nav>
 <div class="colony-meta"><span id="network" role="status"></span><b title="Материал на базе">◆ <span id="balance">—</span></b>
 <details><summary aria-label="Настройки" title="Настройки">⚙</summary><div><a href="./index.html?sandbox" target="_blank" rel="noopener">Песочница ↗</a><small>Свободная игра в отдельной вкладке</small></div></details></div>`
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
