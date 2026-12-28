import { cosIcon } from '../ui/cosmos'
import {
  element,
  forecast,
  initMapPanels,
  meter,
  paintModel,
  profilePanels,
  ranking,
  tankId,
  telemetry,
  thumbnail,
} from './mapPanels'
import { operatorPrice } from './economy'
import { loading, readyToPlay } from '../ui/boot'
import './beta.css'
import { equipment, type Pilot } from './operator'
import { geometry } from '../engine/geometry'
import { interpolate, nearestSight, visibleTiles, type Sight } from './operatorView'
import { shade, paintPilot } from './fog'
import { Exploration, type Scene } from './exploration'
import { coverage } from './visibility'
import './mobile.css'
import './mapPanels.css'
import { attach, expedition, track } from './access'
import { worldPicker } from './worldPicker'
import { demo } from './spark'
import type { LessonModel } from '../onboarding/lesson'
import '../../web/tank.js'
import defaults from '../protocol/defaults.json'
import { appearance, type Appearance } from './appearance'

declare global {
  interface Window {
    tankArt: {
      paint(
        ctx: CanvasRenderingContext2D,
        tank: Point & { angle: number; sawPower?: number; sawAngle?: number; drillLocked?: boolean },
        recipe: Appearance,
        color: string,
        detail: boolean,
        geometry: typeof defaults.snapshot,
      ): void
      glow(ctx: CanvasRenderingContext2D, tank: Point, color: string, radius: number): void
    }
  }
}
import { catalogBase, outputs, type Spec } from '../brain/net'
import { stats } from '../engine/design'
import { eyes } from '../ui/eyes'
import { colonyNav } from '../ui/colonyNav'
import { setupResearch } from '../ui/research'
const { active } = colonyNav(false)

import { byId, ready, researchGoal, researchInfo, research, researchPrice } from './tree'
import { spore, sporeBalance, shots, fittings } from '../ui/livingView'
import { drawLiving, drawOreBreak, drawVein, veinMarker } from '../engine/livingRender'
import type { account, frame } from './arena'
import type { Point } from '../engine/state'
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => el<HTMLInputElement>(id)
initMapPanels()
import { pigments, landscapeLayer, veinArt, station } from '../ui/landscape'
const ground = landscapeLayer()
const colors = ['#5ce2ca', '#ff8e84', '#e2a0ff', '#80b8ff'],
  zones = pigments
import { versionLabel, type VersionNumbers } from './versionLabel'
type Colony = ReturnType<typeof account> & VersionNumbers & { arena?: string; fleetVersions?: number[] }
let me: Colony, live: ReturnType<typeof frame> | undefined, ws: WebSocket
let scene: Scene | undefined
let exploration: Exploration | undefined
const progress = document.createElement('small')
progress.id = 'surveyProgress'
progress.hidden = true
progress.title = 'Светлая область видна сейчас. В сумерках хранится последний вид местности. База открывает круг радиусом 360. Оранжевый кристалл на общем плане отмечает крупную разведанную жилу.'
el('mapSector').append(progress)
function surveyProgress() {
  progress.hidden = !exploration || !me?.slots.length
  if (!progress.hidden) {
    const text = 'Разведано ' + exploration!.percent() + '%'
    if (progress.textContent !== text) progress.textContent = text
  }
}
let timer = 0,
  placing = false
