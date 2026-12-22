import { drawLiving, drawVein } from '../engine/livingRender'
import { setDiscovery } from './discovery'
import type { Point } from '../engine/state'

type Canvas = CanvasRenderingContext2D

type Systems = {
  hp: number
  material: number
  drillHeat?: number
  gunHeat?: number
  drillLocked?: boolean
  gunLocked?: boolean
  healed?: number
}

// Show the actual result separately from the command. Rates are for the
// current physics step, including the last fractional dose.
export function systemsReadout(t: Systems, actions: { key: string; value: number }[]) {
  const rows: [string, string][] = []
  for (const { key, value } of actions) {
    if (key === 'heal') {
      const hp = (t.healed ?? 0) * 60
      rows.push([
        'Лечение',
        hp > 0
          ? '+' + hp.toFixed(1) + ' HP/с · −' + (hp / 15).toFixed(2) + ' ◆/с'
          : value < 0.5
            ? 'выключено'
            : t.hp >= 100
              ? 'здоровье полное'
              : t.material <= 0
                ? 'нет материала в мешке'
                : 'ожидание',
      ])
    }
    if (key === 'fire' || key === 'drill') {
      const drill = key === 'drill'
      const heat = drill ? t.drillHeat : t.gunHeat
      const locked = drill ? t.drillLocked : t.gunLocked
      rows.push([
        drill ? 'Бур' : 'Пушка',
        Math.round(heat ?? 0) + '% · ' + (locked ? 'перегрев' : 'нагрев'),
      ])
    }
  }
  return rows
}

export function spore(ctx: Canvas, x: number, y: number, scale: number, vx = 0, vy = 0) {
  const size = Math.max(6, 3 / scale)
  ctx.save()
  ctx.translate(x, y)
  const speed = Math.hypot(vx, vy)
  if (speed > 0.1) {
    ctx.save()
    ctx.rotate(Math.atan2(vy, vx))
    for (let i = 1; i <= 3; i++) {
      ctx.globalAlpha *= 0.7
      ctx.fillStyle = '#e795ff'
      ctx.beginPath()
      ctx.arc(-size * (1 + (i * speed) / 14), 0, size * (0.37 - i * 0.06), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
  ctx.beginPath()
  ctx.arc(0, 0, size * 2, 0, Math.PI * 2)
  ctx.fillStyle = '#ed81ff35'
  ctx.fill()
  ctx.fillStyle = '#e795ff'
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3)
    ctx.beginPath()
    ctx.arc(size * 0.74, 0, size * 0.36, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#fff0ff'
  ctx.beginPath()
  ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export function fittings(
  ctx: Canvas,
  t: Point & { angle: number },
  radius: number,
  scale: number,
  armor?: string,
  drilling = false,
  healing = false,
) {
  if ((!armor || armor === 'none') && !drilling && !healing) return
  ctx.save()
  ctx.translate(t.x, t.y)
  ctx.rotate(t.angle)
  if (armor && armor !== 'none') {
    ctx.lineWidth = (armor === 'heavy' ? 4 : 2) / scale
    ctx.strokeStyle = '#b8d5ff'
    const half = armor === 'front' ? Math.PI / 3 : Math.PI
    ctx.beginPath()
    ctx.arc(0, 0, radius + 2, -half, half)
    ctx.stroke()
  }
  if (drilling) {
    ctx.strokeStyle = '#ffcb6b'
    ctx.lineWidth = 2 / scale
    ctx.beginPath()
    ctx.arc(0, 0, radius + 8, 0, 2 * Math.PI)
    ctx.setLineDash([4, 3])
    ctx.stroke()
  }
  if (healing) {
    ctx.fillStyle = '#52ffbc'
    ctx.fillRect(-6, -2, 12, 4)
    ctx.fillRect(-2, -6, 4, 12)
  }
  ctx.restore()
}

export function shots(ctx: Canvas, items: number[][] | undefined, scale: number) {
  ctx.save()
  for (const [x, y, vx, vy, enemy] of items ?? []) {
    ctx.strokeStyle = enemy ? '#ff579f' : '#9aeaff'
    ctx.lineWidth = Math.max(2 / scale, 4)
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x - vx * 0.042, y - vy * 0.042)
    ctx.lineTo(x, y)
    ctx.stroke()
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(x, y, Math.max(1 / scale, 2), 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

export function sporeBalance(value = 0, discovered = false) {
  setDiscovery(discovered)
  let row = document.getElementById('sporeBalance')
  if (!discovered) {
    row?.remove()
    return
  }
  const bank = document.getElementById('balance')?.parentElement
  if (!bank) return
  if (!row) {
    row = document.createElement('span')
    row.id = 'sporeBalance'
    row.style.cssText = 'color:#e6a4ff;margin-left:.75em;white-space:nowrap;letter-spacing:.02em'
    row.title = 'Споры Ми-Го на базе · ресурс для исследований'
    bank.append(row)
  }
  row.textContent = '✺ ' + value
}

export const livingView = { drawLiving, drawVein, spore, fittings }
