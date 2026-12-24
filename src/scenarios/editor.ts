import { board, labels } from './board'
import { type Point, type Control } from '../engine/state'
import type { Lesson } from '../training/population'
import type { Model } from '../ui/speciesStore'
import { library } from './library'
import {
  button,
  choice,
  checkbox,
  fmt,
  goalForm,
  node,
  numberField,
  properties,
  reportPanel,
  outcome,
} from './forms'
import { running, type Job, type TrialReport } from './trials'
import {
  checkGoal,
  sceneDraft,
  spawnPoints,
  startWorld,
  type Scene,
  type Context,
  type Item,
} from './scene'
import './editor.css'

export async function openScenario(ctx: Context) {
  if (document.querySelector('dialog.scene-lab[open]')) return
  const root = node('dialog', '', 'scene-lab')
  root.setAttribute('aria-label', 'Редактор сценариев')
  root.innerHTML = `
    <div class="scene-wrap">
      <div class="scene-header"><div><span>EMERGIA　/　ЛАБОРАТОРИЯ</span><strong>Редактор сценариев</strong></div>
        <input aria-label="Название сценария" maxlength="70" id="scene-name">
        <select aria-label="Мои сценарии" id="scene-library"></select>
        <button id="scene-save">Сохранить</button><button id="scene-copy">Копия</button><button id="scene-close" aria-label="Закрыть">×</button></div>
      <div class="scene-work">
        <div class="scene-main">
          <div class="scene-tools"></div>
          <div class="scene-field">
            <canvas tabindex="0" aria-label="Карта сценария. Положительные направления X вправо, Y вниз"></canvas>
            <div class="scene-scale"><button id="scene-minus">−</button><button id="scene-all">Вся карта</button><button id="scene-plus">+</button></div>
            <div class="scene-axis">+X →　+Y ↓</div>
            <div class="scene-badge"></div>
          </div>
          <div class="scene-hint" role="status" aria-live="polite"></div>
          <div class="scene-actions"></div>
        </div>
        <div class="scene-side">
          <section class="scene-report"></section>
          <section class="scene-current"></section>
          <section class="scene-properties"></section>
          <details class="scene-goals"><summary>Цель и условия</summary><div></div></details>
          <details class="scene-training"><summary>Обучение копии</summary><div></div></details>
        </div>
      </div>
    </div>`
  document.body.append(root)
  root.showModal()
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const id = (key: string) => $('#scene-' + key)
  const canvas = $<HTMLCanvasElement>('canvas')
  const view = board(canvas)
  const input = $<HTMLInputElement>('#scene-name')
  const listing = $<HTMLSelectElement>('#scene-library')
  const report = $('.scene-report'),
    actions = $('.scene-actions'),
    badge = $('.scene-badge')
  const note = (v: string, warn = false) => {
    $('.scene-hint').textContent = v
    $('.scene-hint').classList.toggle('warn', warn)
  }
  const fail = (e: unknown) => note((e as Error).message || String(e), true)
  const controller = new AbortController()
  let worker: Worker | undefined,
    raf = 0
  root.onclose = () => {
    controller.abort()
    worker?.terminate()
    cancelAnimationFrame(raf)
    root.remove()
  }
  id('close').onclick = () => root.close()
  note('Открываем библиотеку…')
  let lib: Awaited<ReturnType<typeof library>>
  try {
    lib = await library(ctx)
  } catch (e) {
    fail(e)
    return
  }
  if (!root.open) return
  const { models, tech } = lib
  type Running = ReturnType<typeof running>
  let s = await lib.restore(),
    selected = 0,
    brush: Item['kind'] | null = null
  let before: Scene[] = [],
    after: Scene[] = []
  let sim: Running | undefined,
    paused = false,
    teaching = false,
    started = false
  let candidate: Model | undefined,
    summary: TrialReport | undefined,
    demos: Lesson[] = []
  let route: Control[] = []
  let contacts: Record<string, boolean> = {},
    target: Point | undefined
  let checksId = 0
  let saving = false
  const options: Job['options'] = { mode: 'correct', rotate: true, mirror: true }
  const name = () => s.actors[0].version
  const focus = () => s.layout.findIndex((p) => p.kind === 'spawn')
  const draw = () => view.draw(s, models, selected, sim?.w, sim?.t.id)
  const resize = new ResizeObserver(draw)
  resize.observe(canvas)
  controller.signal.addEventListener('abort', () => resize.disconnect())
  id('plus').onclick = () => {
    view.zoom(0.7)
    draw()
  }
  id('minus').onclick = () => {
    view.zoom(1 / 0.7)
    draw()
  }
  id('all').onclick = () => {
    view.all()
    draw()
  }
  function history() {
    summary = undefined
    route = []
    before.push(structuredClone(s))
    if (before.length > 50) before.shift()
    after = []
  }
  function change(fn: () => void) {
    if (worker || sim) return
    history()
    fn()
    render()
  }
  const clear = () => {
    candidate = undefined
    route = []
    demos = []
    summary = undefined
    report.replaceChildren()
  }
  function move(back: boolean) {
    const src = back ? before : after,
      dest = back ? after : before
    const prev = src.pop()
    if (!prev) return
    summary = undefined
    dest.push(s)
    if (prev.actors[0].version !== name()) clear()
    // Undo edits within the open document, never switch back to the original
    // identity after "Save a copy" or roll back an already saved revision.
    s = { ...prev, id: s.id, revision: s.revision }
    selected = Math.min(selected, s.layout.length - 1)
    render()
  }
  function reset() {
    cancelAnimationFrame(raf)
    worker?.terminate()
    worker = undefined
    sim = undefined
    paused = teaching = started = false
    contacts = {}
    target = undefined
    render()
  }
  function archiveList() {
    return lib.list().then((rows) => {
      listing.replaceChildren(new Option('Мои сценарии · ' + rows.length, ''))
      listing.add(new Option('К исходной сцене', 'origin'))
      listing.add(new Option('Новая сцена', 'new'))
      for (const row of rows)
        listing.add(new Option(row.scene.name + ' · ' + row.scene.revision, row.scene.id))
      listing.onchange = async () => {
        const key = listing.value
        if (!key) return
        try {
          const data = rows.find((r) => r.scene.id === key)
          if (key === 'new') {
            const a = structuredClone(s.actors[0])
            a.initial = {}
            delete a.prior
            s = {
              ...s,
              revision: 0,
              id: crypto.randomUUID(),
              origin: 'Своя карта',
              name: 'Новый сценарий',
              goal: { mode: 'all', rules: [] },
              actors: [a],
              layout: [{ kind: 'spawn', x: 0, y: 0 }],
            }
          } else s = await lib.restore(data)
          clear()
          before = []
          after = []
          selected = focus()
          brush = null
          view.fit(s)
          reset()
          if (s.actors.some((a) => !models[a.version]))
            note('Версия недоступна. Выбери замену в свойствах юнита.', true)
        } catch (e) {
          fail(e)
        }
        listing.value = ''
      }
    })
  }
  async function save(asCopy: boolean) {
    if (saving || sim || worker) return
    saving = true
    id('save').toggleAttribute('disabled', true)
    id('copy').toggleAttribute('disabled', true)
    listing.disabled = true
    try {
      checkGoal(s, startWorld(s, models, tech))
      const current = s
      const data = structuredClone(s)
      if (asCopy) {
        data.id = crypto.randomUUID()
        data.revision = 0
        data.name += ' · копия'
      }
      data.revision++
      await lib.save(data)
      if (s !== current || !root.open) return
      Object.assign(s, { id: data.id, revision: data.revision, name: data.name })
      input.value = data.name
      await archiveList()
      ctx.onSave?.(sceneDraft(data))
      note('Сохранено на этом устройстве · редакция ' + s.revision)
    } catch (e) {
      fail(e)
    } finally {
      saving = false
      for (const e of [listing, id('save'), id('copy')]) e.toggleAttribute('disabled', !!sim || !!worker)
    }
  }
  id('save').onclick = () => void save(false)
  id('copy').onclick = () => void save(true)
  input.onchange = () => {
    s.name = input.value.trim() || s.name
    input.value = s.name
  }
  function remove() {
    const p = s.layout[selected]
    if (!p || selected === focus()) return
    change(() => {
      if (p.kind === 'spawn') s.actors.splice(spawnPoints(s).indexOf(p), 1)
      s.layout.splice(selected, 1)
      selected = focus()
    })
  }
  async function version(i: number, id: string) {
    const active = s
    try {
      await lib.ensure(id)
      if (s !== active) return
      change(() => {
        if (i === 0) clear()
        const actor = s.actors[i]
        actor.version = id
        delete actor.prior
        const { material, spores, hp, vx, vy } = actor.initial
        actor.initial = { material, spores, hp, vx, vy }
      })
    } catch (e) {
      fail(e)
    }
  }
  function tools() {
    const host = $('.scene-tools')
    host.replaceChildren()
    const set = (v: typeof brush) => {
      brush = v
      render()
    }
    host.append(button('Выбор', () => set(null), !brush ? 'on' : ''))
    for (const k of Object.keys(labels) as Item['kind'][]) {
      if (k === 'operator' && tech && !tech.includes('operator')) continue
      if (k === 'nest' && s.worldId !== 'frontier') continue
      if (
        tech &&
        ((k === 'wall' && !tech.includes('walls')) ||
          (['ice', 'sand', 'moss'].includes(k) && !tech.includes('procedural')))
      )
        continue
      host.append(button(labels[k], () => set(k), brush === k ? 'on' : ''))
    }
    const undo = button('↶', () => move(true)),
      redo = button('↷', () => move(false))
    undo.title = 'Отменить'
    redo.title = 'Повторить'
    undo.disabled = !before.length
    redo.disabled = !after.length
    host.append(undo, redo)
  }
  let actionLayout = ''
  function controls() {
    // Applying a number field on blur must not replace the very button the
    // player is about to click. Its handlers read the current scene on demand.
    const layout = sim || worker ? '' : demos.length ? 'train' : 'preview'
    if (layout && layout === actionLayout) return
    actionLayout = layout
    actions.replaceChildren()
    if (worker) {
      actions.append(button('Остановить расчёт', reset))
      return
    }
    if (sim) {
      actions.append(
        button(paused ? 'Продолжить' : 'Пауза', () => {
          paused = !paused
          controls()
        }),
        button('Сначала', reset),
      )
      if (teaching) actions.append(button('Завершить показ', finish, 'primary'))
      if (teaching)
        for (const [key, text, cmd] of [
          ['KeyV', 'Рывок · V', 'boost'],
          ['KeyG', 'Подбор · G', 'pickup'],
          ['KeyB', 'Пила · B', 'drill'],
          ['ShiftLeft', 'Малая мощность · Shift', 'drillPower'],
          ['KeyX', 'Огонь · X', 'fire'],
          ['KeyF', 'Лечение · F', 'heal'],
          ['KeyQ', 'Деление · Q', 'divide'],
          ['KeyE', 'Молния · E', 'bolt'],
          ['Digit1', 'Модуль 1', 'mount1'],
          ['Digit2', 'Модуль 2', 'mount2'],
          ['Digit3', 'Модуль 3', 'mount3'],
          ['Digit4', 'Модуль 4', 'mount4'],
        ]) {
          if (!sim.t.l.b.s.outputs.includes(cmd)) continue
          const b = button(text, () => {})
          b.onpointerdown = (e) => {
            e.preventDefault()
            b.setPointerCapture(e.pointerId)
            contacts[key] = true
            started = true
            b.classList.add('on')
          }
          b.onlostpointercapture = () => {
            contacts[key] = false
            b.classList.remove('on')
          }
          actions.append(b)
        }
      return
    }
    actions.append(
      button('▶ Пробный заезд', () => play(false)),
      button('Показать маршрут', () => play(true), 'primary'),
    )
    if (ctx.world) actions.append(button('Исходный момент', () => play(false, true)))
    actions.append(
      button(
        demos.length ? 'Обучить и проверить' : 'Проверить в серии',
        calculate,
        demos.length ? 'primary' : '',
      ),
    )
  }
  function render() {
    input.value = s.name
    const locked = !!sim || !!worker
    root.classList.toggle('playing', locked)
    for (const e of [listing, id('save'), id('copy')]) e.toggleAttribute('disabled', locked || saving)
    input.disabled = locked
    $('.scene-side').inert = locked
    $('.scene-tools').inert = locked
    if (!locked) {
      tools()
      badge.textContent = s.origin
      properties($('.scene-properties'), s, selected, lib, change, version, remove)
      const current = $('.scene-current')
      const units = spawnPoints(s)
      current.replaceChildren(
        choice(
          'Выбранный объект',
          s.layout.map((p, i) => [
            String(i),
            labels[p.kind] +
              (p.kind === 'spawn' ? ' №' + (units.indexOf(p) + 1) : '') +
              ' · ' +
              p.x +
              ', ' +
              p.y,
          ]),
          String(selected),
          (v) => {
            selected = Number(v)
            brush = null
            view.focus(s.layout[selected])
            render()
          },
        ),
      )
      goalForm($('.scene-goals > div'), s, change)
      const training = $('.scene-training > div')
      training.replaceChildren(
        node(
          'p',
          'Показы и обучение относятся только к юниту №1. Другие участники управляются своими сетями.',
        ),
      )
      const modes = [
        ['correct', 'Коррекция'],
        ['extend', 'Дообучение'],
        ['retrain', 'Переобучение'],
      ] as [string, string][]
      training.append(
        choice(
          'Метод',
          modes.filter(([k]) => k === 'correct' || !tech || tech.includes(k)),
          options.mode ?? 'correct',
          (v) => {
            options.mode = v as Job['options']['mode']
            render()
          },
        ),
      )
      if (!tech || tech.includes('repeat'))
        training.append(
          numberField(
            'Повторы',
            options.steps ?? (options.mode === 'retrain' ? 2400 : options.mode === 'extend' ? 320 : 64),
            1,
            5000,
            (v) => (options.steps = v),
          ),
        )
      if (models[name()]?.spec.activations[0] === 'gru')
        training.append(
          node(
            'p',
            'Записываем память GRU. Чтобы сохранить последовательность сигналов, повороты и отражения выключены.',
          ),
        )
      else {
        if (!tech || tech.includes('rotate'))
          training.append(checkbox('Повороты', !!options.rotate, (v) => (options.rotate = v)))
        if (!tech || tech.includes('mirror'))
          training.append(
            checkbox('Зеркальные отражения', !!options.mirror, (v) => (options.mirror = v)),
          )
      }
      if (demos.length)
        training.append(
          button('Убрать показ · ' + demos.length, () => {
            demos = []
            route = []
            render()
          }),
        )
      if (candidate)
        training.append(
          button('Вернуть исходную сеть', () => {
            clear()
            render()
          }),
        )
      if (summary) showReport(summary)
      else report.replaceChildren()
      note(
        brush
          ? 'Выбери место на карте · ' + labels[brush]
          : demos.length
            ? 'Записано примеров · ' + demos.length + ' · Запусти обучение копии'
            : candidate
              ? 'Пробный заезд использует обученную копию'
              : 'Перетащи объект или выбери кисть и нажми на поле. Юнит №1 — основной.',
      )
      try {
        startWorld(s, models, tech)
      } catch (e) {
        fail(e)
      }
    }
    controls()
    draw()
  }
  function showReport(r: TrialReport) {
    reportPanel(report, r, s.goal, !!candidate)
    if (r.correction) report.append(button('Показать здесь', () => play(true, false, r.correction)))
    if (candidate) {
      const save = button(
        'Сохранить дочернюю версию',
        async () => {
          save.disabled = true
          try {
            const text =
              'Сценарий · ' +
              s.name.slice(0, 55) +
              ' · проверено ' +
              r.checks.length +
              ' пар · лучше ' +
              r.wins +
              ' · хуже ' +
              r.losses +
              ' · без оценки ' +
              r.unrated
            await lib.saveVersion(s, candidate!, text, r.risk)
            save.textContent = 'Версия сохранена'
            note('Найди версию в разделе «Мои виды».')
          } catch (e) {
            fail(e)
            save.disabled = false
          }
        },
        'primary',
      )
      report.append(save)
    }
  }
  function calculate() {
    try {
      checkGoal(s, startWorld(s, models, tech))
      const task = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker = task
      render()
      note('Сравниваем версии на одинаковых стартах…')
      const hasDemo = demos.length > 0
      worker.onmessage = ({ data }) => {
        if (!root.open || worker !== task) return
        if (data.error) {
          reset()
          note(data.error, true)
          return
        }
        if (data.percent != null) {
          note('Обучение и парные заезды · ' + data.percent + '%')
          return
        }
        if (hasDemo) candidate = data.candidate
        summary = data.report
        demos = []
        route = []
        reset()
        $('.scene-side').scrollTop = 0
        note('Готово · ' + data.report.checks.length + ' новых стартов. Результаты в отчёте.')
      }
      worker.onerror = (e) => {
        if (!root.open || worker !== task) return
        reset()
        note(e.message || 'Не удалось выполнить серию', true)
      }
      const active = Object.fromEntries(s.actors.map((a) => [a.version, models[a.version]]))
      const job: Job = {
        scene: s,
        models: active,
        tech,
        options,
        lessons: demos,
        controls: route,
        candidate,
        checksId: ++checksId,
      }
      worker.postMessage(job)
    } catch (e) {
      reset()
      fail(e)
    }
  }
  const keys = (a: string, b: string) => Number(!!(contacts[a] || contacts[b]))
  function control(r: Running): Control {
    let fx = keys('KeyD', 'ArrowRight') - keys('KeyA', 'ArrowLeft')
    let fy = keys('KeyS', 'ArrowDown') - keys('KeyW', 'ArrowUp')
    if (target) {
      fx = target.x
      fy = target.y
    }
    const aim = fx || fy ? { x: r.t.x + fx * 100, y: r.t.y + fy * 100 } : undefined
    return {
      fx,
      fy,
      aim,
      fire: contacts.KeyX,
      boost: contacts.KeyV,
      pickup: contacts.KeyG,
      heal: contacts.KeyF,
      divide: contacts.KeyQ,
      bolt: contacts.KeyE,
      mount1: contacts.Digit1,
      mount2: contacts.Digit2,
      mount3: contacts.Digit3,
      mount4: contacts.Digit4,
      drill: contacts.KeyB,
      drillPower: contacts.ShiftLeft ? 0 : 1,
    }
  }
  let exact = false
  function finish() {
    if (!sim) return
    const r = sim.result
    const message =
      (exact ? 'Исходный момент · ' : '') +
      outcome(r.success) +
      ' · ' +
      fmt(r.seconds) +
      ' с · подобрано ' +
      fmt(r.picked ?? 0) +
      ' · доставлено ' +
      fmt(r.delivered ?? 0) +
      ' ◆'
    const wasTeaching = teaching
    if (wasTeaching && sim.examples.length) {
      demos = sim.examples
      route = sim.controls
      summary = undefined
    }
    reset()
    if (!wasTeaching) note(message)
  }
  function play(show: boolean, original = false, scene = s) {
    try {
      const copy = ctx.frame?.decisionCopy
      const w =
        original && ctx.world ? structuredClone(ctx.world) : startWorld(scene, models, tech, candidate)
      if (!original) checkGoal(scene, w)
      w.mode = 'frozen'
      if (original) {
        w.teacher = null
        w.control = { fx: 0, fy: 0 }
      }
      sim = running(
        w,
        original ? (copy?.unit ?? w.tanks[0].id) : w.tanks[0].id,
        scene.goal,
        scene.duration,
        show,
      )
      teaching = show
      started = !show
      exact = original
      render()
      badge.textContent = original
        ? 'Снимок мира · исходная сеть'
        : show
          ? 'Запись показа · юнит №1'
          : 'Копия · веса фиксированы'
      note(
        show ? 'Начни движение клавишами WASD или удерживай точку на карте.' : 'Пробный заезд на копии',
      )
      canvas.focus()
      let last = performance.now(),
        acc = 0
      const frame = (now: number) => {
        if (!sim || !root.open) return
        if (!paused && started) acc += Math.min(100, now - last) * 0.06
        last = now
        if (acc < 1) {
          raf = requestAnimationFrame(frame)
          return
        }
        try {
          while (acc >= 1) {
            acc--
            if (!sim.step(show ? control(sim) : undefined)) {
              finish()
              return
            }
          }
          if (started)
            badge.textContent =
              fmt(sim.result.seconds) +
              ' с · мешок ' +
              fmt(sim.t.material + (sim.t.spores ?? 0)) +
              ' / 12 · сдано ' +
              fmt(sim.result.delivered ?? 0) +
              ' ◆'
          draw()
          raf = requestAnimationFrame(frame)
        } catch (e) {
          reset()
          fail(e)
        }
      }
      raf = requestAnimationFrame(frame)
    } catch (e) {
      reset()
      fail(e)
    }
  }
  function aim(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    const x = e.clientX - rect.left - rect.width / 2,
      y = e.clientY - rect.top - rect.height / 2
    const len = Math.max(16, Math.hypot(x, y))
    target = { x: x / len, y: y / len }
    started = true
  }
  let drag: { id: number; offset: Point; moved: boolean } | undefined
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    if (sim) {
      if (teaching) aim(e)
      return
    }
    if (worker) return
    const p = view.position(e)
    if (brush) {
      const kind = brush
      change(() => {
        if (['operator', 'marker', 'home', 'nest'].includes(kind)) s.layout = s.layout.filter((p) => p.kind !== kind)
        if (kind === 'spawn') s.actors.push({ version: name(), initial: {} })
        selected =
          s.layout.push({
            ...p,
            kind,
            ...(['ice', 'moss', 'sand'].includes(kind) ? { size: 3 } : {}),
          } as Item) - 1
        brush = null
      })
    } else {
      const i = view.hit(s, e)
      if (i < 0) return
      selected = i
      const q = s.layout[i]
      drag = { id: e.pointerId, offset: { x: p.x - q.x, y: p.y - q.y }, moved: false }
      render()
    }
  }
  canvas.onpointermove = (e) => {
    if (sim && teaching && canvas.hasPointerCapture(e.pointerId)) {
      aim(e)
      return
    }
    if (!drag || drag.id !== e.pointerId) return
    const p = view.position(e)
    if (!drag.moved) {
      history()
      drag.moved = true
    }
    const clamp = (n: number) => Math.max(-720, Math.min(720, n))
    Object.assign(s.layout[selected], { x: clamp(p.x - drag.offset.x), y: clamp(p.y - drag.offset.y) })
    draw()
  }
  canvas.onlostpointercapture = () => {
    target = undefined
    if (drag) {
      drag = undefined
      render()
    }
  }
  const keyboard = (e: KeyboardEvent) => {
    if (!root.open) return
    e.stopImmediatePropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (sim || worker) reset()
      else root.close()
      return
    }
    if (
      !teaching ||
      ![
        'KeyW',
        'KeyS',
        'KeyA',
        'KeyD',
        'KeyB',
        'KeyV',
        'KeyF',
        'KeyX',
        'KeyG',
        'KeyQ',
        'KeyE',
        'Digit1',
        'Digit2',
        'Digit3',
        'Digit4',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'ShiftLeft',
      ].includes(e.code)
    )
      return
    e.preventDefault()
    contacts[e.code] = e.type === 'keydown'
    if (contacts[e.code]) started = true
  }
  window.addEventListener('keydown', keyboard, { capture: true, signal: controller.signal })
  window.addEventListener('keyup', keyboard, { capture: true, signal: controller.signal })
  window.addEventListener(
    'blur',
    () => {
      contacts = {}
      target = undefined
      if (sim) {
        paused = true
        controls()
      }
    },
    { signal: controller.signal },
  )
  selected = focus()
  view.fit(s)
  render()
  if (lib.offline) note('Библиотека недоступна. Изменения можно сохранить на устройстве.', true)
  archiveList().catch(fail)
}
