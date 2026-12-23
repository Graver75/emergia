import { paintTrail } from './demoTrail'
import { cosIcon } from './cosmos'

// Playback owns only the preview clock. It sends no commands to the simulator.
export function demoPlayer({ plan, chain, canvas, draw, syncPilot, stopPilot }) {
  const panel = document.createElement('section')
  panel.className = 'demoPlayer'
  panel.innerHTML = `
    <div class="demoHead"><b>${cosIcon('aim', 16)} Траектория показа</b>
      <button type="button" aria-pressed="true">Скрыть путь</button></div>
    <div class="demoPlayback"><button type="button" aria-pressed="false">▶ Показать путь</button>
      <input type="range" min="0" max="1000" value="0" aria-label="Ход показа юнита">
      <span></span></div>
    <strong></strong><p></p><small>Стрелка показывает решение по сигналам. Каждый шаг начинается после условного успеха предыдущего.</small><aside></aside>`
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
    panel.style.setProperty('--beam', leg.frames[0].color)
    counter.textContent = i + 1 + ' / ' + route.legs.length
    scrub.setAttribute(
      'aria-valuetext',
      'Шаг ' + (i + 1) + ' из ' + route.legs.length + ' · ' + leg.name,
    )
    title.textContent = leg.name
    hint.textContent = leg.frames[0].hint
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
    syncPilot((route.legs[next]?.offset ?? elapsed(next)) + time - elapsed(next))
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
  function focus(index) {
    route = plan.pilots?.[index]?.guide ?? {
      legs: [],
      problem: 'Обнови предпросмотр для проверки сенсоров.',
    }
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
  function currentFrame() {
    const leg = route.legs[selected]
    if (!visible || !leg) return
    const fraction = preview ? (time - elapsed(selected)) / leg.duration : 0
    return leg.frames.findLast(f => f.at <= fraction) ?? leg.frames[0]
  }
  focus(0)
  return {
    position: () => currentFrame()?.points[0],
    panel,
    showing: () => visible,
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
        stopPilot()
        syncPilot(route.legs[index].offset ?? time)
        show(index)
      }
    },
    paint(ctx, screen) {
      if (!visible || !route.legs.length) return
      const leg = route.legs[selected]
      const frame = currentFrame()
      const note = frame.name === leg.name ? frame.hint : frame.name + ' · ' + frame.hint
      if (hint.textContent !== note) hint.textContent = note
      if (panel.style.getPropertyValue('--beam') !== frame.color)
        panel.style.setProperty('--beam', frame.color)
      // No speculative future legs. Each arrow starts at the simulated unit.
      if (frame.points.length > 1) paintTrail(ctx, [frame], screen, 0, 0)
    },
  }
}
