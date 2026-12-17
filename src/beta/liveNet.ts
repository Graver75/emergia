import { create, inspectRecorded, catalogBase } from '../brain/net'
import { networkDetails } from '../protocol/snapshot'
import './liveNet.css'
type Frame = {
  id: number
  version: number
  inputs: [string, number][]
  layers: number[][]
  sensors: { memory?: { values: number[]; keep: number[]; history: number[] } }
}
export function liveNet(
  load: (v: number) => Promise<any>,
  scene: () => any,
  select: (id: number) => void,
) {
  const root = document.createElement('dialog')
  root.id = 'liveNet'
  root.setAttribute('aria-label', 'Монитор сети')
  const iframe = document.createElement('iframe')
  iframe.title = 'Монитор экспедиции'
  root.append(iframe)
  document.body.append(root)
  let frame: Frame | null = null
  let pending: Promise<ReturnType<typeof create>> | undefined,
    version = -1,
    epoch = 0
  const close = () => root.close()
  root.onclose = () => {
    epoch++
    iframe.removeAttribute('src')
    pending = undefined
  }
  iframe.onload = () => {
    if (!root.open) return
    const w = iframe.contentWindow as any
    w.leave = close
    w.switchTank = (id: number) => {
      if (frame?.id === id || !scene().tanks.some((t: any) => t.id === id && t.selectable)) return
      frame = null
      epoch++
      select(id)
    }
    iframe.focus()
    void paint()
  }
  async function paint() {
    const w = iframe.contentWindow as any
    if (!root.open || !frame || !w?.display) return
    const d = frame,
      gen = epoch
    try {
      if (!pending || version !== d.version) {
        version = d.version
        pending = load(version).then((m) => create(m.spec, { seed: 1 }, m.weights))
      }
      const b = await pending
      if (!root.open || epoch !== gen || d !== frame) return
      const ordered = d.inputs.map(([, v]) => v),
        obs = new Float32Array(catalogBase.wires.length)
      b.s.wires.forEach((k, i) => (obs[k] = ordered[i]))
      const memory = d.sensors?.memory
      const inspect = {
        ...networkDetails(b, obs, inspectRecorded(b, ordered, d.layers)),
        title: 'Личная сеть',
        who: String(d.id),
        live: true,
        empty: '',
        memory: memory?.values,
        gates: memory?.keep,
        history: memory?.history,
      }
      const snap = scene()
      const tank = snap.tanks.find((t: any) => t.id === d.id && t.selectable)
      if (!tank) return
      snap.species[tank.species] = {
        index: tank.species,
        name: b.s.name + ' · v' + d.version,
        body: b.s,
        color: snap.species[tank.species].color,
      }
      w.display({ ...snap, speed: 1, inspect }, d.id, snap.tech)
    } catch (error) {
      if (epoch === gen) {
        console.error(error)
        close()
      }
    }
  }
  return {
    open: () => root.open,
    show: () => {
      root.showModal()
      iframe.src = './monitor.html'
    },
    update: (d: Frame | null) => {
      frame = d
      if (d) void paint()
      else close()
    },
  }
}