function note(msg: string) {
  delete el('toast').dataset.deployed
  el('toast').textContent = msg
  el('toast').hidden = false
  clearTimeout(timer)
  timer = window.setTimeout(() => (el('toast').hidden = true), 6000)
}
let pendingSpark: LessonModel | undefined
const trySpark = el<HTMLButtonElement>('trySpark')
trySpark.onclick = async () => {
  trySpark.disabled = true
  try {
    const { openTrial } = await import('./trial')
    openTrial((model) => {
      pendingSpark = model
      el('sparkPending').hidden = false
      input('name').focus()
      el('enter').scrollIntoView({ block: 'center' })
    })
  } catch {
    note('Не удалось открыть лабораторию. Обнови страницу и попробуй ещё раз.')
  } finally {
    trySpark.disabled = false
  }
}
el('skipSpark').onclick = () => {
  pendingSpark = undefined
  el('sparkPending').hidden = true
}
async function request(path: string, body?: unknown) {
  if (path !== 'join' || !pendingSpark) return api(path, body)
  const model = pendingSpark
  const submit = el('enter').querySelector<HTMLButtonElement>('.primary')!
  submit.disabled = trySpark.disabled = input('skipSpark').disabled = true
  try {
    const colony = await api(path, body)
    pendingSpark = undefined
    el('sparkPending').hidden = true
    try {
      const saved = await api('model', model)
      return { ...colony, ...saved, secret: colony.secret, sparkVersion: saved.versions.length - 1 }
    } catch {
      if (confirm('Колония создана. Не удалось подтвердить сохранение Искры. Скачать её в файл для загрузки вручную?')) {
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([JSON.stringify(model)], { type: 'application/json' }))
        link.download = 'iskra.json'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      }
      return colony
    }
  } finally {
    submit.disabled = trySpark.disabled = input('skipSpark').disabled = false
  }
}
async function api(path: string, body?: unknown) {
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(body),
        }
      : { signal: AbortSignal.timeout(10000) },
  )
  const data = await r.json()
  if (!r.ok) throw Object.assign(Error(data.error || 'Ошибка сервера'), { status: r.status })
  return data
}
function rememberMap() {
  if (!me) return
  sessionStorage.setItem(
    (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') +
      'map:' +
      me.owner +
      ':' +
      me.name +
      ':' +
      ((me as any).arena ?? ''),
    JSON.stringify({
      cx,
      cy,
      zoom,
      ...overview,
      observed,
      view: currentTab,
      version: version.selectedIndex,
    }),
  )
}
window.addEventListener('pagehide', rememberMap)
const version = el<HTMLSelectElement>('version')
import type { Catalog } from '../ui/speciesStore'
const familySelect = el<HTMLSelectElement>('familySelect')
let previewSpec: Spec | undefined
let catalog: Catalog | undefined,
  libraryKey = ''
async function publicationPicker() {
  const key = (me as any).uid + '-' + me.versions.length
  if (!(me as any).uid) {
    const index = version.selectedIndex
    try {
      const spec = await modelSpec(index)
      if (index === version.selectedIndex) {
        previewSpec = spec
        paintModel(spec, undefined, () => laboratory('&tree=pub:' + index, index))
        forecast(me, spec)
      }
    } catch {
      forecast(me)
    }
    return
  }
  if (libraryKey !== key) {
    libraryKey = key
    try {
      catalog = await request('library')
    } catch {
      libraryKey = ''
      forecast(me)
      return
    }
  }
  if (!catalog) return
  const nodes = catalog.nodes.filter((n) => n.active)
  const families = catalog.families.filter((f) => nodes.some((n) => n.family === f.id))
  const n = nodes.find((x) => x.pub === version.selectedIndex) ?? nodes[0]
  if (!n) {
    forecast(me)
    return
  }
  familySelect.hidden = false
  familySelect.replaceChildren(...families.map((f) => new Option(f.name, f.id)))
  familySelect.value = n.family
  version.selectedIndex = n.pub!
  for (const o of version.options) {
    const node = nodes.find((v) => v.pub === o.index)
    o.hidden = node?.family !== n.family
    o.disabled = !node
    if (node) o.textContent = (node.pub === 0 ? 'Заводская' : 'v' + node.num) + ' · ' + node.spec.name
  }
  familySelect.onchange = () => {
    version.selectedIndex = nodes.find((x) => x.family === familySelect.value)!.pub!
    void publicationPicker()
  }
  previewSpec = n.spec
  paintModel(n.spec, (me as any).stats?.[n.pub!]?.income, () => laboratory('&tree=' + n.id))
  forecast(me, n.spec)
}
version.onchange = () => void publicationPicker()
input('count').oninput = () => {
  if (me) forecast(me, previewSpec)
}
function mapGoal(me: ReturnType<typeof account>) {
  const passed = me.proofs.filter((t) => t.scenario === 1).flatMap((t) => t.passed)
  const next = researchGoal(me.tech, passed, me.pin, me.migoDiscovered)
  const missing = next?.needs.filter((id) => !me.tech.includes(id)).map((id) => byId.get(id)!.name)
  const available = next && ready(next, me.tech, passed)
  const choice = !me.pin && !me.tech.length
  el('goal').textContent = choice ? 'Первое исследование' : next ? next.name : 'Всё исследовано'
  el('objective').textContent = choice
    ? 'Улучшений на выбор за ' +
      next.cost +
      ' ◆ — ' +
      research.filter((t) => t.currency !== 'spores' && ready(t, [], []) && t.cost === next.cost).length
    : (next ? researchInfo(next, me.migoDiscovered) : 'Сравни свои версии на карте.')
  if (!choice && next) {
    const match = researchInfo(next,me.migoDiscovered).match(/^(.+?)\s+([0-9.,]+)\s*→\s*([0-9.,]+)$/)
    if (match) {
      const label = element('span', 'cos-label', match[1])
      const value = element('strong', 'goal-difference', match[2] + ' → ')
      value.append(element('span', '', match[3]))
      el('objective').replaceChildren(label, value)
    }
  }
  return { next, available, missing }
}
let goal: ReturnType<typeof mapGoal>
function goalProgress(bank: number) {
  const { next, available, missing } = goal
  if (next?.currency === 'spores') bank = me.spores ?? 0
  const bar = el<HTMLProgressElement>('stageBar')
  bar.hidden = !next
  bar.value = next ? Math.min(1, bank / next.cost) : 1
  const enough = bar.value === 1
  el('goalState').hidden = !next
  el('goalState').textContent = available && enough ? 'Доступно' : me.pin ? 'Закреплено' : 'Цель'
  el('stageValue').textContent = next
    ? (enough
        ? 'Стоимость ' + researchPrice(next)
        : 'На базе ' + Math.floor(bank) + ' / ' + researchPrice(next)) +
      (missing?.length ? ' · Сначала ' + missing.join(', ') : !available ? ' · Нужно испытание' : '')
    : ''
  el('researchLink').dataset.goal = next?.id ?? ''
}
let inCourse = false
function profile(p: typeof me & { onboarding?: boolean; sparkVersion?: number }) {
  if (p.onboarding) {
    updateAccess(p)
    if (inCourse) return
    inCourse = true
    el('intro').hidden = el('game').hidden = true
    el<HTMLCanvasElement>('sky').inert = true
    void import('../onboarding/course')
      .then(({ startCourse }) => startCourse(request, active, readyToPlay))
      .catch(() => loading('Не удалось открыть учебный сектор. Обнови страницу.', true))
    return
  }
  if (inCourse) return location.reload()
  archiveButton.hidden = el('topEpisodes').hidden = !(p as any).uid
  const started = !!me?.slots.length !== !!p.slots.length
  const selected = version.selectedIndex
  const changed = me && (me.owner !== p.owner || (me as any).arena !== (p as any).arena)
  me = p
  surveyProgress()
  sporeBalance(me.spores, me.migoDiscovered)
  discuss.hidden = !me.migoDiscovered || !me.tech.includes('diagnose')
  updateAccess(p)
  if (changed) {
    observed = 0
    placing = false
    eye.close()
    net.update(null)
    if (!monitor.hidden) tab('expedition')
    home()
  }
  el('bank').textContent = p.bank.toFixed(2)
  el('total').textContent = p.total.toFixed(2)
  if (!p.slots.length) el('clock').textContent = ''
  goal = mapGoal(me)
  goalProgress(me.bank)
  const arena = (p as { arena?: string }).arena
  el('mapSector').querySelector('span')!.textContent = arena
    ? String(arena).slice(0, 4).toUpperCase()
    : '01'
  picker.update(p)
  if ((p as any).login || me.total === 0) el('deliveryHint').hidden = true
  if (!p.slots.length) {
    el('list').textContent = 'Отправь рой, чтобы увидеть рейтинг карты.'
    el('baseCount').textContent = '—'
  }
  el('mapTools').hidden = false
  el('balance').textContent = p.bank.toFixed(2)
  el('intro').hidden = true
  el('game').hidden = false
  el('colony').textContent = p.name
  version.replaceChildren(
    ...p.versions.map((v, i) => new Option(versionLabel(p, i) + ' · ' + v, String(i))),
  )
  version.selectedIndex = selected < 0 ? (p.slots[0]?.version ?? 0) : selected
  const b = p.budget
  renderPopulation(p)
  clearTimeout(lockTimer)
  if (p.blocked?.length) {
    const end = performance.now() + Math.min(...p.blocked) * 1000
    const tick = () => {
      if (me !== p) return
      const left = Math.ceil((end - performance.now()) / 1000)
      if (left <= 0) {
        void request('me')
          .then((next) => {
            if (me === p) profile(next)
          })
          .catch(() => {
            lockTimer = window.setTimeout(tick, 2000)
          })
        return
      }
      const line = el('population').querySelector('small')
      if (line)
        line.textContent = 'Мест на ремонте · ' + p.blocked.length + ' · следующее через ' + left + ' с'
      lockTimer = window.setTimeout(tick, 1000)
    }
    tick()
  }
  const free = Math.max(0, b.count - (me.fleetVersions?.length ?? p.slots.length) - (p.blocked?.length ?? 0))
  input('count').max = String(free)
  input('count').value = String(Math.max(1, Math.min(free, input('count').valueAsNumber || 1)))
  el('colonyNav').hidden = false
  if (!p.slots.length) endPilot()
  pilotUI()
  previewSpec = undefined
  profilePanels(p)
  if ((p as any).uid && (!catalog || libraryKey !== (p as any).uid + '-' + me.versions.length)) {
    el<HTMLButtonElement>('deploy').disabled = true
    el('deployText').textContent = 'Загружаем виды…'
  }
  if (started) el('left').scrollTop = 0
  el('recall').hidden = !p.slots.length
  const split = p.tech.includes('split')
  el('recall').textContent = (me.fleetVersions?.length ?? 0) > p.slots.length ? 'Отозвать отсюда' : 'Отозвать всех'
  el('partialRecall').hidden = !split || p.slots.length < 2
  if (split) {
    const select = el<HTMLSelectElement>('returnCount')
    const saved = select.value
    select.replaceChildren(...p.slots.slice(1).map((_, i) => new Option(String(i+1), String(i+1))))
    if (+saved > 0 && +saved < p.slots.length) select.value = saved
  }
  const groups = el('fleets')
  groups.replaceChildren()
  if (p.tech.includes('mixed'))
    for (const v of new Set(p.slots.map((x) => x.version))) {
      const btn = document.createElement('button')
      btn.textContent =
        'Отозвать ' + p.versions[v] + ' · ' + versionLabel(p, v) + ' × ' + p.slots.filter((x) => x.version === v).length
      btn.onclick = () => void action('recall', { version: v })
      groups.append(btn)
    }
  if (!ws) {
    home()
    const previous = JSON.parse(
      sessionStorage.getItem(
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') +
          'map:' +
          me.owner +
          ':' +
          me.name +
          ':' +
          ((me as any).arena ?? ''),
      ) ?? 'null',
    )
    if (previous) {
      cx = previous.cx
      cy = previous.cy
      zoom = previous.zoom
      observed = previous.observed
      version.selectedIndex = previous.version < p.versions.length ? previous.version : 0
    }
    const published = p.sparkVersion?.toString() ?? new URLSearchParams(location.search).get('published')
    if (published && p.versions[Number(published)]) {
      version.selectedIndex = Number(published)
      const deployed = me.fleetVersions?.includes(Number(published)) ?? p.slots.some((slot) => slot.version === Number(published))
      note(
        p.versions[Number(published)] +
          (deployed ? ' · рой уже на карте' : ' · проверь численность и отправь на карту'),
      )
      history.replaceState(null, '', './')
    }
    tab(published ? 'expedition' : (previous?.view ?? 'expedition'))
    if (p.slots.length && !published) document.body.dataset.sheet = ''
    loading('Загружаем карту…')
    setupResearch(() => {}, active, {
      current: () => me,
      apply: (id) => laboratory('&applyTech=' + encodeURIComponent(id)),
      updated: profile,
    })
    connect()
  }
  void publicationPicker()
}
let lockTimer = 0
type Frame = ReturnType<typeof frame>
function renderPopulation(p: typeof me, state?: Frame) {
  const list = el('population')
  const own = state?.players[p.owner]
  const locks = own?.blocked ?? p.blocked ?? []
  const rows = p.slots.map((slot) => {
    const tank = state?.tanks.find((t) => t[7] === slot.id && t[3] === p.owner)
    const repair = own?.recoveries?.find((r) => r.id === slot.id)
    return { slot, tank, repair }
  })
  el('swarm').hidden = !rows.length && !locks.length
  const key = JSON.stringify([
    p.arena, p.fleetVersions?.length,
    locks,
    monitor.hidden ? 0 : observed,
    rows.map(({ slot, tank, repair }) => [
      slot.id,
      slot.version,
      tank?.[0],
      tank?.[8],
      repair?.token,
      repair?.price,
      repair ? p.bank >= repair.price : false,
    ]),
  ])
  if (key !== list.dataset.key) {
    list.dataset.key = key
    if (rows.length) el('recall').before(archiveButton)
    else el('accountActions').prepend(archiveButton)
    el('swarmCount').textContent =
      ((p.fleetVersions?.length ?? 0) > rows.length
        ? rows.length + ' здесь · ' + p.fleetVersions!.length + ' / ' + p.budget.count + ' всего'
        : rows.filter((r) => r.tank).length + ' / ' + p.budget.count + ' на карте') +
      (own?.launching ? ' · стартуют ' + own.launching : '')
    list.replaceChildren()
    for (const { slot, tank, repair } of rows) {
      const line = element('div', 'tank-row')
      const choose = element('div', 'tank-choice')
      if (tank) {
        choose.setAttribute('role', 'button')
        choose.tabIndex = 0
        choose.title = 'Наблюдать за юнитом'
        choose.onclick = () => showMonitor(tank[0])
        choose.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            choose.click()
          }
        }
        line.classList.toggle('selected', !monitor.hidden && observed === tank[0])
      }
      const hp = Math.ceil(tank?.[8] ?? 100)
      const name = p.versions[slot.version] + (slot.version ? ' · ' + versionLabel(p, slot.version) : '')
      const label = element('strong', '', name)
      label.title = name
      const status = element('span', 'tank-health', tank ? hp + ' HP' : 'Выпуск')
      status.id = 'health-' + slot.id
      const art = thumbnail(costumes[slot.id] ?? (tank ? legacy.get(tank[0])?.look : undefined))
      const readout = element('div', 'tank-info')
      const bar = meter(tank ? hp / 100 : 0, false)
      if (!tank) bar.hidden = true
      readout.append(label, element('span', '', tank ? tankId(tank[0]) : ''), bar, status)
      readout.classList.toggle('low', hp <= 40)
      choose.append(art, readout)
      line.append(choose)
      list.append(line)
      if (tank && (p as any).uid) {
        const clip = captureButton(() => tank[0], true)
        clip.className = 'tank-clip'
        clip.textContent = '30 с'
        clip.insertAdjacentHTML('afterbegin', cosIcon('history', 16))
        clip.setAttribute('aria-label', 'Сохранить 30 с · ' + tankId(tank[0]))
        line.append(clip)
      }
      if (repair) {
        const button = document.createElement('button')
        button.className = 'paid'
        button.disabled = p.bank < repair.price
        button.textContent = 'Восстановить за ' + repair.price + ' ◆'
        button.onclick = () => {
          button.disabled = true
          void action('tank-repair', { token: repair.token, price: repair.price }).finally(() => {
            button.disabled = false
          })
        }
        list.append(button)
      }
    }
  }
  for (const { slot, repair } of rows)
    if (repair) el('health-' + slot.id).textContent = 'Бесплатно · ' + repair.left + ' с'
  let wait = list.querySelector('small')
  if (locks.length) {
    if (!wait) {
      wait = document.createElement('small')
      list.append(wait)
    }
    wait.textContent =
      'Мест на ремонте · ' + locks.length + ' · следующее через ' + Math.min(...locks) + ' с'
  }
}
async function action(path: string, body: unknown = {}) {
  try {
    if (
      path === 'logout' &&
      (me as any)?.uid &&
      !(me as any)?.login &&
      !confirm('Гостевая колония станет недоступна. Выйти без сохранения доступа?')
    )
      return
    const p = await request(path, path === 'recall' || path === 'tank-repair'
      ? { ...body as object, arena: me.arena } : body)
    if (path === 'logout') return location.reload()
    if (path === 'deploy' && p.slots.length) document.body.dataset.sheet = ''
    if (p.secret) {
      input('recovery').value = p.secret
      el<HTMLDialogElement>('key').showModal()
    }
    profile(p)
    if (path === 'model') {
      version.selectedIndex = p.versions.length - 1
      void publicationPicker()
    }
    if (path === 'deploy' && p.queue) note('Ожидание свободной базы')
    else if (path === 'deploy' && p.baseRelocated)
      note('Прежняя база занята. Рой стартовал с другой базы на этой карте.')
    else if (path === 'deploy' && el('deliveryHint').hidden) {
      note('Экспедиция запущена на 2 часа')
      el('toast').dataset.deployed = 'true'
    }
  } catch (e) {
    note(String(e))
  }
}
el('enter').onsubmit = (e) => {
  e.preventDefault()
  void action('join', { name: input('name').value, invite: input('invite').value })
}
el('login').onsubmit = (e) => {
  e.preventDefault()
  void action('login', { secret: input('secret').value.trim() })
}
el('continue').onclick = () => el<HTMLDialogElement>('key').close()
el('copy').onclick = async () => {
  input('recovery').select()
  try {
    await navigator.clipboard.writeText(input('recovery').value)
    el('copy').textContent = 'Скопировано'
  } catch {
    el('copy').textContent = 'Нажми Ctrl+C'
  }
}
for (const op of ['recall', 'logout']) el(op).onclick = () => void action(op)
el('returnPart').onclick = () => void action('recall', { count: Number(el<HTMLSelectElement>('returnCount').value) })
el('deploy').onclick = () => {
  const dest = picker.destination()
  if (dest) void action('deploy', { ...expedition(), ...dest })
}
input('file').onchange = async () => {
  try {
    const f = input('file').files?.[0]
    if (f && f.size < 131072) await action('model', JSON.parse(await f.text()))
    else note('Выбери JSON сети до 128 КБ')
  } catch {
    note('Некорректный файл')
  }
  input('file').value = ''
}
function laboratory(hash = '', v = version.selectedIndex) {
  if (
    innerWidth <= 800 &&
    !hash &&
    !confirm(
      'Полный конструктор удобнее открыть на ПК. Сохрани доступ к колонии через аккаунт и войди там. Продолжить здесь?',
    )
  )
    return
  rememberMap()
  location.assign('./index.html?colony=' + v + hash)
}
el('openMap').onclick = () => tab('expedition')
el('lab').onclick = () => laboratory('&tree=pub:' + version.selectedIndex)
el('openLab').onclick = () => laboratory()

