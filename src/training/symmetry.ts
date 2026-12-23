import type { Spec } from '../brain/net'

// One rigid transform per observation, shared by every tracked object, all
// memory frames and the control vector. Resource IDs and scalar channels stay put.
export const worldPairs = [56, 58, 89, 91, 95, 119] as const
export const ringPairs = [67, 76, 85] as const
export const coneAngles = [6, 13, 20, 27, 34, 41] as const
export function symmetry({ wires, outputs, kit }: Pick<Spec, 'kit' | 'wires' | 'outputs'>) {
  const has = (i: number) => wires.includes(i)
  const paired = (i: number) => has(i) === has(i + 1)
  const fixed = !outputs.includes('turn')
  const mounts = !!kit?.mounts?.some(Boolean)
  const rays = Array.from({ length: 8 }, (_, i) => has(97 + i))
  const closed = (shift: number) => rays.every((on, i) => on === rays[(i + shift) % 8])
  const mirrorBlock = mounts
    ? 'Боковые модули могут поменяться местами.'
    : !rays.every((on, i) => on === rays[(8 - i) % 8])
      ? 'Для зеркала нужны парные боковые лучи лидара.'
      : ''
  const rotationBlock = !fixed
    ? ''
    : kit?.armor === 'front'
      ? 'Поворот сцены изменил бы защищённую сторону корпуса.'
      : mounts
        ? 'У неподвижного корпуса модули остаются на своих местах.'
        : outputs.some((k) => !['fx', 'fy', 'pickup', 'heal', 'drill', 'drillPower', 'boost'].includes(k))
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
      : fixed && wires.some((i) => i >= 97 && i <= 106)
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
