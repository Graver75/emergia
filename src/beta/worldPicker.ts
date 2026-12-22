import { canVisit, worlds, type ArenaListing, type WorldId } from './worlds'
import './worldPicker.css'

type Destination = Pick<ArenaListing, 'arenaId' | 'worldId' | 'name'>
type Profile = {
  uid?: string
  bank: number
  migoDiscovered?: boolean
  revision: number
  slots: { until: number }[]
  time: number
  worlds?: WorldId[]
  arena?: string
  location?: Destination
  invitation?: Destination
  queue?: { arenaId?: string; worldId: WorldId }
}
const worldById = (id: WorldId) => worlds.find((w) => w.id === id)!
const plural = new Intl.PluralRules('ru')
function swarms(count: number) {
  const form = plural.select(count)
  return count + (form === 'one' ? ' рой' : form === 'few' ? ' роя' : ' роёв')
}
export function worldPicker(
  request: (path: string, body?: unknown) => Promise<any>,
  profile: (p: any) => void,
  note: (text: string) => void,
  clock: () => number,
) {
  const btn = document.createElement('button')
  btn.id = 'openWorlds'
  btn.hidden = true
  btn.innerHTML = '<span>Миры</span><strong></strong><span>›</span>'
  document.getElementById('queue')!.before(btn)
  const sector = document.getElementById('mapSector')!
  const modal = document.createElement('dialog')
  modal.id = 'worldPicker'
  modal.setAttribute('aria-labelledby', 'worldsTitle')
  modal.innerHTML = `
    <header>
      <div><small>EMERGIA　/　ЭКСПЕДИЦИЯ</small><h2 id="worldsTitle">Миры и карты</h2></div>
      <strong class="balance"></strong>
      <button type="button" aria-label="Закрыть">×</button>
    </header>
    <div class="world-body">
      <div class="world-cards" role="group" aria-label="Выбор мира"></div>
      <div class="world-intel"></div>
      <div class="world-warning"></div>
      <div class="world-purchase"></div>
      <div class="world-line"><h3>Карты</h3><button class="reload">Обновить</button></div>
      <div class="world-list"></div>
      <div class="world-message" role="status"></div>
      <p class="world-note">Зелёная метка показывает другие рои, включая автономные. Выбери карту и подтверди отправку в панели выпуска. Если мест нет, рой встанет в очередь.</p>
    </div>`
  document.body.append(modal)
  const find = (selector: string) => modal.querySelector<HTMLElement>(selector)!
  let latest: Profile
  let selected: Destination | undefined
  let invitation: Destination | undefined
  let viewed: WorldId = 'cradle'
  let entries: ArenaListing[] = []
  let pending = false
  let refreshTimer = 0
  let revision = 0
  const others = (row: ArenaListing) =>
    Math.max(0, row.population - Number(latest.arena === row.arenaId))
  const canJoin = (row: ArenaListing) =>
    others(row) > 0 &&
    !row.reason &&
    !row.paused &&
    row.population < row.capacity &&
    !latest.arena &&
    canVisit(latest, row.worldId)
  function priority(row: ArenaListing) {
    if (row.arenaId === invitation?.arenaId || row.arenaId === latest.arena) return 3
    if (canJoin(row)) return 2
    return others(row) ? 1 : 0
  }
  const display = (dest?: Destination) =>
    dest ? worldById(dest.worldId).title + ' · ' + dest.name : 'Колыбель · автоподбор'
  const message = (text: string) => {
    find('.world-message').textContent = text
  }
  function summary() {
    const here = latest.arena ? latest.location : selected
    btn.hidden = false
    btn.querySelector('strong')!.textContent = display(here)
    if (here && !canVisit(latest, here.worldId)) btn.querySelector('strong')!.append(' · закрыто')
    sector.classList.add('choose-world')
    sector.setAttribute('role', 'button')
    sector.setAttribute('aria-label', 'Выбрать мир и карту')
    sector.tabIndex = 0
    sector.childNodes[1].textContent = worldById(here?.worldId ?? 'cradle').title
    sector.querySelector('span')!.textContent = here?.name ?? 'Автоподбор'
  }
  async function run(task: () => Promise<void>) {
    if (pending) return
    revision++
    pending = true
    modal.setAttribute('aria-busy', 'true')
    message('')
    try {
      await task()
    } catch (e) {
      message(e instanceof Error ? e.message : String(e))
    } finally {
      pending = false
      modal.removeAttribute('aria-busy')
    }
  }
  function draw() {
    const w = worldById(viewed),
      unlocked = canVisit(latest, w.id)
    find('.balance').textContent = latest.bank.toFixed(2) + ' ◆'
    find('.world-cards').replaceChildren(
      ...worlds.map((world, i) => {
        const card = document.createElement('button')
        card.dataset.world = world.id
        card.setAttribute('aria-pressed', String(viewed === world.id))
        const maps = entries.filter((m) => m.worldId === world.id)
        const status = maps.some((m) => m.paused)
          ? 'Пауза'
          : canVisit(latest, world.id)
            ? 'Открыт'
            : world.price + ' ◆'
        card.innerHTML = `<i aria-hidden="true"></i><small>0${i + 1}　/　${status}</small><b>${world.title}</b>`
        const count = maps.reduce((sum, m) => sum + others(m), 0)
        if (count) {
          const signal = document.createElement('span')
          signal.className = 'world-signal'
          signal.textContent = swarms(count)
          signal.title = 'Рои других колоний в этом мире, включая автономные'
          card.append(signal)
        }
        card.onclick = () => {
          viewed = world.id
          message('')
          draw()
        }
        return card
      }),
    )
    const loot = latest.migoDiscovered
      ? w.loot
      : w.migo
        ? 'Материал, руда и неизвестные образцы. Доставь образец на базу для изучения.'
        : (w.id === 'belt' ? 'Больше материала вдали от баз.' : 'Материал и руда.') +
          ' В центре крупной жилы можно найти неизвестный образец. Доставь его на базу.'
    const danger =
      !latest.migoDiscovered && w.migo
        ? 'Опасны неизвестные существа, столкновения и метеориты. Оружие действует только против существ.'
        : w.danger
    find('.world-intel').innerHTML = `<strong>${loot}</strong><p>${danger}</p>`
    const warnings: string[] = []
    const paused = entries.some((m) => m.worldId === viewed && m.paused)
    if (paused)
      warnings.push('Выпуск в этот мир временно приостановлен. Активные экспедиции продолжаются.')
    if (invitation) warnings.push('Приглашение на карту «' + display(invitation) + '».')
    if (latest.slots.length) {
      const left = Math.max(0, Math.ceil((Math.max(...latest.slots.map((s) => s.until)) - clock()) / 60))
      warnings.push(
        `Рой на карте «${latest.location?.name}» · юнитов ${latest.slots.length} · последний вернётся через ${left} мин. Для смены карты дождись возвращения или нажми «Отозвать всех». При отзыве груз останется на карте.`,
      )
    }
    find('.world-warning').textContent = warnings.join(' ')
    const buy = find('.world-purchase')
    buy.replaceChildren()
    if (!unlocked && !paused) {
      const pay = document.createElement('button')
      pay.className = 'primary'
      pay.disabled = latest.bank < w.price
      pay.textContent = 'Открыть мир за ' + w.price + ' ◆'
      pay.onclick = () =>
        void run(async () => {
          profile(await request('world', { worldId: w.id, price: w.price, revision: latest.revision }))
          draw()
          message('Мир «' + w.title + '» открыт. Выбери карту.')
        })
      buy.append(
        pay,
        pay.disabled
          ? 'Не хватает ' + (Math.ceil((w.price - latest.bank) * 100) / 100).toFixed(2) + ' ◆'
          : 'Один раз для всей колонии. Выпуск оплачивать не нужно.',
      )
    }
    const visible = entries
      .filter((m) => m.worldId === viewed)
      .sort(
        (a, b) =>
          priority(b) - priority(a) || Number(b.favorite) - Number(a.favorite) || others(b) - others(a),
      )
    find('.world-list').replaceChildren(
      ...visible.map((row) => {
        const item = document.createElement('div')
        item.className = 'world-map'
        item.dataset.arena = row.arenaId
        const neighbors = others(row)
        const join = canJoin(row)
        item.classList.toggle('inhabited', neighbors > 0)
        const current = selected?.arenaId === row.arenaId
        item.classList.toggle('selected', current)
        const star = document.createElement('button')
        star.textContent = row.favorite ? '★' : '☆'
        star.setAttribute('aria-pressed', String(row.favorite))
        star.setAttribute('aria-label', 'Избранное · ' + row.name)
        star.className = 'star'
        star.onclick = () =>
          void run(async () => {
            const reply = await request('favorite', { arenaId: row.arenaId, favorite: !row.favorite })
            row.favorite = reply.favorite
            draw()
          })
        const description = document.createElement('div')
        const name = document.createElement('strong')
        name.textContent = row.name
        const population = document.createElement('span')
        population.className = 'occupancy'
        if (neighbors) {
          const signal = document.createElement('b')
          signal.textContent = (latest.arena === row.arenaId ? 'Ещё ' : '') + swarms(neighbors)
          population.append(signal, ' · ')
        }
        population.append(
          `Базы ${row.population}/${row.capacity}` + (row.reserved ? ' · бронь ' + row.reserved : ''),
        )
        description.append(name, population)
        if (row.reason && latest.arena !== row.arenaId) {
          const reason = document.createElement('span')
          reason.className = 'wait'
          reason.textContent = row.reason
          description.append(reason)
        }
        const choose = document.createElement('button')
        choose.classList.toggle('primary', join)
        choose.textContent =
          latest.arena === row.arenaId
            ? 'Рой здесь'
            : !unlocked
              ? 'Закрыто'
              : join
                ? 'Присоединиться'
                : current
                  ? 'Выбрано'
                  : 'Выбрать'
        choose.disabled = !unlocked || !!latest.arena || row.paused
        choose.onclick = () =>
          void run(async () => {
            if (latest.queue && latest.queue.arenaId !== row.arenaId) {
              if (!confirm('Покинуть текущую очередь и выбрать «' + row.name + '»?')) return
              profile(await request('cancel-queue', {}))
            }
            selected = row
            invitation = undefined
            summary()
            modal.close()
            if (join) {
              document.getElementById('expedition')!.click()
              document.getElementById('toLaunch')!.click()
            }
            note(
              row.reason
                ? row.reason + '. Нажми «Отправить на карту», чтобы встать в очередь.'
                : 'Выбрана карта «' + row.name + '». Отправь рой в панели выпуска.',
            )
          })
        item.append(star, description, choose)
        return item
      }),
    )
  }
  // Only refresh the directory while browsing. An older response must
  // never undo a favorite, purchase or explicit refresh.
  async function refreshPopulation() {
    if (!modal.open || document.hidden || pending) return
    const snapshot = revision
    try {
      const maps: ArenaListing[] = await request('worlds')
      if (!modal.open || snapshot !== revision || modal.querySelector('button:active')) return
      if (JSON.stringify(maps) === JSON.stringify(entries)) return
      entries = maps
      draw()
    } catch {
      // Retain the last successful list. Manual refresh reports errors.
    }
  }
  function reload() {
    void run(async () => {
      message('Загружаем карты…')
      const [maps, p] = await Promise.all([request('worlds'), request('me')])
      entries = maps
      profile(p)
      draw()
      message('')
    })
  }
  function open() {
    viewed = invitation?.worldId ?? selected?.worldId ?? 'cradle'
    draw()
    if (!modal.open) {
      modal.showModal()
      clearInterval(refreshTimer)
      refreshTimer = window.setInterval(refreshPopulation, 10000)
    }
    reload()
  }
  modal.onclose = () => {
    if (!modal.open) clearInterval(refreshTimer)
  }
  btn.onclick = sector.onclick = open
  sector.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      open()
    }
  }
  find('header button').onclick = () => modal.close()
  find('.reload').onclick = reload
  return {
    update(p: Profile) {
      if (!p.uid) return
      if (p.uid !== latest?.uid) selected = invitation = undefined
      latest = p
      if (p.invitation) invitation = p.invitation
      if (p.arena && p.arena === invitation?.arenaId) invitation = undefined
      if (p.arena) selected = p.location
      else if (invitation) selected = invitation
      else if (p.queue?.arenaId)
        selected = entries.find((m) => m.arenaId === p.queue?.arenaId) ?? {
          arenaId: p.queue.arenaId,
          worldId: p.queue.worldId,
          name: 'Очередь',
        }
      else selected ??= p.location
      summary()
      if (p.invitation) open()
      else if (modal.open) draw()
    },
    destination() {
      if (selected && !canVisit(latest, selected.worldId)) {
        open()
        return null
      }
      return { target: selected?.arenaId, worldId: selected?.worldId }
    },
  }
}
