import {
  createLesson,
  lessonModel,
  lessonScene,
  runLesson,
  trainLesson,
  type LessonModel,
  type LessonFrame,
  type LessonCommand,
} from '../onboarding/lesson'
import { bot, crystal, home, landscape, route, station, label, type Spot } from './sparkArt'
import './trial.css'

export function trialModel() {
  const m = lessonModel()
  m.spec.name = 'Искра'
  m.spec.kit!.ring = 64
  return m
}
const base = { x: 0, y: 0 }
const screen = (p: Spot) => ({ x: home.x + 1.8 * p.x, y: home.y + 1.8 * p.y })
const gold = '#ffd164',
  mint = '#64f2d5'
export function openTrial(save: (model: LessonModel) => void) {
  const panel = document.createElement('dialog')
  panel.id = 'sparkTrial'
  panel.setAttribute('aria-labelledby', 'trialTitle')
  panel.innerHTML = `
    <div class="trialTop"><span>ПРОБНАЯ ЛАБОРАТОРИЯ　·　БЕЗ РЕГИСТРАЦИИ</span><button type="button" id="trialClose" aria-label="Закрыть">×</button></div>
    <h2 id="trialTitle">Доставь два кристалла за один рейс</h2>
    <div class="trialBoard">
      <canvas width="600" height="350" aria-label="База слева, два кристалла в центре, Искра справа"></canvas>
      <div class="trialMeter"><span id="trialMode"></span><span id="trialScore"></span></div>
    </div>
    <div id="trialText" role="status"></div>
    <div class="trialButtons"><button type="button" id="trialAgain">Сначала</button><button type="button" class="primary" id="trialNext"></button></div>
    <div class="trialNote">Учебные кристаллы остаются здесь. До создания колонии робот хранится только на этой странице.</div>`
  document.body.append(panel)
  const find = (id: string) => panel.querySelector<HTMLElement>('#' + id)!
  const next = panel.querySelector<HTMLButtonElement>('#trialNext')!
  const board = panel.querySelector('canvas')!,
    c = board.getContext('2d')!
  const original = trialModel()
  const before = runLesson(original)
  let lesson = createLesson(original),
    commands: LessonCommand[] = []
  let frames: LessonFrame[] = [lesson.frame]
  let mode: 'manual' | 'testing' | 'success' | 'failed' = 'manual'
  let target: Spot | undefined, trained: LessonModel | undefined
  let raf = 0,
    last = 0,
    credit = 0,
    index = 0
  const current = () => frames[index]
  const goal = () => lessonScene.items.find((item) => current().remaining.includes(item.id)) ?? base
  const draw = () => {
    const f = current(),
      g = goal()
    const width = Math.round(board.clientWidth * Math.min(devicePixelRatio, 2))
    if (!width) return
    if (board.width !== width) {
      board.width = width
      board.height = Math.round((width * 350) / 600)
    }
    c.setTransform(board.width / 600, 0, 0, board.height / 350, 0, 0)
    landscape(c)
    const t = f.tick / 60
    station(c, t, f.delivered === 2 ? 6 : 0)
    if (index) route(c, frames.slice(0, index + 1).map(screen), t, mode === 'manual' ? gold : mint)
    if (mode === 'manual') {
      const point = screen(target ?? g)
      route(c, [screen(f), point], t, '#d7f9ff95')
      c.strokeStyle = mint
      c.lineWidth = 2
      c.beginPath()
      c.arc(point.x, point.y, (target ?? g) === base ? 63 : 36, 0, 2 * Math.PI)
      c.stroke()
    }
    for (const item of lessonScene.items) {
      if (!f.remaining.includes(item.id)) continue
      const p = screen(item)
      crystal(c, p, t)
      label(c, { x: p.x, y: p.y - 44 }, String(item.id), gold)
    }
    const p = screen(f)
    bot(c, p, t, !!f.cargo)
    if (!index) label(c, { x: p.x, y: p.y - 60 }, 'Искра', gold)
    find('trialScore').textContent = 'Груз ' + f.cargo + ' / 2　·　На базе ' + f.delivered + ' / 2'
  }
  function prompt() {
    const n = current().cargo
    const remaining = current().remaining
    const action = remaining.length ? 'К кристаллу № ' + remaining[0] : 'На базу'
    find('trialMode').textContent =
      mode === 'manual'
        ? 'Твоё управление'
        : mode === 'testing'
          ? 'Искра едет сама'
          : 'Проверка завершена'
    find('trialText').textContent =
      mode === 'success'
        ? 'Получилось! До урока Искра привезла ' +
          before.delivered +
          ' из 2, а теперь — оба кристалла. Сохранить её в новой колонии и продолжить развитие?'
        : mode === 'failed'
          ? 'Искра пока не привезла оба кристалла. Попробуй ещё раз по порядку — 1, 2, база.'
          : mode === 'testing'
            ? 'Искра обучилась на твоих командах. Смотри, как она едет по сигналам датчиков без твоей помощи.'
            : n === 0
              ? 'Нажми на кристалл № 1 или кнопку внизу. Искра поедет туда и запомнит твои команды.'
              : n === 1
                ? 'Один кристалл в отсеке. Покажи Искре, где остался ещё один.'
                : 'Оба кристалла собраны! Нажми на базу слева, чтобы разгрузить Искру и начать обучение.'
    next.textContent =
      mode === 'success'
        ? 'Сохранить Искру и продолжить'
        : mode === 'testing'
          ? 'Проверяем…'
          : mode === 'failed'
            ? 'Попробовать снова'
            : action + ' →'
    next.disabled = mode === 'testing' || !!target
    board.style.cursor = mode === 'manual' ? 'crosshair' : 'default'
  }
  function reset() {
    cancelAnimationFrame(raf)
    lesson = createLesson(original)
    commands = []
    frames = [lesson.frame]
    mode = 'manual'
    target = trained = undefined
    index = last = credit = raf = 0
    prompt()
    draw()
  }
  function check() {
    target = undefined
    if (current().delivered !== 2) {
      mode = 'failed'
      return
    }
    const demo = { short: false, commands }
    let result = trainLesson(original, demo)
    // Keep the first successful export. The preview runs that exact network.
    for (let i = 1; i < 4 && !result.run.passed; i++) result = trainLesson(result.model, demo)
    frames = result.run.frames
    trained = result.run.passed ? result.model : undefined
    mode = 'testing'
    index = credit = 0
  }
  function move(now: number) {
    raf = 0
    if (!panel.open) return
    credit += Math.min(80, now - last) * 0.024
    last = now
    while (credit >= 1) {
      credit--
      if (mode === 'testing') {
        if (index < frames.length - 1) index++
        else {
          mode = trained ? 'success' : 'failed'
          prompt()
          break
        }
      } else if (target) {
        const f = current(),
          a = Math.atan2(target.y - f.y, target.x - f.x)
        const command: LessonCommand = [Math.cos(a), Math.sin(a)]
        commands.push(command)
        const after = lesson.step(command)
        frames.push(after)
        index++
        if (after.delivered || after.tick === lessonScene.maxTicks) {
          check()
          prompt()
          break
        }
        if (after.cargo !== f.cargo || Math.hypot(target.x - after.x, target.y - after.y) < 3) {
          target = undefined
          prompt()
          break
        }
      } else break
    }
    draw()
    if (target || mode === 'testing') raf = requestAnimationFrame(move)
  }
  function steer(to: Spot) {
    if (mode !== 'manual') return
    target = to
    if (!raf) {
      last = performance.now()
      credit = 0
      raf = requestAnimationFrame(move)
    }
    prompt()
  }
  board.onclick = (e) => {
    const rect = board.getBoundingClientRect()
    const x = ((e.clientX - rect.left) * 600) / rect.width,
      y = ((e.clientY - rect.top) * 350) / rect.height
    const chosen = [...lessonScene.items.filter((m) => current().remaining.includes(m.id)), base].find(
      (m) => Math.hypot(screen(m).x - x, screen(m).y - y) < (m === base ? 65 : 46),
    )
    steer(
      chosen ?? {
        x: (Math.min(559, Math.max(52, x)) - home.x) / 1.8,
        y: (Math.min(304, Math.max(76, y)) - home.y) / 1.8,
      },
    )
  }
  next.onclick = () => {
    if (mode === 'success' && trained) {
      panel.close()
      save(trained)
    } else if (mode === 'failed') reset()
    else steer(goal())
  }
  find('trialAgain').onclick = reset
  find('trialClose').onclick = () => panel.close()
  const observer = new ResizeObserver(draw)
  panel.onclose = () => {
    cancelAnimationFrame(raf)
    observer.disconnect()
    panel.remove()
  }
  panel.showModal()
  observer.observe(board)
  prompt()
  draw()
}
