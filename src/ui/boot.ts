export function loading(text: string, error = false) {
  const screen = document.getElementById('emBoot')
  if (!screen) return
  screen.querySelector('span')!.textContent = text
  screen.toggleAttribute('data-error', error)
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
