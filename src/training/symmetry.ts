import type { Spec } from '../brain/net'

// One rigid transform per observation, shared by every tracked object, all
// memory frames and the control vector. Resource IDs and scalar channels stay put.
export const worldPairs = [56, 58, 89, 91, 95, 119, 127, 129] as const
export const ringPairs = [67, 76, 85] as const
export const coneAngles = [6, 13, 20, 27, 34, 41] as const
export function symmetry({ wires, outputs, kit }: Pick<Spec, 'kit' | 'wires' | 'outputs'>) {
  const has = (i: number) => wires.includes(i)
  const paired = (i: number) => has(i) === has(i + 1)
  const fixed = !outputs.includes('turn')
  const mounts = !!kit?.mounts?.some(Boolean)
  const rays = [97, 131, 139].map(start => Array.from({ length: 8 }, (_, i) => has(start + i)))
  const closed = (shift: number) => rays.every(row => row.every((on, i) => on === row[(i + shift) % 8]))
  const mirrorBlock = mounts
    ? 'Боковые модули могут поменяться местами.'
    : !rays.every(row => row.every((on, i) => on === row[(8 - i) % 8]))
      ? 'Для зеркала нужны парные боковые лучи лидара.'
      : ''
  const rotationBlock = !fixed
    ? ''
    : kit?.armor === 'front'
      ? 'Поворот сцены изменил бы защищённую сторону корпуса.'
      : mounts
        ? 'У неподвижного корпуса модули остаются на своих местах.'
        : outputs.some(
              (k) => !['fx', 'fy', 'pickup', 'heal', 'drill', 'drillPower', 'boost'].includes(k),
            )
          ? 'Направленная команда привязана к носу корпуса.'
          : wires.some((i) => i < 42)
            ? 'Купол видит только часть пространства перед юнитом.'
            : !closed(4)
              ? 'Для поворота нужны противоположные лучи лидара.'
              : ''
  // A half turn just flips signs. A quarter turn must also be able to
  // exchange axes. A fixed lidar can only permute existing directions.
  const bothAxes =
    outputs.includes('fx') === outputs.includes('fy') &&
    worldPairs.every(paired) &&
    (!fixed || ringPairs.every(paired))
  const rotation = rotationBlock
    ? 'none'
    : !bothAxes || (fixed && !closed(2))
      ? 'half'
      : fixed && wires.some((i) => (i >= 97 && i <= 106) || (i >= 131 && i<147))
        ? 'quarter'
        : 'free'
  return { fixed, rotation, rotationBlock, mirrorBlock } as const
}

export function symmetryHint(rules: ReturnType<typeof symmetry>, rotate: boolean, mirror: boolean) {
  const parts = []
  if (rules.rotationBlock) parts.push('Без поворотов. ' + rules.rotationBlock)
  else if (rotate)
    parts.push(
      rules.rotation === 'quarter'
        ? 'Повороты с шагом 90°.'
        : rules.rotation === 'half'
          ? 'Доступен разворот на 180°.'
          : 'Повороты на любой угол.',
    )
  if (rules.mirrorBlock) parts.push('Без отражений. ' + rules.mirrorBlock)
  else if (mirror) parts.push('Если важно всегда объезжать с одной стороны, выключи отражения.')
  if ((rotate && !rules.rotationBlock) || (mirror && !rules.mirrorBlock))
    parts.push('Все цели в одном кадре меняются вместе.')
  if (!parts.length) return 'Повтор исходных примеров.'
  return parts.join(' ')
}

type Frame = { obs: Float32Array; force: number[] }

function pair(a: Float32Array | number[], i: number, c: number, s: number, mirror: boolean) {
  if (i + 1 >= a.length) return
  const u = a[i],
    v = mirror ? -a[i + 1] : a[i + 1]
  a[i] = c * u - s * v
  a[i + 1] = s * u + c * v
}

export function transformForce(force: number[], rotation: number, mirror: boolean, fixed = false) {
  const angle = rotation + (fixed && mirror ? Math.PI : 0)
  const result = force.slice()
  pair(result, 0, Math.cos(angle), Math.sin(angle), mirror)
  if (mirror) result[2] *= -1
  return result
}

// Local angles and lateral offsets only change under reflection. World vectors rotate as pairs.
export function transform<T extends Frame>(x: T, angle: number, mirror: boolean): T {
  const obs = x.obs.slice(),
    force = transformForce(x.force, angle, mirror),
    c = Math.cos(angle),
    s = Math.sin(angle)
  for (const i of worldPairs) pair(obs, i, c, s, mirror)
  if (mirror) {
    for (const start of [97, 131, 139]) if (obs.length >= start + 8)
      for (const i of [1, 2, 3]) {
        const a = start + i,
          b = start + 8 - i
        ;[obs[a], obs[b]] = [obs[b], obs[a]]
      }
    for (const i of coneAngles) obs[i] *= -1
    for (const i of ringPairs) obs[i] *= -1
  }
  return { ...x, obs, force }
}
// Old recordings include the original heading even when the network did not read it.
// Rotate the world and action together, leaving body-relative observations intact.
export function alignNorth<T extends Frame>(x: T): T {
  const u = x.obs[56],
    v = x.obs[57]
  if ((!u && !v) || (Math.abs(u) < 1e-6 && v === -1)) return x
  const aligned = transform(x, -Math.PI / 2 - Math.atan2(v, u), false)
  aligned.obs[56] = 0
  aligned.obs[57] = -1
  return aligned
}

// For fixed hulls rotate the scene around the tank. Ring pairs are (right, forward).
export function transformFixed<T extends Frame>(x: T, rotation: number, mirror: boolean): T {
  const result = transform(alignNorth(x), rotation + (mirror ? Math.PI : 0), mirror)
  const o = result.obs
  o[56] = 0
  o[57] = -1
  const c = Math.cos(rotation),
    s = Math.sin(rotation)
  for (const i of ringPairs) {
    const right = o[i],
      forward = o[i + 1]
    o[i] = c * right + s * forward
    o[i + 1] = c * forward - s * right
  }
  if (o.length >= 105 && rotation) {
    const quarters = Math.round(rotation / (Math.PI / 2))
    if (Math.abs(rotation - (quarters * Math.PI) / 2) < 1e-8) {
      for (const start of [97, 131, 139]) if (o.length >= start + 8) {
        const rays = o.slice(start, start + 8)
        for (let i = 0; i < 8; i++) o[start + ((i + 2 * quarters) & 7)] = rays[i]
      }
    }
  }
  return result
}
