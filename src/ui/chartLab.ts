import type { Chart, ChartInfo } from '../engine/chart'
import { worlds } from '../beta/worlds'
import { biomes } from '../engine/maps'
import { landscapeLayer } from './landscape'
import { fogCell } from '../beta/visibility'
import './chartLab.css'

export function chartShade(bits: Uint8Array) {
  const size = Math.sqrt(bits.length * 8)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const p = canvas.getContext('2d')!
  p.fillStyle = '#020912ed'
  for (let i = 0; i < size * size; i++)
    if (!(bits[i >> 3] & (1 << (i & 7)))) p.fillRect(i % size, Math.floor(i / size), 1, 1)
  return (ctx: CanvasRenderingContext2D, x = 0, y = 0, zoom = 1) => {
    ctx.save()
    ctx.imageSmoothingEnabled = false
    const side = size * fogCell * zoom
    ctx.drawImage(canvas, x, y, side, side)
    ctx.restore()
  }
}
function paint(map: Chart, canvas: HTMLCanvasElement) {
  const c = canvas.getContext('2d')!,
    k = canvas.width / map.side
  const bits = Uint8Array.from(atob(map.mask), (x) => x.charCodeAt(0))
  c.save()
  c.fillStyle = '#102334'
  c.fillRect(0, 0, canvas.width, canvas.height)
  c.scale(k, k)
  landscapeLayer()(c, map.regions, map.walls, map.side, k, true)
  const dot = (x: number, y: number, r: number, color: string) => {
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.fillStyle = color
    c.fill()
  }
  for (const s of map.sources) {
    dot(s.x, s.y, s.r, '#faca5629')
    dot(s.x, s.y, Math.max(1.7 / k, 5), '#d7ad58')
  }
  for (const o of map.ores) for (const p of o.chunks) dot(p.x, p.y, 11, '#eb9029')
  for (const p of map.loot) dot(p.x, p.y, 8, '#ffde6e')
  chartShade(bits)(c)
  dot(map.home.x, map.home.y, 60, '#54f0d54d')
  dot(map.home.x, map.home.y, 23, '#54f0d5')
  c.restore()
}
export async function chooseChart(
  model: HTMLSelectElement,
  open: (chart: Chart, index: number) => void,
) {
  if (document.querySelector('dialog.chart-lab')) return
  const dialog = document.createElement('dialog')
  dialog.className = 'chart-lab'
  dialog.setAttribute('aria-label', 'Создать по разведке')
  dialog.innerHTML =
    '<header><strong>Создать по разведке</strong><button aria-label="Закрыть">×</button></header><section><canvas width="540" height="540" hidden></canvas><div><label>Карта экспедиции<select disabled></select></label><label>Сеть в лаборатории<select></select></label><b></b><small></small><p role="status">Загружаем разведку…</p><button disabled>Открыть на копии вида</button></div></section>'
  const [maps, nets] = Array.from(dialog.querySelectorAll('select'))
  const status = dialog.querySelector('p')!,
    canvas = dialog.querySelector('canvas')!,
    start = dialog.querySelector('div button') as HTMLButtonElement
  nets.replaceChildren(
    ...Array.from(model.options, (o) => new Option(o.text, o.value, false, o.selected)),
  )
  dialog.querySelector('header button')!.addEventListener('click', () => dialog.close())
  const requests = new AbortController()
  dialog.addEventListener('keydown', (e) => e.stopPropagation())
  dialog.onclose = () => {
    requests.abort()
    dialog.remove()
  }
  document.body.append(dialog)
  dialog.showModal()
  async function get(suffix = '') {
    const response = await fetch('/api/charts' + suffix, { signal: requests.signal, cache: 'no-store' })
    const body = await response.json()
    if (!response.ok) throw Error(body.error || 'Разведка недоступна')
    return body
  }
  let ticket = 0
  maps.onchange = async () => {
    const n = ++ticket
    start.disabled = true
    canvas.hidden = true
    dialog.querySelector('b')!.textContent = ''
    dialog.querySelector('small')!.textContent = ''
    status.textContent = 'Готовим участок…'
    try {
      const map: Chart = await get('/' + encodeURIComponent(maps.value))
      if (n !== ticket || !dialog.open) return
      paint(map, canvas)
      canvas.hidden = false
      dialog.querySelector('b')!.textContent =
        map.side + ' × ' + map.side + ' · источников ' + map.sources.length + ' · жил ' + map.ores.length
      const types = [...new Set(map.regions.map((r) => biomes[r.kind]))].join(' · ')
      const periods = map.sources.map((s) => s.period)
      const seconds = (n: number) => Number((n / 60).toFixed(2)).toLocaleString('ru')
      const lo = seconds(Math.min(...periods)),
        hi = seconds(Math.max(...periods))
      dialog.querySelector('small')!.textContent =
        types +
        (periods.length
          ? '\nЖёлтые зоны — источники материала. Пополнение каждые ' +
            (lo === hi ? lo : lo + '–' + hi) +
            ' с, пока есть место.'
          : '')
      status.textContent =
        (map.live
          ? 'Сейчас в обзоре · ' + map.loot.length + ' частиц. '
          : 'Россыпи восстановлены по известным источникам. ') +
        'В лаборатории юниты остаются в разведанной зоне. Тёмная граница работает как стена. Вне обзора рельеф мог измениться. Другие игроки не переносятся.' +
        (nets.value ? '' : ' Сначала выпусти вид в лаборатории.')
      start.disabled = nets.selectedIndex < 0
      start.onclick = () => {
        open(map, Number(nets.value))
        dialog.close()
      }
    } catch (e) {
      if (n === ticket) status.textContent = (e as Error).message
    }
  }
  try {
    const list: ChartInfo[] = await get()
    if (!list.length) {
      status.textContent = 'Отправь рой в экспедицию, чтобы здесь появилась первая карта.'
      return
    }
    maps.replaceChildren(
      ...list.map(
        (m) =>
          new Option((worlds.find((x) => x.id === m.worldId)?.title ?? 'Карта') + ' · ' + m.name, m.id),
      ),
    )
    maps.disabled = false
    maps.dispatchEvent(new Event('change'))
  } catch (e) {
    status.textContent = (e as Error).message
  }
}
