import { auditCards, runAudit } from './learning'
import { repairQuote } from '../beta/economy'
import { storage, normalized, type Catalog, type Node as Version, type Model } from './speciesStore'
import { stats } from '../engine/design'
import { catalogBase, outputs } from '../brain/net'
import type { Snapshot } from '../protocol/snapshot'
import { bindMonitor, inspectNetwork, showFunctions } from '../analysis/monitor'
import { migoDiscovered } from './discovery'
import defaults from '../protocol/defaults.json'
import { cosIcon } from './cosmos'
import './speciesTree.css'

const uuid = () => crypto.randomUUID()
const el = (tag: string, text = '', cls = '') => {
  const e = document.createElement(tag)
  e.className = cls
  e.textContent = text
  return e
}
function safe(fn: () => any) {
  return () =>
    Promise.resolve()
      .then(fn)
      .catch((e) => alert(String(e)))
}
function btn(text: string, fn: () => any, cls = '') {
  const b = document.createElement('button')
  b.type = 'button'
  b.textContent = text
  b.className = cls
  b.onclick = safe(fn)
  return b
}
function withIcon<T extends HTMLElement>(item: T, icon: string, label?: string) {
  item.insertAdjacentHTML('afterbegin', cosIcon(icon, 17))
  if (label) {
    item.title = label
    item.setAttribute('aria-label', label)
  }
  return item
}
const quantity = new Intl.PluralRules('ru')
const versionCount = (n: number) => {
  const form = quantity.select(n)
  return n + (form === 'one' ? ' версия' : form === 'few' ? ' версии' : ' версий')
}
export function portrait(s: any, size = 48) {
  const c = document.createElement('canvas')
  c.width = c.height = size * 2
  c.style.width = c.style.height = size + 'px'
  const ctx = c.getContext('2d')!
  ctx.translate(size, size)
  const scale = size / ((s.kit?.radius || 16) * 2)
  ctx.scale(scale, scale)
  const color = '#' + s.color.map((v: number) => v.toString(16).padStart(2, '0')).join('')
  ;(window as any).tankArt.paint(ctx, { x: 0, y: 0, angle: -0.55 }, s, color, true, defaults.snapshot)
  return c
}
function metrics(spec: any) {
  const v = stats(spec),
    repair = repairQuote(v)
  const dims = [spec.wires.length, ...spec.hidden, spec.outputs.length]
  let params = 0
  for (let i = 1; i < dims.length; i++) params += (dims[i - 1] + 1) * dims[i]
  if (spec.activations[0] === 'gru') params += (2 * (dims[0] + dims[1] + 1) + dims[1] + 1) * dims[1]
  return {
    Обзор: spec.kit?.ring ?? 0,
    Нейроны: spec.hidden.reduce((a: number, b: number) => a + b, 0),
    'Параметры политики': params,
    Масса: v.mass,
    Скорость: v.speed,
    'Энергия / с': v.energy,
    'Решения, Гц': v.hz,
    Вычисления: v.load,
    'Восстановление, ◆': repair.price,
    'Бесплатно через, с': repair.seconds,
    '↳ Корпус и модули, ◆': repair.hull,
    '↳ Питание, ◆': repair.energy,
    '↳ Вычисления, ◆': repair.compute,
  }
}
type Draft = { training?: Version['training']; id?: string; name: string; model: Model; when?: number }
export function setupLibrary(
  worker: Worker,
  snapshot: () => Snapshot | undefined,
  go: (v: number, num: number) => void,
) {
  let uid = '',
    legacy = false,
    store: ReturnType<typeof storage>,
    prefix = '',
    cat: Catalog = { families: [], nodes: [] },
    me: any = {},
    selected = '',
    compare = '',
    search = '',
    archive = false,
    favourites = false,
    sort = false
  let drafts: Draft[] = [],
    collapsed = new Set<string>(),
    lastSnap: Snapshot | undefined
  const w = window as any,
    root = el('section'),
    status = el('output'),
    side = el('aside', '', 'cos-card tree-list'),
    details = el('aside', '', 'cos-card tree-details'),
    view = el('div', '', 'tree-view'),
    plane = el('div', '', 'tree-plane'),
    list = el('div', '', 'tree-families'),
    heading = el('div', 'Древо видов', 'tree-heading'),
    count = el('span', '', 'tree-pill'),
    scale = el('span', '100%', 'tree-scale'),
    tools = el('header')
  root.id = 'tree'
  root.hidden = true
  view.append(plane)
  const field = document.createElement('input')
  field.placeholder = 'Поиск видов и версий'
  field.setAttribute('aria-label', field.placeholder)
  field.type = 'search'
  field.oninput = () => {
    search = field.value.trim().toLowerCase()
    renderList()
  }
  const close = () => {
    root.hidden = true
  }
  const title = withIcon(el('div', 'Мои виды', 'cos-title'), 'col'),
    query = withIcon(el('div', '', 'tree-search'), 'search'),
    filters = el('div', '', 'tree-filters')
  title.append(count)
  query.append(field)
  side.append(title, query, filters, list)
  view.append(tools)
  root.append(side, view, details)
  document.body.append(root)
  document.querySelector('#hud header')?.addEventListener(
    'click',
    (e) => {
      if (!root.hidden && (e.target as Element).closest('button:not([data-view=catalog], #theme)'))
        close()
    },
    true,
  )
  let editorCopy: any
  function keepEditor() {
    if (!store || legacy) return
    const draft = w.studio?.editorDraft()
    if (!draft) return
    editorCopy = { draft, lineage: lastSnap?.species[draft.editing]?.lineage }
    void store.write('editor', editorCopy).catch(() => (status.textContent = 'Не сохранено'))
  }
  for (const event of ['input', 'change', 'click'])
    document.querySelector('#editor')?.addEventListener(event, () => queueMicrotask(keepEditor))
  window.addEventListener('pagehide', keepEditor)
  const requests = new Map<string, { resolve: (v: any) => void; reject: (e: any) => void }>()
  function rpc(action: string, data: any = {}): Promise<any> {
    const key = uuid()
    return new Promise((resolve, reject) => {
      requests.set(key, { resolve, reject })
      worker.postMessage({ op: 'library', key, data: { action, ...data } })
    })
  }
  const indexById = new Map<string, Version>()
  const find = (id?: string) => (id ? indexById.get(id) : undefined)
  const checks = new Map<string, Worker>()
  worker.addEventListener('message', ({ data }) => {
    if (data?.type !== 'audit') return
    const { index, token, world, lineage, merges } = data
    const card = el('div'),
      key = world + ':' + index
    checks.get(key)?.terminate()
    auditCards.set(token, card)
    if (auditCards.size > 32) auditCards.delete(auditCards.keys().next().value!)
    const report = (r: any, apply = false) =>
      rpc('report', {
        world,
        index,
        token,
        merges,
        training: r.training,
        model: apply ? r.model : undefined,
      })
        .then(() => {
          if (apply) status.textContent = 'Выбрано ' + r.level + '% изменений'
        })
        .catch((e) => {
          if (apply) alert(e.message)
          return false
        })
    checks.set(
      key,
      runAudit(
        card,
        { ...data, family: uid ? find(lineage)?.family : null },
        (r) => report(r, true),
        (r) => report(r),
      ),
    )
  })
  const family = (n: Version) => cat.families.find((f) => f.id === n.family)!
  const placed = (n: Version) =>
    lastSnap?.species.filter((r) => !r.gone && find(r.lineage)?.id === n.id) ?? []
  const deployed = (n: Version) => n.pub != null &&
    (me.fleetVersions?.includes(n.pub) ?? me.slots?.some((s: any) => s.version === n.pub))
  const read = (id: string) => store.api({ action: 'read', id })
  // The catalogue is enough for the editor preview. Only transfer the immutable
  // parent network to the worker when creating a model or starting a lesson.
  let cachedVersion: { id: string; model: Model } | undefined
  async function versionSource(id?: string) {
    if (!id) return
    const node = find(id)
    if (!node) throw Error('Исходная версия недоступна. Выбери её заново.')
    if (cachedVersion?.id === node.id) return cachedVersion
    const source = { id: node.id, model: await read(node.id) }
    cachedVersion = source
    return source
  }
  const analysisSource = async (index: number) => {
    const d: Draft = await rpc('snapshot', { index })
    const saved = uid && d.id && normalized(d.model) === normalized(await read(d.id))
    return { uid, online: !!uid, tech: w.colonyLimits?.ids || me.tech, model: d.model, node: saved ? d.id : undefined }
  }
  bindMonitor(window, watch => analysisSource(watch.kind === 'species' ? watch.id : watch.species))
  const librarySource = async (n: Version) => ({
    uid, online: !!uid, tech: w.colonyLimits?.ids || me.tech, node:n.id, model:await read(n.id),
  })
  window.addEventListener('neuro-open', async event => {
    try {
      const current = snapshot()?.species.find(r => !r.gone)
      const mode = (event as CustomEvent).detail.mode
      if (current) await inspectNetwork(await analysisSource(current.index), { mode })
      else {
        await open()
        const version = find(selected)
        if (version) await inspectNetwork(await librarySource(version), { mode })
      }
    } catch (error) {
      status.textContent = (error as Error).message
    }
  })
  const local = async (d: Draft) => {
    drafts = [{ ...d, when: Date.now() }, ...drafts]
    await store.write('drafts', drafts)
  }
  const backup = async () => {
    if (!store || legacy) return
    for (const r of lastSnap?.species ?? [])
      if (!r.gone) await local(await rpc('snapshot', { index: r.index }))
  }
  const occupants = async () => new Set(((await rpc('occupants')) as string[]).map((id) => find(id)?.id))
  let catalogRevision = 0
  const refreshCatalog = async () => {
    const revision = ++catalogRevision
    const data = await store.api()
    if (revision !== catalogRevision) return
    cat = data
    indexById.clear()
    for (const n of cat.nodes) {
      indexById.set(n.id, n)
      if (n.pub != null) indexById.set('pub:' + n.pub, n)
    }
    w.studio?.refreshVersions()
  }
  const refresh = async () => {
    await refreshCatalog()
    if (uid) me = await fetch('/api/me').then((r) => r.json())
    if (!status.textContent) status.textContent = uid ? 'Сохранено в колонии' : 'На устройстве'
    document
      .querySelectorAll<HTMLElement>('[data-species] .lineage')
      .forEach((e) => (e.textContent = w.speciesTree.label(e.dataset.source)))
    if (!find(selected)) selected = cat.nodes.find((n) => !!n.arch === archive)?.id || ''
  }
  async function save(d: Draft, origin = 'training', newName = '') {
    if (
      d.training?.risk &&
      !confirm('Есть риск потери навыков или проверка ещё не завершена. Сохранить?')
    )
      throw Error('Сохранение отменено')
    return persistDraft(d, origin, newName)
  }
  async function persistDraft(d: Draft, origin: string, newName: string) {
    status.textContent = 'Сохраняется…'
    try {
      const result = await store.api({
        action: 'save',
        id: find(d.id)?.id,
        training: d.training,
        model: d.model,
        origin,
        newName,
      })
      await refresh()
      archive = false
      selected = result.id
      status.textContent = uid ? 'Сохранено в колонии' : 'На устройстве'
      return selected
    } catch (e) {
      status.textContent = 'Не сохранено'
      await local(d)
      throw e
    }
  }
  async function saveGroup(index: number) {
    const d = await rpc('snapshot', { index })
    const id = await save(d)
    await rpc('attach', { index, id })
    return id
  }
  async function publish(id: string) {
    const confirmRisk = !!find(id)?.training?.risk
    if (confirmRisk && !confirm('Навыки под угрозой или не проверены. Опубликовать эту версию?')) return
    const { pub } = await store.api({ action: 'publish', id, confirmRisk })
    await refresh()
    draw()
    status.textContent = 'Опубликована версия v' + find(id)!.num
    return pub
  }
  async function place(nodes: Version[]) {
    const items = await Promise.all(nodes.map(async (n) => ({ id: n.id, model: await read(n.id) })))
    await rpc('add', { items })
    close()
    w.studio.open('catalog')
  }
  const openingRoute = new URLSearchParams(location.search).has('tree') || location.hash === '#monitor'
  let routeDone: () => void
  const routeReady = new Promise<void>((resolve) => {
    routeDone = resolve
    if (!openingRoute) resolve()
  })
  async function open(id?: string, cached = false) {
    if (!store) return
    if (!cached) await refresh()
    if (uid) {
      const response = await fetch('/api/episodes').catch(() => null)
      if (response?.ok) me.episodes = await response.json()
    }
    selected = find(id)?.id || selected
    if (id) archive = !!find(id)?.arch
    root.hidden = false
    root.classList.toggle('colony', !!uid)
    root.dataset.sheet = selected ? '' : 'list'
    if (id) {
      let p = find(selected)
      while (p) {
        collapsed.delete(p.id)
        p = find(p.parents[0])
      }
    }
    draw(!!id)
  }
  const choose = (id: string, focus = false) => {
    selected = id
    root.dataset.sheet = 'details'
    draw(focus)
  }
  async function update(data: any) {
    await store.api(data)
    await refresh()
    draw()
  }
  async function remove(index: number) {
    if (lastSnap && !lastSnap.paused) worker.postMessage({ op: 'stop' })
    const d: Draft = await rpc('snapshot', { index }),
      n = find(d.id)
    const modified = !n || normalized(d.model) !== normalized(await read(n.id))
    if (modified) {
      const dialog = document.createElement('dialog')
      dialog.className = 'tree-prompt'
      dialog.append(
        el('h3', 'Снять «' + d.name + '» с учебной карты?'),
        el('p', 'Есть изменения. Выбери, где их сохранить.'),
      )
      const answer = await new Promise<string>((resolve) => {
        for (const [text, op] of [
          ['Сохранить версию и снять', 'save'],
          ['Оставить черновик на устройстве и снять', 'local'],
          ['Отмена', 'cancel'],
        ])
          dialog.append(btn(text, () => dialog.close(op)))
        dialog.onclose = () => {
          resolve(dialog.returnValue)
          dialog.remove()
        }
        document.body.append(dialog)
        dialog.showModal()
      })
      if (answer === 'save') d.id = await save(d)
      else if (answer === 'local') await local(d)
      else return
    }
    await rpc('remove', { index })
    const toast = el('div', 'Популяция снята · ', 'tree-toast')
    toast.append(
      btn('Отменить', async () => {
        await rpc('add', { items: [d] })
        toast.remove()
      }),
    )
    document.body.append(toast)
    setTimeout(() => toast.remove(), 9000)
  }
  async function design(index: number | null, message: any, done: () => void, launch = false) {
    if (index != null) await local(await rpc('snapshot', { index }))
    const parent = await versionSource(message.versionId)
    const request = { index, message, parent }
    let d = await rpc('design', request)
    if (d.reset) {
      if (
        !confirm(
          'Схема изменилась. Для новой версии будут созданы случайные веса. Предок сохранится. Продолжить?',
        )
      )
        return
      d = await rpc('design', { ...request, accept: true })
    } else if (
      index != null &&
      !confirm((d.extended
        ? 'Сохраним веса прежних входов и команд. Новые входы пока не влияют на решения, новые команды выключены. '
        : 'Совместимые веса сохранятся. ') + 'Создать версию без замены популяции?')
    )
      return
    if (parent && find(parent.id)?.arch) {
      if (!confirm('Версия в архиве. Восстановить её для сохранения правок?')) return
      await store.api({ action: 'meta', id: parent.id, arch: false })
    }
    const id = await save({ ...d, name: d.model.spec.name }, 'manual')
    if (launch)
      await rpc('add', {
        items: [{ ...d, id, count: message.spec.population, overrides: message.overrides }],
      })
    done()
    editorCopy = null
    await store.write('editor', null)
    if (launch) w.studio.open('catalog')
    else await open(id, true)
  }
  function renderList() {
    list.replaceChildren()
    const groups = new Map<string, Version[]>()
    for (const n of cat.nodes) {
      if (!groups.has(n.family)) groups.set(n.family, [])
      groups.get(n.family)!.push(n)
    }
    const matches = (f: Catalog['families'][number], n: Version) =>
      !!n.arch === archive &&
      (!favourites || f.fav || n.fav) &&
      (!search || [f.name, n.spec.name, n.note, 'v' + n.num].join(' ').toLowerCase().includes(search))
    const visible = cat.families.filter((f) => groups.get(f.id)?.some((n) => matches(f, n)))
    count.textContent = String(visible.length).padStart(2, '0')
    archiveBtn.setAttribute('aria-pressed', String(archive))
    archiveBtn.lastChild!.textContent = archive ? 'К активным видам' : 'Архив'
    const time = (id: string) => Math.max(...groups.get(id)!.map((n) => n.created))
    visible.sort(
      (a, b) =>
        Number(!!b.fav) - Number(!!a.fav) ||
        (sort ? a.name.localeCompare(b.name) : time(b.id) - time(a.id)),
    )
    for (const f of visible) {
      const group = groups.get(f.id)!,
        n = group.filter((n) => matches(f, n)).at(-1)!
      const button = btn(
        '',
        () => {
          selected = n.id
          root.dataset.sheet = ''
          collapsed.clear()
          draw(true)
        },
        'tree-family',
      )
      button.classList.toggle('chosen', f.id === find(selected)?.family)
      const label = el('div', (f.fav ? '★ ' : '') + f.name)
      label.append(
        el('small', versionCount(group.length) + ' · ' + new Date(time(f.id)).toLocaleDateString('ru')),
      )
      if (f.legacy) label.append(el('small', 'Ранее опубликованные'))
      const badges = [
        group.some((x) => placed(x).length) && 'На карте',
        group.some(deployed) && 'В экспедиции',
      ].filter(Boolean)
      if (badges.length) label.append(el('small', badges.join(' · '), 'tree-presence'))
      button.append(portrait(n.spec, 42), label)
      list.append(button)
    }
    if (!visible.length)
      list.append(
        el(
          'p',
          search || favourites
            ? 'Нет подходящих видов'
            : archive
              ? 'Архив пуст'
              : 'Нет сохранённых видов',
        ),
      )
    list.append(
      btn(
        '+ Создать вид',
        () => {
          close()
          w.studio.fresh()
        },
        'primary',
      ),
      withIcon(btn('Черновики · ' + drafts.length, showDrafts, 'tree-ghost'), 'edit'),
      archiveBtn,
    )
  }
  function showDrafts() {
    details.replaceChildren(el('h2', 'На этом устройстве'))
    root.dataset.sheet = 'details'
    if (editorCopy)
      details.append(
        btn('Продолжить в конструкторе · ' + editorCopy.draft.name, () => {
          const d = structuredClone(editorCopy.draft)
          const source = lastSnap?.species[d.editing]
          if (!source || source.gone || source.lineage !== editorCopy.lineage) d.editing = null
          close()
          w.studio.resumeDraft(d)
        }),
      )
    for (const r of lastSnap?.species || [])
      if (!r.gone)
        details.append(
          btn('Сохранить с карты · ' + r.name, async () => choose(await saveGroup(r.index), true)),
        )
    for (const d of drafts)
      details.append(
        el('h3', d.name || d.model.spec.name),
        el('small', d.when ? new Date(d.when).toLocaleString() : ''),
        btn('Вернуть на карту', () =>
          rpc('add', { items: [{ ...d, id: find(d.id)?.id }] }).then(() => {
            close()
            w.studio.open('catalog')
          }),
        ),
        btn('Сохранить версию', async () => choose(await save(d, 'import'), true)),
      )
    details.append(
      btn('Найти прежние сохранения', async () => {
        const found = [...(await rpc('recover')), ...(uid ? await store.recover(prefix) : [])]
        let count = 0
        for (const d of found)
          if (!drafts.some((x) => normalized(x.model) === normalized(d.model))) {
            await local(d)
            count++
          }
        status.textContent = 'Найдено новых копий · ' + count
        showDrafts()
        renderList()
      }),
    )
  }
  let camera = { x: 45, y: 50, k: 1 },
    camKey = '',
    drag: any
  function transform() {
    scale.textContent = Math.round(camera.k * 100) + '%'
    plane.style.transform = 'translate(' + camera.x + 'px,' + camera.y + 'px) scale(' + camera.k + ')'
    plane.classList.toggle('far', camera.k < 0.62)
    plane.classList.toggle('near', camera.k > 1.18)
    if (camKey) sessionStorage.setItem(camKey, JSON.stringify(camera))
  }
  function zoom(mult: number, x = view.clientWidth / 2, y = view.clientHeight / 2) {
    const k = Math.max(0.22, Math.min(2, camera.k * mult))
    camera.x = x + ((camera.x - x) * k) / camera.k
    camera.y = y + ((camera.y - y) * k) / camera.k
    camera.k = k
    transform()
  }
  view.onwheel = (e) => {
    e.preventDefault()
    const b = view.getBoundingClientRect()
    zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - b.left, e.clientY - b.top)
  }
  view.onpointerdown = (e) => {
    if ((e.target as Element).closest('button')) return
    view.setPointerCapture(e.pointerId)
    drag = [e.clientX - camera.x, e.clientY - camera.y]
  }
  view.onpointermove = (e) => {
    if (drag) {
      camera.x = e.clientX - drag[0]
      camera.y = e.clientY - drag[1]
      transform()
    }
  }
  view.onlostpointercapture = () => (drag = null)
  const lazy = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          const target = e.target as HTMLElement
          lazy.unobserve(target)
          target.replaceWith(portrait((target as any).design, 70))
        }
    },
    { root: view, rootMargin: '220px' },
  )
  function thumb(spec: Version['spec']) {
    const holder = el('span')
    holder.style.cssText = 'display:block;width:70px;height:70px'
    ;(holder as any).design = spec
    lazy.observe(holder)
    return holder
  }
  // Keep the selected version in view when the side panels turn into bottom sheets.
  let previousWidth = 0,
    previousHeight = 0
  new ResizeObserver(() => {
    const w = view.clientWidth,
      h = view.clientHeight
    if (!w || !h) return
    const n = find(selected)
    if (previousWidth && (previousWidth !== w || previousHeight !== h) && n && !root.hidden)
      graph(n, true)
    previousWidth = w
    previousHeight = h
  }).observe(view)
  function graph(n: Version, center: boolean) {
    lazy.disconnect()
    plane.replaceChildren()
    const key = 'tree:' + uid + ':' + n.family
    if (camKey !== key) {
      camKey = key
      const v = sessionStorage.getItem(key)
      camera = v ? JSON.parse(v) : { x: 50, y: 45, k: 1 }
      if (!v) center = true
    }
    const members = cat.nodes.filter((x) => x.family === n.family)
    heading.replaceChildren(
      el('strong', family(n).name),
      el('span', ' / '),
      el('b', versionCount(members.length)),
    )
    const ancestors = new Set<string>()
    let a: Version | undefined = n
    while (a && !ancestors.has(a.id)) {
      ancestors.add(a.id)
      a = find(a.parents[0])
    }
    const children = new Map<string, Version[]>()
    for (const v of members) {
      const parent = v.parents[0] || ''
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent)!.push(v)
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    plane.append(svg)
    let lane = 0,
      right = 0,
      focusX = 0,
      focusY = 0
    const step = 200
    const depth = members.length <= 8 ? 250 : 208
    const link = (x: number, y: number, dy: number, active: boolean, dotted = false) => {
      const p = document.createElementNS(svg.namespaceURI, 'path')
      p.setAttribute(
        'd',
        'M' +
          (x - step) +
          ' ' +
          y +
          ' C' +
          (x - step / 2) +
          ' ' +
          y +
          ' ' +
          (x - step / 2) +
          ' ' +
          dy +
          ' ' +
          x +
          ' ' +
          dy,
      )
      p.setAttribute('stroke', active ? '#61ecd7' : '#416881')
      if (active && members.length <= 100) p.classList.add('tree-path')
      if (dotted) p.setAttribute('stroke-dasharray', '5 6')
      svg.append(p)
    }
    function branch(v: Version, x: number, ghost = false): number | null {
      if (v.arch && !archive && !ghost && v !== n && !children.has(v.id)) return null
      const ys: { y: number; id: string }[] = []
      if (!ghost && !collapsed.has(v.id))
        for (const child of children.get(v.id) || []) {
          const cy = branch(child, x + step)
          if (cy !== null) ys.push({ y: cy, id: child.id })
        }
      const y = ys.length ? (ys[0].y + ys[ys.length - 1].y) / 2 : lane++ * depth
      for (const child of ys) link(x + step, y, child.y, ancestors.has(v.id) && ancestors.has(child.id))
      right = Math.max(right, x)
      const active = placed(v)
      const b = btn('', () => choose(v.id, ghost), 'tree-node')
      b.style.left = x + 'px'
      b.style.top = y + 'px'
      b.classList.toggle('selected', v.id === n.id)
      b.classList.toggle('online', !!v.active)
      b.classList.toggle('field', !!deployed(v))
      b.classList.toggle('old', !!v.arch)
      b.classList.toggle('training', !!active.length && !lastSnap?.paused && lastSnap?.mode !== 'frozen')
      b.title =
        v.spec.name +
        ' · v' +
        v.num +
        (v.note ? ' · ' + v.note : '') +
        (v.active ? ' · Опубликована' : '') +
        (deployed(v) ? ' · В экспедиции' : '')
      b.setAttribute('aria-label', b.title)
      b.setAttribute('aria-pressed', String(v.id === n.id))
      const caption = el('span', '', 'tree-caption')
      caption.append(
        el(
          'b',
          (v.fav ? '★ ' : '') +
            (ghost ? family(v).name + ' · ' : '') +
            'v' +
            v.num +
            (collapsed.has(v.id) ? ' ＋' : ''),
        ),
        el('small', v.note || v.spec.name),
      )
      b.append(thumb(v.spec), caption, el('em', v.spec.hidden.join(' × ') + ' нейр.'))
      plane.append(b)
      if (v.id === n.id && center) {
        focusX = x
        focusY = y
      }
      if (!ghost && active.length) {
        const d = btn('✎ ' + active.length + ' на карте', () => choose(v.id), 'draft-tag')
        d.style.left = x + 'px'
        d.style.top = y + 98 + 'px'
        plane.append(d)
      }
      return y
    }
    for (const v of members) {
      const p = find(v.parents[0])
      if (!p) branch(v, 0)
      else if (p.family !== n.family) {
        const y = branch(v, step)
        if (y !== null) {
          const py = branch(p, 0, true)!
          link(step, py, y, true, true)
        }
      }
    }
    if (center) {
      // Fit compact families in one view; for long lineages keep the selected node readable.
      const w = view.clientWidth,
        h = view.clientHeight,
        bottom = (lane - 1) * depth
      const fit = Math.min(1, w / (right + 175), Math.max(h - 128, 1) / (bottom + 183))
      const whole = fit >= 0.63
      camera.k = whole ? fit : 1
      camera.x = w / 2 - (whole ? right / 2 : focusX) * camera.k
      camera.y = h / 2 - (whole ? bottom / 2 : focusY) * camera.k - 18
    }
    transform()
  }
  function draw(center = false) {
    if (root.hidden) return
    renderList()
    const n = find(selected)
    plane.replaceChildren()
    root.classList.toggle('archive', archive)
    if (!n) {
      heading.textContent = archive ? 'Архив' : 'Древо видов'
      if (archive) details.replaceChildren(el('p', 'Архив пуст'))
      else showDrafts()
      return
    }
    graph(n, center)
    renderDetails(n)
  }
  function renderDetails(n: Version) {
    const f = family(n),
      parent = find(n.parents[0]),
      other = find(compare),
      ref = other && other !== n ? other : parent
    details.replaceChildren()
    details.scrollTop = 0
    const actions = (...items: HTMLElement[]) => details.append(...items)
    const versionLabel = (x: Version) => family(x).name + ' · v' + x.num
    const meta = (data: any) => update({ action: 'meta', id: n.id, ...data })
    const change = (data: any) => update({ action: 'family', family: f.id, ...data })
    const versionTitle = withIcon(el('div', '', 'cos-title'), 'tree')
    const star = withIcon(
      btn('', () => meta({ fav: !n.fav }), 'tree-star'),
      'star',
      n.fav ? 'Убрать звезду' : 'Отметить версию',
    )
    star.setAttribute('aria-pressed', String(!!n.fav))
    versionTitle.append(el('strong', versionLabel(n)), star)
    const dial = el('div', '', 'tree-dial')
    dial.append(portrait(n.spec, 92))
    actions(
      versionTitle,
      dial,
      el(
        'div',
        n.arch
          ? 'Архив'
          : deployed(n)
            ? 'В экспедиции · v' + n.num
            : n.active
              ? 'Опубликована · v' + n.num
              : uid
                ? 'Сохранено в колонии'
                : 'На устройстве',
        'tree-pill',
      ),
      el(
        'small',
        n.origin === 'factory'
          ? 'Заводской шаблон'
          : n.origin === 'legacy'
            ? 'Прежняя публикация'
            : new Date(n.created).toLocaleString(),
        'tree-date',
      ),
    )
    if (n.training)
      actions(el('p', (n.training.risk ? '⚠ ' : '') + 'Локальная проверка · ' + n.training.summary))
    actions(
      withIcon(
        btn(
          n.note || 'Добавить заметку',
          () => {
            const note = prompt('Заметка', n.note || '')
            if (note !== null) return meta({ note })
          },
          'tree-note',
        ),
        'edit',
      ),
    )
    if (parent) {
      const parentLink = btn('', () => choose(parent.id, true), 'tree-parent')
      parentLink.append(el('span', 'Предок'), el('b', versionLabel(parent) + ' ↗'))
      actions(parentLink)
    }
    const values = metrics(n.spec)
    const summary = el('div', '', 'tree-metrics')
    for (const key of ['Обзор', 'Нейроны', 'Масса', 'Скорость'] as const) {
      const pair = el('div')
      pair.append(el('small', key), el('b', String(+values[key].toFixed(1))))
      summary.append(pair)
    }
    if (uid) {
      const repair = el('div', '', 'tree-repair')
      repair.append(
        el('span', 'Восстановление'),
        el('b', values['Восстановление, ◆'] + ' ◆　·　' + values['Бесплатно через, с'] + ' с'),
      )
      summary.append(repair)
    }
    actions(summary)
    if (migoDiscovered && showFunctions)
      actions(withIcon(btn('Функции сети', async () => inspectNetwork(await librarySource(n))), 'net'))
    const compareButton = withIcon(
      btn(other === n ? 'Отменить сравнение' : other ? 'Сбросить сравнение' : 'Сравнить версии', () => {
        compare = other ? '' : n.id
        draw()
      }),
      'layer',
    )
    if (!n.arch) {
      actions(
        withIcon(
          btn('Продолжить развитие', () => place([n]), 'primary'),
          'tree',
        ),
        el('small', 'В лаборатории появится копия. Эта версия останется в древе.', 'tree-info'),
      )
      if (uid) {
        if (n.active)
          actions(
            withIcon(
              btn(
                'В экспедицию →',
                () => {
                  close()
                  go(n.pub!, n.num)
                },
                'tree-accent',
              ),
              'pilot',
            ),
          )
        else
          actions(
            withIcon(
              btn('Опубликовать', () => publish(n.id), 'tree-accent'),
              'pilot',
            ),
          )
      }
      actions(
        compareButton,
        withIcon(
          btn(
            'Основать новый вид',
            async () => {
              const name = prompt('Имя нового вида', f.name + ' II')?.trim()
              if (!name) return
              const model = await read(n.id)
              model.spec.name = name.slice(0, 32)
              choose(await save({ model, id: n.id, name }, 'copy', name), true)
            },
            'tree-ghost',
          ),
          'plus',
        ),
      )
    } else actions(compareButton)
    for (const r of placed(n))
      actions(btn('Сохранить обучение · ' + r.name, async () => choose(await saveGroup(r.index), true)))
    for (const entry of me.episodes ?? []) {
      if (entry.meta.result?.child !== n.id && entry.meta.parent !== n.id) continue
      actions(
        btn('◷ ' + entry.meta.title, async () =>
          (await import('../episodes/archive.js')).archive(uid, me.tech, entry.id, !me.login),
        ),
      )
      if (entry.meta.result?.child === n.id) actions(el('small', entry.meta.result.summary))
    }
    if (other === n) actions(el('p', 'Теперь выбери второй узел любого вида.'))
    if (ref) {
      actions(
        el('h3', other && other !== n ? 'Сравнение' : 'Изменения относительно предка'),
        el('small', versionLabel(ref) + ' → ' + versionLabel(n)),
      )
      if (!ref.arch && !n.arch)
        actions(
          btn('Разместить вместе', () => place([ref, n])),
          btn('Испытать · 5 × 60 с', () => test(ref, n)),
        )
    }
    const table = el('table')
    const reference = ref && metrics(ref.spec)
    for (const [k, val] of Object.entries(values)) {
      if ((!uid && k.includes('◆')) || (!uid && k.startsWith('Бесплатно'))) continue
      const row = el('tr'),
        old = reference ? reference[k as keyof typeof values] : null
      row.append(
        el('td', k),
        el('td', old == null ? '' : String(+old.toFixed(2))),
        el(
          'td',
          String(+val.toFixed(2)) +
            (old != null && val !== old && (k === 'Восстановление, ◆' || k === 'Бесплатно через, с')
              ? ' (' + (val > old ? '+' : '') + (val - old) + ')'
              : ''),
          old !== null && old !== val ? 'delta' : '',
        ),
      )
      table.append(row)
    }
    const spec = n.spec
    actions(
      table,
      el('h3', 'Нейросеть'),
      el('p', spec.hidden.map((h, i) => h + ' ' + spec.activations[i]).join(' → ')),
      el('small', 'Сенсоры'),
      el(
        'p',
        spec.inputs.map((x) => catalogBase.inputs.find((i) => i.key === x)?.label || x).join(' · '),
      ),
      el('small', 'Команды'),
      el('p', spec.outputs.map((x) => outputs.find((i) => i.key === x)?.label || x).join(' · ')),
      el('small', 'Модули'),
      el('p', spec.kit?.mounts?.filter(Boolean).join(' · ') || 'Нет'),
    )
    if (n.pub != null) {
      const st = me.stats?.[n.pub]
      actions(
        el('h3', 'Экспедиции'),
        el(
          'p',
          st
            ? st.income.toFixed(1) +
                ' ◆ · ' +
                st.trips +
                ' доставок · ' +
                ((st.income * 60) / Math.max(1, st.seconds)).toFixed(2) +
                ' ◆/мин на юнита'
            : 'Нет данных',
        ),
      )
      for (const proof of me.proofs || [])
        if (proof.version === n.pub) actions(el('small', proof.summary))
    }
    actions(el('h3', 'Управление'))
    if (migoDiscovered && (!uid || (w.colonyLimits?.ids || me.tech).includes('diagnose')))
      actions(
        btn('Обсудить с ассистентом', () => {
          root.hidden = true
          w.openScience?.({ type: 'version', id: n.id, label: n.spec.name + ' · v' + n.num })
        }),
      )
    actions(
      btn(collapsed.has(n.id) ? 'Раскрыть ветку' : 'Свернуть ветку', () => {
        if (collapsed.has(n.id)) collapsed.delete(n.id)
        else collapsed.add(n.id)
        draw()
      }),
    )
    if (n.active && n.pub !== 0)
      actions(
        btn('Снять публикацию', async () => {
          if (deployed(n)) {
            if (!confirm('Группа в экспедиции. Отозвать её без доставки груза и снять публикацию?'))
              return
            const r = await fetch('/api/recall', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ version: n.pub }),
            })
            if (!r.ok) throw Error('Не удалось отозвать группу')
          }
          await update({ action: 'unpublish', id: n.id })
        }),
      )
    if (!n.active)
      actions(
        btn(n.arch ? 'Восстановить версию' : 'В архив', async () => {
          if (!n.arch && (await occupants()).has(n.id)) throw Error('Сначала сними популяцию с карты')
          archive = !n.arch
          return meta({ arch: !n.arch })
        }),
      )
    actions(
      el('h3', 'Вид'),
      btn(f.fav ? 'Из избранного' : 'В избранное', () => change({ fav: !f.fav })),
    )
    if (!cat.nodes.some((v) => v.family === f.id && v.pub === 0))
      actions(
        btn('Переименовать вид', () => {
          const name = prompt('Имя вида', f.name)?.trim()
          if (name) return change({ name })
        }),
        btn(f.arch ? 'Восстановить вид' : 'Архивировать вид', async () => {
          const live = await occupants()
          if (!f.arch && cat.nodes.some((v) => v.family === f.id && live.has(v.id)))
            throw Error('Сначала сними популяции')
          if (confirm('Изменить статус всех версий вида?')) return change({ arch: !f.arch })
        }),
      )
    if (f.legacy && other && other.family !== f.id)
      actions(
        btn('Объединить с «' + family(other).name + '»', () =>
          update({ action: 'merge', id: n.id, target: other.id }),
        ),
      )
  }
  async function test(a: Version, b: Version) {
    const models = await Promise.all([read(a.id), read(b.id)])
    const dialog = document.createElement('dialog')
    dialog.className = 'tree-prompt'
    const task = new Worker(new URL('../worker/compareSpecies.ts', import.meta.url), { type: 'module' })
    const goal = document.createElement('select')
    goal.setAttribute('aria-label', 'Задача')
    for (const [key, title] of [
      ['delivery', 'Доставка на базу'],
      ['gather', 'Сбор материала'],
      ['walls', 'Доставка среди стен'],
      ['marker', 'Дойти до маркера · 48 ед.'],
    ])
      goal.add(new Option(title, key))
    const progress = el('small', 'Идёт расчёт…')
    dialog.append(
      el('h3', 'Локальное испытание'),
      goal,
      progress,
      el('p', 'Пять одинаковых карт для каждой версии. Обучение отключено.'),
      btn('Закрыть', () => dialog.close()),
    )
    document.body.append(dialog)
    dialog.onclose = () => {
      task.terminate()
      dialog.remove()
    }
    dialog.showModal()
    task.onerror = () => dialog.append(el('p', 'Ошибка симуляции'))
    task.onmessage = ({ data }) => {
      goal.disabled = false
      progress.textContent = data.error ? 'Ошибка' : 'Готово · среднее и стандартное отклонение'
      if (data.error) {
        dialog.append(el('p', data.error))
        return
      }
      const table = el('table')
      const header = el('tr')
      header.append(
        el('th', 'Среднее ± σ'),
        ...[a, b].map((n) => el('th', family(n).name + ' v' + n.num)),
      )
      table.append(header)
      ;[
        'Сбор / мин',
        'Доставка / мин',
        'Разгрузки',
        'Средняя дальность',
        'Макс. дальность',
        'Простой, с',
        'Контакты со стеной',
        'Успех, доля',
      ].forEach((label, i) => {
        const row = el('tr', undefined)
        row.append(el('td', label))
        for (const runs of data) {
          const avg = runs.reduce((sum: number, r: number[]) => sum + r[i], 0) / 5
          const sd = Math.sqrt(runs.reduce((sum: number, r: number[]) => sum + (r[i] - avg) ** 2, 0) / 5)
          row.append(el('td', avg.toFixed(2) + ' ± ' + sd.toFixed(2)))
        }
        table.append(row)
      })
      dialog.append(table)
    }
    const start = () => {
      dialog.querySelector('table')?.remove()
      progress.textContent = 'Идёт расчёт…'
      goal.disabled = true
      task.postMessage({ models, goal: goal.value })
    }
    goal.onchange = start
    start()
  }
  const sortBtn = btn('По дате　↓', () => {
    sort = !sort
    sortBtn.textContent = sort ? 'По имени　↓' : 'По дате　↓'
    renderList()
  })
  const favouriteBtn = withIcon(
    btn(
      '',
      () => {
        favourites = !favourites
        favouriteBtn.setAttribute('aria-pressed', String(favourites))
        renderList()
      },
      'tree-star',
    ),
    'star',
    'Только избранные виды и версии',
  )
  favouriteBtn.setAttribute('aria-pressed', 'false')
  filters.append(sortBtn, favouriteBtn)
  const archiveBtn = withIcon(
    btn(
      'Архив',
      () => {
        archive = !archive
        selected = cat.nodes.find((n) => !!n.arch === archive)?.id || ''
        draw(true)
        root.dataset.sheet = 'list'
      },
      'tree-ghost',
    ),
    'folder',
  )
  tools.append(
    withIcon(
      btn(
        'Виды',
        () => (root.dataset.sheet = root.dataset.sheet === 'list' ? '' : 'list'),
        'tree-mobile',
      ),
      'col',
    ),
    heading,
    status,
    withIcon(
      btn('', () => {
        close()
        w.studio.open('catalog')
      }),
      'cross',
      'К популяции',
    ),
  )
  const footer = el('div', '', 'tree-footer')
  const legend = el('div', '', 'tree-legend')
  legend.innerHTML = '<i>✓</i> Публикация <i></i> В экспедиции'
  const zooms = el('div', '', 'tree-zooms')
  zooms.append(
    btn('−', () => zoom(0.8)),
    scale,
    btn('+', () => zoom(1.25)),
    withIcon(
      btn('', () => draw(true)),
      'aim',
      'В центр',
    ),
  )
  footer.append(
    legend,
    btn(
      'Версия',
      () => {
        if (find(selected)) root.dataset.sheet = 'details'
      },
      'tree-mobile',
    ),
    zooms,
  )
  view.append(footer)
  root.addEventListener('keydown', (e) => e.stopPropagation())
  window.addEventListener(
    'keydown',
    (e) => {
      const popup = document.querySelector<HTMLDialogElement>('.tree-prompt[open]')
      if (popup) {
        if (e.key === 'Escape') {
          popup.close('cancel')
          e.preventDefault()
        }
        e.stopImmediatePropagation()
        return
      }
      if (root.hidden) return
      if (e.key === 'Escape') {
        if (root.dataset.sheet) root.dataset.sheet = ''
        else close()
        e.preventDefault()
      }
      e.stopImmediatePropagation()
    },
    true,
  )
  view.addEventListener('click', (e) => {
    if (!(e.target as Element).closest('button')) root.dataset.sheet = ''
  })
  worker.addEventListener('message', ({ data }) => {
    if (data.type === 'library') {
      const task = requests.get(data.key)
      requests.delete(data.key)
      if (data.error) task?.reject(Error(data.error))
      else task?.resolve(data.value)
    }
    if (data.type === 'shelfReady') {
      legacy = !uid && data.libraryName !== 'sandbox'
      if (legacy) return routeDone()
      prefix = data.libraryName
      store = storage(data.name, !!uid)
      const tabLabel = document.querySelector('[data-view=catalog] span')
      if (tabLabel) tabLabel.textContent = 'Мои виды'
      const bridge = {
        open,
        refreshCatalog,
        remove,
        design,
        saveLessonDraft: async () => {
          const draft = w.studio?.editorDraft()
          if (!draft) return
          if (!store || legacy) throw Error('Сначала сохрани черновик в конструкторе')
          editorCopy = { draft, lineage: lastSnap?.species[draft.editing]?.lineage }
          await store.write('editor', editorCopy)
        },
        science: async (data: any) => rpc('science', {
          ...data, parent: await versionSource(data.blueprint?.versionId),
        }),
        save: async (index: number) => open(await saveGroup(index)),
        copy: async (index: number) => rpc('add', { items: [await rpc('snapshot', { index })] }),
        restart: async (index: number) => {
          const d = await rpc('snapshot', { index }),
            n = find(d.id)
          if (!n) throw Error('Сначала сохрани версию')
          if (!confirm('Вернуть исходную сеть? Текущие веса останутся в черновиках.')) return
          const model = await read(n.id)
          await local(d)
          await rpc('add', { items: [{ ...d, id: n.id, model }] })
          await rpc('remove', { index })
        },
        train: (index: number) => {
          const tank = lastSnap?.tanks.find((t) => t.species === index)
          if (!tank) throw Error('Увеличь число юнитов')
          w.arena.followTank(tank.id)
          worker.postMessage({ op: 'teach', id: tank.id, on: true })
        },
      }
      w.speciesTree = Object.fromEntries(
        Object.entries(bridge).map(([k, fn]) => [
          k,
          (...args: any[]) => safe(() => (fn as any)(...args))(),
        ]),
      )
      w.speciesTree.science = bridge.science
      w.speciesTree.scenario = {
        uid,
        tech: () => w.colonyLimits?.ids || me.tech,
        read,
        // The editor confirms before saving either the source snapshot or its child.
        save: (model: Model, id: string | undefined, training: Draft['training']) =>
          persistDraft({ model, id, training, name: model.spec.name }, 'training', ''),
      }
      w.speciesTree.catalog = () => cat
      w.speciesTree.lessonRoster = () =>
        lastSnap?.species.filter((member) => !member.gone).map(({ index, name, lineage, body }) => ({
          index,
          name,
          version: lineage && find(lineage)?.num,
          spec: body,
        })) ?? []
      w.speciesTree.label = (id: string) => {
        const n = find(id)
        return n ? family(n).name + ' · v' + n.num + ' · копия' : 'Черновик на устройстве'
      }
      const tab = document.querySelector<HTMLElement>('[data-view=catalog]')
      tab?.addEventListener(
        'click',
        (e) => {
          e.preventDefault()
          e.stopImmediatePropagation()
          if(root.hidden) safe(() => open())()
          else close()
        },
        true,
      )
      safe(async () => {
        drafts = (await store.read('drafts')) || []
        editorCopy = await store.read('editor')
        await refresh()
        const query = new URLSearchParams(location.search)
        if (query.has('tree')) await open(query.get('tree')!, true)
        else if (location.hash === '#monitor' && uid) {
          const n = find('pub:' + query.get('colony'))
          if (n) {
            const row = placed(n)[0]
            if (row) w.studio.openNet('species', row.index)
            else await open(n.id, true)
          }
        }
      })().finally(routeDone)
    }
  })
  return {
    routeReady,
    sync: (snap: Snapshot) => {
      lastSnap = snap
    },
    online: () => !!uid,
    access: (id: string) => (uid = id || ''),
    backup,
    publish: (index: number) =>
      safe(async () => {
        if (legacy) {
          worker.postMessage({ op: 'publish', index })
          return
        }
        const id = await saveGroup(index)
        await publish(id)
        await open(id)
      })(),
  }
}
