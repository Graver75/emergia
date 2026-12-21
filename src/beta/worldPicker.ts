import { canVisit, worlds, type ArenaListing, type WorldId } from './worlds'
import './worldPicker.css'

type Destination = Pick<ArenaListing, 'arenaId' | 'worldId' | 'name'>
type Profile = {
  uid?: string
  bank: number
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
      <p class="world-note">Выбери карту, затем отправь рой в панели выпуска. Если свободных баз нет, при выпуске ты займёшь место в очереди.</p>
    </div>`
  document.body.append(modal)
  const find = (selector: string) => modal.querySelector<HTMLElement>(selector)!
  let latest: Profile
  let selected: Destination | undefined
  let invitation: Destination | undefined
  let viewed: WorldId = 'cradle'
  let entries: ArenaListing[] = []
  let pending = false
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
        const status = entries.some((m) => m.worldId === world.id && m.paused)
          ? 'Пауза'
          : canVisit(latest, world.id)
            ? 'Открыт'
            : world.price + ' ◆'
        card.innerHTML = `<i aria-hidden="true"></i><small>0${i + 1}　/　${status}</small><b>${world.title}</b>`
        card.onclick = () => {
          viewed = world.id
          message('')
          draw()
        }
        return card
      }),
    )
    find('.world-intel').innerHTML = `<strong>${w.loot}</strong><p>${w.danger}</p>`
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
      .sort((a, b) => Number(b.favorite) - Number(a.favorite))
    find('.world-list').replaceChildren(
      ...visible.map((row) => {
        const item = document.createElement('div')
        item.className = 'world-map'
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
        population.textContent = `Колонии ${row.population} / ${row.capacity} · бронь ${row.reserved}`
        description.append(name, population)
        if (row.reason && latest.arena !== row.arenaId) {
          const reason = document.createElement('span')
          reason.className = 'wait'
          reason.textContent = row.reason
          description.append(reason)
        }
        const choose = document.createElement('button')
        choose.textContent =
          latest.arena === row.arenaId
            ? 'Рой здесь'
            : !unlocked
              ? 'Закрыто'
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
    if (!modal.open) modal.showModal()
    reload()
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
