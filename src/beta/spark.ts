import {
  bot,
  crystal,
  gem,
  home,
  label,
  landscape,
  pointer,
  route,
  station,
  type Spot,
} from './sparkArt'
import './spark.css'

const scenes = [
  { start: 0, title: 'Знакомство', text: 'Это Искра. Она пока ничего не умеет.' },
  { start: 3.5, title: 'Первая задача', text: 'Искра не знает, как собрать жёлтый кристалл.' },
  { start: 7.5, title: 'Твой пример', text: 'Покажи Искре путь до кристалла и обратно на базу.' },
  { start: 14, title: 'Самостоятельный рейс', text: 'Теперь Искра сама повторяет маршрут.' },
  { start: 20, title: 'Колония', text: 'А теперь представь, что таких роботов у тебя целая колония!' },
]
const duration = 26
const gold = '#ffd164',
  aqua = '#64f2d5'
const outward = [home, { x: 235, y: 113 }, { x: 360, y: 106 }, gem]
const inbound = [gem, { x: 379, y: 225 }, { x: 266, y: 252 }, home]
const distance = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y)
function interpolate(a: Spot, b: Spot, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}
// Follow the recorded polyline at constant speed regardless of pointer event rate.
export function travel(points: Spot[], fraction: number) {
  const lengths = points.slice(1).map((p, i) => distance(p, points[i]))
  let left = Math.max(0, fraction) * lengths.reduce((a, b) => a + b, 0)
  for (const [i, d] of lengths.entries()) {
    if (d && left <= d) return interpolate(points[i], points[i + 1], left / d)
    left -= d
  }
  return points[points.length - 1]
}