el('researchLink').onclick = () => focusTechnology(el('researchLink').dataset.goal || '')
function focusTechnology(id: string) {
  sessionStorage.setItem(
    (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') + 'focusTech',
    id,
  )
  el('openTech').click()
}
let observed = 0,
  polling = false
import { liveNet } from './liveNet'
import {camera as unitCamera} from '../ui/cockpit'
const eye = eyes(undefined, id=>unitCamera(id,undefined,live,scene))
const net = liveNet(
  (v) => request('model/' + v),
  () => {
    // The same-origin monitor renders the frame that supplied its positions.
    // A newer WebSocket packet must not move the unit away from the centre.
    const packet = live
    const species: unknown[] = []
    const tanks = (live?.tanks ?? []).map(([id, x, y, owner, material, r, angle, key, hp, spores]) => {
      const index = key ?? id
      species[index] = {
        index,
        name: '№ ' + id,
        color: costumes[index]?.color ?? colors[owner],
        body: costumes[index],
      }
      return { id, x, y, species: index, selectable: owner === me.owner, r, angle, material, hp, spores }
    })
    return {
      uid: (me as any).uid,
      tech: me.tech,
      arena: scene?.side,
      paintUnit: (camera: UnitCamera) => draw(1, packet, camera),
      arenaId: (me as any).arena,
      worldId: live?.worldId,
      fog: exploration?.radar(),
      migoDiscovered: !!me.migoDiscovered,
      home: scene?.map.bases[me.owner],
      marker: me.marker && { ...me.marker, active: true },
      walls: scene?.walls,
      ores: scene?.ores.map((o) => ({ chunks: o.chunks.map((p) => [p.x, p.y]) })),
      loot: live && [
        ...live.loot.map(([x, y]) => ({ x, y, kind: 'material' })),
        ...(live.sporeLoot ?? []).map(([x, y]) => ({ x, y, kind: 'spore' })),
      ],
      living: live?.living,
      tick: live?.tick,
      tanks,
      species,
      ring: 64,
    }
  },
  (id) => {
    observed = id
    void observe()
  },
)
function captureButton(id: () => number, compact = false) {
  const b = document.createElement('button')
  b.textContent = compact ? '◷ 30 с' : 'Сохранить последние 30 с'
  b.title = 'Сохранить эпизод · последние 30 секунд'
  if (compact) b.style.cssText = 'width:auto;flex:none;padding:4px 7px;font-size:12px'
  b.onclick = async () => {
    const tank = id()
    if (!tank) return
    const { capture } = await import('../episodes/archive.js')
    await capture(tank, (me as any).uid, me.tech, !(me as any).login)
  }
  return b
}
const archiveButton = document.createElement('button')
archiveButton.textContent = 'Эпизоды'
archiveButton.id = 'episodes'
archiveButton.hidden = true
archiveButton.onclick = async () =>
  (await import('../episodes/archive.js')).archive(
    (me as any).uid,
    me.tech,
    undefined,
    !(me as any).login,
  )
const fallen = document.createElement('div')
archiveButton.insertAdjacentHTML('afterbegin', cosIcon('history', 15))
el('accountActions').prepend(archiveButton)
el('swarm').append(fallen)
el('topEpisodes').onclick = () => archiveButton.click()
let checking = false
setInterval(async () => {
  if (document.hidden || !(me as any)?.uid || checking) return
  if (!me.slots.length) {
    fallen.replaceChildren()
    return
  }
  checking = true
  try {
    const rows = await request('episodes', { action: 'fallen' })
    fallen.replaceChildren(
      ...rows.map((r: any) => {
        const btn = captureButton(() => r.id)
        btn.textContent = '† № ' + r.id + ' · Сохранить 30 с · осталось ' + r.left + ' с'
        return btn
      }),
    )
  } catch {
  } finally {
    checking = false
  }
}, 3000)
const saveClip = captureButton(() => observed)
saveClip.className = 'save-clip'
saveClip.insertAdjacentHTML('afterbegin', cosIcon('history', 16))
el('showNet').after(saveClip)
el('diagnose').before(captureButton(() => observed, true))
const netClip = captureButton(() => observed, true)
netClip.dataset.clip = 'save'
netClip.textContent = 'Сохранить 30 с'
netClip.removeAttribute('style')
netClip.insertAdjacentHTML('afterbegin', cosIcon('history', 15))
el('liveNet').append(netClip)
const discuss = netClip.cloneNode() as HTMLButtonElement
discuss.dataset.clip = 'discuss'
discuss.textContent = 'Ассистент'
discuss.insertAdjacentHTML('afterbegin', cosIcon('spark', 15))
discuss.title = 'Сохранить эпизод и обсудить с ассистентом'
discuss.setAttribute('aria-label', discuss.title)
discuss.onclick = async () => {
  if (!observed) return
  const { capture } = await import('../episodes/archive.js')
  await capture(observed, (me as any).uid, me.tech, !(me as any).login, true)
}
el('liveNet').append(discuss)
el('showNet').onclick = net.show
const eyeNet = document.createElement('button')
eyeNet.textContent = 'Монитор сети'
eyeNet.onclick = net.show
el('diagnose').after(eyeNet)
el('serverEyes').onclick = eye.show
const monitor = el('monitorView')
let currentTab = 'expedition'
function tab(id: string) {
  currentTab = id
  if (id === 'liveMonitor') track('monitor')
  if (innerWidth <= 800) document.body.dataset.sheet = id === 'expedition' ? 'left' : 'right'
  for (const button of document.querySelectorAll('#mapTools>button'))
    button.setAttribute('aria-pressed', String(button.id === id))
  monitor.hidden = id !== 'liveMonitor'
  el('mission').hidden = id !== 'expedition'
  el('others').hidden = id !== 'ranking'
  el('biomePanel').hidden = id !== 'regions'
  if (id === 'expedition') el('left').scrollTop = 0
  document.body.dataset.page = id
  el('right').scrollTop = 0
  if (!monitor.hidden) void observe()
}
function showMonitor(id: number) {
  eye.close()
  el('showNet').hidden = el('serverEyes').hidden = true
  observed = id
  tab('liveMonitor')
}
el('mobileRanks').onclick = () => tab('ranking')
el('mobileRegions').onclick = () => tab('regions')
for (const id of ['liveMonitor', 'expedition', 'ranking', 'regions']) el(id).onclick = () => tab(id)
el('backStats').onclick = () => tab('expedition')
// Older arenas report ordered input pairs, without wire indices or policy predictions.
const observedSpecs = new Map<number, Promise<Spec>>()
function modelSpec(version: number) {
  let pending = observedSpecs.get(version)
  if (!pending) {
    pending = request('model/' + version)
      .then((model) => model.spec as Spec)
      .catch((error) => {
        observedSpecs.delete(version)
        throw error
      })
    observedSpecs.set(version, pending)
  }
  return pending
}
let costumes: Record<number, Appearance> = {}
// Older servers only expose the deployed version through the owner's monitor.
const legacy = new Map<number, { look?: Appearance; retry?: number }>()
function resolveLegacy(tanks: number[][]) {
  const ids = new Set(tanks.filter((t) => t[3] === me.owner).map((t) => t[0]))
  for (const id of legacy.keys()) if (!ids.has(id)) legacy.delete(id)
  for (const id of ids) {
    const current = legacy.get(id)
    if (current && (!current.retry || performance.now() < current.retry)) continue
    const entry: { look?: Appearance; retry?: number } = {}
    legacy.set(id, entry)
    void request('observe/' + id)
      .then(async (d) => {
        if (d.id !== id) throw Error('Нет юнита')
        entry.look = appearance(await modelSpec(d.version))
      })
      .catch(() => {
        entry.retry = performance.now() + 10000
      })
  }
}
async function legacySensors(d: {
  version: number
  id: number
  inputs: [string, number][]
  actions: [string, number][]
  layers: number[][]
}) {
  const spec = await modelSpec(d.version)
  const { wires, kit } = spec
  if (wires.length !== d.inputs.length) throw Error('Несовместимая телеметрия')
  return {
    id: d.id,
    hz: stats(spec).hz,
    arc: kit?.arc ?? 67,
    lidar: kit?.lidar ?? 256,
    memory: spec.activations[0] === 'gru' ? { values: d.layers[0], keep: [], history: [] } : null,
    inputs: d.inputs.map(([name, value], i) => ({
      index: wires[i],
      group: catalogBase.wires[wires[i]].group,
      name,
      value,
    })),
    actions: d.actions.map(([key, value]) => ({
      key,
      label: outputs.find((o) => o.key === key)?.label ?? key,
      value,
    })),
  }
}
async function observe() {
  if (monitor.hidden || document.hidden || canvas.inert || polling) return
  polling = true
  const id = observed,
    arena = (me as any).arena,
    view = el('telemetry')
  try {
    const d = await request('observe/' + id + (net.open() ? '?trace=' + net.cursor(id, arena) : ''))
    if (d.trace) d.trace.arena = arena
    if (!d.empty) d.versionLabel = versionLabel(me, d.version)
    if (!d.empty && !d.sensors) d.sensors = await legacySensors(d)
    if (observed !== id || monitor.hidden || arena !== (me as any).arena) return
    el('feedState').hidden = el('allSignals').hidden = !!d.empty
    net.update(d.empty ? null : d)
    saveClip.hidden = !!d.empty || !(me as any).uid
    el('showNet').hidden = !!d.empty
    el('serverEyes').hidden = !d.sensors
    eye.update(d.sensors ?? null, d.empty ? 'Карта' : 'Карта · ' + d.versionLabel)
    el('deepView').hidden = !!d.empty
    if (d.empty) {
      el('focusTitle').textContent = 'Нет юнита'
      view.textContent = 'Выбери другого юнита или отправь экспедицию.'
      observed = 0
      return
    }
    observed = d.id
    el('deepView').onclick = () => laboratory('#monitor', d.version)
    const tank = live?.tanks.find((t) => t[0] === d.id)
    telemetry(
      d,
      me.versions[d.version],
      catalog?.nodes.find((n) => n.pub === d.version)?.spec,
      tank ? costumes[tank[7]] : legacy.get(d.id)?.look,
    )
  } catch {
    if (observed !== id || monitor.hidden || arena !== (me as any).arena) return
    if (!net.open()) net.update(null)
    el('showNet').hidden = true
    eye.close()
    el('serverEyes').hidden = true
    el('feedState').hidden = el('allSignals').hidden = el('deepView').hidden = saveClip.hidden = true
    view.textContent = 'Нет связи с монитором'
  } finally {
    polling = false
  }
}
setInterval(() => {
  if (!eye.open() && !net.open()) void observe()
}, 350)
setInterval(() => {
  if (eye.open() || net.open()) void observe()
}, 100)
const resources = new Map<number, number[]>()
let previousPilots: (Pilot | undefined)[] = []
let previousTanks = new Map<number, number[]>(),
  received = 0
let lastFrame = 0,
  hiddenAt = 0,
  retryAt = 0,
  backoff = 1000
let waitingForMap = true
function recovering() {
  el('network').textContent = 'Восстанавливаем связь…'
  el('network').onclick = () => connect()
  loading('Восстанавливаем соединение…')
}
function connected() {
  lastFrame = Date.now()
  if (!waitingForMap) return
  waitingForMap = false
  backoff = 1000
  el('network').textContent = '● На связи'
  el('network').onclick = null
  readyToPlay()
}
function checkStream(wake = false) {
  if (!ws || document.hidden) return
  const now = Date.now()
  const silent = now - lastFrame
  if (ws.readyState >= WebSocket.CLOSING) {
    if (wake || now >= retryAt) connect()
  } else if ((waitingForMap && silent > 10000) || (!waitingForMap && me.slots.length && silent > 5000)) {
    connect()
  }
}
window.setInterval(() => checkStream(), 1000)
window.addEventListener('online', () => checkStream(true))
window.addEventListener('pageshow', (e) => {
  if (e.persisted && ws) connect()
})
function connect() {
  let packet = 0
  if (ws) {
    ws.onmessage = ws.onclose = ws.onopen = null
    ws.close()
    endPilot()
    recovering()
  }
  waitingForMap = true
  lastFrame = Date.now()
  retryAt = 0
  const socket = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/stream',
  )
  ws = socket
  socket.onopen = () => {
    if (document.hidden) socket.send(JSON.stringify({ op: 'visibility', hidden: true }))
  }
  socket.onclose = () => {
    endPilot()
    recovering()
    retryAt = Date.now() + backoff
    if (socket.readyState === WebSocket.CLOSED && !document.hidden)
      void request('me').catch((e) => {
        if (e.status === 401 && ws === socket) {
          retryAt = Infinity
          el('network').textContent = 'Войти заново'
          el('network').onclick = () => location.reload()
          loading('Войди в колонию заново', true)
        }
      })
    backoff = Math.min(backoff * 2, 15000)
  }
  let pending = false
  let goalBank: number | undefined
  async function refreshProfile() {
    if (pending) return
    pending = true
    try {
      const p = await request('me')
      if (ws !== socket || socket.readyState !== WebSocket.OPEN) return
      profile(p)
      if (!p.slots.length) {
        requestDraw()
        connected()
      }
    } catch (e: any) {
      if (ws !== socket) return
      if (e.status === 401) {
        el('network').textContent = 'Войти заново'
        el('network').onclick = () => location.reload()
      } else if (waitingForMap) socket.close()
    } finally {
      pending = false
    }
  }
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.fleetChanged) return void refreshProfile()
    if (m.operatorAck) return pilotAck(m.operatorAck)
    if (m.protocol && m.protocol !== 2) {
      ws.close()
      note('Обнови страницу для новой версии')
      return
    }
    if (m.diff) {
      if (m.reset) resources.clear()
      else if (m.seq !== packet + 1) {
        ws.close()
        return
      }
      packet = m.seq
      for (const [id, x, y] of m.diff) resources.set(id, [x, y])
      for (const id of m.gone) resources.delete(id)
      m.loot = Array.from(resources.values())
      previousPilots = live?.players.map((p) => p.pilot) ?? []
      previousTanks = new Map(live?.tanks.map((t) => [t[0], t]))
      received = performance.now()
    }
    if (m.oreUpdate) {
      if (scene) scene.ores = m.oreUpdate
      requestDraw()
      return
    }
    if (m.map) {
      live = undefined
      resources.clear()
      previousPilots = []
      previousTanks.clear()
      costumes = {}
      scene = m
      exploration = m.fog ? new Exploration(m) : undefined
      surveyProgress()
      if (m.protocol || waitingForMap) void refreshProfile()
      if (!me.slots.length) requestDraw()
      return
    }
    if (m.fog && scene) exploration?.update(scene,m.fog)
    if (m.fog?.cells) surveyProgress()
    if (m.costumes) Object.assign(costumes,m.costumes)
    if (m.tanks[0]?.length === 7) resolveLegacy(m.tanks)
    live = m
    if (eye.open()) eye.renderCamera()
    const own = m.players[me.owner]
    if (!own || own.name !== me.name) {
      void refreshProfile()
      return
    }
    const wasAffordable = me.bank >= operatorPrice(me.tech)
    me.bank = own.bank
    const discovery = !!own.migoDiscovered && !me.migoDiscovered
    if (discovery) {
      me.migoDiscovered = true
      discuss.hidden = !me.tech.includes('diagnose')
      goal = mapGoal(me)
      void refreshProfile()
    }
    if (discovery || me.spores !== own.spores) {
      me.spores = own.spores
      sporeBalance(me.spores,me.migoDiscovered)
      goalProgress(own.bank)
    }
    renderPopulation(me, m)
    if (
      me.repair !== own.repair ||
      me.health !== own.health ||
      me.freeIn !== own.freeIn ||
      wasAffordable !== me.bank >= operatorPrice(me.tech)
    ) {
      me.freeIn = own.freeIn
      me.health = own.health
      me.repair = own.repair
      pilotUI()
    }
    if (pilot) {
      if (!own.pilot) {
        endPilot()
        if (own.repair) note('Оператор уничтожен. Ремонт на базе · ' + own.repair + ' с')
      } else {
        if (own.pilot.hp < pilot.hp) note('Столкновение · −' + (pilot.hp - own.pilot.hp) + ' HP')
        const changed =
          pilot.hp !== own.pilot.hp ||
          pilot.phase !== own.pilot.phase ||
          Math.ceil(pilot.ticks / 60) !== Math.ceil(own.pilot.ticks / 60)
        pilot = own.pilot
        if (changed) pilotUI()
      }
    }
    if (
      own &&
      own.total > 0 &&
      !(me as any).login &&
      (me as any).uid &&
      !sessionStorage.getItem('hint:' + me.name)
    ) {
      sessionStorage.setItem('hint:' + me.name, '1')
      if (me.total === 0) {
        if (el('toast').dataset.deployed) el('toast').hidden = true
        el('hintAmount').textContent = '+' + own.total.toFixed(2) + ' ◆'
        el('deliveryHint').hidden = false
        window.setTimeout(() => (el('deliveryHint').hidden = true), 15000)
      }
    }
    if (own && el('bank').textContent !== own.bank.toFixed(2)) {
      el('bank').textContent = el('balance').textContent = own.bank.toFixed(2)
      el('total').textContent = own.total.toFixed(2)
    }
    if (goalBank !== own.bank) {
      goalProgress(own.bank)
      goalBank = own.bank
    }
    if (own.count !== me.slots.length || own.revision !== me.revision) void refreshProfile()
    const until = me.slots.length ? Math.min(...me.slots.map((s) => s.until)) : 0
    const clockText = until
      ? 'На карте ' +
        (own.count - (own.launching ?? 0) - (own.recoveries?.length ?? 0)) +
        ' · до возврата ' +
        Math.ceil((until - m.time) / 60) +
        ' мин'
      : ''
    if (el('clock').textContent !== clockText) el('clock').textContent = clockText
    if (m.time !== lastTime) {
      lastTime = m.time
      ranking(m.players, me.owner, colors)
    }
    if (discovery) note('Первая спора Ми-Го доставлена на базу. В древе появились новые исследования.')
    requestDraw()
    connected()
  }
}
let lastTime = -1
const canvas = el<HTMLCanvasElement>('sky'),
  ctx = canvas.getContext('2d')!
