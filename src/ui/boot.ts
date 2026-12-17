export function loading(text: string, error = false) {
  const screen = document.getElementById('emBoot')
  if (!screen) return
  screen.querySelector('span')!.textContent = text
  screen.toggleAttribute('data-error', error)
}
export function readyToPlay() {
  document.getElementById('emBoot')?.remove()
}
