import { paintPilot } from '../beta/fog'
import { appearance } from '../beta/appearance'
import defaults from '../protocol/defaults.json'
import { geometry } from '../engine/geometry'
import { drawLiving, drawVein } from '../engine/livingRender'
import { spore, shots } from '../ui/livingView'
export function field(canvas, c, state, path, color, center, overlay) {
  const ctx = canvas.getContext('2d'),
    side = c.world.side,
    { delta } = geometry(side)
  const focus = state.poses.find((t) => t[0] === c.tank)
  const [cx, cy] = center ?? (focus ? focus.slice(1, 3) : [state.x, state.y])
  const w = (canvas.width = canvas.clientWidth * devicePixelRatio),
    h = (canvas.height = canvas.clientHeight * devicePixelRatio)
  const scale = Math.min(w, h) / 620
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
  for (const o of state.ores ?? c.world.ores) {
    if (c.world.worldId)
      drawVein(
        ctx,
        o.chunks.map((p) => ({ x: X(p.x), y: Y(p.y) })),
        scale,
      )
    else for (const p of o.chunks) dot(p.x, p.y, 9, '#b58642')
  }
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
  for (const [id, x, y, angle] of state.poses) {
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
      { x: X(x), y: Y(y), angle },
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
  const [x, y] = m.path[Math.floor(m.path.length / 2)] ?? [0, 0]
  ctx.scale(0.3, 0.3)
  ctx.translate(-x, -y)
  ctx.fillStyle = '#344d60'
  for (const k of m.rocks) ctx.fillRect((k * 32) % m.side, Math.floor(k / (m.side / 32)) * 32, 40, 40)
  ctx.strokeStyle = '#52e1ca'
  ctx.lineWidth = 8
  ctx.beginPath()
  for (const p of m.path) ctx.lineTo(...p)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(...(m.path.at(-1) ?? [0, 0]), 15, 0, Math.PI * 2)
  ctx.fillStyle = '#ffd168'
  ctx.fill()
}

export function network(canvas, brain, pass) {
  const ctx = canvas.getContext('2d')
  const columns = [
    pass.layers[0]?.x ?? pass.input,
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
    col.forEach((v, j) =>
      columns[i].forEach((a, k) => {
        const contribution = weights[j * columns[i].length + k] * a
        if (Math.abs(contribution) < 0.02) return
        ctx.globalAlpha = Math.min(0.85, Math.abs(contribution) * 0.7)
        ctx.strokeStyle = contribution > 0 ? '#64e7cb' : '#ff848c'
        ctx.beginPath()
        ctx.moveTo(x(i), y(i, k))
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
