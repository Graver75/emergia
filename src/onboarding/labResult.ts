import type { LabView } from './lab'
import { paintTrack, watchSize } from './labVisual'
import { runLesson, type LessonRun } from './lesson'

const seconds = (tick: number) => (tick / 60).toFixed(2).replace('.', ',') + ' с'
const eventNames = ['Первый подбор', 'Второй подбор', 'Сдача']

function replay(run: LessonRun, title: string) {
  const pickups = run.events.filter((e) => e.kind === 'picked')
  const delivery = run.events.find((e) => e.kind === 'delivered')
  return `<div class="clab-board">
    <div class="clab-bar"><strong>${title}</strong><span>${run.delivered} ◆</span></div>
    <canvas role="img" aria-label="${title}. Сдано за один рейс ${run.delivered} из двух."></canvas>
    <div class="clab-count"></div>
    <div class="clab-events">
    ${[pickups[0], pickups[1], delivery]
      .map(
        (e, i) =>
          `<button ${e ? 'data-time="' + e.tick + '"' : 'disabled'}><span>${eventNames[i]}</span><span>${e ? seconds(e.tick) : '—'}</span></button>`,
      )
      .join('')}
    </div>
  </div>`
}

function reason(result: NonNullable<LabView['state']['result']>, run: LessonRun) {
  const frame = run.frames.at(-1)!
  if (result.passed) return 'Курьер сам подобрал два разных кусочка и сдал оба при первой разгрузке.'
  if (!result.updates) {
    if (result.manualDelivered === 1)
      return 'Ты вернулся с 1 ◆. Покажи поворот ко второму кусочку. Веса пока не изменились.'
    return `Время показа вышло. В мешке осталось ${result.manualCargo} ◆. Сеть не получила новых примеров.`
  }
  if (result.delivered === 1)
    return 'Сеть рано повернула домой. Покажи только поворот ко второму кусочку или весь путь ещё раз.'
  const d = Math.round(Math.hypot(frame.x, frame.y))
  return `За ${seconds(frame.tick)} Курьер остался в ${d} ед. от базы с грузом ${frame.cargo} ◆. ${frame.cargo === 2 ? 'Покажи возвращение на базу.' : 'Покажи, как подбирать оба кусочка.'}`
}

export function compare({ root, state, signal, find, submit }: LabView) {
  const result = state.result!
  const before = runLesson()
  const after = result.run ?? runLesson(state.model)
  const runs = [before, after]
  const passed = result.passed
  const end = Math.max(...runs.map((r) => r.frames.length - 1))
  root.innerHTML = `
    <div class="clab-head">
      <div class="clab-kicker">Лаборатория · Проверка № ${state.attempt}</div>
      <h2 tabindex="-1">${passed ? `За один рейс было ${before.delivered} ◆, стало ${result.delivered} ◆` : 'Попробуй ещё раз'}</h2>
      <p>${reason(result, after)}</p>
    </div>
    <div class="clab-glass">
      <div class="clab-runs">${replay(before, 'До обучения')}${replay(after, 'После показа')}</div>
      <div class="clab-transport">
        <button data-play></button>
        <input type="range" min="0" max="${end}" value="0" step="1" aria-label="Общее время двух заездов">
        <output></output>
      </div>
    </div>
    <div class="clab-glass clab-verdict">
      <div>
        <strong>${passed ? 'Проверка пройдена' : 'Нужно сдать 2 ◆ за один рейс'}</strong>
        <p>${result.updates ? `Сеть подстраивала веса связей по твоим примерам. Шагов обучения — ${result.updates}. В обоих заездах Курьер сам выбирает тягу. Во время проверки веса уже не меняются.` : 'Сеть учится после удачного показа. Сначала собери оба кусочка, затем вернись на базу.'}</p>
        ${result.single !== 1 ? `<p class="clab-minus">В отдельной проверке с одним кусочком Курьер не вернулся. Этот навык стоит потренировать в Лаборатории.</p>` : ''}
      </div>
      <div class="clab-actions">
        <button class="clab-main">${passed ? 'Сохранить свой вид' : 'Повторить показ'} →</button>
        ${!passed ? `<button data-reset>Вернуть заводские веса</button>` : ''}
      </div>
    </div>`
  const slider = find<HTMLInputElement>('input')
  const play = find<HTMLButtonElement>('[data-play]')
  const time = find('output')
  const tracks = Array.from(root.querySelectorAll('canvas'))
  const counters = root.querySelectorAll<HTMLElement>('.clab-count')
  const events = root.querySelectorAll<HTMLButtonElement>('[data-time]')
  let tick = 0,
    last = 0,
    raf = 0
  function draw() {
    const t = Math.floor(tick)
    runs.forEach(({ frames }, i) => {
      const f = frames[Math.min(t, frames.length - 1)]
      const partner = runs[1 - i].frames
      paintTrack(tracks[i], frames, t, undefined, partner[Math.min(t, partner.length - 1)])
      counters[i].textContent = `Мешок ${f.cargo} · Сдано ${f.delivered} ◆`
    })
    for (const button of events) button.classList.toggle('clab-hit', Number(button.dataset.time) <= t)
    slider.value = String(t)
    slider.setAttribute('aria-valuetext', seconds(t))
    time.textContent = seconds(t)
    play.textContent = raf ? 'Ⅱ Пауза' : tick === end ? '↺ Повтор' : '▶ Пуск'
  }
  function stop() {
    cancelAnimationFrame(raf)
    raf = 0
    draw()
  }
  function advance(now: number) {
    tick = Math.min(end, tick + Math.max(0, Math.min(100, now - last)) * 0.036)
    last = now
    if (tick === end) {
      stop()
      return
    }
    raf = requestAnimationFrame(advance)
    draw()
  }
  play.onclick = () => {
    if (raf) {
      stop()
      return
    }
    if (tick === end) tick = 0
    last = performance.now()
    raf = requestAnimationFrame(advance)
    draw()
  }
  slider.oninput = () => {
    tick = slider.valueAsNumber
    stop()
  }
  for (const button of events)
    button.onclick = () => {
      tick = Number(button.dataset.time)
      stop()
    }
  document.addEventListener('visibilitychange', stop, { signal })
  signal.addEventListener('abort', () => cancelAnimationFrame(raf))
  find('.clab-main').onclick = () => {
    stop()
    submit({ op: passed ? 'save' : 'retry' })
  }
  if (!passed)
    find('[data-reset]').onclick = () => {
      stop()
      submit({ op: 'reset' })
    }
  watchSize(signal, draw, ...tracks)
  if (!document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) play.click()
}
