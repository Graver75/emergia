import type { Group } from '../training/population'
import type { Tank, World } from './state'
import type { Spec } from '../brain/net'
const reasons: Record<string, string> = {
  доставка: 'delivery',
  материал: 'material',
  лечение: 'healGain',
  урон: 'hitLoss',
  голод: 'hurt',
  отдача: 'hurt',
  деление: 'split',
  смерть: 'death',
  приманка: 'lure',
  руда: 'ore',
  враг: 'enemy',
  свой: 'friendly',
  промах: 'miss',
  подход_материал: 'approachMaterial',
  подход_руда: 'approachOre',
  от_руды: 'awayOre',
  к_центру: 'domeCenter',
  от_центра: 'domeOff',
  к_материалу: 'aim',
  от_материала: 'aimAway',
  ход_без_куска: 'cruise',
  ход_от_куска: 'cruise',
  уклонение: 'dodgeBullet',
  на_пулю: 'chaseBullet',
}
export const deliveryPreset = {
  searchMax: 0.01,
  aim: 1,
  aimAway: 1,
  approachMaterial: 0,
  cruise: 0,
  material: 1,
  pointMin: 0.01,
  pointProgress: 2,
  delivery: 5,
}
export const drillPreset = {
  approachOre: 0.00055,
  awayOre: 0.00055,
  drillProgress: 0.3,
  ore: 0.5,
  drillIdle: 0.15,
  drillOverheat: 0.5,
  drillFull: 0.5,
}
// Practice, previews and the assistant use the same tables. Zero explicitly overrides a world rule.
export const escortRates = { escortRange: 1, escortPace: 0.4 }
export const mapPresets = {
  pickup: { material: 1, approachMaterial: 0.001 },
  delivery: { delivery: 5, material: 1, pointProgress: 2, pointMin: 0.01 },
  wall: { markerToward: 1, markerLeave: 1 },
  beacon: { markerToward: 1, markerLeave: 1, pointProgress: 2, pointMin: 0 },
}
export function miningRules(collect: boolean, marker: boolean, home: boolean) {
  return {
    ...drillPreset,
    drillFull: home ? drillPreset.drillFull : 0,
    ...(collect && { searchMax: 12, fullPickup: home ? 0.5 : 0, material: deliveryPreset.material }),
    ...(marker && { markerToward: 0.5, markerLeave: 0.5 }),
    ...(home && { pointMin: 12, pointProgress: deliveryPreset.pointProgress, delivery: deliveryPreset.delivery }),
  }
}
export const sections: Record<string, string[]> = {
  Точка: ['pointMin', 'pointProgress', 'delivery'],
  Материал: ['searchMax', 'material', 'fullPickup', 'approachMaterial', 'aim', 'aimAway', 'cruise'],
  Купол: ['domeCenter', 'domeOff'],
  'Руда и пила': Object.keys(drillPreset),
  'Ближний круг': ['dodgeBullet', 'chaseBullet'],
  Действия: ['split', 'friendly', 'enemy', 'miss'],
  Жизнь: ['healGain', 'hurt', 'hitLoss', 'death'],
  Маркер: [
    'markerToward',
    'markerAway',
    'markerAvoid',
    'markerLeave',
    'markerStay',
    'markerRadius',
    'markerBand',
  ],
}
export function requires(spec: Pick<Spec, 'outputs' | 'wires'>, key: string) {
  const has = (...ids: number[]) => ids.some((i) => spec.wires.includes(i))
  const output = (...keys: string[]) => keys.some((k) => spec.outputs.includes(k))
  if (['pointProgress', 'pointMin'].includes(key) && !has(94, 95, 96))
    return 'Нужны расстояние или направление точки'
  if (['searchMax', 'pointMin'].includes(key) && !has(55)) return 'Нужен вход «Груз»'
  if (key.startsWith('marker') && !spec.wires.some((i) => i >= 87 && i < 93)) return 'Подключите маркер'
  if (
    ['searchMax', 'aim', 'aimAway', 'approachMaterial', 'cruise'].includes(key) &&
    !has(3, 10, 17, 63, 72, 81)
  )
    return 'Материал в куполе или круге'
  if (['domeCenter', 'domeOff'].includes(key) && !has(3, 10, 17)) return 'Материал в куполе'
  if ((key === 'approachOre' || key === 'awayOre') && !has(0, 7, 14, 60, 69, 78)) return 'Руда в куполе или круге'
  if (['dodgeBullet', 'chaseBullet'].includes(key) && !has(64, 73, 82)) return 'Пуля в круге'
  if (key === 'split' && !output('divide')) return 'Выход деления'
  if ((key === 'ore' || key.startsWith('drill')) && !output('drill')) return 'Нужна команда «Пила»'
  if (['enemy', 'friendly'].includes(key) && !output('fire', 'bolt'))
    return 'Нет соответствующего действия'
  if (key === 'miss' && !output('fire')) return 'Нет соответствующего действия'
  return ''
}
export function track(g: Group, ticks: number, reason: string, amount: number) {
  const list = (g.stats[reasons[reason] ?? reason] ??= [])
  const second = Math.floor(ticks / 60)
  if (list.at(-1)?.second !== second) {
    if (list.length >= 60) list.shift()
    list.push({ second, count: 0, sum: 0 })
  }
  const row = list.at(-1)!
  row.sum += amount
  row.count++
}
export function totals(g: Group, ticks: number) {
  return Object.fromEntries(
    Object.entries(g.stats).map(([k, rows]) => {
      let count = 0,
        sum = 0
      for (let i = rows.length - 1; i >= 0 && rows[i].second > Math.floor(ticks / 60) - 60; i--) {
        count += rows[i].count
        sum += rows[i].sum
      }
      return [k, { sum, count }]
    }),
  )
}
export function value(w: World, t: Tank, p: Record<string, number>, key: string) {
  return w.groups[t.species].overrides[key] ?? p[key]
}
export function protectedTank(w: World, t: Tank) {
  return w.teacher === t.id && w.lessonSettings.immortal
}
export function receives(w: World, t: Tank) {
  return (
    w.marker.active &&
    (!w.marker.targets || w.marker.targets.includes(t.species)) &&
    t.l.b.s.wires.some((i) => i >= 87 && i < 93)
  )
}
