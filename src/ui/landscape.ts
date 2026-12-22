import type { Region } from '../engine/maps'
import type { Point } from '../engine/state'
export const pigments = ['#80b4ce', '#efae47', '#5fdad0', '#bba0fa', '#56db92', '#67baff']
export const descriptions = [
  'Мелкие скопления материала',
  'Ветвистые залежи руды',
  'Узкие проходы для малых корпусов',
  'Залы и тоннели внутри породы',
  'Быстрое восстановление материала вдали от баз',
  'Минеральные островки и проливы',
]
type C = CanvasRenderingContext2D
const hash = (n: number) => {
  const a = Math.sin(n * 12.9898) * 43758.5453
  return a - Math.floor(a)
}
function paint(
  c: C,
  side: number,
  walls: number[],
  areas: Region[],
  ox: number,
  oy: number,
  span: number,
  detail: boolean,
  seamless: boolean,
) {
  c.fillStyle = '#101e2b'
  c.fillRect(ox, oy, span, span)
  for (const z of areas) {
    if (
      !z.outline ||
      z.x + z.r * 1.6 < ox ||
      z.y + z.r * 1.6 < oy ||
      z.x - z.r * 1.6 > ox + span ||
      z.y - z.r * 1.6 > oy + span
    )
      continue
    const tint = pigments[z.kind]
    c.save()
    c.translate(z.x, z.y)
    const path = new Path2D()
    const pts = z.outline
    const last = pts.at(-1)!
    path.moveTo((pts[0].x + last.x) / 2 - z.x, (pts[0].y + last.y) / 2 - z.y)
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length]
      path.quadraticCurveTo(a.x - z.x, a.y - z.y, (a.x + b.x) / 2 - z.x, (a.y + b.y) / 2 - z.y)
    }
    path.closePath()
    const g = c.createRadialGradient(0, 0, 0, 0, 0, z.r * 1.42)
    g.addColorStop(0, tint + '38')
    g.addColorStop(0.68, tint + '17')
    g.addColorStop(1, tint + '00')
    c.fillStyle = g
    c.fill(path)
    for (const k of detail ? [1, 0.93, 0.73, 0.51] : [1, 0.76]) {
      c.save()
      c.scale(k, k)
      c.strokeStyle = tint + (k === 1 ? '55' : '26')
      c.lineWidth = (detail ? 1.5 : 3) / k
      c.stroke(path)
      c.restore()
    }
    if (detail) {
      c.clip(path)
      c.fillStyle = tint + '45'
      for (let i = 0; i < z.r * 0.45; i++) {
        const x = (hash(z.x + i) - 0.5) * z.r * 2,
          y = (hash(z.y + i) - 0.5) * z.r * 2
        c.fillRect(x, y, 1.7, 1.7)
      }
    }
    c.restore()
  }
  c.fillStyle = '#b8d7f00d'
  for (let i = 0; i < span; i += 64) {
    c.fillRect(ox + i, oy, 1, span)
    c.fillRect(ox, oy + i, span, 1)
  }
  const n = side / 32,
    solid = new Set(walls)
  const cells = walls.filter(
    (k) =>
      Math.abs((k % n) * 32 - ox - span / 2) <= span / 2 + 64 &&
      Math.abs(Math.floor(k / n) * 32 - oy - span / 2) <= span / 2 + 64,
  )
  const edge = new Path2D(),
    lit = new Path2D()
  for (const k of cells) {
    const x = (k % n) * 32,
      y = Math.floor(k / n) * 32
    c.fillStyle = '#2a3e50'
    c.fillRect(x, y, 32, 32)
    for (const [j, d] of [-n, 1, n, -1].entries()) {
      let neighbor = k + d
      if (j === 1 && x === side - 32) neighbor = seamless ? k + 1 - n : -1
      if (j === 3 && !x) neighbor = seamless ? k - 1 + n : -1
      if (solid.has(seamless ? (neighbor + n * n) % (n * n) : neighbor)) continue
      const p = j === 0 || j === 3 ? lit : edge
      const a = x + (j === 1 || j === 2 ? 32 : 0),
        b = y + (j >= 2 ? 32 : 0)
      p.moveTo(a, b)
      p.lineTo(a + [32, 0, -32, 0][j], b + [0, 32, 0, -32][j])
    }
  }
  // Facets are clipped to the same solid cells that stop the sensors and bodies.
  c.save()
  const mask = new Path2D()
  for (const k of cells) mask.rect((k % n) * 32, Math.floor(k / n) * 32, 32, 32)
  c.clip(mask)
  for (const k of cells) {
    const x = (k % n) * 32 + hash(k) * 32,
      y = Math.floor(k / n) * 32 + hash(k + 51) * 32
    c.beginPath()
    c.moveTo(x - 25, y + 12)
    c.lineTo(x + 18, y - 25)
    c.lineTo(x + 30, y + 22)
    c.closePath()
    c.fillStyle = hash(k * 3) > 0.5 ? '#97bbc319' : '#07111f40'
    c.fill()
    if (detail) {
      c.strokeStyle = '#92b1bf17'
      c.lineWidth = 1
      c.stroke()
    }
  }
  c.lineWidth = 12
  c.strokeStyle = '#08192899'
  c.stroke(edge)
  c.lineWidth = 8
  c.strokeStyle = '#7898a752'
  c.stroke(lit)
  c.restore()
  c.lineWidth = detail ? 2 : 3
  c.strokeStyle = '#456478'
  c.stroke(edge)
  c.strokeStyle = '#89a8b8'
  c.stroke(lit)
}
// Extend only outlines that reach across a map edge. Cached tiles remain
// indexed by the original world coordinates, including in the four corners.
function periodicRegions(areas: Region[], side: number) {
  const result = areas.slice()
  for (const z of areas) {
    if (!z.outline) continue
    for (const x of [-side, 0, side])
      for (const y of [-side, 0, side]) {
        if (!x && !y) continue
        if (
          Math.abs(z.x + x - side / 2) > side / 2 + z.r * 1.6 ||
          Math.abs(z.y + y - side / 2) > side / 2 + z.r * 1.6
        )
          continue
        result.push({
          ...z,
          x: z.x + x,
          y: z.y + y,
          outline: z.outline.map((p) => ({ x: p.x + x, y: p.y + y })),
        })
      }
  }
  return result
}
export function landscapeLayer() {
  let tiles = new Map<string, HTMLCanvasElement>(),
    previous: Region[] | undefined,
    regions: Region[] = [],
    knownWalls: number[] | undefined,
    count = 0,
    signature = ''
  return (ctx: C, areas: Region[], walls: number[], side: number, zoom: number, seamless = false,
    hasTile?: (x: number,y:number)=>boolean) => {
    // On the expedition map walls only get appended as new ground is seen.
    // Don't hash every wall for every frame or invalidate distant cached tiles.
    const sig = side + ':' + seamless + ':' + (hasTile ? 'survey' : walls.join(','))
    if (previous !== areas || signature !== sig || (hasTile && knownWalls !== walls)) {
      tiles.clear()
      previous = areas
      regions = seamless ? periodicRegions(areas, side) : areas
      signature = sig
      knownWalls = walls
    } else if (hasTile && count < walls.length) {
      const n = side / 32
      for (let i=count;i<walls.length;i++) {
        const k=walls[i], x=(k%n)*32, y=Math.floor(k/n)*32
        for (const dx of [-32,0,32]) for(const dy of [-32,0,32]) {
          const a=Math.floor(((x+dx+side)%side)/512)*512
          const b=Math.floor(((y+dy+side)%side)/512)*512
          tiles.delete([a,b,1].join())
          tiles.delete([a,b,0.5].join())
        }
      }
    }
    count = walls.length
    const detail = zoom >= 0.55,
      span = 512,
      scale = detail ? 1 : 0.5
    const tr = ctx.getTransform(),
      left = -tr.e / tr.a,
      top = -tr.f / tr.d
    for (let y = 0; y < side; y += span)
      for (let x = 0; x < side; x += span) {
        if (
          x + span < left ||
          y + span < top ||
          x > left + ctx.canvas.width / tr.a ||
          y > top + ctx.canvas.height / tr.d ||
          (hasTile && !hasTile(x,y))
        )
          continue
        const key = [x, y, scale].join()
        let tile = tiles.get(key)
        if (!tile) {
          tile = document.createElement('canvas')
          tile.width = tile.height = (span + 8) * scale
          const c = tile.getContext('2d')!
          c.scale(scale, scale)
          c.translate(4 - x, 4 - y)
          paint(c, side, walls, regions, x, y, span, detail, seamless)
          if (tiles.size >= 90) tiles.delete(tiles.keys().next().value!)
          tiles.set(key, tile)
        }
        const extent = Math.min(span, side - x),
          height = Math.min(span, side - y)
        ctx.drawImage(tile, 4 * scale, 4 * scale, extent * scale, height * scale, x, y, extent, height)
      }
  }
}
export function veinArt(
  ctx: C,
  ores: { chunks: Point[] }[],
  zoom: number,
  visible: (x: number, y: number) => boolean,
) {
  for (const o of ores)
    for (const p of o.chunks) {
      if (!visible(p.x, p.y)) continue
      const k = hash(p.x + p.y)
      ctx.fillStyle = k > 0.55 ? '#ce8131' : '#ac6328'
      ctx.beginPath()
      ctx.arc(p.x, p.y, 10, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = k > 0.55 ? '#ffc455' : '#ed9f37'
      ctx.beginPath()
      ctx.moveTo(p.x - 8, p.y)
      ctx.lineTo(p.x - 3, p.y - 8)
      ctx.lineTo(p.x + 5, p.y - 6)
      ctx.lineTo(p.x + 8, p.y + 2)
      ctx.lineTo(p.x - 1, p.y + 6)
      ctx.fill()
      if (zoom > 0.55) {
        ctx.fillStyle = '#ffe096'
        ctx.beginPath()
        ctx.moveTo(p.x - 8, p.y)
        ctx.lineTo(p.x - 3, p.y - 8)
        ctx.lineTo(p.x + 5, p.y - 6)
        ctx.lineTo(p.x - 2, p.y - 3)
        ctx.fill()
      }
    }
}
export function station(ctx: C, p: Point, color: string, zoom: number) {
  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.strokeStyle = color
  ctx.fillStyle = color + '20'
  ctx.lineWidth = 1.6 / Math.max(zoom, 0.34)
  ctx.beginPath()
  ctx.arc(0, 0, 40, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3)
    ctx.beginPath()
    ctx.arc(0, 0, 34, 0.1, 0.92)
    ctx.stroke()
  }
  ctx.fillStyle = color
  ctx.beginPath()
  for (let i = 0; i < 6; i++)
    ctx.lineTo(Math.cos((i * Math.PI) / 3) * 12, Math.sin((i * Math.PI) / 3) * 12)
  ctx.fill()
  ctx.fillStyle = '#122938'
  ctx.fillRect(-4, -4, 8, 8)
  ctx.restore()
}
