import type { Snapshot } from '../protocol/snapshot'
import { demoRoute, type DemoRoute, type DemoScene } from '../assistant/demoRoute'
import { distance } from '../assistant/demoPath'
import { paintTrail } from './demoTrail'

const toggle = document.createElement('button')
toggle.type = 'button'
toggle.id = 'demoGuide'
toggle.hidden = true
toggle.setAttribute('aria-pressed', 'true')
let enabled = true
let key = '',
  last = -Infinity,
  index = 0
let route: DemoRoute | undefined

function label() {
  const leg = route?.legs[index]
  toggle.textContent = !enabled ? '◇ Показать путь' : '◈ ' + (leg?.name ?? 'Маршрут недоступен')
  toggle.title = !enabled
    ? 'Показать траекторию'
    : (leg?.hint ?? route?.problem ?? '') + ' Нажми, чтобы скрыть путь.'
  toggle.style.setProperty('--beam', enabled && leg ? leg.color : '#9db7cd')
}
toggle.onclick = () => {
  enabled = !enabled
  toggle.setAttribute('aria-pressed', String(enabled))
  label()
  toggle.blur()
}

// Rendering only. No lesson events, rewards or controls are generated here.
export function updateDemoGuide(s: Snapshot) {
  const shown = !s.piloting && s.mode !== 'frozen' && (s.teacher != null || s.mode === 'manual')
  const t = shown && (s.teacher == null ? s.tanks[0] : s.tanks.find((t) => t.id === s.teacher))
  const course = t && s.courseResults.find((r) => r.active)
  const progress = s.lessonProgress
  if (!t || (!course && !s.demoGuide && !progress)) {
    key = ''
    route = undefined
    toggle.hidden = true
    return
  }
  if (!toggle.isConnected) document.getElementById('demonstrate')?.parentElement?.after(toggle)
  const escort = progress && 'escort' in progress ? progress.escort : undefined
  const step = escort?.demoIndex ?? 0
  const wait = !!escort?.remaining
  const next = [s.env.id, t.id, step, wait].join('/')
  const fresh = key !== next || s.ticks < last
  if (!fresh && (!escort || s.ticks - last < 12)) {
    // Regular lessons keep their original path throughout the demonstration.
    // Highlight the next segment when the player reaches a waypoint.
    if (
      !escort &&
      route &&
      index + 1 < route.legs.length &&
      distance(t, route.legs[index].points.at(-1)!) <= Math.max(t.radius, 10)
    ) {
      index++
      label()
    }
    return
  }
  last = s.ticks
  key = next
  index = 0
  if (escort && (wait || step >= progress!.steps.length)) {
    route = undefined
    toggle.hidden = true
    return
  }
  const plan = course || s.demoGuide
  const scene: DemoScene = {
    side: s.arena,
    walls: s.walls,
    start: { x: t.x, y: t.y },
    radius: t.radius,
    cargo: t.material,
    participant: t.species,
    ore: s.ores.flatMap((o) => o.chunks.map(([x, y]) => ({ x, y }))),
    loot: s.loot.filter((p) => p.kind === 'material' && !p.spores),
    home: s.home,
    marker: s.marker.active ? s.marker : null,
    operator: s.operator,
    goal: plan?.goal,
    returnHome: plan?.returnHome,
    followMarker: plan?.followMarker,
    escort: s.escort,
    adaptive: course ? course.adaptive : undefined,
    steps: escort ? [progress!.steps[step]] : progress?.steps,
  }
  if (escort && scene.steps![0] === 'deliver 12' && scene.cargo < 12) scene.steps = ['remoteCollect']
  route = demoRoute(scene)
  toggle.hidden = !route.legs.length
  if (
    fresh ||
    !toggle.textContent ||
    (enabled && route.legs.length && !toggle.textContent.endsWith(route.legs[0].name))
  )
    label()
}

export function paintDemoGuide(ctx: CanvasRenderingContext2D, s: Snapshot, scale: number) {
  if (
    !enabled ||
    !route ||
    !route.legs.length ||
    scale <= 0 ||
    (s.teacher == null && s.mode !== 'manual') ||
    s.piloting ||
    s.mode === 'frozen'
  )
    return
  ctx.save()
  ctx.scale(1 / scale, 1 / scale)
  paintTrail(ctx, route.legs, (x, y) => [x * scale, y * scale], index, undefined, true)
  ctx.restore()
}