let zoom = 1,
  cx = 0,
  cy = 0,
  drag = false
let pilot: Pilot | undefined
let sight: Sight[] = []
let overview: { cx: number; cy: number; zoom: number } | undefined
let steer: Point | undefined
const keys = new Set<string>()
const launch = el<HTMLButtonElement>('operator')
function pilotUI() {
  const locked = !me.tech.includes('operator')
  launch.hidden = false
  launch.disabled = !locked && (!me.slots.length || me.repair > 0)
  el('operatorText').textContent = locked
    ? 'Изучить Оператора'
    : pilot
      ? 'Выйти'
      : me.repair
        ? 'Ремонт · ' + me.repair + ' с'
        : 'Оператор'
  const fee = operatorPrice(me.tech)
  const paid = !locked && !pilot && !!me.freeIn && !me.repair && !!me.slots.length
  launch.classList.toggle('paid', paid)
  const info = el('pilotFee')
  info.hidden = locked
  info.textContent =
    'Оператор · ' +
    (pilot?.hp ?? me.health ?? 100) +
    ' HP · повторный выпуск ' +
    fee +
    ' ◆ · штраф за гибель до ' +
    2 * fee +
    ' ◆ · последние 30 ◆ защищены' +
    (me.freeIn ? ' · бесплатно через ' + me.freeIn + ' с' : '')
  if (paid) {
    el('operatorText').textContent = 'Оператор · ' + fee + ' ◆ · ' + me.freeIn + ' с до бесплатного'
    launch.disabled = me.bank < fee
  } else if (!locked && !pilot && !me.repair) el('operatorText').textContent = 'Оператор · бесплатно'
  if (pilot?.phase === 'launch') {
    launch.disabled = true
    el('operatorText').textContent = 'Выпуск · ' + Math.ceil(pilot.ticks / 60) + ' с'
  }
  if (pilot?.phase === 'exit')
    el('operatorText').textContent = 'Отменить · ' + Math.ceil(pilot.ticks / 60) + ' с'
  if (pilot?.phase === 'active') el('operatorText').textContent = 'Выйти · 5 с'
  launch.title = locked
    ? 'Открыть ветку Оператора в исследованиях'
    : pilot
      ? pilot.phase === 'exit'
        ? 'Прервать эвакуацию'
        : 'Эвакуация займёт 5 секунд. Во время неё Оператор неподвижен и уязвим.'
      : me.slots.length
        ? 'Таран или давление от 0,7 с · −20 HP обоим. Ремонт 30 с. Штраф до ' + 2 * fee + ' ◆.'
        : 'Сначала отправь рой на карту'
  el('marker').hidden = el('clear').hidden = pilot?.phase !== 'active' || !me.tech.includes('marker')
  el('route').hidden = !pilot
  el('all').hidden = el('home').hidden = !!pilot
  el('mapHelp').textContent = pilot
    ? 'WASD · удерживай для движения'
    : 'Колесо — масштаб · тяни карту мышью'
  document.body.classList.toggle('piloting', !!pilot)
}
function endPilot() {
  if (!pilot) return
  el('toast').hidden = true
  pilot = undefined
  if (overview) ({ cx, cy, zoom } = overview)
  overview = undefined
  keys.clear()
  steer = undefined
  placing = false
  me.marker = null
  pilotUI()
  requestDraw()
}
function command(action: string, x = 0, y = 0) {
  if (ws?.readyState === 1)
    ws.send(
      JSON.stringify({
        op: 'operator',
        action,
        x,
        y,
        ...(action === 'launch'
          ? {
              operation: crypto.randomUUID(),
              pay: !!me.freeIn,
              price: me.freeIn ? operatorPrice(me.tech) : 0,
            }
          : {}),
      }),
    )
}
launch.onclick = () =>
  me.tech.includes('operator')
    ? command(pilot?.phase === 'exit' ? 'cancel' : pilot ? 'exit' : 'launch')
    : focusTechnology('operator')
