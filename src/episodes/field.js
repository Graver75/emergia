import {inputColumn} from '../brain/routes'
import { paintPilot } from '../beta/fog'
import { appearance } from '../beta/appearance'
import defaults from '../protocol/defaults.json'
import { geometry } from '../engine/geometry'
import { drawLiving, drawOreBreak, drawVein } from '../engine/livingRender'
import { spore, shots } from '../ui/livingView'
import { fogCell } from '../beta/visibility'
import { observedScene } from './sight'

export function field(canvas, c, frame, path, color, center, overlay) {
  // The analysis worker already projects recorded frames. Standalone
  // laboratory scenarios have neither a tape nor a sight mask.
  const state = c.frames ? observedScene(c, frame) : frame
  const ctx = canvas.getContext('2d'),
    side = c.world.side,
    { delta } = geometry(side)
  const focus = state.poses.find((t) => t[0] === c.tank)
  const [cx, cy] = center ?? (focus ? focus.slice(1, 3) : [state.x, state.y])
  const w = (canvas.width = canvas.clientWidth * devicePixelRatio),
    h = (canvas.height = canvas.clientHeight * devicePixelRatio)
  const scale = Math.min(w, h) / 620
  if (!scale) return
  ctx.translate(w / 2, h / 2)
  ctx.scale(scale, scale)
  const X = (x) => delta(x - cx),
    Y = (y) => delta(y - cy)
  const dot = (x, y, r, fill) => {
    ctx.beginPath()
    ctx.arc(X(x), Y(y), r, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
  }
  ctx.fillStyle = '#040c16'
  ctx.fillRect(-w / scale, -h / scale, (2 * w) / scale, (2 * h) / scale)
  const halfW = Math.min(w / scale, side) / 2
  const halfH = Math.min(h / scale, side) / 2
  function terrain() {
    ctx.fillStyle = state.sight ? '#142e42' : '#081522'
    ctx.fillRect(-halfW, -halfH, 2 * halfW, 2 * halfH)
    for (const z of c.world.terrain?.regions ?? [])
      dot(z.x, z.y, z.r, ['#173240', '#173832', '#162e44', '#252e48', '#34332a'][z.kind] || '#173240')
    ctx.fillStyle = '#729ab81b'
    for (let i = 0; i < side; i += 64) {
      ctx.fillRect(X(i), -side, 1, 2 * side)
      ctx.fillRect(-side, Y(i), 2 * side, 1)
    }
    ctx.fillStyle = '#465f77'
    for (const id of c.world.walls)
      ctx.fillRect(X((id * 32) % side), Y(Math.floor(id / (side / 32)) * 32), 31, 31)
  }
  function shadeTerrain({ first, n, sources, recorded }) {
    // Only permanent terrain persists in the dim layer. Ores can be mined.
    ctx.save()
    ctx.beginPath()
    const left = Math.floor((cx - halfW) / fogCell)
    const right = Math.ceil((cx + halfW) / fogCell)
    for (let j = Math.floor((cy - halfH) / fogCell); j * fogCell < cy + halfH; j++) {
      const row = ((j + n) % n) * n
      let start = left
      for (let i = left; i <= right; i++) {
        if (i < right && first[row + ((i + n) % n)] <= state.k) continue
        if (i > start) ctx.rect(start * fogCell - cx, j * fogCell - cy, (i - start) * fogCell, fogCell)
        start = i + 1
      }
    }
    ctx.clip()
    terrain()
    ctx.fillStyle = '#040c169b'
    ctx.fillRect(-side, -side, 2 * side, 2 * side)
    ctx.restore()

    ctx.beginPath()
    ctx.rect(-halfW, -halfH, 2 * halfW, 2 * halfH)
    ctx.clip()
    for (const circles of [recorded, sources]) {
      ctx.beginPath()
      for (const { x, y, r } of circles) {
        for (let i = -1; i <= 1; i++) {
          const px = X(x) + i * side
          if (Math.abs(px) > halfW + r) continue
          for (let j = -1; j <= 1; j++) {
            const py = Y(y) + j * side
            if (Math.abs(py) > halfH + r) continue
            ctx.moveTo(px + r, py)
            ctx.arc(px, py, r, 0, Math.PI * 2)
          }
        }
      }
      ctx.clip()
    }
  }
  ctx.save()
  if (state.sight) shadeTerrain(state.sight)
  terrain()
  for (const o of state.ores ?? c.world.ores) {
    if (c.world.worldId)
      drawVein(
        ctx,
        o.chunks.map((p) => ({ x: X(p.x), y: Y(p.y) })),
        scale,
      )
    else for (const p of o.chunks) dot(p.x, p.y, 9, '#b58642')
  }
  for (const cut of state.oreBreaks ?? [])
    drawOreBreak(ctx, { x: X(cut.x), y: Y(cut.y), tick: cut.tick }, state.k, scale)
  if (state.living) {
    const project = (p) => ({ ...p, x: X(p.x), y: Y(p.y) })
    const { mobs, nests, meteors } = state.living
    drawLiving(
      ctx,
      {
        mobs: mobs.map((m) => ({ ...project(m), limbs: m.limbs.map(project) })),
        nests: nests.map(project),
        meteors: meteors.map(project),
      },
      state.k,
      scale,
    )
    shots(
      ctx,
      state.shots?.map(([x, y, ...rest]) => [X(x), Y(y), ...rest]),
      scale,
    )
  }
  for (const [x, y, spores] of state.loot) {
    if (spores) spore(ctx, X(x), Y(y), scale)
    else dot(x, y, 3, '#ffd168')
  }
  ctx.restore()
  const base = c.bases[c.actors[c.tank].owner]
  dot(base.x, base.y, 40, '#4de4ce35')
  dot(base.x, base.y, 9, '#4de4ce')
  if (state.marker) dot(state.marker.x, state.marker.y, 8, '#be9aff')
  state.pilots.forEach((op, i) => {
    if (op)
      paintPilot(
        ctx,
        { ...op, x: X(op.x), y: Y(op.y) },
        i === c.actors[c.tank].owner ? '#57e4ce' : '#ff8595',
        scale,
      )
  })
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.setLineDash([6, 5])
  ctx.beginPath()
  let prev
  for (const [x, y] of path) {
    if (!prev || Math.hypot(X(x) - prev[0], Y(y) - prev[1]) > 160) ctx.moveTo(X(x), Y(y))
    else ctx.lineTo(X(x), Y(y))
    prev = [X(x), Y(y)]
  }
  ctx.stroke()
  ctx.setLineDash([])
  if (overlay) {
    ctx.beginPath()
    ctx.strokeStyle = '#82baff'
    for (const [x, y] of overlay) ctx.lineTo(X(x), Y(y))
    ctx.stroke()
  }
  for (const pose of state.poses) {
    const [id, x, y, angle] = pose
    const a = c.actors[id],
      spec = a.spec ?? c.models[a.version].spec
    if (Math.abs(X(x)) > w / scale / 2 + 50 || Math.abs(Y(y)) > h / scale / 2 + 50) continue
    if (id === c.tank) {
      dot(x, y, 25, color)
      dot(x, y, 23, '#0e2031')
    }
    const style = appearance(spec)
    ctx.save()
    window.tankArt.paint(
      ctx,
      { x: X(x), y: Y(y), angle, drillLocked: !!pose[11], sawAngle: pose[13], sawPower: pose[14] },
      style,
      a.spec ? '#ff9b83' : style.color,
      true,
      defaults.snapshot,
    )
    ctx.restore()
  }
}
export function thumbnail(canvas, m) {
  const ctx = canvas.getContext('2d')
  canvas.width = 500
  canvas.height = 180
  ctx.translate(250, 90)
  // A thumbnail only needs the owner's route, unwrapped across the arena seams.
  const { delta } = geometry(m.side)
  const route = [[0, 0]]
  for (let i = 1; i < m.path.length; i++) {
    const [x, y] = route.at(-1)
    route.push([x + delta(m.path[i][0] - m.path[i - 1][0]), y + delta(m.path[i][1] - m.path[i - 1][1])])
  }
  const axis = (i) => route.map((p) => p[i])
  const left = Math.min(...axis(0)),
    right = Math.max(...axis(0))
  const top = Math.min(...axis(1)),
    bottom = Math.max(...axis(1))
  const zoom = Math.min(0.5, 460 / (right - left), 140 / (bottom - top))
  ctx.scale(zoom, zoom)
  ctx.translate(-(left + right) / 2, -(top + bottom) / 2)
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  for (const p of route) ctx.lineTo(...p)
  ctx.strokeStyle = '#153246'
  ctx.lineWidth = 128
  ctx.stroke()
  ctx.strokeStyle = '#52e1ca'
  ctx.lineWidth = 2.5 / zoom
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(...route.at(-1), 5 / zoom, 0, Math.PI * 2)
  ctx.fillStyle = '#ffd168'
  ctx.fill()
}

export function network(canvas, brain, pass) {
  const ctx = canvas.getContext('2d')
  const columns = [
    pass.effective ?? pass.input,
    ...pass.layers.map((l) => l.y),
    pass.mean.map(Math.tanh),
  ]
  const height = Math.max(160, Math.max(...columns.map((c) => c.length)) * 12 + 20)
  canvas.width = 560
  canvas.height = height * 2
  ctx.scale(2, 2)
  const x = (i) => 16 + (i * 248) / (columns.length - 1)
  const y = (i, j) => 10 + ((j + 0.5) * (height - 20)) / columns[i].length
  columns.slice(1).forEach((col, i) => {
    const weights = brain.p[(pass.layers[i]?.k ?? 'policy_mean') + '.weight']
    const xValues = pass.layers[i]?.x ?? pass.h
    col.forEach((v, j) =>
      xValues.forEach((a, k) => {
        const input = inputColumn(brain.s,i,k)
        const contribution = weights[j * xValues.length + k] * a
        if (Math.abs(contribution) < 0.02) return
        ctx.globalAlpha = Math.min(0.85, Math.abs(contribution) * 0.7)
        ctx.strokeStyle = contribution > 0 ? '#64e7cb' : '#ff848c'
        ctx.beginPath()
        ctx.moveTo(x(input == null ? i : 0), y(input == null ? i : 0, input ?? k))
        ctx.lineTo(x(i + 1), y(i + 1, j))
        ctx.stroke()
      }),
    )
  })
  ctx.globalAlpha = 1
  columns.forEach((col, i) =>
    col.forEach((a, j) => {
      ctx.beginPath()
      ctx.arc(x(i), y(i, j), 5, 0, Math.PI * 2)
      ctx.fillStyle = '#132838'
      ctx.fill()
      ctx.strokeStyle = a > 0 ? '#64e7cb' : a < 0 ? '#ff848c' : '#385670'
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x(i), y(i, j), 4 * Math.min(1, Math.abs(a)), 0, Math.PI * 2)
      ctx.fillStyle = ctx.strokeStyle
      ctx.fill()
    }),
  )
}
