import { controls, runAudit } from '../ui/learning'
import { plan } from '../training/method'
import { symmetry, symmetryHint } from '../training/symmetry'
import { cosIcon } from '../ui/cosmos'
import common from '../ui/cosmos.css?inline'
import { appearance } from '../beta/appearance'
import defaults from '../protocol/defaults.json'
import css from './archive.css?inline'
import { field, thumbnail, network } from './field'
import { visibleEvent } from './sight'
import { breakTicks } from '../engine/oreBreak'
import { create, forward } from '../brain/net'
import { migoDiscovered, sampleAmount, signalInfo } from '../ui/discovery'
const fmt = (n) => Number(n).toFixed(1)
const safe = (s) => String(s ?? '').replace(/[&<>"']/g, (x) => '&#' + x.charCodeAt(0) + ';')
const heading = (icon, title) =>
  `<div class="cos-title">${cosIcon(icon, 20)}${title}<i class="cos-stripes"></i></div>`
const stages = ['Ситуация', 'Показ', 'Проверка', 'Результат']
function preview(canvas, spec) {
  canvas.width = canvas.height = 144
  const ctx = canvas.getContext('2d')
  ctx.translate(72, 72)
  const style = appearance(spec)
  const scale = (style.outputs.includes('fire') ? 26 : 42) / Math.max(1, style.kit.radius)
  ctx.scale(scale, scale)
  window.tankArt.paint(
    ctx,
    { x: 0, y: 0, angle: -Math.PI / 2 },
    style,
    style.color,
    true,
    defaults.snapshot,
  )
}
function message(goal, a, b, short) {
  if (goal === 'free') return 'Сравни оба пути. В свободном показе нет обязательной цели.'
  if (short)
    return 'Для выхода из затора нужно двигаться без остановки две секунды. Выбери более длинный фрагмент.'
  const outcome =
    a.ok === b.ok
      ? a.ok
        ? 'Обе версии справились.'
        : 'Обе версии не справились.'
      : b.ok
        ? 'С задачей справилась только новая версия.'
        : 'С задачей справилась только исходная версия.'
  const amount = Math.abs(b.score - a.score)
  if (!Number.isFinite(amount) || amount < 0.05 || goal === 'find') return outcome
  const better = b.score > a.score
  const diff = fmt(amount).replace('.', ',')
  const description = {
    escape: `Наибольшее расстояние от старта ${better ? 'выросло' : 'сократилось'} на ${diff} ед.`,
    home: `Доставлено на ${diff} ед. груза ${better ? 'больше' : 'меньше'}.`,
    collect: `Собрано на ${diff} ед. груза ${better ? 'больше' : 'меньше'}.`,
    marker: `Минимальное расстояние до метки ${better ? 'сократилось' : 'выросло'} на ${diff} ед.`,
    detour: `В конце проверки юнит на ${diff} ед. ${better ? 'ближе к базе' : 'дальше от базы'}.`,
    survive: `В конце проверки у юнита на ${diff} HP ${better ? 'больше' : 'меньше'}.`,
  }
  return outcome + ' ' + description[goal]
}
const episodeVersion = (m) => m.version === 0 ? 'Заводская' : 'v' + (m.num ?? m.version)
async function api(action, id, data = {}, route = 'episodes') {
  const r = await fetch('/api/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, id, ...data }),
  })
  const v = await r.json()
  if (!r.ok) throw Error(v.error || 'Не удалось выполнить действие')
  return v
}
function modal(notice = false) {
  const host = document.createElement('div')
  if (!notice) host.dataset.episode = 'open'
  const parent = notice ? document.querySelector('dialog:modal') : null
  ;(parent ?? document.body).append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML = '<style>' + common + css + '</style><dialog aria-label="Эпизоды"></dialog>'
  const d = shadow.querySelector('dialog')
  d.onclose = () => host.remove()
  if (notice) {
    d.className = 'notice'
    d.show()
  } else d.showModal()
  return d
}
export async function capture(tank, uid, tech, guest, discuss = false) {
  const id = crypto.randomUUID()
  const d = modal(true)
  d.textContent = 'Сохраняем последние 30 секунд…'
  try {
    const m = await api('save', id, { tank })
    if (discuss) {
      d.close()
      archive(uid, tech, id, guest, true)
      return
    }
    d.innerHTML =
      '<strong>✓ Эпизод сохранён · ' +
      fmt(m.seconds) +
      ' с</strong><b>' +
      safe(m.name) +
      ' · № ' +
      tank +
      ' · ' +
      safe(m.title) +
      '</b><button class="primary">Открыть повтор →</button><button>Позже</button>'
    d.querySelector('button').onclick = () => {
      d.close()
      archive(uid, tech, id, guest)
    }
    d.lastElementChild.onclick = () => d.close()
    setTimeout(() => d.close(), 12000)
  } catch (e) {
    d.innerHTML = safe(e.message) + '<button>Закрыть</button>'
    d.lastElementChild.onclick = () => d.close()
  }
}
const goals = {
  escape: 'Выйти из затора',
  home: 'Доставить груз на базу',
  collect: 'Собрать ресурсы',
  find: 'Подобрать за пределами обзора',
  marker: 'Достичь метки',
  detour: 'Обойти препятствие к базе',
  survive: 'Выжить',
  free: 'Свободный показ',
}
function local(key, value) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('emergia-episodes', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('drafts')
    r.onerror = () => reject(r.error)
    r.onsuccess = () => {
      const db = r.result,
        tx = db.transaction('drafts', 'readwrite'),
        s = tx.objectStore('drafts')
      const req = value === undefined ? s.get(key) : value === null ? s.delete(key) : s.put(value, key)
      tx.oncomplete = () => {
        resolve(req.result)
        db.close()
      }
      tx.onabort = () => reject(tx.error)
    }
  })
}
export function archive(uid, tech, id, guest, discussOnOpen = false) {
  const d = modal(),
    $ = (s) => d.querySelector(s)
  let worker,
    raf,
    epoch = 0,
    discussion,
    pausePlayback = () => {},
    keys = {},
    keyboard = () => {},
    resize = () => {}
  const stop = () => {
    discussion?.close()
    pausePlayback = () => {}
    epoch++
    worker?.terminate()
    worker = null
    cancelAnimationFrame(raf)
    keyboard = resize = () => {}
    keys = {}
  }
  const events = new AbortController()
  const listen = (name, fn) =>
    window.addEventListener(name, fn, { capture: true, signal: events.signal })
  for (const name of ['keydown', 'keyup'])
    listen(name, (e) => {
      if (!d.open || document.querySelector('.na-dialog[open]')) return
      if (discussion && e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (e.type === 'keydown') discussion.close()
        return
      }
      if (e.key === 'Escape' || e.composedPath().includes(discussion?.panel)) return
      e.stopImmediatePropagation()
      if (!/INPUT|TEXTAREA|SELECT/.test(e.composedPath()[0].tagName)) keyboard(e)
    })
  listen('resize', () => resize())
  // Keep the replay interactive in the same modal. The map and archive both
  // style generic headers, footers and buttons, so isolate the chat from both.
  function dock(panel, styles) {
    const chat = document.createElement('div')
    chat.className = 'discussion'
    d.append(chat)
    const shadow = chat.attachShadow({ mode: 'open' })
    styles.textContent = '*{box-sizing:border-box}' + styles.textContent
    panel.classList.add('inReplay')
    shadow.append(styles, panel)
    const toggle = $('.discuss')
    const original = toggle.innerHTML
    toggle.title = 'Скрыть ассистента'
    toggle.innerHTML = cosIcon('spark', 16) + ' Скрыть ассистента'
    d.classList.add('discussing')
    function fit() {
      d.style.setProperty('--chat', panel.offsetWidth + 'px')
      resize()
    }
    const watch = new ResizeObserver(fit)
    function release() {
      if (discussion?.panel !== panel) return
      discussion = null
      watch.disconnect()
      panel.removeEventListener('close', release)
      panel.classList.remove('inReplay')
      document.body.append(panel)
      chat.remove()
      toggle.title = 'Разобрать с ассистентом'
      toggle.innerHTML = original
      d.classList.remove('discussing')
      d.style.removeProperty('--chat')
      if (d.open) {
        resize()
        $('.discuss')?.focus({ preventScroll: true })
      }
    }
    discussion = {
      panel,
      close() {
        panel.close()
        release()
      },
    }
    panel.addEventListener('close', release)
    panel.show()
    watch.observe(panel)
    fit()
  }
  listen('blur', () => {
    keys = {}
    worker?.postMessage({ op: 'keys', control: { fx: 0, fy: 0 } })
  })
  d.addEventListener('close', () => {
    events.abort()
    stop()
  })
  const guard = (fn) => async () => {
    try {
      await fn()
    } catch (err) {
      alert(err.message)
    }
  }
  function page(html) {
    stop()
    d.className = ''
    d.innerHTML =
      `<header><b>${cosIcon('clip', 20)} Эпизоды</b><div class="grow row" id="toolbar"></div>
      <button id="close" aria-label="Закрыть" title="Закрыть">${cosIcon('cross', 18)}</button></header>` +
      html
    $('#close').onclick = () => d.close()
  }
  function toMap() {
    d.close()
    if (!document.body.classList.contains('gameMap')) document.getElementById('openMap')?.click()
  }
  async function list() {
    page(`<section class="grid">Загрузка архива…</section>`)
    d.className = 'library'
    const tools = $('#toolbar')
    $('section').before(tools)
    const token = epoch,
      rows = await api('list')
    if (token !== epoch) return
    $('#toolbar').innerHTML =
      `<label class="search"><input aria-label="Поиск по виду и заметкам" placeholder="Поиск по виду и заметкам">${cosIcon('search', 16)}</label><select aria-label="Версия"><option value="">Все версии</option></select><select id="type" aria-label="Ситуация"><option value="">Все ситуации</option></select><select id="status" aria-label="Состояние"><option value="">Все записи</option><option>Закреплённые</option><option>С результатом</option><option>Без результата</option></select><small>${rows.length} / 30　·　${fmt(rows.reduce((n, r) => n + r.bytes, 0) / 1048576)} / 100 МБ</small>`
    $('#close').before(
      Object.assign(document.createElement('button'), { id: 'sort', textContent: 'Сначала новые' }),
    )
    for (const { meta: m } of rows) {
      if (!Array.from($('select').options).some((o) => o.value === String(m.version)))
        $('select').add(new Option(m.name + ' · ' + episodeVersion(m), m.version))
      if (!Array.from($('#type').options).some((o) => o.value === m.kind))
        $('#type').add(new Option(m.kind))
    }
    function draw() {
      const section = $('section')
      section.replaceChildren()
      for (const { id, created, meta: m } of rows) {
        const v = $('select').value,
          status = $('#status').selectedIndex
        if (
          (v && +v !== m.version) ||
          ($('#type').value && $('#type').value !== m.kind) ||
          ![true, m.pin, m.result, !m.result][status] ||
          ![m.name, m.title, m.note].join(' ').toLowerCase().includes($('input').value.toLowerCase())
        )
          continue
        const card = document.createElement('div')
        card.className = 'card cos-card'
        card.innerHTML =
          '<canvas></canvas><strong>' +
          safe(m.name) +
          ' · ' +
          safe(episodeVersion(m)) +
          ' · ' +
          fmt(m.seconds) +
          ' с</strong><h3>' +
          safe(m.title) +
          (m.exam ? ' · ★ Экзамен' : '') +
          '</h3><small>' +
          new Date(created).toLocaleString('ru') +
          ' · ' +
          (m.result ? 'Есть результат' : 'Запись') +
          '</small>' +
          safe(m.note) +
          '<div class="row"><button class="primary grow">Разобрать →</button><button aria-label="Закрепить">' +
          (m.pin ? '★' : '☆') +
          '</button><button aria-label="Удалить">Удалить</button></div>'
        section.append(card)
        thumbnail(card.querySelector('canvas'), m)
        const [open, pin, del] = card.querySelectorAll('button')
        open.onclick = guard(() => load(id, m))
        pin.onclick = guard(async () => {
          await api('edit', id, { pin: !m.pin })
          await list()
        })
        del.onclick = guard(async () => {
          if (
            confirm(
              m.exam
                ? 'Удалить запись вместе с обязательной проверкой вида?'
                : 'Удалить запись и местный черновик? Сохранённые версии останутся.',
            )
          ) {
            await api('delete', id, { removeExam: !!m.exam })
            await local(uid + ':' + id, null)
            await list()
          }
        })
      }
      if (!section.children.length) {
        section.innerHTML = rows.length
          ? '<div class="empty"><h2>Нет совпадений</h2><p>Попробуй изменить фильтры или запрос.</p></div>'
          : `<div class="empty"><div class="dial">${cosIcon('history', 54)}</div><h2>Сохрани первый эпизод</h2>
             <p>Выбери своего юнита на карте экспедиции и нажми <strong>«Сохранить последние 30 с»</strong>. Запись появится здесь.</p>
             <button class="primary">${cosIcon('map', 17)} К экспедиции ${cosIcon('next', 16)}</button></div>`
        if (!rows.length) $('.empty button').onclick = toMap
      }
    }
    $('#toolbar').oninput = draw
    let reverse = false
    $('#sort').onclick = () => {
      reverse = !reverse
      rows.reverse()
      $('#sort').classList.toggle('reversed', reverse)
      $('#sort').textContent = reverse ? 'Сначала старые' : 'Сначала новые'
      draw()
    }
    draw()
  }
  async function load(id, m) {
    page('<div class="banner">Восстанавливаем карту и решения сети…</div>')
    const token = epoch,
      key = uid + ':' + id
    const { data } = await api('read', id)
    const stream = new Blob([Uint8Array.from(atob(data), (x) => x.charCodeAt(0))])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'))
    const c = await new Response(stream).json()
    const family = m.family
    let draft = await local(key).catch(() => null)
    if (token !== epoch || !d.open) return
    const actor = c.actors[c.tank],
      spec = c.models[actor.version].spec,
      brain = create(spec, { seed: 1 }, c.models[actor.version].weights)
    const scenes = [],
      path = [],
      marks = [],
      decisions = [],
      loot = new Map()
    let command,
      prev,
      marker,
      ores = c.world.ores,
      living = c.world.living,
      shots = [],
      oreBreaks = [],
      idle = 0
    for (const f of c.frames) {
      if (f.ids) loot.clear()
      for (const [id, x, y, spores] of f.loot ?? [])
        if (x == null) loot.delete(id)
        else loot.set(id, [x, y, spores])
      ores = f.oreUpdate ?? ores
      living = f.living ?? living
      shots = f.shots ?? shots
      const row = f.commands.find((v) => v[0] === c.tank)
      if (row) command = row
      if (f.k < c.start) {
        prev = f.poses.find((x) => x[0] === c.tank) ?? prev
        continue
      }
      if (row) decisions.push(f.k)
      const pose = f.poses.find((x) => x[0] === c.tank)
      let marked = false
      for (const e of f.events ?? []) {
        if (!visibleEvent(c, f.k, e)) continue
        if (e.type === 'drill') oreBreaks.push({ x: e.x, y: e.y, tick: f.k })
        const label = {
          drill: e.spores ? (migoDiscovered ? 'Спора из жилы ✺' : 'Образец из жилы') : 'Распил',
          collision: 'Столкновение −' + e.loss + ' HP',
          'meteor-hit': e.damage ? 'Метеорит −' + e.damage + ' HP' : 'Ударная волна · 0 HP',
          'meteor-warning': 'Метеорит на подходе',
          'meteor-impact': 'Падение метеорита',
          'migo-sever': migoDiscovered ? 'Отсечена нить' : 'Существо ранено',
          'migo-death': migoDiscovered ? 'Гибель Ми-Го' : 'Гибель неизвестного существа',
          sporePickup: migoDiscovered ? 'Подбор ✺' : 'Образец подобран',
          sporeDelivery: migoDiscovered ? 'Доставка ✺' : 'Образец доставлен',
          shotHit: 'Выстрел −' + e.loss + ' HP',
          pickupDecision: !e.take ? (e.spore ? (migoDiscovered ? 'Пропущена спора' : 'Пропущен образец') : 'Пропущен материал') : '',
        }[e.type]
        if (!label) continue
        if (e.type === 'pickupDecision' && marks.some(([k, v]) => v === label && f.k - k < 60)) continue
        marks.push([f.k, label])
        marked = true
      }
      if (!pose && f.k !== c.start && !row && !marked) continue
      const t = pose ?? prev
      if (!t) continue
      const mark = f.marks[actor.owner]
      if (pose) {
        if (prev && prev[4] !== t[4] && (t[4] > prev[4] || !t[4]))
          marks.push([f.k, t[4] > prev[4] ? 'Подбор' : 'Разгрузка'])
        if ((t[7] && !prev?.[7]) || (prev && prev[5] - t[5] >= 1)) marks.push([f.k, 'Контакт'])
        if (t[6] < 3) {
          if (++idle === 30) marks.push([f.k - 174, 'Остановка'])
        } else idle = 0
        if (mark?.x !== marker?.x || mark?.y !== marker?.y) marks.push([f.k, 'Метка'])
        prev = t
        marker = mark
        path.push(t.slice(1, 3))
      }
      if (oreBreaks.length) oreBreaks = oreBreaks.filter((cut) => f.k - cut.tick < breakTicks)
      if (prev)
        scenes.push({
          k: f.k,
          oreBreaks: oreBreaks.length ? oreBreaks.slice(-32) : undefined,
          ores,
          living,
          shots,
          poses: pose ? f.poses : (scenes.at(-1)?.poses ?? [prev]),
          pilots: f.pilots,
          marker: mark,
          loot: pose ? Array.from(loot.values()) : (scenes.at(-1)?.loot ?? Array.from(loot.values())),
          t,
          command,
        })
    }
    if (c.dead) marks.push([c.end, 'Гибель'])
    let settings = draft?.settings ?? {
      goal: m.goal,
      start: c.start + m.at,
      end: c.end,
      only: false,
      options: {},
      target: 64,
    }
    settings.tech = tech
    settings.options ??= {}
    const mobile = matchMedia('(max-width:800px)').matches
    function setStage(stage) {
      $('#toolbar').innerHTML = stages
        .map(
          (label, i) =>
            `<span class="step ${i + 1 === stage ? 'on' : ''}" ${i + 1 === stage ? 'aria-current="step"' : ''}><i>${i + 1 < stage ? cosIcon('check', 15) : i + 1}</i>${label}</span>`,
        )
        .join('')
    }
    function shell(stage, content) {
      const pair = stage === 4
      page(`<main><article>
        <div class="field-title row">
          <h2>${safe(pair ? goals[settings.goal] : m.title)}</h2>
          <span class="badge">${stage === 1 ? 'Запись экспедиции' : pair ? 'Проверка' : 'Учебная копия'}</span>
          <div class="decisions row"></div>
        </div>
        <div class="fields">
          ${Array.from(
            { length: pair ? 2 : 1 },
            (_, i) =>
              `<div class="field">${pair ? '<div class="field-head"></div>' : ''}<canvas></canvas></div>`,
          ).join('')}
        </div>
        <div class="events"></div><div class="bar"></div><footer></footer>
      </article><aside>${content}</aside></main>`)
      d.className = pair ? 'result' : stage === 1 ? 'situation' : 'teaching'
      $('header').insertAdjacentHTML(
        'afterbegin',
        `<button id="all" aria-label="Все записи">${cosIcon('back', 16)} <span>Все записи</span></button>`,
      )
      $('#all').onclick = guard(list)
      setStage(stage)
      const discuss = document.createElement('button')
      discuss.className = 'accent discuss'
      discuss.title = 'Разобрать с ассистентом'
      discuss.innerHTML = cosIcon('spark', 16) + ' Разобрать с ассистентом'
      discuss.onclick = guard(async () => {
        if (discussion) return discussion.close()
        pausePlayback()
        const saved = epoch
        if (!window.openScience) {
          const { setupScience } = await import('../ui/science')
          if (!window.openScience) setupScience(null, true)
        }
        if (!d.open || saved !== epoch || discussion) return
        await window.openScience(
          { type: 'episode', id, label: m.title },
          {
            dock,
            tech,
            offset: () => Number($('footer input').value) - c.start,
            leave: () => d.close(),
          },
        )
      })
      if (migoDiscovered && tech.includes('diagnose') && (stage === 1 || pair)) $('#close').before(discuss)
    }
    function playback(start, end, paint, pair = false) {
      $('footer').innerHTML =
        '<button class="primary" id="play" aria-label="Воспроизвести">▶</button><div class="track"><input aria-label="Позиция записи" type="range" min="' +
        start +
        '" max="' +
        end +
        '" value="' +
        start +
        `"><div class="ticks">${Array.from({ length: 6 }, (_, i) => '<small>' + Number((((end - start + 1) * i) / 300).toFixed(1)) + ' с</small>').join('')}</div></div><output></output><select aria-label="Скорость воспроизведения">` +
        (pair ? [0.5, 1, 2, 5] : [0.25, 0.5, 1, 2])
          .map(
            (v) => '<option value="' + v + '" ' + (v === 1 ? 'selected' : '') + '>' + v + '×</option>',
          )
          .join('') +
        `</select><div class="speeds" role="group" aria-label="Скорость воспроизведения"></div><button id="end" title="В конец" aria-label="В конец">${cosIcon('next', 16)} В конец</button>`
      const slider = $('footer input')
      const speed = $('footer select')
      const buttons = Array.from(speed.options, (option) => {
        const button = document.createElement('button')
        button.textContent = option.textContent
        button.onclick = () => {
          speed.value = option.value
          speed.onchange()
        }
        $('.speeds').append(button)
        return button
      })
      speed.onchange = () =>
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(i === speed.selectedIndex)))
      speed.onchange()
      let running = false,
        last = 0,
        k = start
      function seek(v) {
        k = Math.min(end, Math.max(start, v))
        slider.value = Math.floor(k)
        slider.style.setProperty('--played', (100 * (k - start)) / Math.max(1, end - start) + '%')
        $('output').textContent = fmt((k - start) / 60) + ' / ' + fmt((end - start + 1) / 60) + ' с'
        paint(Math.floor(k))
      }
      function frame(now) {
        if (!running) return
        seek(k + (now - last) * 0.06 * Number(speed.value))
        last = now
        if (k >= end) toggle()
        else raf = requestAnimationFrame(frame)
      }
      function toggle() {
        running = !running
        $('#play').setAttribute('aria-label', running ? 'Пауза' : 'Воспроизвести')
        $('#play').textContent = running ? 'Ⅱ' : '▶'
        cancelAnimationFrame(raf)
        if (running) {
          if (k >= end) seek(start)
          last = performance.now()
          raf = requestAnimationFrame(frame)
        }
      }
      pausePlayback = () => {
        if (running) toggle()
      }
      slider.oninput = () => {
        if (running) toggle()
        seek(+slider.value)
      }
      $('#play').onclick = toggle
      $('#end').onclick = () => seek(end)
      keyboard = (e) => {
        if (e.code === 'Space') {
          e.preventDefault()
          if (e.type === 'keydown' && !e.repeat) toggle()
        }
      }
      resize = () => seek(k)
      return {
        seek(v) {
          if (running) toggle()
          seek(v)
        },
        toggle,
        now: () => Math.floor(k),
      }
    }
    function goTree(node) {
      if (window.speciesTree?.open) {
        d.close()
        window.speciesTree.open(node)
      } else location.assign('./index.html?colony=' + m.version + '&tree=' + node)
    }
    function situation() {
      shell(
        1,
        `<div class="cos-card metrics">
          <div class="cos-title">${cosIcon('hex', 20)}<b>${safe(m.name)} · № ${c.tank} · ${safe(episodeVersion(m))}</b><span id="velocity"></span></div>
          <div id="state">
            <canvas id="portrait" aria-hidden="true"></canvas>
            <div class="vital"><div class="row">Здоровье <b></b></div><div class="cos-meter"><i></i></div></div>
            <div class="vital"><div class="row">Груз <b></b></div><div class="cos-meter segmented"><i></i></div></div>
          </div>
          ${['X', 'Y'].map((k) => `<div class="thrust">Тяга ${k}<div class="cos-meter"><i></i></div><b></b></div>`).join('')}
          <details id="network"><summary>${cosIcon('net', 17)} Сенсоры и сеть</summary><canvas id="signals"></canvas><small>Входы → слои → тяга · бирюзовый плюс, красный минус</small><pre></pre></details>
        </div>
        <div id="lesson" class="cos-card"></div>
        <div class="row actions">
          <button id="pin">${m.pin ? '★ Открепить' : '☆ Закрепить'}</button>
          <button id="parent">${cosIcon('tree', 16)} Исходная версия</button>
        </div>
        <details class="meta"><summary>${cosIcon('edit', 15)} Название и заметка</summary><input maxlength="64" aria-label="Название" value="${safe(m.title)}"><textarea aria-label="Заметка" maxlength="500">${safe(m.note)}</textarea><button id="update">Сохранить</button></details>
        <p>${safe(m.result?.summary)}</p>`,
      )
      preview($('#portrait'), spec)
      if (migoDiscovered && import.meta.env?.VITE_NEURO_ANALYSIS !== 'off') {
        const functions = document.createElement('button')
        functions.className = 'accent'
        functions.innerHTML = cosIcon('net', 16) + ' Функции сети'
        functions.onclick = guard(async () => {
          pausePlayback()
          const currentPage = epoch
          const { inspectNetwork } = await import('../analysis/monitor')
          if (!d.open || currentPage !== epoch || !functions.isConnected) return
          await inspectNetwork(
            { uid, tech, online: true, node: m.parent, clip: c, episode: id },
            {
              start: settings.start,
              end: settings.end,
              goal: settings.goal === 'free' ? 'home' : settings.goal,
            },
          )
        })
        $('#network').after(functions)
      }
      if (m.result) {
        const child = document.createElement('button')
        child.textContent = 'Результат в древе ↗'
        child.onclick = () => goTree(m.result.child)
        $('aside').append(child)
      }
      $('#parent').onclick = () => goTree(m.parent)
      $('#update').onclick = guard(async () => {
        m = await api('edit', id, { title: $('.meta input').value, note: $('textarea').value })
        situation()
      })
      $('#pin').onclick = guard(async () => {
        m = await api('edit', id, { pin: !m.pin })
        situation()
      })
      const vitals = Array.from(d.querySelectorAll('.vital'))
      const thrust = Array.from(d.querySelectorAll('.thrust'))
      const p = playback(c.start, c.end, (k) => {
        const s = scenes.findLast((x) => x.k <= k) ?? scenes[0]
        if (!s) return
        field($('canvas'), c, s, path, '#84bcff')
        const [, a, obs, mem] = s.command ?? []
        $('#velocity').textContent = fmt(s.t[6]) + ' ед/с'
        for (const [i, v] of [s.t[5], s.t[4] + (s.t[8] ?? 0)].entries()) {
          vitals[i].querySelector('b').textContent =
            i && s.t[8] ? fmt(s.t[4]) + ' ◆ + ' + sampleAmount(s.t[8]) + ' / 12' : fmt(v) + (i ? ' / 12 ◆' : ' HP')
          vitals[i].querySelector('i').style.width =
            Math.min(100, Math.max(0, (100 * v) / (i ? 12 : 100))) + '%'
          const x = a?.[i] ?? 0
          const row = thrust[i]
          row.querySelector('b').textContent = a ? (x > 0 ? '+' : '') + x.toFixed(2) : '—'
          row.classList.toggle('negative', x < 0)
          row.querySelector('i').style.width = Math.min(1, Math.abs(x)) * 50 + '%'
        }
        if (obs) {
          const f = forward(brain, obs, mem ?? undefined)
          network($('#signals'), brain, f)
          $('pre').textContent =
            spec.wires.map((i) => signalInfo(i, spec.kit?.source).label + '  ' + obs[i].toFixed(2)).join('\n') +
            '\n' +
            f.layers
              .map((l, i) => 'Слой ' + (i + 1) + ' · ' + Array.from(l.y, (x) => x.toFixed(2)).join('  '))
              .join('\n')
        }
      })
      for (const [label, step] of [
        ['‹ Решение', -1],
        ['Решение ›', 1],
        ...marks.map(([k, label]) => [label + ' ' + fmt((k - c.start) / 60), k + 2]),
      ]) {
        const b = document.createElement('button')
        b.textContent = label
        b.onclick = () =>
          p.seek(
            step === -1
              ? (decisions.findLast((x) => x < p.now()) ?? c.start)
              : step === 1
                ? (decisions.find((x) => x > p.now()) ?? c.end)
                : step - 2,
          )
        $(Math.abs(step) === 1 ? '.decisions' : '.events').append(b)
      }
      p.seek(settings.start)
      const box = $('#lesson')
      if (mobile || c.format !== 1 || !scenes.length) {
        box.textContent =
          c.format !== 1
            ? 'Старая версия физики · только просмотр'
            : mobile
              ? 'Продолжи урок на ПК в «Эпизодах».' + (guest ? ' Сначала привяжи логин в аккаунте.' : '')
              : 'Слишком короткая запись'
        return
      }
      if (!tech.includes('learning')) {
        box.innerHTML =
          '<p>Запись и просмотр доступны. Для показа и сравнения открой «Обучение».</p><button id="unlock">К исследованию · 200 ◆</button>'
        $('#unlock').onclick = () => {
          d.close()
          sessionStorage.setItem(
            (location.origin === 'http://localhost:4181' ? 'terrain-v2-' : '') + 'focusTech',
            'learning',
          )
          document.getElementById('openTech').click()
        }
        if (draft) {
          const save = document.createElement('button')
          save.textContent = 'Сохранить прежний черновик в древе'
          save.onclick = guard(async () => {
            if (confirm('Навыки старого черновика не проверены. Сохранить?'))
              goTree(
                (
                  await api(
                    'save',
                    m.parent,
                    {
                      model: draft.model,
                      origin: 'training',
                      request: crypto.randomUUID(),
                      training: { risk: true, summary: 'Старый черновик без проверки' },
                    },
                    'library',
                  )
                ).id,
              )
          })
          box.append(save)
        }
        return
      }
      box.innerHTML =
        heading('aim', 'Цель урока') +
        '<select id="goal" aria-label="Цель урока">' +
        Object.entries(goals)
          .filter(([g]) => g !== 'marker' || (spec.wires.includes(87) && scenes.some((s) => s.marker)))
          .map(([g, label]) => '<option value="' + g + '">' + label + '</option>')
          .join('') +
        '</select><div id="interval"></div><details><summary>Настроить урок</summary><label id="threshold">Цель, ед. <input type="number" min="1" max="4096"></label><label><input id="only" type="checkbox"> Только выбранному</label><small>По умолчанию новая сеть у всех твоих юнитов этой версии.</small><label><input id="mirror" type="checkbox"> Отражения</label><label><input id="rotate" type="checkbox"> Повороты</label><p>В уроке другие игроки повторяют команды, столкновения могут изменить траектории.</p></details><div id="methods"></div><button class="primary" id="show">' +
        cosIcon('play', 16) +
        ' Показать решение →</button>'
      $('.bar').innerHTML =
        `<span class="legend">Путь в экспедиции</span><button class="accent" id="begin">${cosIcon('flag', 16)} Начать отсюда</button><button id="until">Конец здесь</button>`
      function interval() {
        explain()
        $('#interval').textContent =
          'От ' +
          fmt((settings.start - c.start) / 60) +
          ' до ' +
          fmt((settings.end - c.start + 1) / 60) +
          ' с'
        $('#threshold').hidden = !['escape', 'marker', 'collect', 'detour'].includes(settings.goal)
        $('#threshold input').value = settings.target
        $('#show').disabled = !decisions.some((k) => k >= settings.start && k <= settings.end)
        if ($('#show').disabled) $('#interval').textContent += ' · нет решений в отрезке'
      }
      const hint = document.createElement('small')
      $('#interval').before(hint)
      function explain() {
        hint.textContent = {
          escape: 'Отъедь на ' + settings.target + ' ед. и двигайся непрерывно 2 с.',
          home: 'Разгрузи юнит на своей базе.',
          collect:
            'Подбери ' +
            settings.target +
            ' ед. груза за этот отрезок. Весь груз учитывается вместе.',
          find: 'Подбери груз дальше начального радиуса обзора.',
          marker: 'Приблизься к метке на ' + settings.target + ' ед.',
          detour: 'Стань ближе к базе на ' + settings.target + ' ед. без остановки на последние 3 с.',
          survive: 'Сохрани хотя бы 1 HP до конца отрезка.',
          free: 'Сравни траектории и показатели без оценки победы.',
        }[settings.goal]
      }
      $('#goal').value = settings.goal
      $('#goal').onchange = (e) => {
        settings.goal = e.target.value
        settings.target = { marker: 40, collect: 1 }[settings.goal] ?? 64
        interval()
      }
      $('#begin').onclick = () => {
        settings.start = Math.min(settings.end, p.now())
        interval()
      }
      $('#until').onclick = () => {
        settings.end = Math.max(settings.start, p.now())
        interval()
      }
      $('#threshold input').onchange = (e) => {
        settings.target = Math.max(1, Math.min(4096, +e.target.value))
        interval()
      }
      const rules = symmetry(spec)
      const rotationNote = document.createElement('small')
      $('#rotate').closest('label').after(rotationNote)
      function showTransforms() {
        const o = plan(settings.options, tech)
        $('#rotate').checked = !rules.rotationBlock && o.rotate
        $('#mirror').checked = !rules.mirrorBlock && o.mirror
        rotationNote.textContent = symmetryHint(rules, o.rotate, o.mirror)
      }
      controls(
        $('#methods'),
        tech,
        spec.hidden,
        settings.options,
        (o) => {
          settings.options = o
          showTransforms()
        },
        Object.fromEntries((draft?.history ?? []).map((h) => [h.id, h.items.length])),
      )
      if (tech.includes('exams')) {
        const exam = document.createElement('button')
        exam.textContent = m.exam
          ? '★ Снять обязательную проверку · ' + goals[m.exam.goal]
          : '☆ Сделать проверкой вида'
        exam.onclick = guard(async () => {
          if (!m.exam && settings.goal === 'free') throw Error('Сначала выбери измеримую цель урока')
          m = await api('exam', id, {
            remove: !!m.exam,
            start: settings.start - c.start,
            end: settings.end - c.start,
            goal: settings.goal,
            target: settings.target,
            only: settings.only,
          })
          situation()
        })
        box.append(exam)
      }
      for (const k of ['only', 'mirror', 'rotate']) {
        const el = $('#' + k)
        el.disabled =
          k !== 'only' &&
          (!tech.includes(k) || !!(k === 'mirror' ? rules.mirrorBlock : rules.rotationBlock))
        if (k === 'only') el.checked = settings.only
        el.onchange = () => {
          if (k === 'only') settings.only = el.checked
          else settings.options[k] = el.checked
          showTransforms()
        }
      }
      showTransforms()
      interval()
      $('#show').onclick = () => lesson(false)
      if (draft) {
        box.insertAdjacentHTML(
          'beforeend',
          '<p>Черновик на устройстве · ' +
            draft.count +
            ' примеров</p><button id="again">Сравнить</button> <button id="reset">Сбросить обучение</button>',
        )
        $('#again').onclick = () => lesson(true)
        $('#reset').onclick = guard(async () => {
          if (confirm('Вернуть исходные веса?')) {
            draft = null
            await local(key, null)
            situation()
          }
        })
      }
    }

    function lesson(compare) {
      shell(
        compare ? 3 : 2,
        '<strong>' +
          goals[settings.goal] +
          '</strong><h2 id="message">Готовим копию…</h2><p>WASD или стрелки — тяга. Q и E — поворот. Пробел — старт и пауза.</p>' +
          (c.world.worldId
            ? '<p>Если команды подключены, удерживай B для распила, Shift+B для половины мощности, G для подбора, F для лечения, V для рывка и X для выстрела.</p>'
            : '') +
          '<label><input id="ghost" type="checkbox" checked> Путь из экспедиции</label><button id="restart">Начать заново</button><button id="back">← К записи</button>',
      )
      const token = epoch
      $('#back').onclick = situation
      $('#restart').onclick = () => lesson(false)
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
      worker.postMessage({
        op: compare ? 'compare' : 'show',
        clip: c,
        settings: { ...settings, history: draft?.history },
        model: draft?.model,
      })
      let paused = true
      const msg = (s) => ($('#message').textContent = s)
      const error = (s) => {
        msg(s)
        worker?.terminate()
        keyboard = () => {}
        $('footer').replaceChildren()
      }
      worker.onerror = (e) => error(e.message)
      const activePath = []
      worker.onmessage = ({ data: r }) => {
        if (token !== epoch) return
        if (r.stage === 'error') return error(r.message)
        if (r.stage === 'ready') {
          const scene = scenes.findLast((x) => x.k <= settings.start) ?? scenes[0]
          field($('canvas'), c, scene, path, '#84bcff')
          msg('Ты управляешь копией')
          $('footer').innerHTML =
            '<button class="primary" id="start">Старт · пробел</button><span class="grow"></span><button disabled id="finish">Завершить показ</button>'
          $('#start').onclick = () => {
            paused = !paused
            $('#start').textContent = paused ? 'Продолжить' : 'Пауза'
            worker.postMessage({ op: 'pause' })
          }
          $('#finish').onclick = () => worker.postMessage({ op: 'finish' })
          keyboard = (e) => {
            if (
              ![
                'Space',
                'KeyD',
                'KeyS',
                'KeyA',
                'KeyW',
                'KeyQ',
                'KeyE',
                'KeyV',
                'KeyB',
                'KeyG',
                'KeyF',
                'KeyX',
                'ShiftLeft',
                'ArrowLeft',
                'ArrowUp',
                'ArrowDown',
                'ArrowRight',
              ].includes(e.code)
            )
              return
            e.preventDefault()
            if (e.repeat) return
            keys[e.code] = e.type === 'keydown'
            if (e.code === 'Space' && keys.Space) $('#start').click()
            const down = (a, b) => Number(!!(keys[a] || keys[b]))
            worker.postMessage({
              op: 'keys',
              control: {
                fx: down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft'),
                fy: down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp'),
                turn: down('KeyE') - down('KeyQ'),
                boost: !!keys.KeyV,
                drill: !!keys.KeyB,
                pickup: !!keys.KeyG,
                heal: !!keys.KeyF,
                fire: !!keys.KeyX,
                drillPower: keys.ShiftLeft ? 0 : 1,
              },
            })
          }
        }
        if (r.stage === 'show') {
          const s = r.frame
          activePath.push([s.x, s.y])
          field($('canvas'), c, s, $('#ghost').checked ? path : activePath, '#ffc06c')
          $('footer span').textContent =
            fmt((s.k - settings.start) / 60) + ' с · ' + r.count + ' примеров'
          $('#finish').disabled = !r.count
        }
        if (r.stage === 'learn' || r.stage === 'pair') {
          keyboard = () => {}
          $('footer').textContent = 'Локальный эксперимент · экспедиция продолжается'
          msg(
            r.stage === 'learn'
              ? 'Обучение · ' + r.done + ' / ' + plan(settings.options, tech).steps
              : 'Сравниваем два прогона…',
          )
          if (!$('#toolbar .step:nth-child(3).on')) setStage(3)
        }
        if (r.stage === 'result') {
          const history = draft?.history ?? []
          if (r.count) history.push({ id: (history.at(-1)?.id ?? 0) + 1, items: r.items })
          draft = {
            history: history.slice(-8),
            model: r.model,
            settings: { ...settings },
            count: (draft?.count ?? 0) + r.count,
          }
          result(r.before, r.after, r.items ?? history.at(-1)?.items)
          local(key, draft).catch(() =>
            alert('Не удалось записать черновик на устройство. Сохрани версию до выхода.'),
          )
        }
      }
    }
    function result(a, b, items, cached, choice) {
      const short = settings.goal === 'escape' && settings.end - settings.start < 119
      const title =
        settings.goal === 'free'
          ? 'Свободное сравнение'
          : short
            ? 'Мало времени для проверки'
            : a.ok !== b.ok
              ? b.ok
                ? 'Цель достигнута'
                : 'Стало хуже'
              : !Number.isFinite(b.score - a.score) ||
                  Math.abs(b.score - a.score) <= Math.max(0.0001, Math.abs(a.score) * 0.05)
                ? 'Без заметных изменений'
                : b.score > a.score
                  ? 'Есть прогресс'
                  : 'Стало хуже'
      const summary =
        goals[settings.goal] +
        ' · ' +
        title +
        ' · ' +
        draft.count +
        ' примеров · доставка ' +
        fmt(a.delivered) +
        ' → ' +
        fmt(b.delivered)
      const stats = {
        far: 'От старта, макс.',
        idle: 'Простой, с',
        picked: 'Собрано, ед. груза',
        delivered: 'Доставлено, ед. груза',
        hp: 'Здоровье, HP',
      }
      const mainMetric = {
        escape: 'far',
        home: 'delivered',
        collect: 'picked',
        survive: 'hp',
        find: 'picked',
      }[settings.goal]
      const warning = title === 'Стало хуже' || short
      shell(
        4,
        `<div class="cos-card outcome">
          ${heading('flag', goals[settings.goal])}
          <div class="verdict ${warning ? 'caution' : ''}"><h2>${title}</h2>${message(settings.goal, a, b, short)}</div>
          <table><thead><tr><th>Показатель</th><th>До</th><th>После</th></tr></thead><tbody>
          ${Object.entries(stats)
            .map(
              ([k, label]) =>
                `<tr class="${mainMetric === k ? 'major' : ''}"><th>${label}</th><td>${fmt(a[k])}</td><td class="${fmt(a[k]) === fmt(b[k]) ? '' : b[k] > a[k] !== (k === 'idle') ? 'on' : 'warn'}">${fmt(b[k])}</td></tr>`,
            )
            .join('')}
          </tbody></table>
          <small class="trial-label">Примеров в уроке · ${draft.count}　Проверка без обучения</small>
          <div class="return-check" hidden>
            <div class="row"><span>Возврат на базу</span><b></b></div>
            <div class="cos-meter"><i></i></div>
          </div>
          <div class="more row"><button id="allStats">${cosIcon('chart', 16)} Все показатели</button><button id="checks">${cosIcon('check', 16)} Проверки</button></div>
        </div>
        <div class="cos-card results">
          ${heading('pulse', 'Проверка навыков')}
          <small>Проценты показывают, какую долю изменений урока оставляем. При 50% сохраняется половина каждой правки к весам сети.</small>
          <div id="audit"></div>
          <label><input id="solo" type="checkbox"> Только выбранному</label>
          <button class="primary" id="retry">${cosIcon('history', 16)} Повторить показ</button>
          <button id="save">${cosIcon('save', 16)} Сохранить новую версию</button>
          <p>Появится ветка в «Моих видах». Публикация и экспедиция останутся прежними.</p>
        </div>
        <div class="row actions"><button id="record">← К записи</button><button id="pairPin">${m.pin ? '★ Открепить' : '☆ Закрепить'}</button></div>`,
      )
      $('.field-title .badge').textContent = title
      $('.field-title .badge').classList.toggle('warn', warning)
      $('.outcome').classList.toggle('compact', !!mainMetric)
      $('#allStats').hidden = !mainMetric
      $('#allStats').onclick = () => {
        const compact = $('.outcome').classList.toggle('compact')
        $('#allStats').innerHTML = cosIcon('chart', 16) + (compact ? 'Все показатели' : 'Свернуть')
      }
      $('#checks').onclick = () => $('.results').scrollIntoView({ block: 'start' })
      $('#pairPin').onclick = guard(async () => {
        m = await api('edit', id, { pin: !m.pin })
        $('#pairPin').textContent = m.pin ? '★ Открепить' : '☆ Закрепить'
      })
      $('#solo').checked = settings.only
      $('#solo').onchange = () => {
        settings.only = !settings.only
        lesson(true)
      }
      $('#retry').onclick = () => lesson(false)
      $('#record').onclick = situation
      const request = crypto.randomUUID()
      $('#save').onclick = guard(async () => {
        if (!draft.training && !confirm('Проверка не завершена. Сохранить без проверки?')) return
        if (draft.training?.risk && !confirm('Есть риск потери навыков. Всё равно сохранить?')) return
        const button = $('#save')
        button.disabled = true
        try {
          const child = await api(
            'save',
            m.parent,
            {
              model: draft.model,
              origin: 'training',
              request,
              training: draft.training ?? { risk: true, summary: 'Без проверки' },
            },
            'library',
          )
          if (child.id === m.parent) throw Error('Веса не изменились. Попробуй другой показ.')
          m = await api('link', id, { child: child.id, goal: settings.goal, summary })
          button.textContent = '✓ Открыть в древе →'
          button.onclick = () => goTree(child.id)
        } finally {
          button.disabled = false
        }
      })
      const host = $('#audit')
      function showDelivery(r) {
        const { before, after, total } = r.delivery
        const score = $('.return-check')
        score.hidden = false
        score.querySelector('b').textContent = `${before} из ${total} → ${after} из ${total}`
        score.querySelector('i').style.width = (100 * after) / total + '%'
        score.classList.toggle('drop', after < before)
        score.style.setProperty('--tests', total)
      }
      const select = (r) => {
        draft.model = r.model
        draft.training = r.training
        local(key, draft).catch(() => alert('Не удалось записать черновик'))
        result(a, r.after, items, host, r)
      }
      if (cached) {
        host.replaceWith(cached)
        showDelivery(choice)
        $('#save').textContent = 'Сохранить · ' + draft.training.summary.split(' · ')[0]
      } else {
        worker = runAudit(
          host,
          { base: c.models[actor.version], model: draft.model, clip: c, settings, tech, family, items },
          select,
          (r) => {
            draft.training = r.training
            showDelivery(r)
          },
        )
      }
      const paths = [a, b].map((run) => run.frames.map((x) => [x.x, x.y]))
      $('.bar').innerHTML =
        '<label><input id="overlay" type="checkbox"> Совместить пути</label><span class="legend">До</span><span class="legend after">После</span>'
      const overlay = $('#overlay')
      function pairHeadings() {
        d.querySelectorAll('.field-head').forEach((el, i) => {
          const run = i ? b : a
          const status = run.ok ? cosIcon('check', 13) + ' Цель достигнута' : 'Цель не достигнута'
          el.innerHTML = overlay.checked
            ? 'Оба пути'
            : (i ? 'После' : 'До') +
              (run.ok === null ? '' : `<span class="badge ${run.ok ? '' : 'warn'}">${status}</span>`)
        })
      }
      pairHeadings()
      overlay.onchange = () => {
        pairHeadings()
        $('.field').hidden = overlay.checked
        resize()
      }
      const p = playback(
        settings.start,
        settings.end,
        (k) => {
          const pair = [a, b].map((run) => run.frames.findLast((s) => s.k <= k) ?? run.frames[0])
          const center = [pair[0].x, pair[0].y]
          d.querySelectorAll('.field canvas').forEach((canvas, i) => {
            if (i === 0 && overlay.checked) return
            field(
              canvas,
              c,
              pair[i],
              paths[i],
              i ? '#57e4ce' : '#83baff',
              Math.hypot(pair[1].x - center[0], pair[1].y - center[1]) < 240 ? center : null,
              overlay.checked ? paths[0] : null,
            )
          })
        },
        true,
      )
      p.seek(settings.start)
      p.toggle()
    }
    situation()
  }
  guard(async () => {
    if (!id) return list()
    const row = (await api('list')).find((x) => x.id === id)
    if (!row) throw Error('Запись недоступна')
    await load(id, row.meta)
    if (discussOnOpen && d.open) $('.discuss')?.click()
  })()
}
