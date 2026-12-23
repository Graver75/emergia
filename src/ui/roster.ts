import type { Snapshot } from '../protocol/snapshot'
import './roster.css'

const panel = document.createElement('aside')
panel.id = 'roster'
panel.hidden = true
panel.innerHTML = `
<button class="launcher" aria-expanded="false" aria-controls="rosterBody">
<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="6" r="4"/><circle cx="6" cy="17" r="4"/><circle cx="18" cy="17" r="4"/></svg>
Юниты <b></b><span></span></button>
<div id="rosterBody" hidden>
<div class="speciesPick"><i></i><select aria-label="Выбрать вид"></select><button data-op="species">Монитор вида</button></div>
<div class="switcher"><button data-op="list">Юниты</button><button data-op="stats">Статистика</button></div>
<div class="scroll"><div class="cards"></div>
<section class="sharing" hidden>
  <div><strong>Опыт вида</strong><span class="shareTime"></span></div>
  <div class="shareCounts"><span>Принято <b></b></span><span>Отклонено <b></b></span></div>
  <p class="shareResult"></p>
  <label><input type="checkbox" class="protectDelivery">Не снижать доставку</label>
  <label class="timedRow"><input type="checkbox" class="timedDelivery">Учитывать время разгрузки</label>
  <p class="shareRule"></p>
  <details><summary>Как проходит отбор</summary>
  <p>Каждые 60 секунд обучения и при гибели юнита проверяем новые веса. Каждая сеть проходит три заезда по 15 секунд с одинаковых стартов на копии карты. Если юнитов несколько, победитель должен обойти прежнюю сеть ещё в двух заездах по 30 секунд в составе группы до пяти юнитов.</p>
  <p>Смертей не должно стать больше. Для победы нужно улучшить счёт более чем на 1%. При учёте времени можно выиграть и с прежним счётом, улучшив индекс более чем на 1%. Среди прошедших отбор выбираем лучший индекс, при равенстве — лучший счёт.</p></details>
  <div class="shareFiles"><button data-op="currentNet">Скачать сеть вида</button><button data-op="previousNet">До передачи</button></div>
</section>
<div class="facts" hidden></div></div>
<button data-op="wipe">Убить всех юнитов вида</button>
</div>`
document.querySelector('#hud')!.append(panel)
const get = (selector: string) => panel.querySelector<HTMLElement>(selector)!
const launcher = get('.launcher'),
  body = get('#rosterBody'),
  cards = get('.cards'),
  facts = get('.facts'),
  scroll = get('.scroll')
const picker = panel.querySelector('select')!
let latest: Snapshot,
  pinned = false,
  stats = false,
  options = '',
  listKey = '',
  previousFollow: number | null | undefined
function text(el: Element, value: string) {
  if (el.textContent !== value) el.textContent = value
}
function show(open: boolean, lock = false) {
  pinned = lock
  body.hidden = !open
  launcher.setAttribute('aria-expanded', String(open))
  launcher.title = lock ? 'Свернуть' : 'Закрепить список юнитов'
  text(get('.launcher span'), lock ? '×' : open ? 'Закрепить' : '⌄')
  if (open && latest) updateRoster(latest)
}
launcher.onpointerenter = (e) => {
  if (e.pointerType === 'mouse' && body.hidden) show(true)
}
launcher.onclick = () => show(!pinned, !pinned)
panel.onpointerleave = () => {
  if (!pinned) show(false)
}
body.onpointerdown = () => {
  if (!pinned) show(true, true)
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !body.hidden && panel.offsetWidth) show(false)
})
const protect = get('.protectDelivery') as HTMLInputElement
const timed = get('.timedDelivery') as HTMLInputElement
timed.onchange = () =>
  window.arena.send({
    op: 'protectDelivery',
    index: Number(picker.value),
    on: protect.checked,
    timed: timed.checked,
  })
