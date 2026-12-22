import type { Point } from '../engine/state'
import type { LabView } from './lab'
import { direction, number, paintTrack, watchSize } from './labVisual'
import { createLesson, lessonScene, runLesson, type LessonCommand, type LessonRun } from './lesson'

const keys: Record<string, LessonCommand> = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
}
const home = { x: 0, y: 0 }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

// Mark where the previous autonomous flight came closest to its missed target.
function missed(run: LessonRun) {
  const end = run.frames.at(-1)!
  const target = lessonScene.items.find((item) => end.remaining.includes(item.id)) ?? home
  const point = run.frames.reduce((best, p) => (distance(p, target) < distance(best, target) ? p : best))
  return {
    point,
    description: target === home ? '× Сеть не довезла груз до базы.' : '× Здесь сеть упустила кусочек.',
  }
}

export function demonstrate({ root, state, signal, find, submit }: LabView) {
  const { attempt, model } = state
  const miss = attempt > 1 ? missed(state.result?.run ?? runLesson(model)) : undefined
  let mode = state.mode,
    short = false
  let lesson = createLesson(model)
  let frames = [lesson.frame]
  let commands: LessonCommand[] = []
  let method: typeof mode | 'keyboard' = mode
  let tick = 0,
    raf = 0,
    last = 0,
    credit = 0,
    done = false
  let active: { id: number; el: HTMLElement } | undefined
  let target: Point | undefined
  let stick: LessonCommand = [0, 0]
  const held = new Set<string>()
  root.innerHTML = `
    <div class="clab-head">
      <div class="clab-kicker">Лаборатория · Показ № ${attempt}</div>
      <h2 tabindex="-1">Два за один рейс</h2>
      <p data-goal aria-live="polite"></p>
      <div class="clab-step" data-status role="status">Пауза</div>
    </div>
    <div class="clab-glass clab-stage">
      <div class="clab-flight">
        <div class="clab-instruments" aria-live="polite">
          <div>В мешке <output data-cargo>0 ◆</output></div>
          <div>Сдано <output data-delivered>0 ◆</output></div>
          <span data-clock aria-live="off"></span>
        </div>
        <canvas tabindex="0" role="img" aria-keyshortcuts="ArrowLeft ArrowRight ArrowDown ArrowUp W A S D Escape"></canvas>
        <div class="clab-legend"><span>↗ Тяга</span><span class="clab-motion">↗ Движение</span><span data-thrust></span></div>
      </div>
      <div class="clab-pilot">
        <div class="clab-switch" role="group" aria-label="Управление">
          <button data-mode="stick">Джойстик</button><button data-mode="touch">Касание карты</button>
        </div>
        <div class="clab-padline">
          <button class="clab-pad" aria-label="Джойстик. Потяни за центр или нажми стрелку на клавиатуре."><span></span></button>
          <div class="clab-cross" aria-hidden="true"></div>
          <div>
            <strong data-order aria-live="polite"></strong>
            <p data-tip></p>
            <p class="clab-key">Клавиши <kbd>WASD</kbd> или <kbd>← ↑ ↓ →</kbd></p>
          </div>
        </div>
        <div class="clab-switch clab-options">
          <button data-pause>Ⅱ Пауза</button>
          <button data-restart>↺ Заново</button>
        </div>
        ${state.canShort ? `<button data-short></button>` : ''}
      </div>
    </div>
    <div class="clab-instruction">
      ${miss ? `<span class="clab-minus">${miss.description}</span>` : ''}
      ${attempt >= 3 ? `<span class="clab-plus">Пунктир — пример пути.</span>` : ''}
      ${attempt >= 4 ? `<span>На повороте время замедлится.</span>` : ''}
      <span data-rules></span>
    </div>`
  const canvas = find<HTMLCanvasElement>('canvas')
  const pad = find<HTMLButtonElement>('.clab-pad'),
    knob = find('.clab-pad span')
  const order = find('[data-order]'),
    status = find('[data-status]')
  let inverse: (x: number, y: number) => Point
  function nearestGoal() {
    const frame = frames[tick]
    return lessonScene.items.find((item) => frame.remaining.includes(item.id)) ?? home
  }
  function slow() {
    return attempt >= 4 && (frames[tick].cargo === 1 || distance(frames[tick], nearestGoal()) < 68)
  }
  function draw() {
    const frame = frames[tick],
      goal = nearestGoal(),
      guide = attempt >= 4 && !done ? goal : undefined
    const { cargo, delivered, fx, fy } = frame
    inverse = paintTrack(canvas, frames, tick, {
      target,
      miss: miss?.point,
      route: attempt >= 3,
      guide: raf ? undefined : guide,
    })
    const update = (el: HTMLElement, value: string) => {
      if (el.textContent !== value) el.textContent = value
    }
    update(find('[data-cargo]'), cargo + ' ◆')
    update(find('[data-delivered]'), delivered + ' ◆')
    update(
      find('[data-clock]'),
      (tick / 60).toFixed(1).replace('.', ',') + ' / ' + lessonScene.maxTicks / 60 + ' с',
    )
    const thrust = (value: number, axis: 'x' | 'y') =>
      number(value) + (value ? ' ' + direction(value, axis) : '')
    update(find('[data-thrust]'), 'X ' + thrust(fx, 'x') + ' · Y ' + thrust(fy, 'y'))
    update(status, done ? 'Показ завершён' : !raf ? 'Пауза' : slow() ? 'Замедление' : 'Запись')
    status.dataset.live = String(!!raf)
    const dir = guide
      ? [
          Math.abs(goal.x - frame.x) > 10 ? direction(goal.x - frame.x, 'x') : '',
          Math.abs(goal.y - frame.y) > 10 ? direction(goal.y - frame.y, 'y') : '',
        ]
          .filter(Boolean)
          .join(' и ')
      : ''
    update(
      order,
      done
        ? 'Проверяем рейс…'
        : dir
          ? 'Тяни ' + dir
          : cargo === 2
            ? 'Вернись на базу'
            : cargo === 1
              ? 'Забери второй кусочек'
              : tick
                ? 'Забери оба кусочка'
                : 'Покажи путь Курьеру',
    )
    knob.style.transform = `translate(${stick[0] * 74}%,${stick[1] * 74}%)`
    pad.dataset.live = String(!!active && mode === 'stick')
  }
  function suspend() {
    cancelAnimationFrame(raf)
    raf = credit = 0
  }
  const pause = () => {
    suspend()
    const captured = active
    active = target = undefined
    if (captured?.el.hasPointerCapture(captured.id)) captured.el.releasePointerCapture(captured.id)
    held.clear()
    stick = [0, 0]
    draw()
  }
  function configure() {
    pause()
    canvas.setAttribute(
      'aria-label',
      'База слева, Курьер справа. Первый кусочек слева от Курьера, второй ниже и левее. ' +
        (mode === 'touch'
          ? 'Удерживай точку на карте или нажимай стрелки.'
          : 'Используй джойстик или стрелки.'),
    )
    find('[data-goal]').textContent = short
      ? 'Покажи только поворот от первого кусочка ко второму.'
      : 'Подбери оба кусочка и вернись на базу.'
    find('[data-rules]').textContent = short
      ? 'Сеть потренируется на твоём повороте ко второму кусочку. Потом Курьер сам проедет весь путь со старта.'
      : 'При каждом решении игра записывает сигналы сенсоров и твою тягу. Если доставишь 2 ◆ за рейс, сеть подстроит веса связей по этим примерам. Затем Курьер попробует сам.'
    find('[data-tip]').textContent =
      (mode === 'stick' ? 'Потяни джойстик к цели.' : 'Удерживай точку на поле.') + ' Отпусти для паузы.'
    for (const button of root.querySelectorAll<HTMLButtonElement>('[data-mode]'))
      button.setAttribute('aria-pressed', String(mode === button.dataset.mode))
    pad.hidden = mode !== 'stick'
    find('.clab-cross').hidden = mode !== 'touch'
    canvas.dataset.mode = mode
    if (state.canShort)
      find('[data-short]').textContent = short
        ? 'Начать полный показ'
        : 'Короткая поправка от первого подбора'
  }
  function restart() {
    if (root.inert) return
    lesson = createLesson(model, short)
    frames = [lesson.frame]
    commands = []
    tick = 0
    done = false
    configure()
  }
  function input(): LessonCommand | undefined {
    let x = 0,
      y = 0
    if (active && target) {
      x = target.x - frames[tick].x
      y = target.y - frames[tick].y
      const length = Math.hypot(x, y)
      if (length < 3) return
      x /= length
      y /= length
    } else if (active) [x, y] = stick
    else
      for (const key of held) {
        x += keys[key][0]
        y += keys[key][1]
      }
    if (!x && !y) return
    const length = Math.max(1, Math.hypot(x, y))
    return [x / length, y / length]
  }
  function animate(now: number) {
    if (signal.aborted || document.hidden || root.inert) {
      pause()
      return
    }
    const elapsed = Math.max(0, Math.min(80, now - last))
    last = now
    // Record exactly one non-zero command per physics step. Wall time never enters the recording.
    credit += ((elapsed * 60) / 1000) * (slow() ? 0.18 : 0.36)
    while (credit >= 1) {
      const command = input()
      // Reaching a held point pauses the simulation. Keep capture for dragging to the next point.
      if (!command) {
        suspend()
        draw()
        return
      }
      commands.push(command)
      const frame = lesson.step(command)
      frames.push(frame)
      tick++
      credit--
      if (frame.delivered || tick >= lessonScene.maxTicks || (short && frame.cargo === 2)) {
        done = true
        pause()
        submit({ op: 'train', demo: { short, commands }, mode: method })
        return
      }
    }
    raf = requestAnimationFrame(animate)
    draw()
  }
  function engage() {
    if (!raf && !done && input()) {
      last = performance.now()
      raf = requestAnimationFrame(animate)
    }
    draw()
  }
  function pointer(e: PointerEvent) {
    if (active?.id !== e.pointerId) return
    const rect = active.el.getBoundingClientRect()
    const x = e.clientX - rect.left,
      y = e.clientY - rect.top
    if (mode === 'touch')
      target = inverse((x * canvas.clientWidth) / rect.width, (y * canvas.clientHeight) / rect.height)
    else {
      const dx = x - rect.width / 2,
        dy = y - rect.height / 2
      const length = Math.hypot(dx, dy),
        scale = Math.max(length, rect.width * 0.31)
      stick = length < rect.width * 0.07 ? [0, 0] : [dx / scale, dy / scale]
    }
    // A stick held at its centre stays captured so the next drag can resume.
    if (!input()) suspend()
    engage()
  }
  for (const el of [canvas, pad]) {
    el.onpointerdown = (e) => {
      if (done || active || root.inert || e.button !== 0 || (el === pad) !== (mode === 'stick')) return
      e.preventDefault()
      pause()
      active = { id: e.pointerId, el }
      method = mode
      el.setPointerCapture(e.pointerId)
      pointer(e)
    }
    el.onpointermove = pointer
    el.onpointerup =
      el.onpointercancel =
      el.onlostpointercapture =
        (e) => {
          if (active?.id === e.pointerId) pause()
        }
    el.oncontextmenu = (e) => e.preventDefault()
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        root.inert ||
        done ||
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        document.hidden ||
        document.querySelector('dialog[open]')
      )
        return
      if (e.code === 'Escape') {
        pause()
        return
      }
      if (!keys[e.code]) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat || active) return
      held.add(e.code)
      method = 'keyboard'
      engage()
    },
    { signal, capture: true },
  )
  window.addEventListener(
    'keyup',
    (e) => {
      if (!held.delete(e.code)) return
      if (!held.size) pause()
      else engage()
    },
    { signal, capture: true },
  )
  window.addEventListener('blur', pause, { signal })
  document.addEventListener('visibilitychange', pause, { signal })
  window.addEventListener('resize', pause, { signal })
  signal.addEventListener('abort', () => cancelAnimationFrame(raf))
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-mode]'))
    button.onclick = () => {
      mode = button.dataset.mode === 'touch' ? 'touch' : 'stick'
      configure()
    }
  find('[data-pause]').onclick = pause
  find('[data-restart]').onclick = restart
  if (state.canShort)
    find('[data-short]').onclick = () => {
      short = !short
      restart()
    }
  configure()
  watchSize(signal, draw, canvas)
}
