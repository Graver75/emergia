import { create, inspectRecorded, catalogBase } from '../brain/net'
import { networkDetails } from '../protocol/snapshot'
import './liveNet.css'
import { bindMonitor } from '../analysis/monitor'
import { systemsReadout } from '../ui/livingView'
import { mergeTrace, nearby, type DecisionTrace } from '../analysis/telemetry'
type Frame = {
  trace?: DecisionTrace
  id: number
  version: number
  versionLabel: string
  tick?: number
  decision?: number
  speed: number
  contact?: boolean
  inputs: [string, number][]
  prior?: number[]
  layers: number[][]
  sensors: {
    memory?: { values: number[]; keep: number[]; history: number[] }
    actions?: { key: string; value: number }[]
  }
  material: number
  hp: number
  spores?: number
  healed?: number
  gunHeat?: number
  drillHeat?: number
  drillLocked?: boolean
  gunLocked?: boolean
}
export function liveNet(
  load: (v: number) => Promise<any>,
  scene: () => any,
  select: (id: number) => void,
) {
  const root = document.createElement('dialog')
  root.id = 'liveNet'
  root.setAttribute('aria-label', 'Монитор сети')
  let iframe: HTMLIFrameElement | undefined
  let timer = 0,
    loaded = false
  const screen = document.createElement('div')
  screen.className = 'net-loading'
  const message = document.createElement('p')
  const back = document.createElement('button')
  back.textContent = 'Вернуться на карту'
  back.onclick = () => root.close()
  screen.append(message, back)
  root.append(screen)
  function fail() {
    if (!root.open) return
    clearTimeout(timer)
    loaded = false
    screen.hidden = false
    message.textContent = 'Не удалось открыть монитор сети. Вернись на карту и попробуй ещё раз.'
    back.focus()
  }
  document.body.append(root)
  let frame: Frame | null = null
  let history: DecisionTrace | undefined
  let pending: Promise<ReturnType<typeof create>> | undefined,
    version = -1,
    epoch = 0
  const close = () => root.close()
  root.onclose = () => {
    if (root.open) return
    epoch++
    clearTimeout(timer)
    loaded = false
    root.classList.remove('in-experiment')
    iframe?.remove()
    iframe = undefined
    pending = undefined
    history = undefined
  }
  function mount() {
    if (root.open) return
    screen.hidden = false
    message.textContent = 'Подключаем монитор сети…'
    loaded = false
    root.showModal()
    iframe?.remove()
    const current = (iframe = document.createElement('iframe'))
    current.title = 'Монитор экспедиции'
    clearTimeout(timer)
    timer = window.setTimeout(fail, 10000)
    current.onload = () => {
      if (!root.open || iframe !== current) return
      const w = current.contentWindow as any
      try {
        if (typeof w?.display !== 'function') return fail()
      } catch {
        return fail()
      }
      loaded = true
      bindMonitor(w, async (watch) => {
        const target = frame
        if (!target || target.id !== watch.id) throw Error('Дождись решения выбранного юнита.')
        const { uid, tech } = scene()
        return { uid, tech, online: true, pub: target.version, model: await load(target.version) }
      })
      w.leave = close
      w.openDiagnosticAssistant = async (ctx: any) => {
        if (!(window as any).openDiagnosticAssistant) {
          const { setupScience } = await import('../ui/science')
          setupScience(null, true)
        }
        if (!(window as any).openDiagnosticAssistant) throw Error('Ассистент ещё недоступен.')
        const { uid, tech } = scene()
        return (window as any).openDiagnosticAssistant({ ...ctx, uid, tech })
      }
      w.openDiagnosticScenario = async (ctx: any) => {
        const { uid, tech } = scene()
        return (await import('../scenarios/editor')).openScenario({ ...ctx, uid, tech })
      }
      w.onDecisionLab = (open: boolean) => root.classList.toggle('in-experiment', open)
      w.switchTank = (id: number) => {
        if (frame?.id === id || !scene().tanks.some((t: any) => t.id === id && t.selectable)) return
        frame = null
        history = undefined
        epoch++
        select(id)
      }
      void paint()
    }
    // The parent builds the analysis controls, the frame supplies their CSS.
    // A cached frame from a previous client bundle can have incompatible styles.
    current.src = './monitor.html?v=' + encodeURIComponent(import.meta.url.split('/').pop()!)
    root.prepend(current)
  }
  async function paint() {
    if (!root.open || !frame || !loaded || !iframe) return
    const w = iframe.contentWindow as any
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
      const snap = scene()
      const trace = history && nearby(history, snap.home, snap.loot)
      if (trace) trace.arena = snap.arenaId
      const current = trace?.current
      const inspect = {
        ...networkDetails(b, obs, inspectRecorded(b, ordered, d.layers), !!snap.migoDiscovered),
        decisionCopy:
          b.s.activations[0] !== 'gru' || d.prior?.length === b.s.hidden[0]
            ? {
                net: b, prior: d.prior, decision: d.decision, tick: current?.tick ?? d.tick,
                telemetry: trace, source: 'expedition', unit: d.id, uid:snap.uid, tech:snap.tech,
                version: d.version,
              }
            : undefined,
        title: 'Личная сеть',
        who: String(d.id),
        live: true,
        empty: '',
        memory: memory?.values,
        gates: memory?.keep,
        history: memory?.history,
      }
      const tank = snap.tanks.find((t: any) => t.id === d.id && t.selectable)
      if (!tank) return
      snap.species[tank.species] = {
        index: tank.species,
        name: b.s.name + ' · ' + d.versionLabel,
        body: b.s,
        color: snap.species[tank.species].color,
      }
      w.display({ ...snap, speed: 1, inspect }, d.id, snap.tech, {
        tick: d.tick,
        decision: d.decision,
        speed: d.speed,
        contact: d.contact,
        systems: systemsReadout(d, d.sensors?.actions ?? []),
      })
      if (!screen.hidden) {
        clearTimeout(timer)
        screen.hidden = true
        iframe.focus()
      }
    } catch (error) {
      if (epoch === gen) {
        console.error(error)
        fail()
      }
    }
  }
  return {
    open: () => root.open,
    cursor: (id: number, arena?: string) =>
      frame?.id === id && history?.arena === arena ? history?.current?.tick ?? 0 : 0,
    show: mount,
    update: (d: Frame | null) => {
      if (!d || d.id !== frame?.id || d.version !== frame?.version) history = undefined
      history = d?.trace ? mergeTrace(history, d.trace) : undefined
      if (history && history.current?.decision !== d?.decision) history = undefined
      frame = d
      if (d) void paint()
      else close()
    },
  }
}