function pilotAck(ack: { error?: string; pilot: Pilot | null; marker: Point | null }) {
  if (ack.error) {
    if (!pilot && me.repair) return
    note(ack.error)
    return
  }
  if (!ack.pilot) return endPilot()
  if (!pilot) {
    overview = { cx, cy, zoom }
    zoom = Math.max(0.4, Math.min(1.4, (innerHeight - 184) / (equipment(me.tech).range * 2)))
    drag = false
    document.body.dataset.sheet = ''
    note(
      'Движение — WASD, стрелки или удержание на карте. ' +
        (me.tech.includes('marker') ? 'Метка работает до выхода.' : 'Для метки изучи «Маяк».'),
    )
  } else el('toast').hidden = true
  if (ack.pilot.phase === 'exit') {
    keys.clear()
    steer = undefined
    placing = false
    note('Эвакуация · Оператор уязвим. Нажми «Отменить», чтобы уехать.')
  }
  pilot = ack.pilot
  me.marker = ack.marker
  pilotUI()
  requestDraw()
}
function drive() {
  if (!pilot || document.hidden) return
  const down = (a: string, b: string) => Number(keys.has(a) || keys.has(b))
  if (document.querySelector('dialog[open], [data-episode=open]')) {
    keys.clear()
    steer = undefined
  }
  let x = down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft')
  let y = down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp')
  if (steer) {
    const dx = steer.x - innerWidth / 2,
      dy = steer.y - innerHeight / 2,
      n = Math.max(40, Math.hypot(dx, dy))
    x = dx / n
    y = dy / n
  }
  command('move', x, y)
}
window.setInterval(drive, 100)
for (const name of ['keydown', 'keyup'] as const)
  window.addEventListener(name, (e) => {
    if (
      !pilot ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      !['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(
        e.code,
      )
    )
      return
    if (
      name === 'keydown' &&
      (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable=true]')
    )
      return
    e.preventDefault()
    if (e.repeat) return
    if (name === 'keydown') keys.add(e.code)
    else keys.delete(e.code)
    drive()
  })