protect.onchange = () =>
  window.arena.send({ op: 'protectDelivery', index: Number(picker.value), on: protect.checked })
picker.onchange = () => {
  scroll.scrollTop = 0
  updateRoster(latest)
}
body.onclick = (e) => {
  const btn = (e.target as Element).closest('button')
  if (!btn) return
  const id = Number(btn.closest('article')?.dataset.id)
  const index = Number(picker.value)
  switch (btn.dataset.op) {
    case 'currentNet':
    case 'previousNet':
      window.arena.send({ op: 'export', index, previous: btn.dataset.op === 'previousNet' })
      break
    case 'list':
    case 'stats':
      stats = btn.dataset.op === 'stats'
      scroll.scrollTop = 0
      updateRoster(latest)
      break
    case 'species':
      window.studio.openNet('species', index)
      break
    case 'monitor':
      window.studio.openNet('tank', id)
      break
    case 'follow':
      window.arena.followTank(id)
      break
    case 'teach': {
      const on = latest.teacher !== id
      if (on || window.followedTankId !== id) window.arena.followTank(id)
      window.arena.send({ op: 'teach', id, on })
      break
    }
    case 'kill':
      window.arena.send({ op: 'kill', id })
      break
    case 'wipe':
      if (confirm('Убить всех живых юнитов выбранного вида?'))
        for (const t of latest.tanks)
          if (t.species === index) window.arena.send({ op: 'kill', id: t.id })
  }
}

