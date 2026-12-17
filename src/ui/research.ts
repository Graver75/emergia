import './research.css'
import { limits, starter } from '../beta/policy'
import { research, branches, hues, ancestors, byId, tests, ready, type Tech } from '../beta/tree'
import { stats } from '../engine/design'
import type { account } from '../beta/arena'
declare global {
  interface Window {
    colonyLimits?: ReturnType<typeof limits>
  }
}
type Profile = ReturnType<typeof account>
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
]
function point(t: Tech) {
  return [(t.tier - 2) * 238, t.slot * (t.tier === 1 || t.branch >= 4 ? 155 : 105) - 12]
}
function impact(t: Tech) {
  const patch: Record<string, number[]> = {
    turn: [],
    mass1: [8],
    mass2: [6],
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
  if (t.id === 'mass2') spec.kit!.hull = 8
  if (t.id === 'size2') spec.kit!.radius = 14
  if (t.id === 'thrust2') spec.kit!.thrust = 375
  const a = stats(structuredClone(spec))
  if (t.id === 'turn') spec.outputs.push('turn')
  else spec.kit![key] = patch[t.id][0]
  const b = stats(spec)
  return (
    '<p>Пример на схеме Курьера · до и после</p>' +
    (['speed', 'acceleration', 'energy', 'mass', 'load'] as const)
      .map(
        (k, i) =>
          '<div class="stat">' +
          ['Скорость', 'Ускорение', 'Энергия', 'Масса', 'Вычисления'][i] +
          '<b>' +
          a[k].toFixed(1) +
          ' → ' +
          b[k].toFixed(1) +
          '</b></div>',
      )
      .join('')
  )
}
export function applyTechnology(id: string) {
  const t = byId.get(id)
  if (!t) return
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
  map?: { current: () => Profile; apply: (id: string) => void; updated: (p: Profile) => void },
) {
  const launch = document.getElementById('openTech')!
  const panel = document.createElement('dialog')
  panel.id = 'labTech'
  panel.innerHTML = `<section class="atlas"><header><b>Исследования</b><span id="treeCount"></span><input id="techSearch" type="search" placeholder="Поиск технологии" aria-label="Поиск технологии"><button id="readyOnly" aria-pressed="false">Доступные</button></header><div id="techTrees" role="group" aria-label="Деревья исследований"></div>
 <div id="fieldTech"><svg id="netTech" aria-label="Технологии колонии"></svg><div id="treeResults" hidden></div><div class="treeControls"><button id="minusTech">−</button><button id="fitTech">В центр</button><button id="plusTech">+</button></div><div class="legend"><span class="buyNow">● Можно изучить</span>　<span class="funded">◆ Хватает, есть условия</span>　✓ Изучено　◇ Испытание</div></div></section>
 <aside><div class="stat"><strong id="sector"></strong><button id="leaveTech" aria-label="Закрыть исследования">Закрыть ×</button></div><button id="techBack" hidden></button><article></article><p role="status"></p></aside>`
  document.body.append(panel)
  const get = <T extends HTMLElement = HTMLElement>(s: string) => panel.querySelector<T>(s)!
  const svg = panel.querySelector('svg')!
  const search = get<HTMLInputElement>('#techSearch'),
    results = get('#treeResults'),
    status = get('[role=status]')
  let timer = 0,
    busy = false,
    p: Profile | undefined,
    chosen = 'r1',
    zoom = 1,
    x = 0,
    y = 0,
    filter = false,
    key = '',
    last = '',
    scale = 1
  const remember = () => {
    if (key) sessionStorage.setItem(key, JSON.stringify({ chosen, zoom, x, y }))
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
    return p.bank >= t.cost ? 'can' : 'save'
  }
  function funded(t: Tech) {
    return !!p && p.bank >= t.cost && !p.tech.includes(t.id)
  }
  function hint(t: Tech) {
    const st = state(t)
    if (st === 'done') return 'Изучено'
    if (st === 'can') return 'Можно изучить'
    const missing = t.needs.filter((id) => !p?.tech.includes(id)).map((id) => byId.get(id)!.name)
    const condition = missing.length
      ? 'Сначала ' + missing.join(', ')
      : st === 'exam'
        ? 'Нужно испытание'
        : ''
    return [
      funded(t) ? 'Материала хватает' : 'Не хватает ' + Math.ceil(t.cost - (p?.bank ?? 0)) + ' ◆',
      condition,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  function camera() {
    tip.hidden = true
    const w = svg.clientWidth,
      h = svg.clientHeight
    if (!w || !h) return
    scale = Math.min(w / 754, h / 630) * zoom
    const a = w / scale,
      b = h / scale
    svg.setAttribute('viewBox', [x - a / 2, y - b / 2, a, b].join(' '))
    svg.classList.toggle('close', zoom >= 1.55)
    svg.classList.toggle('far', zoom < 0.88)
    remember()
  }
  type View = { chosen: string; x: number; y: number; zoom: number }
  const views = new Map<number, View>()
  const trail: View[] = []
  const view = () => ({ chosen, x, y, zoom })
  const branch = () => byId.get(chosen)!.branch
  const local = (t: Tech) => t.branch === branch()
  function resetSearch() {
    filter = false
    get('#readyOnly').setAttribute('aria-pressed', 'false')
    search.value = ''
    results.hidden = true
  }
  function select(id: string, focus = false, link = false) {
    const target = byId.get(id)!
    const switching = !local(target)
    if (link) {
      if (trail.at(-1)?.chosen === id) {
        goBack()
        return
      }
      trail.push(view())
    } else if (switching || focus) trail.length = 0
    if (switching) {
      views.set(branch(), view())
      const saved = views.get(target.branch)
      x = saved?.x ?? 0
      y = saved?.y ?? 0
      zoom = saved?.zoom ?? 1
    }
    chosen = id
    status.textContent = ''
    resetSearch()
    if (focus && (zoom !== 1 || x || y || innerWidth <= 800)) {
      ;[x, y] = point(target)
      zoom = innerWidth <= 800 ? 1.7 : Math.max(1, zoom)
    }
    get('aside').scrollTop = 0
    render()
  }
  function goBack() {
    const prev = trail.pop()
    if (!prev) return
    views.set(branch(), view())
    ;({ chosen, x, y, zoom } = prev)
    resetSearch()
    status.textContent = ''
    get('aside').scrollTop = 0
    render()
  }
  const tabs = branches.map((label, i) => {
    const button = document.createElement('button')
    button.dataset.tree = String(i)
    button.style.setProperty('--branch', hues[i])
    button.onclick = () => {
      if (i === branch()) return
      select(views.get(i)?.chosen ?? research.find((t) => t.branch === i)!.id)
    }
    get('#techTrees').append(button)
    return button
  })
  function renderTabs() {
    tabs.forEach((button, i) => {
      const items = research.filter((t) => t.branch === i)
      const done = items.filter((t) => state(t) === 'done').length
      const available = items.filter((t) => state(t) === 'can').length
      button.setAttribute('aria-pressed', String(i === branch()))
      button.title =
        branches[i] + ' · изучено ' + done + ' из ' + items.length + ' · доступно ' + available
      button.innerHTML =
        branches[i] +
        ' <span>' +
        done +
        '/' +
        items.length +
        '</span>' +
        (available ? '<i aria-label="Есть доступные исследования"></i>' : '')
    })
    const back = get('#techBack')
    back.hidden = !trail.length
    if (trail.length) back.textContent = '← ' + byId.get(trail.at(-1)!.chosen)!.name
    back.onclick = goBack
  }
  function linkButton(node: Tech, requires: boolean) {
    const done = state(node) === 'done'
    return (
      '<button class="techLink" data-need="' +
      node.id +
      '" style="--branch:' +
      hues[node.branch] +
      '"><span>' +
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
  function graph() {
    const path = ancestors(chosen)
    const nodes = research.filter(local)
    const lines = nodes
      .map((t) =>
        t.needs
          .map((k) => byId.get(k)!)
          .filter(local)
          .map((parent) => {
            const [a, b] = point(parent),
              [c, d] = point(t)
            const curve =
              c - a > 300
                ? 'C ' + (a + 110) + ' ' + (b - 100) + ' ' + (c - 110) + ' ' + (d - 100)
                : 'C ' + (a + 110) + ' ' + b + ' ' + (c - 110) + ' ' + d
            return (
              '<path class="axon ' +
              (path.has(t.id) ? 'active' : '') +
              '" stroke="' +
              hues[t.branch] +
              '" d="M ' +
              a +
              ' ' +
              b +
              ' ' +
              curve +
              ' ' +
              c +
              ' ' +
              d +
              '"/>'
            )
          })
          .join(''),
      )
      .join('')
    const guides = ['I', 'II', 'III']
      .map((level, i) => {
        const x = (i - 1) * 238
        return (
          '<g transform="translate(' +
          x +
          ' 0)"><path d="M0 -250 V242" stroke="' +
          hues[branch()] +
          '" opacity=".14" stroke-dasharray="2 7"/><text class="sector" y="-265" fill="' +
          hues[branch()] +
          '">' +
          level +
          '</text></g>'
        )
      })
      .join('')
    svg.setAttribute('aria-label', 'Древо · ' + branches[branch()])
    svg.innerHTML =
      guides +
      lines +
      nodes
        .map((t) => {
          const i = research.indexOf(t)
          const external = t.needs.map((k) => byId.get(k)!).filter((n) => !local(n))
          const bridges = external
            .map(
              (n, j) =>
                '<text class="bridge" x="' +
                (-33 - j * 24) +
                '" y="-14" fill="' +
                hues[n.branch] +
                '">' +
                (state(n) === 'done' ? '✓' : '↗') +
                '</text>',
            )
            .join('')
          const [a, b] = point(t),
            st = state(t),
            on = chosen === t.id
          const dim = filter && st !== 'can'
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
            (on ? ' selected' : '') +
            (dim ? ' dim' : '') +
            '" style="--t:' +
            hues[t.branch] +
            '">' +
            bridges +
            '<circle class="halo" r="28"/><circle r="22"/><text class="icon" y="7">' +
            icons[i] +
            '</text><text class="badge" x="19" y="-13">' +
            (st === 'locked' && funded(t)
              ? '◆'
              : { done: '✓', can: '●', locked: '○', exam: '◇', save: '◐' }[st]) +
            '</text><text class="caption" y="53" textLength="' +
            Math.min(190, t.name.length * (innerWidth <= 900 ? 14 : 10)) +
            '" lengthAdjust="spacingAndGlyphs">' +
            t.name +
            '</text><text class="detail" y="70">' +
            t.cost +
            ' ◆</text></g>'
          )
        })
        .join('')
    for (const g of svg.querySelectorAll<SVGGElement>('[data-tech]')) {
      const t = byId.get(g.dataset.tech!)!
      g.setAttribute('aria-description', t.info + ' · ' + t.cost + ' ◆ · ' + hint(t))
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
    camera()
  }
  function showResults() {
    const q = search.value.toLowerCase().trim()
    results.hidden = !q && !filter
    results.replaceChildren()
    for (const t of research.filter(
      (t) => (!filter || state(t) === 'can') && (t.name + ' ' + t.info).toLowerCase().includes(q),
    )) {
      const btn = document.createElement('button')
      btn.textContent =
        branches[t.branch] +
        ' · ' +
        t.name +
        ' · ' +
        t.cost +
        (state(t) === 'can' ? ' ●' : funded(t) ? ' ◆' : '')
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
    get('#readyOnly').textContent = 'Доступные · ' + research.filter((t) => state(t) === 'can').length
    get('#treeCount').textContent = p.tech.length + ' / ' + research.length
    get('#sector').textContent =
      branches[t.branch] + '　/　' + (t.tier === 3 ? 'III' : t.tier === 2 ? 'II' : 'I')
    panel.style.setProperty('--tone', hues[t.branch])
    renderTabs()
    const old = panel.querySelector<HTMLSelectElement>('#trialVersion')?.value
    const passed = p.proofs.filter((r) => r.scenario === 1).flatMap((r) => r.passed)
    get('article').innerHTML =
      '<h2>' +
      t.name +
      '</h2><p class="effect">' +
      t.info +
      '</p><strong>' +
      {
        done: 'Изучено',
        can: 'Можно исследовать',
        locked: 'Нужны открытия',
        save: 'Копим материал',
        exam: 'Нужно испытание',
      }[st] +
      '</strong>' +
      (done ? '' : '<p id="costLabel"></p><progress max="' + t.cost + '"></progress>') +
      (t.needs.length
        ? '<h4>Требуется · ' +
          t.needs.filter((k) => p!.tech.includes(k)).length +
          ' / ' +
          t.needs.length +
          '</h4>' +
          t.needs.map((k) => linkButton(byId.get(k)!, true)).join('')
        : '') +
      impact(t) +
      (research.some((n) => n.needs.includes(t.id))
        ? '<h4>Откроет путь</h4>' +
          research
            .filter((n) => n.needs.includes(t.id))
            .map((n) => linkButton(n, false))
            .join(' ')
        : '') +
      (!done && t.trials.length
        ? '<h4>Пройти любое испытание</h4>' +
          t.trials.map((k) => '<p>' + (passed.includes(k) ? '✓ ' : '◇ ') + tests[k] + '</p>').join('') +
          (p.versions.length > 1
            ? '<select aria-label="Версия для испытания" id="trialVersion"></select><button id="trial">Проверить сеть</button><small id="score"></small>'
            : '<p>Покажи навык в лаборатории и опубликуй свою версию.</p>')
        : '') +
      '<div class="actions">' +
      (done
        ? '<button id="useTech">Перейти к применению →</button>'
        : '<button id="unlock">Исследовать · ' +
          t.cost +
          ' ◆</button><button id="pinTech">' +
          (p.pin === chosen ? 'Снять цель' : 'Закрепить на карте') +
          '</button>') +
      '</div>'
    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-need]'))
      btn.onclick = () => select(btn.dataset.need!, true, true)
    if (done)
      get('#useTech').onclick = () => {
        if (map && t.branch < 4) return map.apply(t.id)
        if (!map && t.branch >= 4) return applyTechnology(t.id)
        dismiss()
        applyTechnology(t.id)
      }
    else {
      get('#unlock').onclick = () => void post('unlock', { id: chosen, revision: p!.revision })
      get('#pinTech').onclick = () => void post('pin', { id: p!.pin === chosen ? null : chosen })
    }
    const versions = panel.querySelector<HTMLSelectElement>('#trialVersion')
    if (versions) {
      p.versions.forEach((v, i) => {
        if (i) versions.add(new Option('v' + i + ' · ' + v, String(i)))
      })
      versions.value = old || String(p.versions.length - 1)
      const score = () => {
        const proof = p!.proofs.find((r) => r.version === Number(versions.value) && r.scenario === 1)
        get('#score').textContent =
          proof?.summary ?? 'Три карты по 60 секунд на каждую плотность. Замороженная сеть.'
        get<HTMLButtonElement>('#trial').disabled = busy || !!proof
      }
      versions.onchange = score
      score()
      get('#trial').onclick = () => void post('trial', { version: Number(versions.value) })
    }
    balance()
    graph()
    if (!results.hidden) showResults()
  }
  function balance() {
    if (!p || !panel.querySelector('#unlock')) return
    const t = byId.get(chosen)!
    get('#costLabel').textContent =
      (funded(t) ? 'Материала хватает · ' : 'На базе ') + Math.floor(p.bank) + ' / ' + t.cost
    panel.querySelector('progress')!.value = p.bank
    get<HTMLButtonElement>('#unlock').disabled = busy || state(t) !== 'can'
  }
  function draw(profile: Profile) {
    if (!profile.tech) throw Error('Для дерева нужен обновлённый сервер колонии')
    if (!key) {
      key =
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') +
        'tech-v2:' +
        ((profile as any).uid ?? profile.owner) +
        ':' +
        profile.name
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (saved && byId.has(saved.chosen)) ({ x, y, zoom, chosen } = saved)
      else chosen = profile.pin ?? 'r1'
    }
    {
      const target = sessionStorage.getItem(
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') + 'focusTech',
      )
      sessionStorage.removeItem(
        (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') + 'focusTech',
      )
      if (target && byId.has(target) && location.hash === '#research') {
        last = ''
        trail.length = 0
        chosen = target
        if (zoom !== 1 || x || y) [x, y] = point(byId.get(target)!)
      }
    }
    p = profile
    if (!map && window.colonyLimits?.ids.join() !== p.tech.join()) sync()
    const sig = [
      p.revision,
      p.versions.length,
      ...research.map((t) => state(t) + Number(funded(t))),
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
    zoom = Math.min(3.5, Math.max(0.7, zoom * k))
    x += (dx / scale) * (1 - old / zoom)
    y += (dy / scale) * (1 - old / zoom)
    camera()
  }
  get('#fitTech').onclick = () => {
    x = y = 0
    zoom = 1
    filter = false
    get('#readyOnly').setAttribute('aria-pressed', 'false')
    search.value = ''
    results.hidden = true
    graph()
  }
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
      camera()
    }
  }
  window.addEventListener('pointerup', () => (drag = false))
  svg.onpointercancel = () => (drag = false)
  new ResizeObserver(camera).observe(svg)
  const tip = document.createElement('div')
  tip.className = 'nodeTip'
  tip.hidden = true
  tip.setAttribute('role', 'tooltip')
  tip.id = 'researchTip'
  tip.innerHTML =
    '<div><b></b><span></span></div><div class="tipInfo"></div><div class="tipStatus"></div>'
  get('#fieldTech').append(tip)
  function showTip(g: SVGGElement) {
    if (drag) return
    const t = byId.get(g.dataset.tech!)!
    tip.style.setProperty('--tone', hues[t.branch])
    tip.querySelector('b')!.textContent = t.name
    tip.querySelector('span')!.textContent =
      state(t) === 'done' ? '✓ Изучено' : t.cost.toLocaleString('ru-RU') + ' ◆'
    const other = t.needs.map((k) => byId.get(k)!).filter((n) => !local(n))
    tip.querySelector('.tipInfo')!.textContent = [
      t.info,
      ...other.map((n) => (state(n) === 'done' ? '✓ ' : '↗ ') + branches[n.branch] + ' · ' + n.name),
    ].join('\n')
    tip.querySelector('.tipStatus')!.textContent = state(t) === 'done' ? '' : hint(t)
    tip.dataset.status = state(t) === 'can' ? 'ready' : funded(t) ? 'funded' : ''
    tip.hidden = false
    const field = svg.getBoundingClientRect()
    const node = g.querySelector('circle')!.getBoundingClientRect()
    const w = tip.offsetWidth,
      h = tip.offsetHeight
    const cx = node.left + node.width / 2 - field.left,
      cy = node.top + node.height / 2 - field.top
    const gap = node.height / 2 + 12
    const left = Math.max(8, Math.min(cx - w / 2, field.width - w - 8))
    const above = cy - gap - h
    const top = above >= 8 ? above : cy + gap + 24
    tip.style.left = left + 'px'
    tip.style.top = Math.min(top, field.height - h - 8) + 'px'
  }
  svg.onpointerover = (e) => {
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
      if (location.hash === '#research') {
        display()
        e.stopImmediatePropagation()
      } else if (panel.open) {
        dismiss()
        e.stopImmediatePropagation()
      }
    },
    true,
  )
  if (location.hash === '#research') launch.click()
  return (profile: Profile) => {
    if (!busy && (!p || profile.revision >= p.revision)) {
      if (panel.open) draw(profile)
      else p = profile
    }
  }
}
