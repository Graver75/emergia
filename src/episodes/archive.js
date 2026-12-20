import { controls, runAudit } from '../ui/learning'
import { plan } from '../training/method'
import css from './archive.css?inline'
import { field, thumbnail, network } from './field'
import { catalogBase, create, forward } from '../brain/net'
const fmt = (n) => Number(n).toFixed(1)
const safe = (s) => String(s ?? '').replace(/[&<>"']/g, (x) => '&#' + x.charCodeAt(0) + ';')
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
  shadow.innerHTML = '<style>' + css + '</style><dialog aria-label="Эпизоды"></dialog>'
  const d = shadow.querySelector('dialog')
  d.onclose = () => host.remove()
  if (notice) {
    d.className = 'notice'
    d.show()
  } else d.showModal()
  return d
}
export async function capture(tank, uid, tech, guest,discuss=false) {
  const id = crypto.randomUUID()
  const d = modal(true)
  d.textContent = 'Сохраняем последние 30 секунд…'
  try {
    const m = await api('save', id, { tank })
    if(discuss){d.close();location.assign('./index.html?colony='+m.version+'&discuss='+encodeURIComponent(id));return}
    d.innerHTML =
      '<strong>✓ Эпизод сохранён · ' +
      fmt(m.seconds) +
      ' с</strong><b>' +
      safe(m.name) +
      ' · № ' +
      tank +
      ' · ' +
      safe(m.title) +
      '</b><button class="primary">Разобрать в лаборатории →</button><button>Позже</button>'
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
  collect: 'Собрать материал',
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
export function archive(uid, tech, id, guest) {
  const d = modal(),
    $ = (s) => d.querySelector(s)
  let worker,
    raf,
    epoch = 0,
    keys = {},
    keyboard = () => {},
    resize = () => {}
  const stop = () => {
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
      if (!d.open || e.key === 'Escape') return
      e.stopImmediatePropagation()
      if (!/INPUT|TEXTAREA|SELECT/.test(e.composedPath()[0].tagName)) keyboard(e)
    })
  listen('resize', () => resize())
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
    d.innerHTML =
      '<header><b>◈ Эпизоды</b><div class="grow row" id="toolbar"></div><button id="close">Закрыть ×</button></header>' +
      html
    $('#close').onclick = () => d.close()
  }
  async function list() {
    page('<section class="grid">Загрузка архива…</section>')
    const token = epoch,
      rows = await api('list')
    if (token !== epoch) return
    $('#toolbar').innerHTML =
      '<input placeholder="Поиск по виду и заметкам"><select><option value="">Все версии</option></select><select id="type"><option value="">Все ситуации</option></select><select id="status"><option value="">Все записи</option><option>Закреплённые</option><option>С результатом</option><option>Без результата</option></select><button id="sort">Сначала новые</button><small>' +
      rows.length +
      ' / 30 · ' +
      fmt(rows.reduce((n, r) => n + r.bytes, 0) / 1048576) +
      ' / 100 МБ</small>'
    for (const { meta: m } of rows) {
      if (!Array.from($('select').options).some((o) => o.value === String(m.version)))
        $('select').add(new Option(m.name + ' · v' + m.version, m.version))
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
        card.className = 'card'
        card.innerHTML =
          '<canvas></canvas><strong>' +
          safe(m.name) +
          ' · v' +
          m.version +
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
      if (!section.children.length)
        section.innerHTML = rows.length
          ? 'Нет совпадений'
          : '<div class="card"><strong>Сохрани первую ситуацию</strong>На карте открой «Монитор роя», выбери своего танчика и нажми «Сохранить последние 30 с». Экспедиция продолжится.</div>'
    }
    $('#toolbar').oninput = draw
    let reverse = false
    $('#sort').onclick = () => {
      reverse = !reverse
      rows.reverse()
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
      idle = 0
    for (const f of c.frames) {
      if (f.ids) loot.clear()
      for (const [id, x, y] of f.loot ?? [])
        if (x == null) loot.delete(id)
        else loot.set(id, [x, y])
      const row = f.commands.find((v) => v[0] === c.tank)
      if (row) command = row
      if (f.k < c.start) {
        prev = f.poses.find((x) => x[0] === c.tank) ?? prev
        continue
      }
      if (row) decisions.push(f.k)
      const pose = f.poses.find((x) => x[0] === c.tank)
      if (!pose && f.k !== c.start && !row) continue
      const t = pose ?? prev
      if (!t) continue
      const mark = f.marks[actor.owner]
      if (pose) {
        if (prev && prev[4] !== t[4]) marks.push([f.k, t[4] > prev[4] ? 'Подбор' : 'Разгрузка'])
        if ((t[7] && !prev?.[7]) || (prev && prev[5] - t[5] >= 1)) marks.push([f.k, 'Контакт'])
        if (t[6] < 3) {
          if (++idle === 30) marks.push([f.k - 174, 'Остановка'])
        } else idle = 0
        if (mark?.x !== marker?.x || mark?.y !== marker?.y) marks.push([f.k, 'Метка'])
        prev = t
        marker = mark
        path.push(t.slice(1, 3))
      }
      if (prev)
        scenes.push({
          k: f.k,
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
    function shell(stage, content) {
      page(
        '<main><article><div class="fields">' +
          Array.from(
            { length: stage === 4 ? 2 : 1 },
            (_, i) =>
              '<div class="field"><canvas></canvas><b>' +
              (stage === 4 ? ['До', 'После'][i] : stage === 1 ? 'Запись экспедиции' : 'Учебная копия') +
              '</b></div>',
          ).join('') +
          '</div><div class="bar"></div><footer></footer></article><aside>' +
          content +
          '</aside></main>',
      )
      $('#toolbar').innerHTML =
        '<button>← Все записи</button>' +
        ['Ситуация', 'Показ', 'Проверка', 'Результат']
          .map(
            (x, i) =>
              '<span class="' + (stage === i + 1 ? 'on' : '') + '">' + (i + 1) + ' · ' + x + '</span>',
          )
          .join('')
      $('#toolbar button').onclick = guard(list)
    }
    function playback(start, end, paint, pair = false) {
      $('footer').innerHTML =
        '<button id="play">▶</button><input type="range" min="' +
        start +
        '" max="' +
        end +
        '" value="' +
        start +
        '"><output></output><select>' +
        (pair ? [0.5, 1, 2, 5] : [0.25, 0.5, 1, 2])
          .map(
            (v) => '<option value="' + v + '" ' + (v === 1 ? 'selected' : '') + '>' + v + '×</option>',
          )
          .join('') +
        '</select><button id="end">В конец</button>'
      const slider = $('footer input')
      let running = false,
        last = 0,
        k = start
      function seek(v) {
        k = Math.min(end, Math.max(start, v))
        slider.value = k
        $('output').textContent = fmt((k - start) / 60) + ' / ' + fmt((end - start + 1) / 60) + ' с'
        paint(Math.floor(k))
      }
      function frame(now) {
        if (!running) return
        seek(k + (now - last) * 0.06 * Number($('footer select').value))
        last = now
        if (k >= end) toggle()
        else raf = requestAnimationFrame(frame)
      }
      function toggle() {
        running = !running
        $('#play').textContent = running ? 'Ⅱ' : '▶'
        cancelAnimationFrame(raf)
        if (running) {
          if (k >= end) seek(start)
          last = performance.now()
          raf = requestAnimationFrame(frame)
        }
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
        '<strong>' +
          safe(m.name) +
          ' · № ' +
          c.tank +
          ' · v' +
          m.version +
          '</strong><h2>' +
          safe(m.title) +
          '</h2><p id="state"></p><details><summary>Сенсоры и сеть</summary><canvas id="signals"></canvas><small>Входы → слои → тяга · бирюзовый плюс, красный минус</small><pre></pre></details><div id="lesson"></div><details><summary>Название и заметка</summary><input maxlength="64" value="' +
          safe(m.title) +
          '"><textarea maxlength="500">' +
          safe(m.note) +
          '</textarea><button id="update">Сохранить</button></details><button id="pin">' +
          (m.pin ? '★ Открепить' : '☆ Закрепить') +
          '</button><button id="parent">Исходная версия ↗</button><p>' +
          safe(m.result?.summary) +
          '</p>',
      )
      if (m.result) {
        const child = document.createElement('button')
        child.textContent = 'Результат в древе ↗'
        child.onclick = () => goTree(m.result.child)
        $('aside').append(child)
      }
      const discuss=document.createElement('button')
      discuss.textContent='✧ Разобрать с наставником'
      discuss.onclick=()=>{d.close();if(window.openScience)window.openScience({type:'episode',id,label:m.title});else location.assign('./index.html?colony='+m.version+'&discuss='+encodeURIComponent(id))}
      $('aside').prepend(discuss)
      $('#parent').onclick = () => goTree(m.parent)
      $('#update').onclick = guard(async () => {
        m = await api('edit', id, { title: $('details input').value, note: $('textarea').value })
        situation()
      })
      $('#pin').onclick = guard(async () => {
        m = await api('edit', id, { pin: !m.pin })
        situation()
      })
      const p = playback(c.start, c.end, (k) => {
        const s = scenes.findLast((x) => x.k <= k) ?? scenes[0]
        if (!s) return
        field($('canvas'), c, s, path, '#84bcff')
        const [, a, obs, mem] = s.command ?? []
        $('#state').textContent =
          'Груз ' +
          fmt(s.t[4]) +
          ' ◆ · ' +
          fmt(s.t[5]) +
          ' HP · скорость ' +
          fmt(s.t[6]) +
          (a
            ? ' · тяга ' +
              a
                .slice(0, 2)
                .map((x) => x.toFixed(2))
                .join(' / ')
            : '')
        if (obs) {
          const f = forward(brain, obs, mem ?? undefined)
          network($('#signals'), brain, f)
          $('pre').textContent =
            spec.wires.map((i) => catalogBase.wires[i].label + '  ' + obs[i].toFixed(2)).join('\n') +
            '\n' +
            f.layers
              .map(
                (l, i) => 'Слой ' + (i + 1) + ' · ' + Array.from(l.y, (x) => x.toFixed(2)).join('  '),
              )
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
        $('.bar').append(b)
      }
      p.seek(settings.start)
      const box = $('#lesson')
      if (mobile || c.format !== 1 || !scenes.length) {
        box.textContent =
          c.format !== 1
            ? 'Старая версия физики · только просмотр'
            : mobile
              ? 'Продолжи урок на ПК в «Эпизодах».' +
                (guest ? ' Сначала привяжи логин в аккаунте.' : '')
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
        '<label>Цель урока<select id="goal">' +
        Object.entries(goals)
          .filter(([g]) => g !== 'marker' || (spec.wires.includes(87) && scenes.some((s) => s.marker)))
          .map(([g, label]) => '<option value="' + g + '">' + label + '</option>')
          .join('') +
        '</select></label><p id="interval"></p><button id="begin">Начать отсюда</button> <button id="until">Конец здесь</button><details><summary>Настроить урок</summary><label id="threshold">Цель, ед. <input type="number" min="1" max="4096"></label><label><input id="only" type="checkbox"> Только выбранному</label><small>По умолчанию новая сеть у всех твоих танчиков этой версии.</small><label><input id="mirror" type="checkbox"> Отражения</label><label><input id="rotate" type="checkbox"> Повороты</label></details><div id="methods"></div><p>Пунктир — реальный путь. В уроке другие игроки повторяют команды, столкновения могут изменить траектории.</p><button class="primary" id="show">Показать решение →</button>'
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
      $('#interval').after(hint)
      function explain() {
        hint.textContent = {
          escape: 'Отъедь на ' + settings.target + ' ед. и двигайся непрерывно 2 с.',
          home: 'Разгрузи танчик на своей базе.',
          collect: 'Подбери ' + settings.target + ' ◆ за этот отрезок.',
          find: 'Подбери материал дальше начального радиуса обзора.',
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
      controls(
        $('#methods'),
        tech,
        spec.hidden,
        settings.options,
        (o) => {
          settings.options = o
          for (const k of ['rotate', 'mirror']) $('#' + k).checked = plan(o, tech)[k]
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
        el.disabled = k !== 'only' && !tech.includes(k)
        el.checked = k === 'only' ? settings.only : plan(settings.options, tech)[k]
        el.onchange = () => {
          if (k === 'only') settings.only = el.checked
          else settings.options[k] = el.checked
        }
      }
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
          '</strong><h2 id="message">Готовим копию…</h2><p>WASD или стрелки — тяга. Q и E — поворот, если он доступен. Пробел — старт и пауза.</p><label><input id="ghost" type="checkbox" checked> Путь из экспедиции</label><button id="restart">Начать заново</button><button id="back">← К записи</button>',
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
          $('#toolbar')
            .querySelectorAll('span')
            .forEach((el, i) => el.classList.toggle('on', i === 2))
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
    function result(a, b, items, cached) {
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
      shell(
        4,
        '<strong>' +
          goals[settings.goal] +
          '</strong><h2 class="' +
          (title === 'Стало хуже' ? 'warn' : 'on') +
          '">' +
          title +
          '</h2><p>' +
          draft.count +
          ' примеров · проверка без обучения</p><pre>' +
          [
            'До → После',
            ...Object.entries({
              far: 'Удаление',
              idle: 'Простой, с',
              picked: 'Собрано',
              delivered: 'Доставлено',
              hp: 'Здоровье',
            }).map(([k, x]) => x + '   ' + fmt(a[k]) + ' → ' + fmt(b[k])),
          ].join('\n') +
          '</pre><div id="audit"></div><label><input id="solo" type="checkbox"> Только выбранному</label><button class="primary" id="save">Сохранить новую версию</button><button id="retry">Повторить показ</button><button id="record">← К записи</button><p>Сохранение добавит ветку в «Мои виды». Текущая публикация и экспедиция останутся прежними.</p>',
      )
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
      const select = (r) => {
        draft.model = r.model
        draft.training = r.training
        local(key, draft).catch(() => alert('Не удалось записать черновик'))
        result(a, r.after, items, host)
      }
      if (cached) {
        host.replaceWith(cached)
        $('#save').textContent = 'Сохранить · ' + draft.training.summary.split(' · ')[0]
      } else {
        worker = runAudit(
          host,
          { base: c.models[actor.version], model: draft.model, clip: c, settings, tech, family, items },
          select,
          (r) => {
            draft.training = r.training
          },
        )
      }
      const paths = [a, b].map((run) => run.frames.map((x) => [x.x, x.y]))
      $('.bar').innerHTML =
        '<label><input id="overlay" type="checkbox"> Совместить пути · голубой до, бирюзовый после</label>'
      const overlay = $('#overlay')
      overlay.onchange = () => {
        $('.field').hidden = overlay.checked
        resize()
      }
      const p = playback(
        settings.start,
        settings.end,
        (k) => {
          const pair = [a, b].map((run) => run.frames.findLast((s) => s.k <= k) ?? run.frames[0])
          const center = [pair[0].x, pair[0].y]
          d.querySelectorAll('canvas').forEach((canvas, i) => {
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
            canvas.nextElementSibling.textContent =
              (overlay.checked ? 'Оба пути' : i ? 'После' : 'До') +
              (overlay.checked || [a, b][i].ok == null
                ? ''
                : [a, b][i].ok
                  ? ' · цель достигнута'
                  : ' · цель не достигнута')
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
  })()
}
