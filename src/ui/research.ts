import './research.css'
import { cosIcon } from './cosmos'
import { limits, starter } from '../beta/policy'
import {
  research,
  visibleResearch,
  researchInfo,
  researchPrice,
  researchBalance,
  branches,
  hues,
  ancestors,
  byId,
  tests,
  ready,
  type Tech,
} from '../beta/tree'
import { stats } from '../engine/design'
import type { account } from '../beta/arena'
declare global {
  interface Window {
    colonyLimits?: ReturnType<typeof limits>
  }
}
type Profile = ReturnType<typeof account>
const tiers = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
const plural = new Intl.PluralRules('ru')
function resourceAmount(t: Tech, amount: number) {
  const value = amount.toLocaleString('ru-RU')
  if (t.currency !== 'spores') return value + ' ед. материала'
  const form = plural.select(amount)
  return value + (form === 'one' ? ' спора' : form === 'few' ? ' споры' : ' спор') + ' Ми-Го'
}
const icons = [
  '◎',
  '◉',
  '◍',
  '◫',
  '▦',
  '✥',
  '⌖',
  '⌁',
  '✳',
  '≋',
  '⠿',
  '▥',
  '▩',
  'Ⅱ',
  'Ⅲ',
  'Ⅳ',
  '∿',
  '∫',
  '⟳',
  'ϟ',
  '↻',
  '◇',
  '◆',
  '⬟',
  '⊖',
  '⊙',
  '➜',
  '⇉',
  '⬡',
  '⬢',
  '±',
  '∽',
  '◧',
  '⤾',
  '↺',
  '⇄',
  '✤',
  '▱',
  '▤',
  '⌘',
  '∥',
  '◈',
  '⁙',
  '⁖',
  '⠶',
  '⚑',
  '▰',
  'Ϟ',
  '⊞',
  '✣',
  '♙',
  '◔',
  '◕',
  '›',
  '»',
  '✺',
  '✧',
  '⌖',
  '⊕',
  '↺',
  '∿',
  '⊙',
  '⚖',
  '❄',
  '▤',
  '◉',
  '⊘',
  '✓',
  '⇄',
  '⚑',
  '✥',
  '⊞',
  '⠿',
  '▧',
  '◎',
  '◆',
  '▥',
  '≋',
  '12',
  '20',
  '32',
  '50',
]
const symbols: Record<string, string> = {
  r4: 'eye',
  far: 'search',
  swift: 'pulse',
  hz2: 'chip',
  bio: 'hex',
  drill: 'drill',
  drillPower: 'adjust',
  pickup: 'box',
  heal: 'plus',
  gun: 'aim',
  filters: 'adjust',
  risk: 'clock',
  armor: 'layer',
  roundArmor: 'hex',
  frontArmor: 'pilot',
  heavyArmor: 'layer',
  diagnose: 'spark',
  intervention: 'pulse',
  neuroMap: 'chart',
  neuroTrial: 'clip',
  neuroDeep: 'tree',
  skills: 'check',
  transfer: 'history',
  exams: 'flag',
  tuneLesson: 'adjust',
  mentorKit: 'net',
  mentorFleet: 'col',
  mentorMaps: 'map',
  mentorStarts: 'aim',
  mentorResources: 'box',
  mentorWalls: 'grid',
  mentorSurface: 'layer',
  operator: 'pilot',
  optics1: 'eye',
  optics2: 'aim',
  relay: 'col',
  marker: 'flag',
  learning: 'lab',
  correct: 'aim',
  extend: 'plus',
  retrain: 'history',
}
function techIcon(t: Tech, size: number) {
  return symbols[t.id]
    ? cosIcon(symbols[t.id], size)
    : '<span class="techGlyph">' + icons[research.indexOf(t)] + '</span>'
}
function svgIcon(t: Tech, size: number) {
  return symbols[t.id]
    ? cosIcon(symbols[t.id], size).replace('<svg ', '<svg x="' + -size / 2 + '" y="' + -size / 2 + '" ')
    : '<text class="icon" y="7">' + icons[research.indexOf(t)] + '</text>'
}
function sporeMark(hub: boolean, mentor: boolean, selected: boolean) {
  const r = hub ? 54 : mentor ? (selected ? 44 : 33) : 27
  const d = Math.round(r * 0.71)
  return `<g class="sporeMark" aria-hidden="true">
    <path d="M ${r} 0 A ${r} ${r} 0 1 1 -${r} 0 A ${r} ${r} 0 1 1 ${r} 0"
      pathLength="120" stroke-dasharray="31 9" transform="rotate(-28)" fill="none" stroke="#c195ff" stroke-width="3"/>
    <rect x="-${d + 11}" y="${d - 11}" width="22" height="22" rx="11" fill="#28193b" stroke="#c195ff"/>
    <text x="-${d}" y="${d + 6}">✺</text>
  </g>`
}
function impact(t: Tech) {
  const patch: Record<string, number[]> = {
    turn: [],
    mass1: [8],
    mass2: [6],
    bio: [5],
    heavy: [24],
    size1: [14],
    size2: [12],
    thrust1: [375],
    thrust2: [450],
    core1: [2500],
    core2: [9000],
  }
  if (!patch[t.id]) return ''
  const spec = structuredClone(starter.spec)
  const key = t.id.startsWith('size')
    ? 'radius'
    : t.id.startsWith('core')
      ? 'core'
      : t.id.startsWith('thrust')
        ? 'thrust'
        : 'hull'
  spec.kit!.core = 5000
  if (key === 'core') spec.kit!.core = t.id === 'core1' ? 1000 : 2500
  if (t.id === 'bio') spec.kit!.hull = 6
  if (t.id === 'mass2') spec.kit!.hull = 8
  if (t.id === 'size2') spec.kit!.radius = 14
  if (t.id === 'thrust2') spec.kit!.thrust = 375
  const a = stats(structuredClone(spec))
  if (t.id === 'turn') spec.outputs.push('turn')
  else spec.kit![key] = patch[t.id][0]
  const b = stats(spec)
  const rows = (['speed', 'acceleration', 'energy', 'mass', 'load'] as const)
    .map((k, i) => {
      const label = ['Скорость', 'Ускорение', 'Энергия', 'Масса', 'Вычисления'][i]
      const before = a[k].toFixed(1)
      const after = b[k].toFixed(1)
      return `<tr><th scope="row">${label}</th><td>${before}</td>
        <td class="${before === after ? '' : 'changed'}">${after}</td></tr>`
    })
    .join('')
  return `<table class="tech-impact">
    <thead><tr><th scope="col">${cosIcon('chart', 15)} Пример Курьера</th>
      <th scope="col">Было</th><th scope="col">Станет</th></tr></thead>
    <tbody>${rows}</tbody></table>`
}
function trialPanel(t: Tech, profile: Profile, onboarding: boolean) {
  const proofs = profile.proofs.filter((r) => r.scenario === 1)
  const passed = proofs.some((r) => t.trials.some((id) => r.passed.includes(id)))
  const rows = t.trials.map((id) => {
    const earned = proofs.filter((r) => r.passed.includes(id)).map((r) => 'v' + r.version)
    const proof = earned[0]
    return `<li data-goal="${id}" class="${proof ? 'cleared' : ''}">
      <span class="trial-mark" role="img" aria-label="${proof ? 'Зачтено' : 'Не пройдено'}">${proof ? cosIcon('check', 14) : ''}</span>
      <span>${tests[id]}</span>
      ${proof ? `<b data-first="${proof}" title="Зачёт у ${earned.join(', ')}">${proof}</b>` : ''}
    </li>`
  }).join('')
  const controls = profile.versions.length > 1
    ? `<div class="trial-controls">
        <select aria-label="Версия для испытания" id="trialVersion"></select>
        <button id="trial"></button>
      </div>
      <div id="score" aria-live="polite"></div>`
    : '<small>Обучи юнита в лаборатории и опубликуй свою версию для проверки.</small>'
  return `<div class="tech-trials${passed ? ' cleared' : ''}">
    <div class="trial-title">${cosIcon('aim', 17)} Испытания
      <span>${passed ? 'Зачтено' : 'Нужно пройти'}</span>
    </div>
    <small>Достаточно пройти одно испытание любой версией.</small>
    <ul>${rows}</ul>${onboarding ? '' : controls}
  </div>`
}
const analysisModes = new Map([
  ['neuroMap', 'express'],
  ['neuroTrial', 'standard'],
  ['neuroDeep', 'deep'],
])
export function applyTechnology(id: string) {
  const t = byId.get(id)
  if (!t) return
  const mode = analysisModes.get(id)
  if (mode) {
    window.dispatchEvent(new CustomEvent('neuro-open', { detail: { mode } }))
    return
  }
  if (t.branch === 7 && !['exams', 'tuneLesson', 'transfer'].includes(id)) {
    if (['mentorKit', 'mentorFleet'].includes(id)) {
      if (document.querySelector('#editor[hidden]')) window.studio.open('create')
      document.getElementById('editorScience')?.click()
    } else document.getElementById('labScience')?.click()
    return
  }
  if (t.branch === 8) {
    if (document.querySelector('#editor[hidden]')) window.studio.open('create')
    return
  }
  if (t.branch >= 6) {
    if (['learning', 'exams'].includes(id)) document.getElementById('labEpisodes')?.click()
    else window.dispatchEvent(new Event('lesson-controls'))
    return
  }
  if (t.branch >= 4) document.getElementById('openMap')!.click()
  else if (t.id === 'memory') window.studio.open('monitor')
  else if (['density', 'geometry', 'procedural', 'walls', 'parallel'].includes(t.id)) {
    if (document.getElementById('settings')!.hidden) document.getElementById('options')!.click()
    ;(document.getElementById('generator') as HTMLDetailsElement).open = true
  } else if (['repeat', 'interval', 'mirror', 'rotate'].includes(t.id))
    window.dispatchEvent(new Event('lesson-controls'))
  else {
    if (document.querySelector('#editor[hidden]')) window.studio.open('create')
    if (['gain', 'threshold'].includes(t.id)) document.getElementById('tuneNetwork')?.click()
  }
}
export function setupResearch(
  sync: () => void,
  active: (id: string) => void,
  map?: {
    current: () => Profile
    apply: (id: string) => void
    updated: (p: Profile) => void
    firstResearch?: () => Promise<void>
  },
) {
  const launch = document.getElementById('openTech')!
  const panel = document.createElement('dialog')
  panel.id = 'labTech'
  panel.innerHTML = `<header>
    <b>Исследования</b><div class="cos-meter"><i></i></div><span id="treeCount"></span>
    <label class="techSearch">${cosIcon('search', 16)}<input id="techSearch" type="search" placeholder="Поиск технологии" aria-label="Поиск технологии"></label>
    <button id="readyOnly" aria-pressed="false">Доступные</button>
    <button id="leaveTech" aria-label="Закрыть исследования" title="Закрыть исследования">${cosIcon('cross')}</button>
    </header>
    <section class="atlas"><div id="fieldTech">
    <div class="map-header">
      <div class="map-sections">
        <button id="fitTech">Вся карта</button><button id="toCore">Ядро</button><button id="toPilot">Оператор</button><button id="toLearning">Обучение</button><button id="toMentor">Ассистент</button><button id="toArmor">Броня</button>
      </div>
      <div class="map-progress"><span class="cos-label"></span><b></b></div>
    </div>
    <svg id="netTech" aria-label="Технологии колонии"></svg><div id="treeResults" hidden></div>
    <div class="map-footer">
      <div class="treeControls">
        <button id="minusTech" aria-label="Отдалить">−</button><button id="centerTech">В центр</button><button id="plusTech" aria-label="Приблизить">+</button>
      </div>
      <div class="legend"><span class="buyNow">● Доступно</span> <span class="funded">◆ Есть условия</span> <span>✓ Изучено</span> <span>◇ Испытание</span> <span class="sporeLabel">✺ Споры Ми-Го</span></div>
    </div>
    </div></section>
    <aside class="cos-card"><button id="techBack" hidden></button><article></article><p role="status"></p></aside>`
  document.body.append(panel)
  const get = <T extends HTMLElement = HTMLElement>(s: string) => panel.querySelector<T>(s)!
  const svg = panel.querySelector<SVGSVGElement>('#netTech')!
  const search = get<HTMLInputElement>('#techSearch'),
    results = get('#treeResults'),
    status = get('[role=status]'),
    mentor = get('#toMentor'),
    sporeLabel = get('.sporeLabel')
  mentor.remove()
  sporeLabel.remove()
  let timer = 0,
    busy = false,
    p: Profile | undefined,
    catalog = visibleResearch(),
    chosen = 'r1',
    section = 'fitTech',
    zoom = 1,
    x = 0,
    y = 0,
    filter = false,
    key = '',
    last = '',
    scale = 1
  const visible = (id: string) => catalog.some((t) => t.id === id)
  const info = (t: Tech) => researchInfo(t, p?.migoDiscovered)
  const remember = () => {
    if (key) sessionStorage.setItem(key, JSON.stringify(view()))
  }
  const eligible = (t: Tech) =>
    !!p &&
    ready(
      t,
      p.tech,
      p.proofs.filter((r) => r.scenario === 1).flatMap((r) => r.passed),
    )
  function state(t: Tech) {
    if (p?.tech.includes(t.id)) return 'done'
    if (!p || !t.needs.every((k) => p!.tech.includes(k))) return 'locked'
    if (!eligible(t)) return 'exam'
    return researchBalance(t, p) >= t.cost ? 'can' : 'save'
  }
  function funded(t: Tech) {
    return !!p && researchBalance(t, p) >= t.cost && !p.tech.includes(t.id)
  }
  function tipDetails(t: Tech) {
    const st = state(t)
    const done = st === 'done'
    const label = done ? 'Изучено' : st === 'can' ? 'Доступно' : 'Закрыто'
    const branch = branches[t.branch]
    const tier = (branch === t.name ? 'Уровень ' : branch + ' / ') + tiers[t.tier]
    const needs = done ? [] : t.needs.filter((id) => !p?.tech.includes(id)).map((id) => byId.get(id)!)
    const trial =
      !done &&
      t.trials.length &&
      !p?.proofs.some((r) => r.scenario === 1 && r.passed.some((id) => t.trials.includes(id)))
        ? 'Пройди одно из испытаний'
        : ''
    const price = done ? '' : resourceAmount(t, t.cost)
    const deficit = done ? 0 : Math.max(0, Math.ceil(t.cost - (p ? researchBalance(t, p) : 0)))
    return { st, label, tier, needs, trial, price, deficit }
  }
  const hasPilot = () => !!p?.tech.includes('operator')
  const learnt = () => !!p?.tech.includes('learning')
  const school = [
    [930, 0],
    [1020, -155],
    [1200, -245],
    [1390, -295],
    [1580, -315],
    [1110, 0],
    [1290, 0],
    [1470, 0],
    [1660, 0],
  ]
  const mentorNodes: Record<string, number[]> = {
    diagnose: [925, 372],
    intervention: [765, 250],
    neuroMap: [805, 128],
    neuroTrial: [1060, 128],
    neuroDeep: [1340, 128],
    mentorKit: [803, 492],
    mentorFleet: [681, 510],
    mentorMaps: [1028, 530],
    mentorStarts: [873, 663],
    mentorResources: [1097, 696],
    mentorWalls: [1226, 530],
    mentorSurface: [1387, 597],
    skills: [1106, 289],
    transfer: [1300, 258],
    exams: [1440, 358],
    tuneLesson: [1542, 487],
  }
  const operatorNodes: Record<string, number[]> = {
    operator: [-1080, 0],
    optics1: [-1080, -180],
    drive1: [-1080, 180],
    optics2: [-803, -286],
    drive2: [-803, 286],
    relay: [-745, 102],
    marker: [-745, -102],
  }
  const swarmNodes: Record<string, number[]> = {
    pop4: [-604, -208],
    pop5: [-643, -305],
    pop6: [-577, -396],
    pop7: [-450, -425],
  }
  const fieldNodes: Record<string, number[]> = {
    r4: [-310, -485],
    far: [48, -535],
    swift: [246, -510],
    hz2: [696, -64],
    bio: [258, 334],
    risk: [365, -420],
    filters: [-58, -525],
    gain: [-111, 218],
    threshold: [-125, 334],
    rotate: [-239, 308],
    memory: [-239, 415],
    core1: [65, 160],
    core2: [89, 323],
    turn: [278, 104],
    size1: [425, 76],
    size2: [580, 86],
    thrust1: [385, 241],
    thrust2: [561, 308],
    drill: [-85, 455],
    drillPower: [-236, 602],
    pickup: [107, 455],
    heal: [203, 602],
    gun: [585, 197],
    armor: [445, 479],
    roundArmor: [355, 603],
    heavyArmor: [327, 717],
    frontArmor: [571, 592],
  }
  // Keep the three branches from "turn" separate, and route the other
  // long local links through the gaps between neighbouring branches.
  const fieldBends: Record<string, string> = {
    gun: 'C 390 112 426 199',
    thrust1: 'Q 293 220',
    size1: 'Q 324 68',
    core2: 'Q 9 228',
    filters: 'C -32 -235 -50 -375',
    risk: 'C 88 -176 200 -269',
    compute: 'Q -484 -106',
    slot2: 'Q -36 -170',
    drill: 'C -24 125 23 304',
    pickup: 'C 24 125 -18 304',
    drillPower: 'C -188 455 -150 602',
    heal: 'C 247 455 250 539',
  }
  function point(t: Tech) {
    if (fieldNodes[t.id]) return fieldNodes[t.id]
    if (swarmNodes[t.id]) return swarmNodes[t.id]
    if (t.branch === 7) return mentorNodes[t.id]
    if (t.branch === 6) return learnt() ? school[t.slot] : [755, 46]
    if (t.id === 'operator' && !hasPilot()) return [-755, 46]
    if (operatorNodes[t.id]) return operatorNodes[t.id]
    const angle = ((-90 + 72 * t.branch + t.slot * (t.tier === 1 ? 22 : 14)) * Math.PI) / 180
    const r = [0, 154, 263, 370][t.tier]
    return [Math.cos(angle) * r * 1.52, Math.sin(angle) * r]
  }
  function isHub(t: Tech) {
    return (
      t.id === 'armor' ||
      t.id === 'diagnose' ||
      (t.id === 'operator' && hasPilot()) ||
      (t.id === 'learning' && learnt())
    )
  }
  const compact = () => !learnt() && p?.migoDiscovered !== true
  function fit() {
    section = 'fitTech'
    x = compact() ? (hasPilot() ? -180 : 0) : 520 - (hasPilot() ? 260 : 0)
    y = 106
    zoom = 1
  }
  function sector(t: Tech) {
    return t.branch < 5 ? 'toCore' : ['toPilot', 'toLearning', 'toMentor', 'toArmor'][t.branch - 5]
  }
  function mapScale(w: number, h: number) {
    const width = compact() ? 1900 + (hasPilot() ? 360 : 0) : 2770 + (hasPilot() ? 520 : 0)
    return Math.min(w / width, h / 1510)
  }
  function frame(cx: number, cy: number, width: number, height: number) {
    const w = svg.clientWidth,
      h = svg.clientHeight
    x = cx
    y = cy
    zoom = w && h ? Math.min(w / width, h / height) / mapScale(w, h) : 1
  }
  function focusOn(t: Tech) {
    section = sector(t)
    ;[x, y] = point(t.branch === 5 && !hasPilot() ? byId.get('operator')! : t)
    if (t.id === 'armor') return frame(449, 601, 604, 488)
    if (t.id === 'drill' || t.id === 'drillPower')
      return innerWidth <= 800 ? frame(-118, 510, 562, 430) : frame(-90, 310, 1000, 780)
    if (t.id === 'diagnose') {
      if (byId.has('neuroMap')) frame(1120, 422, 1090, 754)
      else frame(1120, 473, 1070, 626)
      return
    }
    if (t.id === 'operator' && hasPilot()) return frame(-935, 16, 548, 725)
    if (t.id === 'learning' && learnt()) return frame(1280, -137, 990, 505)
    zoom = innerWidth <= 800 ? (t.id === 'operator' ? 3 : 4) : learnt() ? 2.45 : 1.75
  }
  let captionScale = 0
  let cameraFrame = 0
  let settleTimer = 0
  function scheduleCamera() {
    if (!cameraFrame) cameraFrame = requestAnimationFrame(camera)
  }
  function moveCamera() {
    if (!settleTimer) svg.classList.add('moving')
    clearTimeout(settleTimer)
    settleTimer = window.setTimeout(() => {
      settleTimer = 0
      svg.classList.remove('moving')
      scheduleCamera()
    }, 110)
    scheduleCamera()
  }
  function camera() {
    if (cameraFrame) cancelAnimationFrame(cameraFrame)
    cameraFrame = 0
    tip.hidden = true
    const w = svg.clientWidth,
      h = svg.clientHeight
    if (!w || !h) return
    scale = mapScale(w, h) * zoom
    const a = w / scale,
      b = h / scale
    svg.setAttribute('viewBox', [x - a / 2, y - b / 2, a, b].join(' '))
    if (settleTimer && captionScale) return
    remember()
    // Panning moves every label by the same amount. Collisions only
    // change on zoom, resize or when graph() replaces the nodes.
    if (captionScale === scale) return
    captionScale = scale
    svg.classList.toggle('close', scale >= 0.58)
    svg.classList.toggle('far', scale < 0.46)
    svg.style.setProperty('--caption-size', Math.min(24, Math.max(14, 11 / scale)) + 'px')
    svg.style.setProperty('--hub-size', Math.max(20, Math.min(42, 12 / scale)) + 'px')
    const used = [...svg.querySelectorAll('.sector,.syn circle:not(.halo),.core circle')].map((e) =>
      e.getBoundingClientRect(),
    )
    // Read every box before writing visibility to avoid a layout per label.
    const captions = Array.from(svg.querySelectorAll<SVGTextElement>('.caption'), (node) => ({
      node,
      rect: node.getBoundingClientRect(),
      priority: node.closest('.selected') ? 2 : node.closest('.prerequisite') ? 1 : 0,
    })).sort((a, b) => b.priority - a.priority)
    for (const { node, rect } of captions) {
      const overlaps = used.some(
        (r) =>
          r.right + 4 > rect.left &&
          r.left - 4 < rect.right &&
          r.bottom + 1 > rect.top &&
          r.top - 3 < rect.bottom,
      )
      node.style.visibility = overlaps ? 'hidden' : 'visible'
      if (!overlaps) used.push(rect)
    }
  }
  type View = { section: string; chosen: string; x: number; y: number; zoom: number }
  const trail: View[] = []
  const view = () => ({ chosen, x, y, zoom, section })
  const branch = () => byId.get(chosen)!.branch
  const local = (t: Tech) => t.branch === branch()
  function resetSearch() {
    filter = false
    get('#readyOnly').setAttribute('aria-pressed', 'false')
    search.value = ''
    results.hidden = true
  }
  function select(id: string, focus = false, link = false) {
    if (!visible(id)) return
    const target = byId.get(id)!
    const switching = !local(target)
    if (link) {
      if (trail.at(-1)?.chosen === id) {
        goBack()
        return
      }
      trail.push(view())
    } else if (switching || focus) trail.length = 0
    chosen = id
    status.textContent = ''
    resetSearch()
    if (focus) focusOn(target)
    else if (section !== 'fitTech') section = sector(target)
    if (target.branch === 5 && !hasPilot() && id !== 'operator')
      status.textContent = 'Ветвь появится после исследования Оператора'
    if (target.branch === 6 && !learnt() && id !== 'learning')
      status.textContent = 'Ветвь появится после исследования «Обучение»'
    get('aside').scrollTop = 0
    render()
  }
  function goBack() {
    const prev = trail.pop()
    if (!prev) return
    ;({ chosen, x, y, zoom, section } = prev)
    resetSearch()
    status.textContent = ''
    get('aside').scrollTop = 0
    render()
  }
  function renderBack() {
    const back = get('#techBack')
    back.hidden = !trail.length
    if (trail.length) back.textContent = '← ' + byId.get(trail.at(-1)!.chosen)!.name
    back.onclick = goBack
  }
  function linkButton(node: Tech, requires: boolean) {
    const done = state(node) === 'done'
    return (
      '<button class="techLink ' +
      (requires ? 'need' : 'gain') +
      '" data-need="' +
      node.id +
      '" style="--branch:' +
      hues[node.branch] +
      '"><span>' +
      techIcon(node, 18) +
      node.name +
      '</span>' +
      (!local(node) ? '<em>↗ ' + branches[node.branch] + '</em>' : '') +
      '<b class="' +
      (done ? 'buyNow' : '') +
      '">' +
      (done ? '✓' : requires ? '○' : '→') +
      '</b></button>'
    )
  }
  // Long links can span several unrelated branches. A single arc cannot
  // always avoid them. Route on the map in world units, once per layout.
  const routes = new Map<string, { curve: string; path: number[] }>()
  function route(from: Tech, to: Tech, nodes: Tech[], occupied: number[]) {
    const key = [hasPilot(), learnt(), p?.migoDiscovered, chosen, from.id, to.id].join('/')
    const saved = routes.get(key)
    if (saved) {
      occupied.push(...saved.path)
      return saved.curve
    }

    const step = 14
    const obstacles = nodes.map((t) => {
      const [x, y] = point(t)
      return { t, x, y, radius: isHub(t) ? 76 : 47, label: Math.min(93, t.name.length * 6) }
    })
    const xs = obstacles.map((o) => o.x)
    const ys = obstacles.map((o) => o.y)
    const left = Math.floor(Math.min(...xs)) - 140
    const top = Math.floor(Math.min(...ys)) - 140
    const cols = Math.ceil((Math.max(...xs) - left + 140) / step)
    const rows = Math.ceil((Math.max(...ys) - top + 140) / step)
    const cost = new Float32Array(cols * rows)
    const column = (x: number) => Math.round((x - left) / step)
    const row = (y: number) => Math.round((y - top) / step)
    const cell = ([x, y]: number[]) => row(y) * cols + column(x)
    const px = (i: number) => left + (i % cols) * step
    const py = (i: number) => top + Math.floor(i / cols) * step
    function avoid(x: number, y: number, radius: number, label: number) {
      const h = radius > 50 ? 74 : 44
      const w = Math.max(radius, label)
      for (let j = row(y - radius); j <= row(y + Math.max(radius, h + 18)); j++)
        for (let i = column(x - w); i <= column(x + w); i++) {
          const index = j * cols + i
          const dx = px(index) - x
          const dy = py(index) - y
          if (dx * dx + dy * dy < radius * radius) cost[index] = Infinity
          if (Math.abs(dx) < label && Math.abs(dy - h) < 18) cost[index] += 2
        }
    }
    avoid(0, 0, 68, 0)
    for (const o of obstacles) if (o.t !== from && o.t !== to) avoid(o.x, o.y, o.radius, o.label)
    for (let i = 0; i < 5; i++) {
      const a = ((i * 72 - 90) * Math.PI) / 180
      avoid(Math.cos(a) * 440 * 1.52, Math.sin(a) * 440 - 44, 0, 82)
    }
    // Let adjacent prerequisites approach the selected node separately.
    for (const i of occupied) {
      cost[i] += 4
      for (const delta of [1, -1, cols, -cols]) cost[i + delta] += 1
    }

    // Relax neighbouring cells. Labels have a soft cost, nodes are impassable.
    const start = cell(point(from))
    const end = cell(point(to))
    const distance = new Float64Array(cost.length).fill(Infinity)
    const parent = new Int32Array(cost.length)
    const queued = new Uint8Array(cost.length)
    const queue = [start]
    const moves = [1, -1, cols, -cols, cols + 1, cols - 1, 1 - cols, -1 - cols]
    distance[start] = 0
    for (let i = 0; i < queue.length; i++) {
      const u = queue[i]
      queued[u] = 0
      if (distance[u] >= distance[end]) continue
      for (let k = 0; k < moves.length; k++) {
        const v = u + moves[k]
        if (v < 0 || v >= cost.length || v % cols === 0 || v % cols === cols - 1) continue
        const score = distance[u] + (k < 4 ? 1 : Math.SQRT2) + cost[v]
        if (score >= distance[v]) continue
        distance[v] = score
        parent[v] = u
        if (!queued[v]) queue.push(v)
        queued[v] = 1
      }
    }
    if (!Number.isFinite(distance[end])) return 'L'
    // Round corners with a continuous quadratic spline through the midpoints.
    const path = []
    for (let i = end; i !== start; i = parent[i]) path.push(i)
    const controls = path.reverse().filter((_, i) => i % 3 === 1)
    const curve: (number | string)[] = ['Q']
    for (const [i, v] of controls.entries()) {
      if (i) {
        const u = controls[i - 1]
        curve.push((px(u) + px(v)) / 2, (py(u) + py(v)) / 2)
      }
      curve.push(px(v), py(v))
    }
    const result = curve.join(' ')
    occupied.push(...path)
    routes.set(key, { curve: result, path })
    return result
  }
  function graph() {
    for (const button of panel.querySelectorAll('.map-sections button')) {
      button.setAttribute('aria-pressed', String(section === button.id))
    }
    const group =
      section === 'fitTech'
        ? -1
        : ['toCore', 'toPilot', 'toLearning', 'toMentor', 'toArmor'].indexOf(section) + 4
    const related = catalog.filter((t) => (group === 4 ? t.branch < 5 : t.branch === group))
    get('.map-progress').hidden = group === -1
    get('.map-progress span').textContent = group === 4 ? 'Ядро' : branches[group] || ''
    get('.map-progress b').textContent =
      related.filter((t) => state(t) === 'done').length + ' / ' + related.length
    const path = ancestors(chosen)
    const required = byId.get(chosen)!.needs
    const expanded = hasPilot()
    const nodes = catalog.filter((t) =>
      t.branch === 6
        ? learnt() || t.id === 'learning'
        : expanded || t.branch !== 5 || t.id === 'operator',
    )
    const ends = new Set<string>()
    const occupied: number[] = []
    const edges = nodes.flatMap((t) => {
      if (t.id === 'operator' || t.id === 'learning' || t.id === 'armor') return []
      return (t.needs.length ? t.needs : ['']).map(
        (k) => {
          const parent = byId.get(k)
          const [a, b] = parent ? point(parent) : [0, 0],
            [c, d] = point(t)
          if (parent && !nodes.includes(parent)) return { active: false, html: '' }
          const cross = parent && parent.branch !== t.branch
          const direct = t.id === chosen || k === chosen
          if (cross && !direct) return { active: false, html: '' }
          if (direct && k) ends.add(k === chosen ? t.id : k)
          const active = direct || (!cross && local(t) && path.has(t.id))
          const color = cross && t.id === chosen ? hues[parent.branch] : hues[t.branch]
          const bend = cross
            ? route(parent, t, nodes, occupied)
            : t.branch === 7
              ? ['C', (a + c) / 2, b, (a + c) / 2, d].join(' ')
              : (fieldBends[t.id] ?? 'Q ' + (a * 0.55 + c * 0.45) + ' ' + (b * 0.2 + d * 0.8))
          const curve = ['M', a, b, bend, c, d].join(' ')
          const style = [
            'axon',
            active ? 'active' : '',
            cross ? 'shared' : '',
            t.branch >= 5 ? 'sprout' : '',
            !cross && t.branch === 7 ? 'assistant-path' : '',
          ].join(' ')
          const base = active ? '<path class="underpass" d="' + curve + '"/>' : ''
          return {
            active,
            html:
              '<g data-from="' +
              k +
              '" data-to="' +
              t.id +
              '">' +
              base +
              '<path class="' +
              style +
              '" stroke="' +
              color +
              '" d="' +
              curve +
              '"/></g>',
          }
        },
      )
    })
    const lines = edges
      .sort((a, b) => Number(a.active) - Number(b.active))
      .map((e) => e.html)
      .join('')
    const sectors = branches
      .slice(0, 5)
      .map((label, i) => {
        const a = ((i * 72 - 90) * Math.PI) / 180
        const done = catalog.filter((t) => t.branch === i && state(t) === 'done').length
        return (
          '<text class="sector" x="' +
          Math.cos(a) * 440 * 1.52 +
          '" y="' +
          Math.sin(a) * 440 +
          '" fill="' +
          hues[i] +
          '">' +
          label +
          ' · ' +
          done +
          '</text>'
        )
      })
      .join('')
    const guides =
      '<g class="orbits">' +
      [154, 263, 370].map((r) => '<ellipse rx="' + r * 1.52 + '" ry="' + r + '"/>').join('') +
      (expanded ? '<circle cx="-1080" r="180"/><circle cx="-1080" r="248"/>' : '') +
      '</g>'
    svg.setAttribute('aria-label', 'Карта исследований')
    svg.classList.remove('tracing')
    svg.innerHTML =
      guides +
      lines +
      sectors +
      '<g class="core"><circle r="50"/><circle r="40"/><text y="4">ЯДРО</text></g>' +
      nodes
        .map((t) => {
          const hub = isHub(t)
          const [a, b] = point(t),
            st = state(t),
            on = chosen === t.id
          const dim = filter ? st !== 'can' : !ends.has(t.id) && !path.has(t.id) && !local(t)
          const markers = t.needs
            .map((id) => byId.get(id)!)
            .filter((n) => n.branch !== t.branch)
            .map(
              (n, i) =>
                '<path d="M -5 0 L0 -5 L5 0 L0 5 Z" transform="translate(' +
                (-20 - i * 12) +
                ' -20)" fill="' +
                hues[n.branch] +
                '" stroke="#06121d" stroke-width="1.5"/>',
            )
            .join('')
          return (
            '<g role="button" tabindex="0" aria-label="' +
            t.name +
            '" data-tech="' +
            t.id +
            '" transform="translate(' +
            a +
            ' ' +
            b +
            ')" class="syn ' +
            st +
            (funded(t) ? ' funded' : '') +
            (hub ? ' hub' : '') +
            (t.branch === 7 ? ' assistant-node' : '') +
            (t.branch >= 5 ? ' sprout' : '') +
            (ends.has(t.id) ? ' related' : '') +
            (required.includes(t.id) ? ' prerequisite' : '') +
            (on ? ' selected' : '') +
            (dim ? ' dim' : '') +
            '" style="--t:' +
            hues[t.branch] +
            '">' +
            markers +
            (hub
              ? '<circle class="halo" r="58"/><circle r="50"/><circle class="hubRing" r="41"/>' +
                svgIcon(t, 43) +
                '<text class="badge" x="42" y="-30">'
              : '<circle class="halo" r="28"/><circle r="22"/>' +
                svgIcon(t, t.branch === 7 ? (on ? 30 : 23) : 24) +
                (t.branch === 7
                  ? '<rect class="badge-ring" x="10" y="-28" width="18" height="18" rx="9"/>'
                  : '') +
                '<text class="badge" x="19" y="-13">') +
            (st === 'locked' && funded(t)
              ? '◆'
              : { done: '✓', can: '●', locked: '○', exam: '◇', save: '◐' }[st]) +
            '</text>' +
            (t.currency === 'spores' ? sporeMark(hub, t.branch === 7, on) : '') +
            '<text class="caption" y="' +
            (hub ? 80 : t.branch === 7 ? 58 : 49) +
            '">' +
            t.name +
            '</text><text class="detail" y="' +
            (hub ? 96 : t.branch === 7 ? 79 : 65) +
            '">' +
            researchPrice(t) +
            '</text></g>'
          )
        })
        .join('')
    for (const edge of svg.querySelectorAll<SVGPathElement>('.axon.active')) {
      const length = edge.getTotalLength()
      if (length < 100 || edge.classList.contains('assistant-path')) continue
      const mid = edge.getPointAtLength(length * 0.55),
        next = edge.getPointAtLength(length * 0.55 + 1)
      const angle = (Math.atan2(next.y - mid.y, next.x - mid.x) * 180) / Math.PI
      edge.insertAdjacentHTML(
        'afterend',
        '<path class="direction" transform="translate(' +
          mid.x +
          ' ' +
          mid.y +
          ') rotate(' +
          angle +
          ')" d="M -8 -7 L 7 0 L -8 7 Z" fill="' +
          edge.getAttribute('stroke') +
          '"/>',
      )
    }
    for (const g of svg.querySelectorAll<SVGGElement>('[data-tech]')) {
      const t = byId.get(g.dataset.tech!)!
      const { label, tier, needs, trial, price, deficit } = tipDetails(t)
      g.setAttribute(
        'aria-description',
        [
          tier,
          label,
          info(t),
          needs.length ? 'Сначала изучи ' + needs.map((n) => n.name).join(', ') : '',
          trial,
          price && 'Цена ' + price,
          deficit ? 'Нужно ещё ' + resourceAmount(t, deficit) : price && 'Хватает',
        ]
          .filter(Boolean)
          .join(' · '),
      )
      g.onclick = () => {
        if (!moved) select(g.dataset.tech!)
      }
      g.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          select(g.dataset.tech!)
        }
      }
    }
    captionScale = 0
    camera()
  }
  function showResults() {
    const q = search.value.toLowerCase().trim()
    results.hidden = !q && !filter
    results.replaceChildren()
    for (const t of catalog.filter(
      (t) =>
        (!filter || state(t) === 'can') &&
        (t.name + ' ' + info(t) + (t.currency === 'spores' ? ' споры ми-го' : ''))
          .toLowerCase()
          .includes(q),
    )) {
      const btn = document.createElement('button')
      btn.textContent =
        branches[t.branch] + ' · ' + t.name + ' · ' + researchPrice(t) + (state(t) === 'can' ? ' ●' : '')
      if (state(t) === 'can') btn.classList.add('buyNow')
      btn.onclick = () => {
        search.value = ''
        select(t.id, true)
      }
      results.append(btn)
    }
    if (!results.children.length) results.textContent = 'Нет подходящих технологий'
  }
  function render() {
    if (!p) return
    const t = byId.get(chosen)!,
      done = p.tech.includes(t.id),
      st = state(t)
    get('#readyOnly').textContent = 'Доступные · ' + catalog.filter((t) => state(t) === 'can').length
    const known = p.tech.filter(visible).length
    get('#treeCount').textContent = known + ' / ' + catalog.length
    get('header .cos-meter i').style.width = (100 * known) / catalog.length + '%'
    panel.style.setProperty('--tone', hues[t.branch])
    renderBack()
    const old = panel.querySelector<HTMLSelectElement>('#trialVersion')?.value
    get('article').innerHTML =
      '<div class="tech-hero"><div class="tech-dial" aria-hidden="true">' +
      techIcon(t, 34) +
      '</div><div><strong class="cos-label" id="sector">' +
      branches[t.branch] +
      ' / ' +
      tiers[t.tier] +
      '</strong><h2 class="cos-title">' +
      t.name +
      '</h2><span class="tech-state ' +
      st +
      '">' +
      (done ? cosIcon('check', 14) : '') +
      {
        done: 'Изучено',
        can: 'Можно исследовать',
        locked: 'Нужны открытия',
        save: t.currency === 'spores' ? 'Копим споры' : 'Копим материал',
        exam: 'Нужно испытание',
      }[st] +
      '</span></div></div><p class="effect">' +
      info(t) +
      '</p>' +
      (t.currency === 'spores'
        ? '<div class="sporesInfo"><b>✺ Споры Ми-Го · ' +
          t.cost +
          '</b>Подбери споры на месте боя или пробури тоннель к центру крупной жилы. В каждой такой жиле с шансом 1 из 3 есть одна спора. Доставь её на базу.</div>'
        : '') +
      (done
        ? ''
        : `<div id="costLabel"><span></span><b></b></div>
           <progress aria-labelledby="costLabel" max="${t.cost}"></progress>`) +
      (t.needs.length
        ? '<h4>Требуется <b>' +
          t.needs.filter((k) => p!.tech.includes(k)).length +
          ' / ' +
          t.needs.length +
          '</b></h4>' +
          t.needs.map((k) => linkButton(byId.get(k)!, true)).join('')
        : '') +
      (!done && t.trials.length ? trialPanel(t, p, !!map?.firstResearch) : '') +
      impact(t) +
      (catalog.some((n) => n.needs.includes(t.id))
        ? '<h4>Откроет путь</h4>' +
          catalog
            .filter((n) => n.needs.includes(t.id))
            .map((n) => linkButton(n, false))
            .join(' ')
        : '') +
      '<div class="actions">' +
      (done
        ? '<button id="useTech">' +
          (analysisModes.has(t.id) ? 'Открыть «Функции» в Мониторе' : 'Перейти к применению') +
          ' →</button>'
        : '<button id="unlock">Исследовать · ' +
          researchPrice(t) +
          '</button><button id="pinTech">' +
          cosIcon('star', 16) +
          (p.pin === chosen ? 'Снять цель' : 'Закрепить на карте') +
          '</button>') +
      '</div>'
    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-need]')) {
      const id = btn.dataset.need!
      const trace = () => {
        const edge = svg.querySelector(
          '[data-from="' +
            id +
            '"][data-to="' +
            chosen +
            '"],[data-from="' +
            chosen +
            '"][data-to="' +
            id +
            '"]',
        )
        if (!edge) return
        svg.classList.add('tracing')
        edge.classList.add('trace')
        svg.querySelector('[data-tech="' + id + '"]')?.classList.add('trace')
      }
      const clear = () => {
        svg.classList.remove('tracing')
        svg.querySelectorAll('.trace').forEach((n) => n.classList.remove('trace'))
      }
      btn.onmouseenter = btn.onfocus = trace
      btn.onmouseleave = btn.onblur = clear
      btn.onclick = () => select(id, true, true)
    }
    if (done)
      get('#useTech').onclick = () => {
        if (map && (t.branch < 4 || t.branch >= 6)) return map.apply(t.id)
        if (!map && t.branch >= 4 && t.branch < 6) return applyTechnology(t.id)
        dismiss()
        applyTechnology(t.id)
      }
    else {
      get('#unlock').onclick = () => void post('unlock', { id: chosen, revision: p!.revision })
      get('#pinTech').onclick = () => void post('pin', { id: p!.pin === chosen ? null : chosen })
    }
    if (map?.firstResearch) {
      const actions = get('.actions')
      const btn = document.createElement('button')
      const first = chosen === 'r1'
      btn.textContent = !first
        ? 'Вернуться к «Кругу I»'
        : done
          ? 'В конструктор →'
          : 'Исследовать · ' + researchPrice(t)
      if (first && !done) btn.id = 'unlock'
      btn.onclick = async () => {
        if (!first) return select('r1', true)
        if (busy) return
        busy = btn.disabled = true
        try {
          await map.firstResearch!()
          dismiss()
        } catch (e) {
          status.textContent = String(e)
        } finally {
          busy = btn.disabled = false
          balance()
        }
      }
      actions.replaceChildren(btn)
    }
    const versions = panel.querySelector<HTMLSelectElement>('#trialVersion')
    if (versions) {
      p.versions.forEach((v, i) => {
        if (i) versions.add(new Option('v' + i + ' · ' + v, String(i)))
      })
      versions.value = old && Number(old) < p.versions.length ? old : String(p.versions.length - 1)
      const trial = get<HTMLButtonElement>('#trial')
      const score = () => {
        const proof = p!.proofs.find((r) => r.version === Number(versions.value) && r.scenario === 1)
        // Keep colony-wide credit visible when the selected version did not earn it.
        for (const id of t.trials) {
          const badge = panel.querySelector<HTMLElement>('[data-goal="' + id + '"] b')
          if (badge) badge.textContent = proof?.passed.includes(id) ? 'v' + proof.version : badge.dataset.first!
        }
        const report = get('#score')
        trial.disabled = busy || !!proof
        if (!proof) {
          trial.innerHTML = cosIcon('play', 12) + ' Проверить сеть'
          report.textContent = 'Для каждой плотности по 3 карты × 60 с. Веса сети не меняются.'
          return
        }
        trial.textContent = 'Проверено'
        const count = t.trials.filter((id) => proof.passed.includes(id)).length
        const details = document.createElement('details')
        const heading = document.createElement('summary')
        heading.textContent = `Отчёт v${proof.version} · пройдено ${count} из ${t.trials.length}`
        details.append(heading, proof.summary)
        report.replaceChildren(details)
      }
      versions.onchange = score
      score()
      trial.onclick = async () => {
        if (busy) return
        trial.disabled = versions.disabled = true
        trial.textContent = 'Проверяем…'
        await post('trial', { version: Number(versions.value) })
        if (trial.isConnected) {
          versions.disabled = false
          score()
        }
      }
    }
    balance()
    graph()
    if (!results.hidden) showResults()
  }
  function balance() {
    if (!p || !panel.querySelector('#unlock')) return
    const t = byId.get(chosen)!
    const stock = researchBalance(t, p)
    get('#costLabel span').textContent =
      'На базе ' + Math.floor(stock).toLocaleString('ru-RU') + ' / ' + researchPrice(t)
    get('#costLabel b').textContent =
      stock >= t.cost ? 'Хватает' : 'Нужно ещё ' + researchPrice(t, Math.ceil(t.cost - stock))
    get('#costLabel').classList.toggle('funded', stock >= t.cost)
    panel.querySelector('progress')!.value = stock
    get<HTMLButtonElement>('#unlock').disabled = busy || state(t) !== 'can'
  }
  function draw(profile: Profile) {
    if (!profile.tech) throw Error('Для дерева нужен обновлённый сервер колонии')
    const next = visibleResearch(profile.migoDiscovered)
    const changed = catalog !== next
    const opened =
      !!p &&
      ((!!key && changed) ||
        (!hasPilot() && profile.tech.includes('operator')) ||
        (!learnt() && profile.tech.includes('learning')))
    p = profile
    if (changed) {
      catalog = next
      if (profile.migoDiscovered === true) {
        get('#toArmor').before(mentor)
        get('.legend').append(sporeLabel)
      } else {
        mentor.remove()
        sporeLabel.remove()
        if (!visible(chosen)) chosen = 'r1'
        trail.length = 0
        resetSearch()
        results.replaceChildren()
      }
    }
    if (opened) {
      fit()
      svg.classList.remove('unfold')
      svg.classList.add('unfold')
      setTimeout(() => svg.classList.remove('unfold'), 900)
    }
    if (!key) {
      fit()
      key =
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') +
        'tech-v3:' +
        ((profile as any).uid ?? profile.owner) +
        ':' +
        profile.name
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (saved && visible(saved.chosen) && (saved.section !== 'toMentor' || visible('diagnose'))) {
        ;({ x, y, zoom, chosen, section = 'fitTech' } = saved)
        if (section === 'fitTech' && zoom === 1) fit()
      } else chosen = profile.pin && visible(profile.pin) ? profile.pin : 'r1'
    }
    {
      const target = sessionStorage.getItem(
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') + 'focusTech',
      )
      sessionStorage.removeItem(
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') + 'focusTech',
      )
      if (target && visible(target) && location.hash === '#research') {
        last = ''
        trail.length = 0
        chosen = target
        focusOn(byId.get(target)!)
      }
    }
    if (!map && window.colonyLimits?.ids.join() !== p.tech.join()) sync()
    const sig = [
      p.revision,
      p.versions.length,
      ...catalog.map((t) => state(t) + Number(funded(t))),
    ].join('/')
    if (sig !== last) {
      last = sig
      render()
    } else balance()
  }
  async function refresh() {
    if (busy || !panel.open) return
    try {
      const res = await fetch('/api/me')
      if (!res.ok) throw Error('Проверь подключение')
      const next = await res.json()
      if (!busy && (!p || next.revision >= p.revision)) draw(next)
    } catch (e) {
      status.textContent = String(e)
    }
  }
  async function post(api: string, body: object) {
    if (busy) return
    busy = true
    balance()
    status.textContent = api === 'trial' ? 'Испытание на сервере…' : 'Сохранение…'
    try {
      const res = await fetch('/api/' + api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw Error(data.error)
      status.textContent =
        api === 'trial'
          ? 'Результат сохранён'
          : api === 'unlock'
            ? 'Исследование завершено'
            : 'Цель обновлена'
      busy = false
      map?.updated(data)
      draw(data)
    } catch (e) {
      status.textContent = String(e)
    } finally {
      busy = false
      balance()
      void refresh()
    }
  }
  search.oninput = showResults
  get('#readyOnly').onclick = () => {
    filter = !filter
    get('#readyOnly').setAttribute('aria-pressed', String(filter))
    showResults()
    graph()
  }
  function magnify(k: number, dx = 0, dy = 0) {
    const old = zoom
    zoom = Math.min(6, Math.max(0.7, zoom * k))
    x += (dx / scale) * (1 - old / zoom)
    y += (dy / scale) * (1 - old / zoom)
    scale *= zoom / old
    moveCamera()
  }
  get('#fitTech').onclick = () => {
    fit()
    filter = false
    get('#readyOnly').setAttribute('aria-pressed', 'false')
    search.value = ''
    results.hidden = true
    graph()
  }
  get('#toCore').onclick = () => {
    if (byId.get(chosen)!.branch >= 5) select('r1')
    resetSearch()
    section = 'toCore'
    frame(0, 54, 1580, 1360)
    graph()
  }
  get('#centerTech').onclick = () => {
    if (section === 'fitTech' || section === 'toCore') get('#' + section).click()
    else {
      focusOn(
        byId.get(
          section === 'toArmor'
            ? 'armor'
            : section === 'toPilot'
              ? 'operator'
              : section === 'toMentor'
                ? 'diagnose'
                : 'learning',
        )!,
      )
      graph()
    }
  }
  get('#toArmor').onclick = () => select('armor', true)
  mentor.onclick = () => select('diagnose', true)
  get('#toLearning').onclick = () => select('learning', true)
  get('#toPilot').onclick = () => select('operator', true)
  get('#plusTech').onclick = () => magnify(1.3)
  get('#minusTech').onclick = () => magnify(0.77)
  svg.onwheel = (e) => {
    e.preventDefault()
    const r = svg.getBoundingClientRect()
    magnify(
      Math.exp(-e.deltaY * 0.0015),
      e.clientX - r.left - r.width / 2,
      e.clientY - r.top - r.height / 2,
    )
  }
  let drag = false,
    moved = false,
    origin = [0, 0]
  svg.onpointerdown = (e) => {
    tip.hidden = true
    drag = true
    moved = false
    origin = [e.clientX, e.clientY]
  }
  svg.onpointermove = (e) => {
    if (!drag) return
    if (Math.hypot(e.clientX - origin[0], e.clientY - origin[1]) > 3) {
      moved = true
      svg.setPointerCapture(e.pointerId)
    }
    if (moved) {
      x -= e.movementX / scale
      y -= e.movementY / scale
      moveCamera()
    }
  }
  window.addEventListener('pointerup', () => (drag = false))
  svg.onpointercancel = () => (drag = false)
  new ResizeObserver(scheduleCamera).observe(svg)
  const tip = document.createElement('div')
  tip.className = 'nodeTip'
  tip.hidden = true
  tip.setAttribute('role', 'tooltip')
  tip.id = 'researchTip'
  tip.innerHTML = `
    <div class="tipHead">
      <div class="tipIcon" aria-hidden="true"></div>
      <div class="tipTier cos-label"></div>
      <div class="tipStatus"></div>
      <div class="tipTitle"></div>
    </div>
    <div class="tipInfo"></div>
    <div class="tipNeeds">
      <div class="cos-label">Сначала изучи</div>
      <div class="tipNodes"></div>
    </div>
    <div class="tipTrial">${cosIcon('flag', 15)}<span></span></div>
    <div class="tipCost">
      <span class="tipPrice"><span aria-hidden="true"></span><span></span></span>
      <span class="tipBalance"></span>
    </div>`
  panel.append(tip)
  function showTip(g: SVGGElement) {
    if (drag) return
    const t = byId.get(g.dataset.tech!)!
    const { st, label, tier, needs, trial, price, deficit } = tipDetails(t)
    tip.style.setProperty('--tone', hues[t.branch])
    tip.dataset.status = st
    tip.dataset.currency = t.currency ?? 'material'
    get('.tipIcon').innerHTML = techIcon(t, 22)
    get('.tipTitle').textContent = t.name
    get('.tipTier').textContent = tier
    get('.tipStatus').innerHTML =
      st === 'done' || st === 'can'
        ? cosIcon('check', 14)
        : '<svg class="cos-icon" aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="7" width="10" height="8" rx="2"/><path d="M5 7V5a3 3 0 0 1 6 0v2M8 10v2"/></svg>'
    get('.tipStatus').append(label)
    get('.tipInfo').textContent = info(t)
    get('.tipNeeds').hidden = !needs.length
    get('.tipNodes').replaceChildren(
      ...needs.map((n) => {
        const item = document.createElement('span')
        item.style.setProperty('--branch', hues[n.branch])
        item.innerHTML = techIcon(n, 15)
        item.append(n.name)
        return item
      }),
    )
    get('.tipTrial').hidden = !trial
    get('.tipTrial span').textContent = trial
    get('.tipCost').hidden = !price
    get('.tipPrice span:first-child').textContent = t.currency === 'spores' ? '✺' : '◆'
    get('.tipPrice span:last-child').textContent = price
    get('.tipBalance').textContent = deficit ? 'Нужно ещё ' + deficit.toLocaleString('ru-RU') : 'Хватает'
    get('.tipBalance').classList.toggle('buyNow', !deficit)
    tip.hidden = false
    const bounds = panel.getBoundingClientRect()
    const field = get('#fieldTech').getBoundingClientRect()
    const node = g.querySelector('circle')!.getBoundingClientRect()
    const w = tip.offsetWidth,
      h = tip.offsetHeight
    const above = node.top - h - 12,
      below = node.bottom + 36,
      right = node.right + 12,
      left = node.left - w - 12
    const center = node.left + (node.width - w) / 2
    let tx = Math.max(field.left + 8, Math.min(center, field.right - w - 8))
    let ty = node.top + (node.height - h) / 2
    // Keep the node visible. On small screens the card can extend over the details pane.
    if (above >= field.top + 8) ty = above
    else if (below + h <= field.bottom - 8) ty = below
    else if (right + w <= field.right - 8) tx = right
    else if (left >= field.left + 8) tx = left
    else if (below + h <= bounds.bottom - 8) ty = below
    else if (right + w <= bounds.right - 8) tx = right
    else ty = node.top - bounds.top > bounds.bottom - node.bottom ? above : below
    tip.style.left = Math.max(8, Math.min(tx - bounds.left, bounds.width - w - 8)) + 'px'
    tip.style.top = Math.max(8, Math.min(ty - bounds.top, bounds.height - h - 8)) + 'px'
  }
  svg.onpointerover = (e) => {
    if (e.pointerType === 'touch') return
    const g = (e.target as Element).closest<SVGGElement>('[data-tech]')
    if (g && !g.contains(e.relatedTarget as Node | null)) showTip(g)
  }
  svg.onpointerout = (e) => {
    const g = (e.target as Element).closest('[data-tech]')
    if (!g?.contains(e.relatedTarget as Node | null)) tip.hidden = true
  }
  svg.addEventListener('focusin', (e) => {
    const g = (e.target as Element).closest<SVGGElement>('[data-tech]')
    if (g?.matches(':focus-visible')) showTip(g)
  })
  svg.addEventListener('focusout', () => (tip.hidden = true))
  let fromMap = location.hash === '#research' && history.state?.fromLab === undefined
  function transition(change: () => void) {
    if (
      !document.startViewTransition ||
      document.getElementById('emBoot') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      change()
      return
    }
    document.startViewTransition(change)
  }
  function leave() {
    if (fromMap && !map) document.getElementById('openMap')!.click()
    else transition(dismiss)
  }
  get('#leaveTech').onclick = leave
  const targets = () =>
    Array.from(document.body.children).filter(
      (n): n is HTMLElement => n instanceof HTMLElement && n !== panel && n.id !== 'colonyBar',
    )
  function display() {
    if (panel.open) return
    active('openTech')
    targets().forEach((n) => (n.inert = true))
    panel.show()
    if (matchMedia('(pointer:coarse)').matches) get('#leaveTech').focus({ preventScroll: true })
    if (map) draw(map.current())
    else if (p) draw(p)
    void refresh()
    timer = window.setInterval(refresh, 2000)
  }
  function dismiss() {
    fromMap = false
    if (!panel.open) return
    tip.hidden = true
    panel.close()
    targets().forEach((n) => (n.inert = false))
    clearInterval(timer)
    active(map ? 'openMap' : 'openLab')
    if (location.hash === '#research')
      history.replaceState(
        null,
        '',
        location.pathname + location.search + (history.state?.fromLab ?? ''),
      )
  }
  window.addEventListener('science-tech', (event) => {
    const id = (event as CustomEvent<string>).detail
    if (!visibleResearch(map?.current().migoDiscovered ?? p?.migoDiscovered).some((t) => t.id === id)) return
    if (location.hash !== '#research') history.pushState({ fromLab: location.hash }, '', '#research')
    display()
    if (p) select(id, true)
  })
  launch.onclick = () => {
    if (location.hash !== '#research') history.pushState({ fromLab: location.hash }, '', '#research')
    if (!panel.open) transition(display)
  }
  if (map) {
    const home = document.getElementById('openMap')!
    const original = home.onclick
    home.onclick = (e) => {
      if (panel.open) transition(dismiss)
      else original?.call(home, e)
    }
  } else
    document.getElementById('openLab')!.onclick = () => {
      if (panel.open) transition(dismiss)
      else window.studio.open('catalog')
    }
  window.addEventListener(
    'keydown',
    (e) => {
      if (panel.open) {
        e.stopImmediatePropagation()
        if (e.key === 'Escape') leave()
      }
    },
    true,
  )
  window.addEventListener(
    'popstate',
    (e) => {
      if (location.hash === '#research' && !map?.firstResearch) {
        display()
        e.stopImmediatePropagation()
      } else if (panel.open) {
        dismiss()
        e.stopImmediatePropagation()
      }
    },
    true,
  )
  if (location.hash === '#research' && !map?.firstResearch) launch.click()
  return (profile: Profile) => {
    if (!busy && (!p || profile.revision >= p.revision)) {
      if (panel.open) draw(profile)
      else p = profile
    }
  }
}
