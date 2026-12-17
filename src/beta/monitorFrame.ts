import '../ui/perception'
import '../../web/studio.js'
import '../ui/panel.css'
import '../ui/hud.css'
import '../ui/sensors.css'
import './monitorFrame.css'

const w = window as any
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
w.display = (snap: any, id: number, tech: string[]) => {
  const watch = { kind: 'tank', id, species: snap.tanks.find((t: any) => t.id === id)?.species }
  w.colonyLimits = { ids: tech }
  if (lastId !== id) {
    lastId = id
    w.monitor.show(watch)
  }
  w.monitor.sync(snap, watch)
}
