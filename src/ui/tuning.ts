import { activate, type Spec } from '../brain/net'
import { signalInfo } from './discovery'
import { signature, type Tune } from '../brain/tuning'
import type { Snapshot } from '../protocol/snapshot'
export function setupTuning(worker: Worker) {
  const box = document.createElement('dialog')
  box.id = 'tuning'
  document.body.append(box)
  box.innerHTML = `<form method="dialog"><button>Закрыть ×</button></form><h2>Настройка сети</h2>
 <label>Исходный вид<select id="tSource"></select></label>
 <div class="tPair"><section><label>Вход<select id="tInput"></select></label><div id="gain"></div><div id="signal"></div><output></output></section>
 <section><label>Скрытый слой<select id="tLayer"></select></label><div id="threshold"></div><canvas width="300" height="132"></canvas></section></div>
 <p id="tWarn"></p><b>Решение сети · до → после</b><p id="tDecision"></p>
 <small>Пробный сигнал заменяет один вход. Остальные входы берём у первого юнита или заполняем нулями. Копия сохраняет веса и начинает новую историю обучения.</small>
 <footer><button id="tReset">Сбросить настройки</button><button id="tCopy">Создать экспериментальную копию</button></footer><p role="status"></p>`
  const get = <T extends HTMLElement = HTMLElement>(s: string) => box.querySelector<T>(s)!
  const source = get<HTMLSelectElement>('#tSource'),
    wire = get<HTMLSelectElement>('#tInput'),
    layer = get<HTMLSelectElement>('#tLayer')
  const status = get('[role=status]'),
    copy = get<HTMLButtonElement>('#tCopy')
  let snap: Snapshot,
    spec: Spec,
    gains: number[],
    thresholds: number[],
    signal = 0.083
  const has = (id: string) => !window.colonyLimits || window.colonyLimits.ids.includes(id)
  const i = () => wire.selectedIndex,
    j = () => Number(layer.value)
  function slider(
    id: string,
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    on: (v: number) => void,
  ) {
    const target = get('#' + id)
    target.innerHTML = '<label>' + label + '<input type="number"></label><input type="range">'
    const fields = target.querySelectorAll('input')
    for (const field of fields) {
      Object.assign(field, { min, max, step, value, disabled: id !== 'signal' && !has(id) })
      field.setAttribute('aria-label', label)
      field.oninput = () => {
        if (!Number.isFinite(field.valueAsNumber)) return
        const n = Math.max(min, Math.min(max, field.valueAsNumber))
        for (const o of fields) if (o !== field) o.value = String(n)
        on(n)
        update()
      }
      field.onchange = () => (field.value = String(Math.max(min, Math.min(max, Number(field.value)))))
    }
  }
  function update(create = false) {
    const v = signal * gains[i()],
      a = spec.activations[j()]
    get('output').textContent = signal.toFixed(3) + ' → ' + v.toFixed(3)
    get('#tWarn').textContent =
      Math.abs(v) > 1 || Math.abs(thresholds[j()] ?? 0) > 0.7
        ? 'Сильный сдвиг или усиление могут насытить нейроны и снизить чувствительность.'
        : ''
    const c = get<HTMLCanvasElement>('canvas').getContext('2d')!
    c.clearRect(0, 0, 300, 132)
    if (layer.options.length) {
      c.fillStyle = '#324859'
      c.fillRect(150, 0, 1, 132)
      c.fillRect(0, 66, 300, 1)
      for (const [delta, color] of [
        [spec.thresholds?.[j()] ?? 0, '#8596b2'],
        [thresholds[j()], '#54dfc6'],
      ] as const) {
        c.strokeStyle = color
        c.lineWidth = 2
        c.beginPath()
        for (let x = 0; x <= 300; x++) c.lineTo(x, 66 - 48 * activate(a, (x - 150) / 50 - delta))
        c.stroke()
      }
    } else {
      c.fillStyle = '#afc4d2'
      c.fillText('Порог GRU фиксирован', 10, 40)
    }
    worker.postMessage({
      op: 'tuning',
      index: Number(source.value),
      gains,
      thresholds,
      input: i(),
      signal,
      copy: create,
      signature: signature(spec),
      env: snap.env.id,
    } satisfies Tune)
  }
  function controls() {
    slider('gain', 'Усиление', 0.25, 4, 0.01, gains[i()], (v) => (gains[i()] = v))
    slider('signal', 'Пробный сигнал', -1, 1, 0.001, signal, (v) => (signal = v))
    get('#threshold').hidden = !layer.options.length
    if (layer.options.length)
      slider('threshold', 'Порог', -1, 1, 0.01, thresholds[j()], (v) => (thresholds[j()] = v))
    update()
  }
  function load() {
    spec = snap.species[Number(source.value)].body
    gains = spec.gains?.slice() ?? spec.wires.map(() => 1)
    thresholds = spec.thresholds?.slice() ?? spec.hidden.map(() => 0)
    wire.replaceChildren(...spec.wires.map((id) => new Option(signalInfo(id).label, String(id))))
    layer.replaceChildren(
      ...spec.activations.flatMap((a, k) =>
        a === 'gru' ? [] : [new Option('Слой ' + (k + 1) + ' · ' + a, String(k))],
      ),
    )
    status.textContent = ''
    controls()
  }
  source.onchange = load
  wire.onchange = layer.onchange = controls
  get('#tReset').onclick = () => {
    if (has('gain')) gains.fill(1)
    if (has('threshold')) thresholds.fill(0)
    controls()
  }
  copy.onclick = () => {
    copy.disabled = true
    update(true)
  }
  worker.addEventListener('message', ({ data }) => {
    if (data.type !== 'tuning' || !box.open) return
    if (data.error || data.created) {
      status.textContent = data.error || 'В каталоге появился вид «' + data.created + '»'
      copy.disabled = false
      return
    }
    get('#tDecision').textContent =
      spec.outputs
        .map((k, n) => k + ' ' + data.before[n]?.toFixed(3) + ' → ' + data.after[n]?.toFixed(3))
        .join('  ·  ') + (data.live ? '' : ' · без наблюдения')
  })
  Object.assign(window, {
    openTuning: (s: Snapshot, index: number | null) => {
      snap = s
      source.replaceChildren(
        ...s.species.filter((x) => !x.gone).map((x) => new Option(x.name, String(x.index))),
      )
      if (!source.options.length) return
      if (index != null) source.value = String(index)
      copy.disabled = false
      box.showModal()
      load()
    },
  })
}
