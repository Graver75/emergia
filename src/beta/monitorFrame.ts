import '../ui/perception'
import { setDiscovery } from '../ui/discovery'
import '../../web/studio.js'
import '../ui/panel.css'
import '../ui/hud.css'
import '../ui/sensors.css'
import '../ui/cosmos.css'
import '../ui/cosmosMonitor.css'
import { cosIcon } from '../ui/cosmos'
import './monitorFrame.css'
import '../ui/decisionLab'

const w = window as any
w.monitor.icon = cosIcon
let lastId = -1
w.studio = {
  open: () => w.leave?.(),
  openNet: (kind: string, id: number) => {
    if (kind === 'tank') w.switchTank?.(id)
  },
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    w.leave?.()
  }
})
type Telemetry = {
  tick?: number
  decision?: number
  speed: number
  contact?: boolean
  systems?: [string, string][]
}
const systems = document.createElement('div')
systems.className = 'radar-systems'
const status = document.createElement('span')
status.className = 'decision-status'
let lastTick: number | undefined
let lastUpdate = 0
let timeout = 0
function check() {
  const stale = performance.now() - lastUpdate >= 2000
  const live = document.querySelector('.live')
  if (stale && live) {
    live.classList.add('off')
    const label = live.querySelector('.live-text')
    if (label) label.textContent = 'НЕТ ДАННЫХ'
    status.textContent = 'Последний кадр · ждём сервер'
  } else if (!stale)
    timeout = window.setTimeout(check, Math.max(100, 2050 - (performance.now() - lastUpdate)))
}
w.display = (snap: any, id: number, tech: string[], data?: Telemetry) => {
  setDiscovery(!!snap.migoDiscovered)
  const watch = { kind: 'tank', id, species: snap.tanks.find((t: any) => t.id === id)?.species }
  w.colonyLimits = { ids: tech }
  if (lastId !== id) {
    lastId = id
    lastTick = undefined
    w.monitor.show(watch)
  }
  w.monitor.sync(snap, watch)
  if (!data) return
  if (!systems.isConnected) document.querySelector('.radar-panel')?.append(systems)
  systems.hidden = !data.systems?.length
  const summary = data.systems?.map(([key, text]) => key + ' ' + text).join('　') ?? ''
  if (systems.textContent !== summary) systems.textContent = summary
  if (!status.isConnected) document.querySelector('.mon-head .live')?.before(status)
  if (data.tick === undefined || lastTick !== data.tick) {
    lastTick = data.tick
    lastUpdate = performance.now()
    clearTimeout(timeout)
    timeout = window.setTimeout(check, 2050)
  }
  status.textContent = [
    data.decision == null ? '' : 'Решение №' + data.decision,
    'Скорость ' + data.speed.toFixed(1),
    data.contact ? 'Контакт с корпусом' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  status.classList.toggle('touching', !!data.contact)
  if (performance.now() - lastUpdate >= 2000) requestAnimationFrame(check)
}
