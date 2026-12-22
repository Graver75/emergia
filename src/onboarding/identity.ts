import { random } from '../brain/net'

const names = [
  'Вега',
  'Альтаир',
  'Сириус',
  'Лира',
  'Орион',
  'Феникс',
  'Пульсар',
  'Квазар',
  'Мира',
  'Арктур',
  'Зенит',
  'Искра',
  'Атлас',
  'Скат',
  'Ригель',
  'Спика',
  'Астра',
  'Вихрь',
  'Каскад',
  'Импульс',
  'Стрела',
  'Комета',
  'Сокол',
  'Спутник',
]

export const paints = [
  ['#51e2c2', 'Мятный'],
  ['#00b2e1', 'Бирюзовый'],
  ['#78aaff', 'Голубой'],
  ['#9681ff', 'Фиолетовый'],
  ['#c98bdb', 'Сиреневый'],
  ['#f078a0', 'Розовый'],
  ['#f14e54', 'Красный'],
  ['#ff8c42', 'Оранжевый'],
  ['#f1b546', 'Золотой'],
  ['#c5e95b', 'Лаймовый'],
  ['#56d65c', 'Зелёный'],
  ['#deefff', 'Ледяной'],
] as const

const defaults = paints.filter(([hex]) => hex !== '#f1b546')

// A resumed lesson should offer the same starting design on any device.
export function firstSpecies(uid: string, variant = 0) {
  const rng = { seed: 0 }
  for (const c of uid) rng.seed = (Math.imul(rng.seed, 31) + c.charCodeAt(0)) | 0
  const paint = defaults[Math.floor(random(rng) * defaults.length)][0]
  const index = (Math.floor(random(rng) * names.length) + variant) % names.length
  rng.seed += variant
  const name = names[index] + '-' + Math.floor(100 + random(rng) * 900)
  return { name, paint }
}

export function paintRGB(paint: string) {
  if (!paints.some(([hex]) => hex === paint)) throw Error('Выбери цвет из палитры')
  return [1, 3, 5].map((i) => parseInt(paint.slice(i, i + 2), 16))
}
