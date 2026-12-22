import type { account } from '../beta/arena'
import { appearance } from '../beta/appearance'
import { thumbnail } from '../beta/mapPanels'
import { byId } from '../beta/tree'
import { setupResearch } from '../ui/research'
import { cosIcon } from '../ui/cosmos'
import { mountLab, type LabState } from './lab'
import { sectorCanvas } from './sectorCanvas'
import type { SectorView } from './sector'
import { departure } from './departure'
import { firstSpecies, paints, paintRGB } from './identity'
import './course.css'

type Step = LabState['step'] | 'intro' | 'sector' | 'publish' | 'outro' | 'done'
export type Profile = ReturnType<typeof account> & {
  onboarding?: boolean
  uid: string
  arena?: string
  queue?: { arenaId?: string; position: number; until?: number }
  invitation?: { arenaId: string }
}
export type Course = Omit<LabState, 'step'> & {
  step: Step
  rev: number
  bank: number
  trained?: boolean
  pub?: number
  sector: SectorView
  profile: Profile
  retirable?: { id: string; name: string; version: number }[]
  risk?: boolean
  processing?: boolean
  occupied?: boolean
  conflict?: boolean
  error?: string
}
export type Request = (path: string, body?: unknown) => Promise<any>
type Action = { op: string; [key: string]: unknown }
const cost = byId.get('r1')!.cost
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export async function startCourse(request: Request, active: (id: string) => void, ready: () => void) {
  const tab = crypto.randomUUID()
  const root = document.createElement('div')
  root.id = 'firstFlight'
  const flash = document.createElement('div')
  flash.id = 'flightError'
  flash.setAttribute('role', 'alert')
  flash.hidden = true
  document.body.classList.add('in-course')
  document.body.append(root, flash)
  const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector)!
  let state: Course = await request('onboarding')
  let cleanup = () => {}
  let playing = false
  let timer = 0,
    flashing = 0
  let sending: Promise<void> | undefined
  let screen = ''
  let draft: { name: string; paint: string } | undefined
  let variant = 0
  let board: ReturnType<typeof sectorCanvas> | undefined
  const completed = () => location.replace('./?published=' + state.pub)
  if (state.step === 'done') return completed()

  function message(error: unknown) {
    flash.textContent = error instanceof Error ? error.message : String(error)
    flash.hidden = false
    clearTimeout(flashing)
    flashing = window.setTimeout(() => (flash.hidden = true), 6500)
  }
  function stop() {
    playing = false
    clearTimeout(timer)
    board?.update(state.sector, true)
  }
  function teardown() {
    stop()
    cleanup()
    cleanup = () => {}
    board = undefined
    root.replaceChildren()
    root.scrollTop = 0
    flash.hidden = true
  }
  function shell(index: number, content: string) {
    const steps = ['Добыча', 'Исследования', 'Сеть', 'Показ', 'Версия', 'Экспедиция']
    root.innerHTML = `<div class="flight">
      <div class="fl-nav">
        <div class="fl-logo"><img src="./emergia.svg" width="31" height="31" alt="">EMERGIA</div>
        <div class="fl-path" aria-label="Шаги знакомства">${steps.map((s, i) => `<span class="${i === index ? 'current' : i < index ? 'checked' : ''}" ${i === index ? 'aria-current="step"' : ''}><i>${i < index ? '✓' : i + 1}</i>${s}</span>`).join('')}</div>
        <button data-fl="account" title="Аккаунт">${cosIcon('user', 17)}<span></span></button>
      </div>
      <div class="fl-content">${content}</div>
    </div>`
    find('[data-fl=account] span').textContent = state.profile.name
    find('[data-fl=account]').onclick = () => {
      if (playing) void pauseSector().catch(message)
      document.getElementById('identity')!.click()
    }
  }
  function card(index: number, kicker: string, title: string, content: string) {
    shell(
      index,
      `<div class="fl-card fl-compact"><div class="fl-kicker">${kicker}</div><h1>${title}</h1>${content}</div>`,
    )
  }
  function resumePrompt() {
    teardown()
    screen = 'resume'
    card(
      0,
      'СОХРАНЕНО В КОЛОНИИ',
      'Продолжить знакомство?',
      `<p>Прогресс сохранён. Если сектор открыт на другом устройстве, управление перейдёт сюда.</p>
       <button class="fl-primary" data-fl="claim">Продолжить здесь ${cosIcon('next')}</button>`,
    )
    find('[data-fl=claim]').onclick = () => void claim().catch(message)
  }
  function offline() {
    teardown()
    screen = 'offline'
    card(
      0,
      'НЕТ СВЯЗИ',
      'Сектор на паузе',
      '<p>Загрузим последний подтверждённый шаг. Если проверка уже началась, повторять показ не придётся.</p><button class="fl-primary" data-fl="reload">Подключиться снова</button>',
    )
    find('[data-fl=reload]').onclick = () => location.reload()
  }
  async function exchange(action: Action) {
    const packet = { ...action, tab, request: crypto.randomUUID(), rev: state.rev }
    const post = () => request('onboarding', packet)
    let next: Course
    try {
      next = await post().catch(async (e) => {
        if (e.status) throw e
        await pause(350)
        return post()
      })
      if (next.conflict) {
        state = next
        resumePrompt()
        throw Error('Прогресс изменился. Продолжи с сохранённого шага.')
      }
      while (next.processing) {
        await pause(400)
        next = await request('onboarding')
      }
    } catch (e: any) {
      if (!e.status && screen !== 'resume') offline()
      throw e
    }
    state = { ...state, ...next }
    if (next.profile) state = next
    if (state.step === 'done') return completed()
    if (state.error) message(state.error)
  }
  function locked(action: Action) {
    if (sending) return Promise.reject(Error('Дождись сохранения'))
    sending = exchange(action).finally(() => {
      sending = undefined
    })
    return sending
  }
  async function submit(action: Action) {
    if (action.op === 'save' && !action.name) return render('name')
    await locked(action)
    // Both experiments share the same controls. Keep the current hint and scroll position.
    if (action.op === 'radius' && state.step === 'cargo') return
    render()
    if (state.error) message(state.error)
  }
  const act = (action: Action) => () => void submit(action).catch(message)
  async function claim() {
    state = await request('onboarding')
    await submit({ op: 'claim' })
  }
  function loop() {
    clearTimeout(timer)
    if (!playing || document.hidden || state.sector.delivered >= 100) return
    timer = window.setTimeout(async () => {
      if (!playing || document.hidden) return
      try {
        const last = state.sector.delivered
        await locked({ op: 'tick' })
        if (!board) return
        if (
          state.sector.delivered >= 100 ||
          (state.step === 'sector' && last < 72 && state.sector.delivered >= 72)
        )
          stop()
        updateBoard()
        loop()
      } catch (e) {
        stop()
        if (board) updateBoard()
        message(e)
      }
    }, 550)
  }
  async function pauseSector() {
    stop()
    await sending
    if (!board) return
    await locked({ op: 'pause' })
    updateBoard()
  }
  async function play() {
    await sending
    if (!board || playing || state.sector.delivered >= 100 || document.hidden) return
    await locked({ op: 'resume' })
    playing = true
    updateBoard()
    loop()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) void pauseSector().catch(message)
  })
  window.addEventListener('pagehide', stop)
  function updateBoard() {
    const s = state.sector
    board?.update(s, !playing)
    find('[data-n=bank]').textContent =
      state.bank.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ◆'
    find('[data-n=held]').textContent = s.held + ' ◆'
    find('[data-n=left]').textContent = s.remaining + ' ◆'
    find('[data-n=sum]').textContent = s.delivered + ' / 100 ◆'
    find('progress').setAttribute('value', String(s.delivered))
    const b = find<HTMLButtonElement>('[data-fl=pause]')
    b.textContent = playing ? 'Ⅱ  Пауза' : '▶  Продолжить добычу'
    b.hidden = s.delivered === 100 || state.step === 'intro'
    find('.fl-beacon').textContent =
      state.step === 'intro' ? 'СТАРТ' : s.delivered === 100 ? 'СОБРАНО' : playing ? 'В ПОЛЁТЕ' : 'ПАУЗА'
    if (state.step === 'sector') {
      const known = state.profile.tech.includes('r1')
      const enough = s.delivered > 0 && (known || state.bank >= cost)
      const title = find('h1'),
        p = find('[data-fl=hint]')
      title.textContent = !s.delivered
        ? 'Первая доставка'
        : enough
          ? known
            ? 'Обзор уже улучшен'
            : 'Открой «Круг I»'
          : 'Собери ' + cost + ' ◆'
      p.textContent = !s.delivered
        ? 'Юниты сами находят материал. Смотри, как они подбирают его и везут на базу.'
        : enough
          ? known
            ? '«Круг I» уже изучен. Проверь в конструкторе, как меняется обзор. Повторно платить не нужно.'
            : 'Этого хватит на первое исследование за ' +
              cost +
              ' ◆. «Круг I» позволит увеличить обзор с 64 до 120.'
          : 'До первого исследования осталось ' +
            Math.ceil(cost - state.bank) +
            ' ◆. Материал попадает на счёт только после разгрузки на базе.'
      const next = find<HTMLButtonElement>('[data-fl=research]')
      next.textContent = known ? 'В конструктор →' : 'К исследованиям →'
      next.disabled = !enough
      if (enough) find('.fl-path span:first-child').classList.replace('current', 'checked')
      if (enough) root.querySelector('.fl-path span:nth-child(2)')!.className = 'current'
    }
    if (state.step === 'outro') {
      find('[data-fl=toggle]').hidden = s.delivered === 100
      find('[data-fl=restore]').hidden = s.delivered === 100 || state.trained === true
      find('h1').textContent =
        s.delivered === 100 ? 'Весь материал на базе' : 'Осталось ' + (100 - s.delivered) + ' ◆'
      find('[data-fl=hint]').textContent =
        s.delivered === 100
          ? 'Можно отправлять свой рой в экспедицию.'
          : 'Сейчас в секторе ' +
            (state.trained ? 'твой рой «' + state.model.spec.name + '»' : 'заводские Курьеры') +
            '. При смене версии груз из мешков вернётся на карту.'
    }
  }
  function sector() {
    const intro = state.step === 'intro',
      outro = state.step === 'outro'
    shell(
      outro ? 5 : 0,
      `<div class="fl-grid">
      <div class="fl-radar fl-card">
        <div class="fl-caption"><span>${cosIcon('aim')} Учебный сектор</span><strong class="fl-beacon"></strong></div>
        <canvas aria-label="Три Курьера собирают золотой материал вокруг бирюзовой базы"></canvas>
        <div class="fl-legend"><span>⬡ База</span><span>◆ Материал</span><span>◉ Курьер</span></div>
      </div>
      <div class="fl-side">
        <div class="fl-kicker">${outro ? 'ЭКСПЕДИЦИЯ' : 'ЛИЧНАЯ КАРТА  /  01'}</div>
        <h1>Первый рейс</h1>
        <p data-fl="hint">Выпусти трёх заводских Курьеров. Они соберут материал на первое исследование. Затем ты научишь одного забирать вдвое больше за рейс.</p>
        <div class="fl-stock">
          <div class="fl-caption">Доставлено из сектора <strong data-n="sum"></strong></div>
          <progress aria-label="Доставлено" max="100"></progress>
          <div class="fl-bins"><div>На карте<strong data-n="left"></strong></div><div>В мешках<strong data-n="held"></strong></div><div>На базе<strong data-n="bank"></strong></div></div>
        </div>
        ${intro ? '<p class="fl-note">Один проход на колонию. Запас не пополняется. Можно прерваться и продолжить с этого места.</p>' : ''}
        ${state.profile.slots.length ? '<p class="fl-note">Твоя экспедиция продолжается в общем мире. Её юниты остаются на карте.</p>' : ''}
        <div class="fl-stack">
          ${
            intro
              ? '<button class="fl-primary" data-fl="start">Выпустить Курьеров →</button>'
              : outro
                ? `
          <button class="fl-primary" data-fl="leave">В общий мир →</button>
          <button data-fl="toggle">${state.trained ? 'Вернуть заводских' : 'Выпустить свою версию'}</button>
          <button data-fl="restore">Перезапустить заводских</button>`
                : '<button class="fl-primary" data-fl="research">К исследованиям →</button>'
          }
          <button data-fl="pause"></button>
        </div>
      </div>
    </div>`,
    )
    if (state.trained) {
      const legend = find('.fl-legend span:last-child')
      legend.textContent = '◉ ' + state.model.spec.name
      legend.style.color = appearance(state.model.spec).color
      find('canvas').setAttribute(
        'aria-label',
        'Рой «' + state.model.spec.name + '» собирает материал вокруг базы',
      )
    }
    board = sectorCanvas(find('canvas'), state.sector, state.trained ? state.model.spec : undefined)
    cleanup = () => board?.close()
    find('[data-fl=pause]').onclick = () => void (playing ? pauseSector() : play()).catch(message)
    if (intro) find('[data-fl=start]').onclick = act({ op: 'start' })
    else if (outro) {
      find('[data-fl=leave]').onclick = () =>
        void pauseSector()
          .then(() => render('departure'))
          .catch(message)
      const swap = async (trained: boolean) => {
        await pauseSector()
        await locked({ op: 'switch', trained })
        render('gather')
      }
      find('[data-fl=toggle]').onclick = () => void swap(!state.trained).catch(message)
      find('[data-fl=restore]').onclick = () => void swap(false).catch(message)
    } else {
      find('[data-fl=research]').onclick = async () => {
        try {
          await pauseSector()
          if (state.profile.tech.includes('r1')) return await submit({ op: 'research' })
          state.profile = await request('me')
          window.dispatchEvent(new CustomEvent('science-tech', { detail: 'r1' }))
        } catch (e) {
          message(e)
        }
      }
    }
    updateBoard()
    if (!intro && state.sector.delivered < 100 && (outro || state.sector.delivered < 72))
      void play().catch(message)
  }
  function finish() {
    const s = state.sector
    card(
      5,
      'ВЕРСИЯ ОПУБЛИКОВАНА',
      'Рой готов к вылету',
      `
      <p>В общем мире у тебя останутся «Круг I», обученная сеть и материал на базе. После отправки роя учебный сектор закроется.</p>
      ${s.held && !state.trained ? '<p class="fl-note">При смене роя груз из мешков вернётся на карту. Можно сначала дождаться разгрузки заводских Курьеров.</p>' : ''}
      <div class="fl-stock"><div class="fl-bins"><div>На карте<strong>${s.remaining} ◆</strong></div><div>В мешках<strong>${s.held} ◆</strong></div><div>На базе<strong>${state.bank.toLocaleString('ru-RU')} ◆</strong></div></div></div>
      <div class="fl-stack">
        ${s.delivered < 100 ? `<button data-fl="gather">Добрать ${100 - s.delivered} ◆ своим роем</button>` : ''}
        ${s.held && !state.trained ? '<button data-fl="wait">Дождаться разгрузки</button>' : ''}
        <button class="fl-primary" data-fl="leave">Выбрать карту →</button>
      </div>`,
    )
    find('h1').textContent = 'Рой «' + state.model.spec.name + '» готов к вылету'
    find('[data-fl=leave]').onclick = () => render('departure')
    if (s.held && !state.trained) find('[data-fl=wait]').onclick = () => render('gather')
    if (s.delivered < 100)
      find('[data-fl=gather]').onclick = async () => {
        try {
          if (!state.trained) await locked({ op: 'switch', trained: true })
          render('gather')
        } catch (e) {
          message(e)
        }
      }
  }
  function version() {
    if (screen === 'name') {
      const design = (draft ??= firstSpecies(state.profile.uid))
      card(
        4,
        'УРОК ПРОЙДЕН  /  2 ◆ ЗА РЕЙС',
        'Твой первый вид',
        `
        <p>Выбери имя и цвет, чтобы узнавать свой рой на общей карте.</p>
        <form class="fl-stack">
          <div class="fl-design">
            <div class="fl-preview" aria-hidden="true"></div>
            <div>
              <label for="fl-name">Название вида</label>
              <input id="fl-name" name="label" maxlength="32" autocomplete="off" required>
              <button type="button" data-fl="suggest">${cosIcon('history', 15)} Другое имя</button>
            </div>
          </div>
          <div class="fl-caption">Цвет корпуса <strong data-fl="color" aria-live="polite"></strong></div>
          <div class="fl-paints" role="group" aria-label="Цвет корпуса"></div>
          <p class="fl-note">Новый вид унаследует обученную сеть. Заводской Курьер сохранится отдельно.</p>
          <button class="fl-primary" type="submit">Сохранить вид →</button>
          <button type="button" data-fl="back">Назад к проверке</button>
        </form>`,
      )
      const input = find<HTMLInputElement>('#fl-name')
      input.value = design.name
      input.oninput = () => (design.name = input.value)
      find('[data-fl=suggest]').onclick = () => {
        design.name = input.value = firstSpecies(state.profile.uid, ++variant).name
      }
      const palette = find('.fl-paints')
      const preview = find('.fl-preview')
      const colorLabel = find('[data-fl=color]')
      const choose = (hex: string) => {
        design.paint = hex
        preview.style.setProperty('--paint', hex)
        colorLabel.style.setProperty('--paint', hex)
        preview.replaceChildren(thumbnail(appearance({ ...state.model.spec, color: paintRGB(hex) })))
        for (const button of palette.querySelectorAll('button')) {
          const selected = button.value === hex
          button.setAttribute('aria-pressed', String(selected))
          if (selected) colorLabel.textContent = button.title
        }
      }
      for (const [hex, label] of paints) {
        const button = document.createElement('button')
        button.type = 'button'
        button.title = label
        button.setAttribute('aria-label', label)
        button.value = hex
        button.style.setProperty('--paint', hex)
        button.onclick = () => choose(hex)
        palette.append(button)
      }
      choose(design.paint)
      find('form').onsubmit = (e) => {
        e.preventDefault()
        const name = input.value.trim()
        if (!name) {
          input.focus()
          return message('Введи название вида')
        }
        act({ op: 'save', name, paint: design.paint })()
      }
      find('[data-fl=back]').onclick = () => render()
    } else {
      card(
        4,
        'МОИ ВИДЫ  /  СОХРАНЕНО',
        'Выпуск в экспедицию',
        `
        <div class="fl-lineage"><span>Курьер</span>${cosIcon('next', 23)}<strong></strong></div>
        <p>Публикация добавит эту версию в список для выпуска. Ты сам выберешь карту и численность роя.</p>
        ${state.risk ? '<p class="fl-warn">Курьер прошёл урок, но не вернулся в проверке с одним кусочком.</p><label><input type="checkbox"> Подтверждаю публикацию с риском потери навыка</label>' : ''}
        <div class="fl-stack"></div>`,
      )
      find('.fl-lineage strong').textContent = state.model.spec.name
      find('.fl-lineage strong').style.setProperty('--paint', appearance(state.model.spec).color)
      const box = find('.fl-stack')
      if (state.retirable) {
        box.innerHTML =
          '<p class="fl-warn">Все 32 места заняты. Выбери версию для снятия с публикации или дождись возвращения экспедиции.</p>'
        for (const v of state.retirable) {
          const btn = document.createElement('button')
          btn.textContent = 'Снять с публикации · ' + v.name + ' v' + v.version
          btn.onclick = () => {
            if (confirm(btn.textContent + '?')) act({ op: 'free', id: v.id })()
          }
          box.append(btn)
        }
        const refresh = document.createElement('button')
        refresh.textContent = 'Обновить список'
        refresh.onclick = () => location.reload()
        box.prepend(refresh)
      } else {
        box.innerHTML = '<button data-fl="publish" class="fl-primary">Опубликовать →</button>'
        find('[data-fl=publish]').onclick = () =>
          act({ op: 'publish', confirmRisk: find<HTMLInputElement>('input')?.checked === true })()
      }
    }
  }
  function render(page: string = state.step) {
    teardown()
    screen = page
    root.dataset.screen = page
    document.title = 'Emergia · Первое знакомство'
    if (['intro', 'sector', 'gather'].includes(page)) return sector()
    if (page === 'name' || page === 'publish') return version()
    if (page === 'outro') return finish()
    if (page === 'departure') {
      card(5, 'ОБЩИЙ МИР', 'Первая экспедиция', '<div class="fl-depart"></div>')
      cleanup = departure(
        find('.fl-depart'),
        state,
        request,
        () => render(),
        async (body) => {
          await locked({ op: 'deploy', ...body })
          if (state.step !== 'done') render('departure')
        },
        message,
      )
      return
    }
    cleanup = mountLab(root, state as LabState, submit)
  }
  setupResearch(() => {}, active, {
    current: () => state.profile,
    updated: (p) => (state.profile = p as Profile),
    apply: () => {},
    firstResearch: () => submit({ op: 'research' }),
  })
  if (state.occupied) resumePrompt()
  else await claim()
  ready()
}