export function demo() {
  const get = (id: string) => document.getElementById(id)!
  const canvas = get('sparkMap') as HTMLCanvasElement,
    c = canvas.getContext('2d')!
  const pause = get('sparkPause'),
    teach = get('sparkTeach'),
    caption = get('sparkCaption')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let t = 0,
    last = 0,
    paused = reduced.matches,
    drawing = false,
    returning = false
  let there = outward,
    back = inbound
  const sceneButtons = scenes.map(({ title, start }, i) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.title = title
    b.setAttribute('aria-label', title)
    b.onclick = () => {
      if (drawing) {
        there = outward
        back = inbound
      }
      drawing = false
      t = start
      paused = reduced.matches
      last = 0
    }
    get('sparkScenes').append(b)
    return b
  })
  const restart = () => {
    t = last = 0
    paused = drawing = false
    there = outward
    back = inbound
  }
  get('sparkReplay').onclick = restart
  pause.onclick = () => {
    if (t >= duration) restart()
    else if (drawing) {
      drawing = false
      t = 7.5
      there = outward
      back = inbound
      paused = false
    } else paused = !paused
    last = 0
  }
  teach.onclick = () => {
    if (t >= duration) {
      get('name').focus()
      get('name').scrollIntoView({ block: 'center' })
      return
    }
    if (drawing) {
      drawing = false
      there = outward
      back = inbound
      paused = false
      t = 7.5
      last = 0
      return
    }
    t = 7.5
    drawing = true
    returning = false
    there = [home]
    back = [gem]
  }
  function mark(e: PointerEvent) {
    const box = canvas.getBoundingClientRect()
    const p = {
      x: Math.min(570, Math.max(30, ((e.clientX - box.left) * 600) / box.width)),
      y: Math.min(312, Math.max(38, ((e.clientY - box.top) * 350) / box.height)),
    }
    const line = returning ? back : there,
      target = returning ? home : gem
    if (distance(p, target) < (returning ? 60 : 41)) {
      line.push(target)
      if (!returning) {
        returning = true
        return
      }
      drawing = false
      t = 14
      last = 0
      paused = false
    } else if (distance(p, line[line.length - 1]) >= 7 && line.length < 600) line.push(p)
  }
  canvas.onpointerdown = (e) => {
    if (!drawing || !e.isPrimary || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    mark(e)
  }
  canvas.onpointermove = (e) => {
    if (drawing && canvas.hasPointerCapture(e.pointerId)) mark(e)
  }
  canvas.onpointerup = (e) => {
    if (drawing && canvas.hasPointerCapture(e.pointerId)) mark(e)
  }
  const text = (node: HTMLElement, s: string) => {
    if (node.textContent !== s) node.textContent = s
  }
  let painted = ''
  return (now: number) => {
    if (document.getElementById('sparkTrial')?.hasAttribute('open')) {
      last = 0
      return
    }
    if (!paused && !drawing && last && now - last < 1000 / 40) return
    if (!paused && !drawing && last) t = Math.min(duration, t + Math.min(100, now - last) / 1000)
    last = now
    const key = [
      t,
      paused,
      drawing,
      returning,
      there.length,
      back.length,
      innerWidth,
      innerHeight,
      devicePixelRatio,
    ].join('/')
    if (key === painted) return
    painted = key
    const stage = scenes.reduce((n, s, i) => (t >= s.start ? i : n), 0)
    const current = scenes[stage],
      elapsed = t - current.start,
      done = t >= duration
    const custom = there !== outward
    canvas.classList.toggle('drawing', drawing)
    teach.classList.toggle('finish', done)
    text(teach, done ? 'Создать мою колонию →' : drawing ? 'Показать пример' : 'Показать путь')
    text(pause, done ? 'Повторить' : drawing ? 'Отмена' : paused ? 'Смотреть' : 'Пауза')
    get('sparkReplay').hidden = done
    text(get('sparkStep'), stage + 1 + ' / 5　' + current.title)
    text(
      caption,
      drawing
        ? returning
          ? 'Кристалл у Искры! Теперь верни её на базу слева.'
          : 'Проведи Искру к кристаллу справа или коснись его.'
        : stage === 3 && elapsed >= 3.8
          ? 'Получилось! Теперь она умеет делать это сама.'
          : stage === 3 && custom
            ? 'Искра повторяет твой путь. Посмотри, как она справится!'
            : current.text,
    )
    sceneButtons.forEach((b, i) => {
      const start = scenes[i].start,
        end = scenes[i + 1]?.start ?? duration
      if (i === stage) b.setAttribute('aria-current', 'step')
      else b.removeAttribute('aria-current')
      b.style.setProperty(
        '--part',
        String(Math.min(1, Math.max(i === stage ? 0.1 : 0, (t - start) / (end - start)))),
      )
    })
    const width = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2))
    if (!width) return
    if (canvas.width !== width) {
      canvas.width = width
      canvas.height = Math.round((width * 350) / 600)
    }
    c.setTransform(canvas.width / 600, 0, 0, canvas.height / 350, 0, 0)
    landscape(c)
    const growth = stage === 4 ? Math.min(6, Math.floor(elapsed * 1.35)) : 0
    station(c, t, growth)
    if (stage < 2) {
      const p =
        stage === 0
          ? { x: 310, y: 172 }
          : travel(
              [
                { x: 310, y: 172 },
                { x: 370, y: 228 },
                { x: 406, y: 107 },
                { x: 314, y: 154 },
                { x: 275, y: 110 },
                home,
              ],
              elapsed / 4,
            )
      if (stage === 1) {
        crystal(c, gem, t)
        label(c, { x: gem.x, y: 208 }, 'Кристалл', gold)
      }
      bot(c, p, t, false, gold, stage === 0 ? 1.6 - 0.6 * Math.max(0, elapsed - 2.5) : 1)
      label(c, { x: p.x, y: p.y - (stage === 0 ? 73 : 60) }, stage === 0 ? 'Искра' : '?', gold)
      return
    }
    if (stage === 4) {
      const targets = [gem, { x: 349, y: 64 }, { x: 436, y: 278 }]
      targets.forEach((target, i) => {
        const local = elapsed - i * 0.72
        if (local < 0) return
        const progress = (local % 4.6) / 4.6
        const load = progress >= 0.5
        const pos = interpolate(home, target, load ? 2 - 2 * progress : 2 * progress)
        route(c, [home, target], t, '#64f2d568')
        if (!load) crystal(c, target, t, 0.85)
        bot(c, pos, t, load, [gold, aqua, '#be9eff'][i], Math.min(1, local * 4))
      })
      return
    }
    const show = stage === 2
    const leg = show ? 3 : 1.9
    const carrying = drawing ? returning : elapsed >= leg && elapsed < leg * 2
    const way = drawing ? (returning ? back : there) : elapsed < leg ? there : back
    const p = drawing ? way[way.length - 1] : travel(way, (elapsed - (way === back ? leg : 0)) / leg)
    route(c, there, t, '#ffd164a6')
    if (!drawing || returning) route(c, back, t, '#64f2d5aa')
    if (drawing ? !returning : elapsed < leg) crystal(c, gem, t)
    if (!drawing && elapsed >= 2 * leg) label(c, { x: home.x, y: 93 }, '+1 ◆', aqua)
    bot(c, p, t, carrying)
    if (show && !drawing) pointer(c, { x: p.x + 9, y: p.y + 4 }, t)
  }
}
