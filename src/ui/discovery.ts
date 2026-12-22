import { signalInfo as describeSignal } from '../brain/signals'
import { ringFilters, type Kit, type RingFilter } from '../engine/design'

// Presentation state belongs to this page. Only the server profile or live
// expedition can reveal the names. Practice cargo must never change this.
export let migoDiscovered = false
export function setDiscovery(known = false) {
  migoDiscovered = known
}

export function filterName(key: RingFilter) {
  if (!migoDiscovered) {
    if (key === 'migo') return 'Неизвестное существо'
    if (key === 'tentacle') return 'Отростки существа'
    if (key === 'spore') return 'Неизвестный образец'
  }
  return ringFilters[key]
}

export function sampleAmount(count: number) {
  return migoDiscovered ? count + ' ✺' : 'образцы × ' + count
}

export function signalInfo(index: number, source?: Kit['source']) {
  return describeSignal(index, source, migoDiscovered)
}
