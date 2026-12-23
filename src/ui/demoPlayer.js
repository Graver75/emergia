import { demoRoute } from '../assistant/demoRoute'
import { paintTrail } from './demoTrail'
import { cosIcon } from './cosmos'

const xy = ([x, y]) => ({ x, y })

// Playback owns only the preview clock. It sends no commands to the simulator.
export function demoPlayer({ plan, lesson, chain, canvas, draw, syncPilot, stopPilot }) {
  const panel = document.createElement('section')
  panel.className = 'demoPlayer'
  panel.innerHTML = `
    <div class="demoHead"><b>${cosIcon('aim', 16)} Траектория показа</b>
      <button type="button" aria-pressed="true">Скрыть путь</button></div>
    <div class="demoPlayback"><button type="button" aria-pressed="false">▶ Показать путь</button>
      <input type="range" min="0" max="1000" value="0" aria-label="Ход показа юнита">
      <span></span></div>
    <strong></strong><p></p><aside></aside>`
  const [toggle, play] = panel.querySelectorAll('button')
  const scrub = panel.querySelector('input'),
    counter = panel.querySelector('.demoPlayback span')
  const title = panel.querySelector('strong'),
    hint = panel.querySelector('p'),
    warning = panel.querySelector('aside')
  let route,
    total,
    time,
    frame,
    selected,
    running = false,
    visible = true,
    preview = false
  let linked = false,
    syncing = false
  const stop = () => {
    cancelAnimationFrame(frame)
    running = false
    play.textContent = time > 0 && time < total ? '▶ Продолжить' : '▶ Показать путь'
    play.setAttribute('aria-pressed', 'false')
  }
  const elapsed = (i) => route.legs.slice(0, i).reduce((t, l) => t + l.duration, 0)
  function show(i) {
    selected = i
    const leg = route.legs[i]
    if (!leg) return
    panel.style.setProperty('--beam', leg.color)
    counter.textContent = i + 1 + ' / ' + route.legs.length
    scrub.setAttribute(
      'aria-valuetext',
      'Шаг ' + (i + 1) + ' из ' + route.legs.length + ' · ' + leg.name,
    )
    title.textContent = leg.name
    hint.textContent = leg.hint
  }
  function seek(t) {
    time = Math.min(t, total)
    scrub.value = total ? Math.round((time / total) * 1000) : 0

    const i = route.legs.findIndex((_, j) => elapsed(j + 1) > time)
    const next = i < 0 ? route.legs.length - 1 : i
    if (selected !== next) {
      show(next)
      if (linked && chain.steps[next]) {
        syncing = true
        chain.select(next)
        syncing = false
      }
    }
    syncPilot(time)
    draw()
  }
  function reveal(value) {
    visible = value
    panel.classList.toggle('collapsed', !value)
    toggle.textContent = value ? 'Скрыть путь' : 'Показать траекторию'
    toggle.setAttribute('aria-pressed', String(value))
    if (!value) stop()
    draw()
  }
  toggle.onclick = () => reveal(!visible)
  scrub.oninput = () => {
    stopPilot()
    preview = true
    seek((+scrub.value / 1000) * total)
    stop()
  }
  play.onclick = () => {
    if (running) return stop()
    stopPilot()
    preview = running = true
    const from = time >= total ? 0 : time
    const start = performance.now()
    play.setAttribute('aria-pressed', 'true')
    play.textContent = 'Ⅱ Пауза'
    let last = 0
    function tick(now) {
      if (!canvas.isConnected || !canvas.closest('dialog[open]') || canvas.checkVisibility?.() === false)
        return stop()
      if (now - last > 1000 / 30) {
        seek(from + (now - start) / 1000)
        if (time >= total) return stop()
        last = now
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }
  const routes = new Map()
  function focus(index) {
    if (!routes.has(index))
      routes.set(
        index,
        demoRoute({
          ...lesson,
          ...plan,
          ...plan.pilots?.[index],
          start: xy(plan.starts[index]),
          ore: plan.ore.map(xy),
          loot: plan.loot.map(xy),
          marker: plan.marker && xy(plan.marker),
          home: plan.home && xy(plan.home),
          steps: lesson.checks,
          escort: plan.escort ?? chain?.escort,
        }),
      )
    route = routes.get(index)
    linked = chain && !plan.adaptive?.replace
    total = elapsed(route.legs.length)
    preview = false
    time = 0
    stop()
    scrub.value = 0

    panel.classList.toggle('empty', !route.legs.length)
    warning.textContent = route.problem ?? ''
    show(0)
  }
  focus(0)
  return {
    panel,
    focus,
    stop,
    select(step) {
      if (!linked || syncing) return
      const index = chain.steps.indexOf(step)
      if (route.legs[index]) {
        preview = false
        time = elapsed(index)
        scrub.value = Math.round((time / total) * 1000)

        stop()
        show(index)
      }
    },
    paint(ctx, screen) {
      if (!visible || !route.legs.length) return
      const fraction = preview ? (time - elapsed(selected)) / route.legs[selected].duration : undefined
      paintTrail(ctx, route.legs, screen, selected, fraction)
    },
  }
}
