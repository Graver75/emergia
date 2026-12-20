export function loading(text: string, error = false) {
  const screen = document.getElementById('emBoot')
  if (!screen) return
  screen.querySelector('span')!.textContent = text
  screen.toggleAttribute('data-error', error)
  screen.removeAttribute('data-waiting')
  screen.querySelector('a')?.remove()
}
export function waitingForWorld(colony: boolean) {
  const screen = document.getElementById('emBoot')
  if (!screen || screen.hasAttribute('data-waiting')) return
  const title = colony ? 'Лаборатория' : 'Песочница'
  loading(title + ' открыта в другой вкладке. Закрой её, и здесь всё откроется автоматически.')
  screen.setAttribute('data-waiting', '')
  if (colony || location.search.includes('sandbox')) {
    const link = document.createElement('a')
    link.href = './'
    link.textContent = colony ? 'На карту' : 'В главное меню'
    screen.append(link)
  }
}
export function readyToPlay() {
  const screen = document.getElementById('emBoot')
  if (!screen || screen.classList.contains('finished')) return
  if (performance.now() < 550) screen.remove()
  else {
    screen.classList.add('finished')
    screen.inert = true
    setTimeout(() => screen.remove(), 180)
  }
}
