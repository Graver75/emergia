export type WorldId = 'cradle' | 'belt' | 'frontier'

export const worlds = [
  {
    id: 'cradle',
    title: 'Колыбель',
    price: 0,
    resources: 1,
    collisions: false,
    meteor: 'safe',
    migo: false,
    danger: 'Безопасные дожди. Юниты не повреждают друг друга. Берегись ударов Оператора.',
    loot: 'Материал и руда. В центре крупной жилы может быть спора.',
  },
  {
    id: 'belt',
    title: 'Пояс астероидов',
    price: 800,
    resources: 1.15,
    collisions: true,
    meteor: 'impact',
    migo: false,
    danger:
      'Столкновения опасны для всех. В центре падения метеорит наносит урон, вокруг отбрасывает юнитов.',
    loot: 'Больше материала вдали от баз. В крупных жилах иногда встречаются споры.',
  },
  {
    id: 'frontier',
    title: 'Чужие земли',
    price: 2200,
    resources: 1.3,
    collisions: true,
    meteor: 'impact',
    migo: true,
    danger:
      'Берегись турелей, патрулей Ми-Го по 1–3 особи и метеоритов. Столкновения опасны для всех. Оружие действует только против Ми-Го.',
    loot: 'Споры Ми-Го, материал и рудные жилы',
  },
] as const

export function worldRules(id: WorldId) {
  return worlds.find((w) => w.id === id)!
}

type Wallet = { bank: number; revision: number; worlds?: WorldId[] }
export function canVisit(player: Pick<Wallet, 'worlds'>, id: WorldId) {
  return id === 'cradle' || player.worlds?.includes(id) === true
}

export function purchaseWorld(
  player: Wallet,
  order: { worldId: WorldId; price: number; revision: number },
) {
  const world = worlds.find((w) => w.id === order.worldId)
  if (!world || world.price !== order.price) throw Error('Проверь цену открытия мира')
  if (canVisit(player, world.id)) throw Error('Мир уже открыт')
  if (player.revision !== order.revision) throw Error('Колония изменилась. Обнови данные')
  if (!(player.bank >= world.price)) throw Error('Недостаточно материала')
  player.bank -= world.price
  ;(player.worlds ??= []).push(world.id)
  player.revision++
}

export type ArenaListing = {
  arenaId: string
  paused: boolean
  worldId: WorldId
  name: string
  population: number
  capacity: number
  reserved: number
  reason?: string
  favorite: boolean
}
