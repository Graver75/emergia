import './examReplay.css'

const mint = '#58efd5',
  gold = '#ffbb63',
  purple = '#bd9aff'
const clock = (t) =>
  Math.floor(t / 3600) +
  ':' +
  String(Math.floor(t / 60) % 60).padStart(2, '0') +
  ',' +
  Math.floor((t % 60) / 6)
export function playAttempt(raw, title, reason, trial) {
  const { side, scenery, frames } = JSON.parse(raw)
  const end = frames.at(-1).tick
  const dialog = document.createElement('dialog')
  dialog.className = 'examFilm'
  dialog.setAttribute('aria-label', 'Повтор попытки')
  dialog.innerHTML = `<header><div><small>◉　ЗАПИСЬ ПРОВЕРКИ</small><h2></h2></div><button aria-label="Закрыть повтор">✕</button></header>
 <section><canvas></canvas><div class="efHud"></div><button class="efView">◎ Следить</button></section>
 <footer><strong></strong><input type="range" min="0" step="1" value="0" aria-label="Позиция повтора">
 <div class="efBar"><button class="efPlay"></button><time></time>
 <select aria-label="Скорость повтора"><option value=".5">0,5×</option><option selected value="1">1×</option><option value="2">2×</option><option value="5">5×</option><option value="10">10×</option></select>
 <button class="efJump">К сбою</button></div></footer>`
  const $ = (q) => dialog.querySelector(q)
  $('h2').textContent = title
  $('strong').textContent = reason
  const canvas = $('canvas'),
    ctx = canvas.getContext('2d'),
    seek = $('input'),
    play = $('.efPlay')
  seek.max = end
  let tick = 0,
    playing = true,
    follow = false,
    raf,
    stamp
  const actor = trial.actor ?? 0
  const objects = new Map()
  let sceneIndex = -1
  function scene(index) {
    if (index < sceneIndex) {
      objects.clear()
      sceneIndex = -1
    }
    while (sceneIndex < index) {
      const { add, remove } = scenery[++sceneIndex]
      for (const key of remove) objects.delete(key)
      for (const row of add) objects.set(row.join(','), row)
    }
    return objects.values()
  }
  const unit = (f) => f.units.find((u) => u[1] === actor) ?? f.units[0]
  const colors = [mint, '#81baff', purple, '#f3d37e']
  function draw() {
    const W = canvas.width,
      H = canvas.height
    if (!W || !H) return
    const i = Math.min(frames.length - 1, Math.floor(tick / 6)),
      frame = tick >= end ? frames.at(-1) : frames[i]
    const next = frames[i + 1]
    function smooth(a) {
      const b = next?.units.find((t) => t[0] === a[0])
      if (!b || next === frame || Math.hypot(a[2] - b[2], a[3] - b[3]) > side / 2) return a
      const f = (tick - frame.tick) / (next.tick - frame.tick)
      return a.map((v, k) => (k === 2 || k === 3 ? v + (b[k] - v) * f : v))
    }
    const main = unit(frame)
    const focus = main && smooth(main)
    const scale = Math.min(W, H) / (follow ? Math.min(side, 540) : side + 40)
    const x = follow && focus ? focus[2] : side / 2,
      y = follow && focus ? focus[3] : side / 2
    ctx.resetTransform()
    ctx.clearRect(0, 0, W, H)
    ctx.save()
    ctx.translate(W / 2 - x * scale, H / 2 - y * scale)
    ctx.scale(scale, scale)
    ctx.fillStyle = '#102232'
    ctx.fillRect(0, 0, side, side)
    ctx.strokeStyle = '#213949'
    ctx.lineWidth = 1 / scale
    for (let n = 0; n <= side; n += 64) {
      ctx.beginPath()
      ctx.moveTo(n, 0)
      ctx.lineTo(n, side)
      ctx.moveTo(0, n)
      ctx.lineTo(side, n)
      ctx.stroke()
    }
    ctx.strokeStyle = '#487089'
    ctx.strokeRect(0, 0, side, side)
    function circle(x, y, r, color, line = 0) {
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      if (line) {
        ctx.strokeStyle = color
        ctx.lineWidth = line / scale
        ctx.stroke()
      } else {
        ctx.fillStyle = color
        ctx.fill()
      }
    }
    const px = Math.max(1, 1 / scale)
    function label(x, y, text, color) {
      ctx.fillStyle = color
      ctx.font = 'bold ' + 15 / scale + 'px system-ui'
      ctx.textAlign = 'center'
      ctx.fillText(text, x, y)
    }
    for (const [kind, x, y, r] of scene(frame.map)) {
      if (kind === 3) {
        ctx.fillStyle = '#527184'
        ctx.fillRect((x % (side / 32)) * 32, Math.floor(x / (side / 32)) * 32, 32, 32)
      } else if (kind === 4) {
        circle(x, y, 48, mint + '22')
        circle(x, y, 48, mint, 2)
        label(x, y + 48 + 18 / scale, 'База', mint)
      } else if (kind >= 5) circle(x, y, r, ['#f8bc5526', '#4cebaa26', '#68b9ff26'][kind - 5])
      else if (!kind) {
        circle(x, y, 12, '#b56323')
        circle(x, y, 9, gold, 1.5)
      } else circle(x, y, Math.max(5, 3 * px), kind === 2 ? purple : '#ffdd65')
    }
    for (const [x, y, r] of frame.meteors ?? []) {
      circle(x, y, r, '#ff746d33')
      circle(x, y, r, '#ff746d', 2)
    }
    for (const [x, y, t] of frame.enemies ?? []) circle(x, y, t ? 22 : 14, '#ff746d')
    for (const [x, y] of frame.shots ?? []) circle(x, y, 4 * px, '#fff')
    if (frame.marker) {
      const [x, y] = frame.marker
      circle(x, y, 20 * px, purple, 2)
      circle(x, y, 5 * px, purple)
      label(x, y - 26 * px, 'Метка', purple)
    }
    function nose(x, y, a, r, color) {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(a / 1000)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(r, 0)
      ctx.lineTo(-r * 0.64, -r * 0.63)
      ctx.lineTo(-r * 0.38, 0)
      ctx.lineTo(-r * 0.64, r * 0.63)
      ctx.fill()
      ctx.restore()
    }
    if (frame.operator) {
      const [x, y, a] = frame.operator
      circle(x, y, 19 * px, '#84cbff', 2)
      nose(x, y, a, 14 * px, '#84cbff')
      label(x, y - 26 * px, 'Оператор', '#84cbff')
    }
    for (const u of frame.units) {
      const [id, s, x, y, a, hp, cargo, r, saw] = smooth(u),
        color = colors[s % colors.length]
      ctx.beginPath()
      let last
      for (let j = Math.max(0, i - 45); j <= i; j++) {
        const p = frames[j].units.find((v) => v[0] === id)
        if (p) {
          if (!last || Math.hypot(last[2] - p[2], last[3] - p[3]) > side / 2) ctx.moveTo(p[2], p[3])
          else ctx.lineTo(p[2], p[3])
          last = p
        }
      }
      ctx.lineWidth = 3 / scale
      ctx.strokeStyle = color + '99'
      ctx.stroke()
      const size = Math.max(10 * px, r)
      circle(x, y, size, '#082032')
      circle(x, y, size, color, 2)
      if (saw) circle(x, y, size + 6 * px, gold, 3)
      nose(x, y, a, size * 0.86, color)
      label(x, y - size - 7 * px, '№' + (s + 1), color)
    }
    ctx.restore()
    $('.efHud').textContent =
      (main ? '№' + (main[1] + 1) + '　♥ ' + main[5] + '　◆ ' + main[6] : 'Юнит выбыл') +
      '　·　Распилено ' +
      frame.cuts +
      '　·　Сдано ' +
      frame.delivered
    seek.value = tick
    $('time').textContent = clock(tick) + ' / ' + clock(end)
    play.textContent = playing ? 'Ⅱ Пауза' : tick >= end ? '↺ Заново' : '▶ Старт'
  }
  function animate(now) {
    if (stamp != null) tick = Math.min(end, tick + (now - stamp) * 0.06 * Number($('select').value))
    stamp = now
    if (tick >= end) playing = false
    draw()
    if (playing) raf = requestAnimationFrame(animate)
  }
  function seekTo(t, resume = false) {
    cancelAnimationFrame(raf)
    stamp = null
    tick = Math.max(0, Math.min(end, t))
    playing = resume
    draw()
    if (playing) raf = requestAnimationFrame(animate)
  }
  play.onclick = () => seekTo(tick >= end ? 0 : tick, !playing)
  seek.oninput = () => seekTo(+seek.value)
  $('.efView').onclick = (e) => {
    follow = !follow
    e.currentTarget.textContent = follow ? '⊞ Вся карта' : '◎ Следить'
    draw()
  }
  const incident = Math.min(end, (trial.moment?.seconds ?? end / 60) * 60)
  $('.efJump').textContent = incident < end ? 'К событию' : 'К финалу'
  $('.efJump').onclick = () => seekTo(incident - 300, true)
  $('header button').onclick = () => dialog.close()
  dialog.onkeydown = (e) => {
    e.stopPropagation()
    if (e.code === 'Space' && !e.target.matches('button,select')) {
      e.preventDefault()
      play.click()
    }
  }
  dialog.onkeyup = (e) => e.stopPropagation()
  const resize = new ResizeObserver(() => {
    canvas.width = Math.round(canvas.clientWidth * 1.6)
    canvas.height = Math.round(canvas.clientHeight * 1.6)
    draw()
  })
  dialog.onclose = () => {
    playing = false
    cancelAnimationFrame(raf)
    resize.disconnect()
    dialog.remove()
  }
  document.body.append(dialog)
  dialog.showModal()
  resize.observe(canvas)
  seekTo(0, true)
}