function card(id: number) {
  const item = document.createElement('article')
  item.dataset.id = String(id)
  item.innerHTML = `<button data-op="follow" title="Следить за юнитом"><strong></strong><span></span><time></time></button>
 <div class="meters"><div>Здоровье<b></b><progress max="1" aria-label="Здоровье"></progress></div><div>Материал<b></b><progress max="1" aria-label="Материал"></progress></div></div>
 <div class="numbers"></div>
 <div class="actions"><button data-op="teach"></button><button data-op="monitor">Монитор</button><button data-op="kill" title="Уничтожить юнита" aria-label="Уничтожить юнита"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg></button></div>`
  return item
}
export function updateRoster(s: Snapshot) {
  latest = s
  const groups = s.species.filter((g) => !g.gone && (g.alive || g.quota))
  panel.hidden = !groups.length
  if (panel.hidden) return
  text(get('.launcher b'), String(groups.reduce((sum, g) => sum + g.alive, 0)))
  if (body.hidden || !panel.offsetWidth) return
  const key = JSON.stringify(groups.map((g) => [g.index, g.name]))
  if (key !== options) {
    options = key
    const prev = picker.value
    picker.replaceChildren(...groups.map((g) => new Option(g.name, String(g.index))))
    if (groups.some((g) => String(g.index) === prev)) picker.value = prev
  }
  const follow = window.followedTankId
  if (follow !== previousFollow) {
    previousFollow = follow
    const target = s.tanks.find((t) => t.id === follow)
    if (target && groups.some((g) => g.index === target.species)) picker.value = String(target.species)
  }
  const group = groups.find((g) => g.index === Number(picker.value))!
  panel.style.setProperty('--tone', group.color)
  const info = window.arena.speciesFacts(group, s)
  text(get('[data-op=list]'), 'Юниты · ' + group.alive)
  get('[data-op=list]').setAttribute('aria-pressed', String(!stats))
  get('[data-op=stats]').setAttribute('aria-pressed', String(stats))
  cards.hidden = stats
  facts.hidden = !stats
  get('[data-op=wipe]').hidden = !stats || !group.alive
  get('.sharing').hidden = !stats
  if (stats) {
    const share = group.sharing
    const { progress, last } = share
    protect.checked = share.protectDelivery
    timed.checked = share.timedDelivery
    get('.timedRow').hidden = !protect.checked
    text(
      get('.shareTime'),
      progress
        ? progress.done === progress.total
          ? 'Проверка в группе'
          : 'Проверка · ' + progress.done + '/' + progress.total
        : !share.enabled || s.paused
          ? 'Пауза'
          : 'Отбор через ' + share.seconds + ' с',
    )
    text(get('.shareCounts span:first-child b'), String(share.accepted))
    text(get('.shareCounts span:last-child b'), String(share.rejected))
    text(
      get('.shareRule'),
      protect.checked
        ? timed.checked
          ? 'При награде за доставку нужно привезти не меньше груза и сохранить индекс. Каждая ◆ получает до +20% за раннюю разгрузку, в середине заезда +10%, в конце 0%.'
          : 'При награде за доставку сеть должна привезти не меньше груза.'
        : 'Меньше груза допустимо, если общий счёт выше.',
    )
    const result =
      last?.unit != null
        ? 'Выбран №' + last.unit + ' · счёт ' + last.before.toFixed(2) + ' → ' + last.after.toFixed(2)
        : last
          ? 'Сеть сохранена · проверено ' +
            last.tested +
            (share.winner ? ' · лидер №' + share.winner : '')
          : 'Ждём первых обновлений личных сетей.'
    text(
      get('.shareResult'),
      result +
        (last?.indexBefore != null && last.indexAfter != null
          ? ' · Индекс доставки ' + last.indexBefore.toFixed(2) + ' → ' + last.indexAfter.toFixed(2)
          : ''),
    )
    get('[data-op=previousNet]').hidden = !share.previous
    const entries = [
      ['Счёт', group.score.toFixed(2)],
      ...info.grid.filter(([name]) => name !== 'Принято / отклонено'),
      ...info.wide,
      ...info.notes,
      ['Примеры показа', String(group.demo.count)],
      ['Обновления показа', String(group.demo.version)],
    ]
    if (facts.childElementCount !== entries.length)
      facts.innerHTML = '<div><span></span><b></b></div>'.repeat(entries.length)
    entries.forEach(([label, value], i) => {
      const row = facts.children[i]
      text(row.children[0], label)
      text(row.children[1], value)
    })
    return
  }
  const ids = [s.env.id, group.index, ...group.rows.map((t) => t.tankId)].join(':')
  if (ids !== listKey) {
    listKey = ids
    const existing = new Map(
      Array.from(cards.querySelectorAll('article'), (el) => [Number(el.dataset.id), el]),
    )
    const top = scroll.scrollTop
    cards.replaceChildren(...group.rows.map((t) => existing.get(t.tankId) ?? card(t.tankId)))
    if (!group.alive) cards.textContent = 'Нет живых юнитов'
    scroll.scrollTop = top
  }
  group.rows.forEach((t, i) => {
    const el = cards.children[i],
      teaching = t.tankId === s.teacher
    el.classList.toggle('tracked', t.tankId === follow)
    text(el.querySelector('strong')!, t.id)
    text(el.querySelector('span')!, teaching ? 'Показ' : t.birth + ' · ' + t.activity)
    const age = Math.floor(Number(t.age))
    text(el.querySelector('time')!, Math.floor(age / 60) + ':' + String(age % 60).padStart(2, '0'))
    el.querySelectorAll('progress').forEach((bar, j) => {
      bar.value = j ? t.matFrac : t.hpFrac
      text(bar.previousElementSibling!, j ? t.material : t.hp)
    })
    const f = info.flags
    text(
      el.querySelector('.numbers')!,
      [
        'Счёт ' + t.ret,
        'PPO ' + t.ppo,
        f.fire && 'Выстрелы ' + t.shots,
        f.ore && 'Руда ' + t.ore,
        f.fire && 'Свои / чужие ' + t.hits,
        f.divide && 'Деления ' + t.splits,
      ]
        .filter(Boolean)
        .join('   ·   '),
    )
    text(el.querySelector('[data-op=teach]')!, teaching ? 'Завершить' : 'Учить')
  })
}