window.addEventListener('blur', () => {
  keys.clear()
  steer = undefined
  drive()
})
function follow(p: Pilot) {
  cx = p.x
  cy = p.y
  const { delta } = geometry(scene?.side ?? 4096)
  const x = delta(me.base.x - cx),
    y = delta(me.base.y - cy)
  const d = Math.round(Math.hypot(x, y))
  const route =
    d < 40
      ? 'На базе'
      : '→↘↓↙←↖↑↗'[(Math.round((Math.atan2(y, x) * 4) / Math.PI) + 8) % 8] + ' База · ' + d
  const text = p.hp + ' HP · ' + (p.phase === 'exit' ? 'Эвакуация' : route)
  if (el('route').textContent !== text) el('route').textContent = text
  el('route').classList.toggle('lowHull', p.hp <= 40)
}
function home() {
  cx = me.base.x
  cy = me.base.y
  zoom = Math.max(
    0.4,
    Math.min(innerWidth <= 800 ? innerWidth * 1.65 : innerWidth - 650, innerHeight - 160) / 640,
  )
  requestDraw()
}
el('home').onclick = home
el('all').onclick = () => {
  cx = cy = 2048
  zoom = Math.max(
    0.05,
    Math.min(innerWidth <= 800 ? innerWidth - 24 : innerWidth - 660, innerHeight - 206) / 4096,
  )
  cy -= 12 / zoom
  requestDraw()
}
el('marker').onclick = () => {
  if (!pilot) return
  placing = !placing
  if (!placing) {
    el('toast').hidden = true
    return
  }
  note('Укажи место в зоне обзора')
}
el('clear').onclick = () => {
  ws.send(JSON.stringify({ op: 'marker', clear: true }))
  placing = false
}
canvas.onpointerdown = (e) => {
  if (!me) return
  if (placing) {
    if (!pilot || !scene) return
    const x = cx + (e.clientX - innerWidth / 2) / zoom,
      y = cy + (e.clientY - innerHeight / 2) / zoom
    if (coverage(scene.side, sight)(x,y)) {
      const { wrap } = geometry(scene.side)
      ws.send(JSON.stringify({ op: 'marker', x: wrap(x), y: wrap(y) }))
      placing = false
    } else note(equipment(me.tech).relay ? 'Укажи место в текущей зоне обзора' : 'Метка доступна в зоне обзора оператора')
    return
  }
  if (pilot) {
    steer = { x: e.clientX, y: e.clientY }
    canvas.setPointerCapture(e.pointerId)
    drive()
    return
  }
  const tank = live?.tanks.find(
    ([_, x, y, owner, , r]) =>
      owner === me.owner &&
      Math.hypot(
        cx + (e.clientX - innerWidth / 2) / zoom - x,
        cy + (e.clientY - innerHeight / 2) / zoom - y,
      ) <=
        r + 4 / zoom,
  )
  if (tank) {
    showMonitor(tank[0])
    return
  }
  drag = true
  canvas.setPointerCapture(e.pointerId)
}
canvas.onlostpointercapture = () => {
  drag = false
  steer = undefined
  drive()
}
canvas.onpointermove = (e) => {
  if (steer) steer = { x: e.clientX, y: e.clientY }
  if (drag) {
    cx = Math.max(0, Math.min(4096, cx - e.movementX / zoom))
    cy = Math.max(0, Math.min(4096, cy - e.movementY / zoom))
    requestDraw()
  }
}
canvas.onwheel = (e) => {
  if (me) zoom = Math.max(0.06, Math.min(3, zoom * Math.exp(-e.deltaY * 0.001)))
  requestDraw()
}
function drawGrid(ctx: CanvasRenderingContext2D, zoom: number, side: number, w: number, h: number) {
  ctx.fillStyle = '#132232'
  ctx.fillRect(scene ? 0 : -w, scene ? 0 : -h, side, side)
  ctx.fillStyle = '#1d3042'
  for (let i = scene ? 0 : -side; i <= side; i += 64) {
    ctx.fillRect(i, scene ? 0 : -side, 1 / zoom, scene ? side : side * 2)
    ctx.fillRect(scene ? 0 : -side, i, scene ? side : side * 2, 1 / zoom)
  }
}
let needsDraw = true
function requestDraw() {
  needsDraw = true
}
type UnitCamera = {
  ctx: CanvasRenderingContext2D
  w: number
  h: number
  zoom: number
  cx: number
  cy: number
  id: number
}
const mapCamera = () => ({ ctx, zoom, cx, cy, w: innerWidth, h: innerHeight })
function draw(alpha: number, live: ReturnType<typeof frame> | undefined, camera?: UnitCamera) {
  if (camera && !scene) return
  const pilots = live?.players.map(({ pilot: p }, i) => {
    const last = previousPilots[i]
    if (!p || !last || alpha === 1 || !scene) return p
    return { ...p, ...interpolate(last, p, alpha, scene.side) }
  })
  const operator = camera ? undefined : pilot && (pilots?.[me.owner] ?? pilot)
  if (operator) follow(operator)
  const { ctx, w, h, zoom, cx, cy } = camera ?? mapCamera()
  const focus = camera ? { x: cx, y: cy } : operator
  function disk(x: number, y: number, r: number, color: string, outline = false) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = ctx.strokeStyle = color
    if (outline) ctx.stroke()
    else ctx.fill()
  }
  ctx.fillStyle = '#09131e'
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.translate(w / 2, h / 2)
  ctx.scale(zoom, zoom)
  ctx.translate(-cx, -cy)
  ctx.lineWidth = 1 / zoom
  const side = scene?.side ?? Math.max(w, h) * 2
  if (!scene) {
    drawGrid(ctx, zoom, side, w, h)
    if (!me && !el('intro').hidden) preview(performance.now())
    ctx.restore()
    return
  }
  const tanks = (live?.tanks ?? []).map((t) => {
    const last = previousTanks.get(t[0])
    if (!last || alpha === 1) return t
    const copy = t.slice()
    const pos = interpolate({ x: last[1], y: last[2] }, { x: t[1], y: t[2] }, alpha, side)
    copy[1] = pos.x
    copy[2] = pos.y
    if (t[17] != null && last[17] != null && t[14]) {
      const turn = t[17] - last[17]
      copy[17] = last[17] + alpha * Math.atan2(Math.sin(turn), Math.cos(turn))
    }
    return copy
  })
  const look = (t: number[]) => (t.length === 7 ? legacy.get(t[0])?.look : costumes[t[7]])
  const selected = !camera && monitor.hidden
    ? undefined
    : tanks.find((t) => t[0] === (camera?.id ?? observed) && t[3] === me.owner)
  if (!camera) sight = []
  if (operator) {
    const { range, relay } = equipment(me.tech)
    sight.push({ ...operator, r: range })
    if (relay && exploration) sight = exploration.sources
    else if (relay)
      for (const t of tanks) {
        const style = look(t)
        if (t[3] === me.owner && style?.inputs.includes('ring'))
          sight.push(nearestSight(operator, t[1], t[2], style.kit.ring, side))
      }
  }
  const coverage = focus && (camera || exploration) ? [{ ...focus, r: side / 2 }] : sight
  const horizon = coverage.length === 1 ? coverage[0].r : Infinity
  const halfWidth = Math.min(w / (2 * zoom), horizon),
    halfHeight = Math.min(h / (2 * zoom), horizon)
  const margin = Math.max(100, 40 / zoom, selected ? (look(selected)?.kit.ring ?? 0) : 0)
  const tiles = focus ? visibleTiles(side, coverage, halfWidth, halfHeight, margin) : [{ x: 0, y: 0 }]
  if (focus && exploration) {
    ctx.beginPath()
    ctx.rect(cx - side/2,cy - side/2,side,side)
    ctx.clip()
  }
  const relief = scene.map.regions.some((r) => r.outline) && input('relief').checked
  // Paint all terrain first so adjacent tiles never cover a crossing tank or marker.
  for (const tile of tiles) {
    ctx.save()
    ctx.translate(tile.x, tile.y)
    if (relief) ground(ctx, scene.map.regions, scene.walls, side, zoom, !!focus, exploration?.hasTile)
    else {
      drawGrid(ctx, zoom, side, w, h)
      for (const z of scene.map.regions) if (!z.outline) disk(z.x, z.y, z.r, zones[z.kind] + '20')
      ctx.fillStyle = '#536677'
      for (const k of scene.walls)
        ctx.fillRect((k % (side / 32)) * 32, Math.floor(k / (side / 32)) * 32, 31, 31)
    }
    ctx.restore()
  }
  for (const tile of tiles) {
    ctx.save()
    ctx.translate(tile.x, tile.y)
    const visible = (x: number, y: number) =>
      Math.abs(x + tile.x - cx) <= halfWidth + margin && Math.abs(y + tile.y - cy) <= halfHeight + margin
    if (live?.worldId) {
      for (const ore of scene.ores)
        if (ore.chunks.some((c) => visible(c.x, c.y))) drawVein(ctx, ore.chunks, zoom)
      if (exploration?.nests.length && live.living) {
        const nests = exploration.nests.filter(n=> !live!.living!.nests.some(m=>m.id===n.id))
        if (nests.length) drawLiving(ctx,{...live.living, nests, mobs:[], meteors:[]},0,zoom)
      }
    } else veinArt(ctx, scene.ores, zoom, visible)
    scene.map.bases.forEach((p, i) => {
      if (!p || !visible(p.x,p.y)) return
      const c = colors[i]
      station(ctx, p, c, zoom)
      ctx.fillStyle = c
      ctx.font = 'bold ' + 12 / zoom + 'px system-ui'
      ctx.textAlign = 'center'
      ctx.fillText(
        i === me.owner ? 'МОЯ БАЗА' : (p.name ?? live?.players[i]?.name ?? ''),
        p.x,
        p.y - 48 - 4 / zoom,
      )
    })
    exploration?.draw(ctx)
    ctx.restore()
  }
  // Draw current objects above the remembered landscape. A unit crossing the
  // seam must not be covered by the fog of the adjacent copy.
  for (const tile of tiles) {
    ctx.save()
    ctx.translate(tile.x, tile.y)
    const visible = (x:number,y:number) =>
      Math.abs(x+tile.x-cx) <= halfWidth+margin && Math.abs(y+tile.y-cy) <= halfHeight+margin
    if (live?.oreBreaks) for (const cut of live.oreBreaks)
      if (visible(cut.x, cut.y)) drawOreBreak(ctx, cut, live.tick + 4 * alpha, zoom)
    if (live?.worldId) {
      if (zoom <= 0.55) for (const ore of scene.ores) veinMarker(ctx, ore.chunks, zoom)
      drawLiving(ctx, live.living, live.tick, zoom)
      shots(ctx, live.shots, zoom)
      for (const [x, y, vx, vy] of live.sporeLoot ?? [])
        if (visible(x, y)) spore(ctx, x, y, zoom, vx, vy)
    }
    for (const [x, y] of live?.loot ?? []) {
      if (!visible(x, y)) continue
      if (zoom > 0.45) disk(x, y, 10, '#ffe17518')
      disk(x, y, Math.max(1.25 / zoom, 5), '#ffe07d')
    }
    if (selected) {
      const style = look(selected)
      if (style?.inputs.includes('ring')) {
        disk(selected[1], selected[2], style.kit.ring, style.color + '1f')
        disk(selected[1], selected[2], style.kit.ring, style.color + '66', true)
      }
    }
    for (const t of tanks) {
      const [, x, y, i, load, r, angle] = t
      if (!visible(x, y)) continue
      const style = look(t) ?? {
        color: colors[i],
        inputs: [],
        outputs: [],
        hidden: [],
        activations: [],
        kit: { radius: r, ring: 0 },
      }
      const tank = {
        x, y, angle,
        sawPower: t[14],
        sawAngle: t[17],
        drillLocked: !!t[12],
      }
      ctx.save()
      if (r * zoom >= 5) window.tankArt.glow(ctx, tank, style.color, r * 2.8)
      window.tankArt.paint(ctx, tank, style, style.color, r * zoom >= 8, defaults.snapshot)
      fittings(
        ctx,
        tank,
        r,
        zoom,
        'armor' in style.kit ? style.kit.armor : undefined,
        !!tank.sawPower && !tank.drillLocked,
        !!t[15],
        t[16],
      )
      ctx.restore()
      const rim = r * (style.outputs.includes('drill') ? 1.61 : style.inputs.includes('ring') ? 1.42 : 1) + 3 / zoom
      if (t[8] < 100) {
        const width = Math.max(22 / zoom, 2 * r)
        ctx.fillStyle = '#061421'
        ctx.fillRect(x - width / 2, y - rim - 8 / zoom, width, 4 / zoom)
        ctx.fillStyle = t[8] > 40 ? '#60f1bc' : '#ff716c'
        ctx.fillRect(x - width / 2, y - rim - 8 / zoom, (width * t[8]) / 100, 3 / zoom)
      }
      if (load > 0) disk(x, y, rim, '#ffcb5b', true)
      if (t[9]) disk(x, y, rim + 1 / zoom, '#ed92ff', true)
      if (t === selected) disk(x, y, rim + 3 / zoom, '#ffffff', true)
      // Ownership follows the base colour, independent of the species paint.
      ctx.save()
      ctx.lineWidth = 2.5 / zoom
      ctx.strokeStyle = colors[i]
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(x, y, rim + 1 / zoom, Math.PI * 0.33, Math.PI * 0.67)
      ctx.stroke()
      ctx.restore()
    }
    pilots?.forEach((p, i) => {
      if (p && visible(p.x,p.y)) paintPilot(ctx, p, colors[i], zoom)
    })
    if ((pilot || camera) && me.marker) {
      disk(me.marker.x, me.marker.y, 16, '#fff', true)
      disk(me.marker.x, me.marker.y, 4, '#fff')
    }
    ctx.restore()
  }
  if (operator && !exploration) shade(ctx, sight)
  ctx.restore()
}
function resize() {
  canvas.width = innerWidth
  canvas.height = innerHeight
  requestDraw()
}
const preview = demo()
const fingers = new Map<number, PointerEvent>()
let oldDistance = 0
canvas.addEventListener(
  'pointerdown',
  (e) => {
    fingers.set(e.pointerId, e)
    if (fingers.size > 1) {
      drag = false
      steer = undefined
      drive()
      e.stopImmediatePropagation()
    }
  },
  true,
)
canvas.addEventListener(
  'pointermove',
  (e) => {
    if (!fingers.has(e.pointerId)) return
    fingers.set(e.pointerId, e)
    if (fingers.size !== 2) return
    const [a, b] = Array.from(fingers.values()),
      d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
    if (oldDistance) zoom = Math.max(0.06, Math.min(3, (zoom * d) / oldDistance))
    oldDistance = d
    requestDraw()
  },
  true,
)
for (const name of ['pointerup', 'pointercancel'])
  window.addEventListener(name, (e) => {
    fingers.delete((e as PointerEvent).pointerId)
    oldDistance = 0
  })
