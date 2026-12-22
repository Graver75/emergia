import { capacity } from '../beta/swarm'
import { appearance } from '../beta/appearance'
import { canVisit, worldRules, type ArenaListing } from '../beta/worlds'
import { stats } from '../engine/design'
import type { Course, Profile, Request } from './course'

export function departure(
  root: HTMLElement,
  state: Course,
  request: Request,
  back: () => void,
  send: (args: object) => Promise<void>,
  error: (e: unknown) => void,
) {
  let selected = '',
    gone = false,
    busy = false
  const remain = 100 - state.sector.delivered
  const find = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!
  root.innerHTML = `
    <div class="fl-lineage"><strong></strong><label>Юнитов <select aria-label="Юнитов"></select></label></div>
    <div class="fl-busy" hidden><p></p><button data-fl="recall">Отозвать экспедицию</button></div>
    <div class="fl-caption">Доступные карты<button data-fl="refresh">Обновить</button></div>
    <div class="fl-maps" aria-label="Выбор карты">Загружаем карты…</div>
    <div class="fl-wait" hidden><p></p><button data-fl="cancel">Покинуть очередь</button></div>
    <p class="fl-bank"></p><p class="fl-warn"></p>
    <div class="fl-stack">
      <button class="fl-primary" data-fl="deploy" disabled>Отправить рой →</button>
      <button data-fl="back">Назад в сектор</button>
    </div>`
  find('.fl-lineage strong').textContent = state.model.spec.name
  find('.fl-lineage strong').style.setProperty('--paint', appearance(state.model.spec).color)
  const submit = find<HTMLButtonElement>('[data-fl=deploy]')
  const quantity = find<HTMLSelectElement>('select')
  const rows = find('.fl-maps')
  const run = async (fn: () => Promise<void>) => {
    if (busy || gone) return
    busy = root.inert = true
    try {
      await fn()
    } catch (e) {
      error(e)
    } finally {
      busy = root.inert = false
    }
  }
  async function refresh() {
    const [p, worlds]: [Profile, ArenaListing[]] = await Promise.all([request('me'), request('worlds')])
    if (gone) return
    if (!p.onboarding) return location.reload()
    if (p.uid !== state.profile.uid) return location.reload()
    state.bank = p.bank
    state.profile = p
    const cap = capacity(p.budget, p.used, p.slots.length + p.blocked.length, stats(state.model.spec))
    const blocked =
      !!p.slots.length && !p.tech.includes('mixed') && p.slots.some((s) => s.version !== state.pub)
    const count = blocked ? 0 : cap.count
    const last = quantity.value
    if (quantity.options.length !== count) {
      quantity.replaceChildren(...Array.from({ length: count }, (_, i) => new Option(String(i + 1))))
      if (last && +last <= count) quantity.value = last
    }
    find('.fl-busy').hidden = count > 0
    find('[data-fl=recall]').hidden = !p.slots.length
    find('.fl-busy p').textContent =
      (blocked
        ? 'До «Смешанного роя» одновременно можно выпускать только одну версию. '
        : 'Сейчас нет свободных мест или ресурсов роя. ') +
      (p.slots.length
        ? 'Дождись возвращения или отзови экспедицию. При отзыве груз останется на карте.'
        : 'Дождись окончания ремонта.')
    find('.fl-bank').textContent =
      'На базе ' +
      p.bank.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) +
      ' ◆. В секторе осталось ' +
      state.sector.remaining +
      ' ◆ на карте и ' +
      state.sector.held +
      ' ◆ в пути.'
    find('.fl-warn').textContent =
      'После выпуска учебный сектор закроется навсегда.' +
      (remain ? ' Недоставленные ' + remain + ' ◆ останутся здесь.' : '')
    const visible = worlds
      .filter((row) => canVisit(p, row.worldId) && (!p.arena || row.arenaId === p.arena))
      .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || b.population - a.population)
    if (!visible.some((x) => x.arenaId === selected))
      selected = p.queue?.arenaId ?? visible[0]?.arenaId ?? ''
    find('.fl-wait').hidden = !p.queue
    find('.fl-wait p').textContent = p.queue?.until
      ? 'Место забронировано до ' +
        new Date(p.queue.until).toLocaleTimeString('ru-RU') +
        '. Подтверди выпуск.'
      : 'Место в очереди · ' + p.queue?.position + '. Можно выбрать другую карту.'
    const update = () => {
      const dest = visible.find((x) => x.arenaId === selected)
      const queue = dest?.reason && !p.arena
      submit.disabled = !count || !dest || dest.paused
      submit.textContent = queue ? 'Встать в очередь' : 'Отправить рой и завершить →'
      rows
        .querySelectorAll('button')
        .forEach((b) => b.setAttribute('aria-pressed', String(b.value === selected)))
      submit.onclick = () =>
        void run(async () => {
          if (!dest) return
          await send({
            op: queue ? 'queue' : 'deploy',
            target: dest.arenaId,
            worldId: dest.worldId,
            count: +quantity.value,
            confirm: !queue,
          })
        })
    }
    const pos = rows.scrollTop
    rows.replaceChildren(
      ...visible.map((row) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.value = row.arenaId
        const others = row.population - Number(row.arenaId === p.arena)
        if (others > 0) btn.className = 'fl-live'
        const label = document.createElement('span')
        label.textContent = worldRules(row.worldId).title + ' · ' + row.name
        const mark = document.createElement('strong')
        mark.textContent = (others > 0 ? '● Есть соседи · ' : '') + row.population + ' / ' + row.capacity
        btn.append(label, mark)
        if (row.reason && !p.arena) {
          const reason = document.createElement('small')
          reason.textContent = row.reason
          btn.append(reason)
        }
        btn.onclick = () => {
          selected = row.arenaId
          update()
        }
        return btn
      }),
    )
    rows.scrollTop = pos
    update()
  }
  find('[data-fl=back]').onclick = back
  find('[data-fl=refresh]').onclick = () => void run(refresh)
  find('[data-fl=recall]').onclick = () =>
    void run(async () => {
      if (!confirm('Отозвать экспедицию? Недоставленный груз останется на общей карте.')) return
      await request('recall', {})
      await refresh()
    })
  find('[data-fl=cancel]').onclick = () =>
    void run(async () => {
      await request('cancel-queue', {})
      selected = ''
      await refresh()
    })
  void run(refresh)
  const timer = window.setInterval(() => {
    if (!document.hidden && !busy) void refresh().catch(error)
  }, 5000)
  return () => {
    gone = true
    clearInterval(timer)
  }
}
