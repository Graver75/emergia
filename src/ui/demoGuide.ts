import type { Snapshot } from '../protocol/snapshot'
import { adaptiveSteps, type DemoLeg } from '../assistant/demoRoute'
import { guide } from '../assistant/sensorGuide'
import { paintTrail } from './demoTrail'

const toggle = document.createElement('button')
toggle.type = 'button'
toggle.id = 'demoGuide'
toggle.hidden = true
toggle.setAttribute('aria-pressed', 'true')
let enabled = true
let leg: DemoLeg | undefined
const caption = document.createElement('b'),
  detail = document.createElement('small')
toggle.append(caption, detail)
function label() {
  const title = enabled ? '◈ ' + (leg?.name ?? '') : '◇ Показать путь'
  const hint = enabled ? (leg?.hint ?? '') : ''
  if (caption.textContent !== title) caption.textContent = title
  if (detail.textContent !== hint) detail.textContent = hint
  toggle.title = enabled ? 'Скрыть подсказку' : 'Показать подсказку'
  toggle.style.setProperty('--beam', enabled && leg ? leg.color : '#9db7cd')
}
toggle.onclick = () => {
  enabled = !enabled
  toggle.setAttribute('aria-pressed', String(enabled))
  label()
  toggle.blur()
}

// Only the teacher's actual decision frame is used. Even when the player can
// see the whole arena, the guide cannot query map objects or the next signal.
export function updateDemoGuide(s: Snapshot) {
  leg = undefined
  const frame = s.telemetry
  const id = s.teacher ?? (s.mode === 'manual' ? s.tanks[0]?.id : undefined)
  const t = frame && id != null && id === frame.id ? s.tanks.find((t) => t.id === id) : undefined
  const course = t && s.courseResults.find((r) => r.active)
  const plan = course ?? s.demoGuide
  const progress = s.lessonProgress
  if (!t || !frame || s.mode === 'frozen' || s.piloting || (!plan && !progress)) {
    if (!toggle.hidden) toggle.hidden = true
    return
  }
  if (!toggle.isConnected) document.getElementById('demonstrate')?.parentElement?.after(toggle)
  const escort = progress && 'escort' in progress ? progress.escort : undefined
  const index = escort?.demoIndex ?? (progress && 'demoIndex' in progress ? progress.demoIndex : 0) ?? 0
  const spec = s.species[t.species].body
  const mining = plan?.goal === 'mining' || plan?.goal === 'ore' || !!escort
  const returning = plan?.goal === 'delivery' || !!plan?.returnHome
  const inputs = frame.inputs
  const signal = (i: number) => inputs.find((r) => r.index === i)?.value
  let step = progress?.steps[index] ?? (progress ? 'done' : '')
  if (course?.adaptive?.replace) {
    const status = course.adaptiveState?.progress
    const rules = course.adaptive.rules.filter(
      (r, i) =>
        !status?.[i]?.satisfied && !status?.[i]?.blocked && (!r.after || status?.[r.after - 1]?.count),
    )
    step = adaptiveSteps({ ...course.adaptive, rules }, t.species)[0] ?? 'unknown'
  } else if (escort?.remaining) step = 'wait'
  else if (!step) {
    if (plan?.goal === 'wall') step = 'marker'
    else if (plan?.followMarker && signal(87) && ((signal(88) ?? 0) * s.arena) / Math.SQRT2 > 40)
      step = 'marker'
    else if (mining) step = 'gather'
    else if (returning) step = 'deliver 1'
    else step = 'collect'
  }
  const tip = guide(
    {
      inputs,
      routes: spec.routes,
      angle: t.angle,
      side: s.arena,
      radius: t.radius,
      kit: spec.kit,
      saw: spec.outputs.includes('drill'),
      escort: s.escort,
      mining,
      returning,
      ring: s.ring,
      dome: s.vision,
    },
    step,
  )
  leg = {
    ...tip,
    kind: step,
    duration: 1,
    points: tip.points.length
      ? [{ x: t.x, y: t.y }, ...tip.points.map((p) => ({ x: t.x + p.x, y: t.y + p.y }))]
      : [],
  }
  toggle.hidden = false
  label()
}

export function paintDemoGuide(ctx: CanvasRenderingContext2D, s: Snapshot, scale: number) {
  if (
    !enabled ||
    !leg?.points.length ||
    scale <= 0 ||
    (s.teacher == null && s.mode !== 'manual') ||
    s.piloting ||
    s.mode === 'frozen'
  )
    return
  ctx.save()
  ctx.scale(1 / scale, 1 / scale)
  paintTrail(ctx, [leg], (x, y) => [x * scale, y * scale], 0, undefined, true)
  ctx.restore()
}