document.addEventListener('visibilitychange', () => {
  if (!ws) return
  if (document.hidden) {
    hiddenAt = Date.now()
    keys.clear()
    steer = undefined
  } else {
    const slept = hiddenAt && Date.now() - hiddenAt > 5000
    hiddenAt = 0
    // Replacing a live socket releases its Operator. Allow the resumed stream
    // one normal watchdog interval to deliver the fresh scene.
    if (pilot && ws.readyState === WebSocket.OPEN) lastFrame = Date.now()
    if ((!pilot && slept && ws.readyState !== WebSocket.CONNECTING) || ws.readyState >= WebSocket.CLOSING)
      return connect()
    checkStream(true)
  }
  if (ws.readyState === WebSocket.OPEN)
    ws.send(JSON.stringify({ op: 'visibility', hidden: document.hidden }))
  if (!document.hidden) drive()
})
document.addEventListener('pointerdown', (e) => {
  if (e.target === canvas) document.body.dataset.sheet = ''
})
const dock = document.createElement('nav')
dock.id = 'mobileDock'
for (const [title, fn] of Object.entries({
  Карта: () => {
    document.body.dataset.sheet = ''
  },
  Рой: () => tab('expedition'),
  Сенсоры: () => tab('liveMonitor'),
  Наука: () => el('openTech').click(),
  Меню: () => {
    tab('expedition')
    document.body.dataset.page = 'menu'
    el('left').scrollTop = el('left').scrollHeight
  },
})) {
  const btn = document.createElement('button')
  btn.textContent = title
  btn.insertAdjacentHTML(
    'afterbegin',
    cosIcon(['map', 'col', 'pulse', 'tech', 'bars'][dock.childElementCount], 20),
  )
  btn.onclick = fn
  dock.append(btn)
}
el('game').append(dock)
window.onresize = resize
resize()
const picker = worldPicker(request, profile, note, () => live?.time ?? me.time)
const updateAccess = attach(request, profile, note)
function animate() {
  // Keep the stream current behind full-screen panels. Paint the latest
  // state once when they close, even if there were no new packets.
  if (document.hidden || canvas.inert || net.open()) needsDraw = true
  else if (needsDraw || !scene) {
    const alpha = Math.min(1, (performance.now() - received) / 67)
    needsDraw = alpha < 1
    draw(alpha, live)
  }
  requestAnimationFrame(animate)
}
animate()
