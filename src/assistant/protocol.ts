export const lessons = {
  delivery: {
    name: 'Доставка',
    hint: 'Едь к материалу, затем с грузом к базе. После разгрузки или через 18 с начнётся новая попытка. Дистанция меняется по итогам пяти попыток.',
  },
  wall: {
    name: 'Обход стены',
    hint: 'За стеной стоит маркер. Покажи, как пройти к нему мимо края стены. Проверь достижение цели без касаний.',
  },
  ore: {
    name: 'Рудное поле',
    hint: 'На карте 1024 × 1024 только рудные биомы, без россыпи материала. Покажи реакцию на руду. Следи за входами сети и результатом действий.',
  },
}
export type ScienceLesson = {
  adaptive?: import('./adaptive').Adaptive
  crew?: import('../engine/crew').Crew
  shows?: number
  escort?: import('./escort').EscortConfig
  goal: keyof typeof lessons | 'pickup' | 'mining'
  distance: number
  loaded: boolean
  cargo?: number
  checks?: string[]
  returnHome?: boolean
  followMarker?: boolean
  repeats: number
  seed: number
}
export type Goal = keyof typeof lessons
export type Proposal = { version: 1; tool: 'lesson'; goal: Goal }
export type AssistantMessage =
  { op: 'previewLesson'; index: number; proposal: Proposal } | { op: 'confirmLesson'; ticket: string }
export type Preview = { ticket: string; description: string; warnings: string[]; hint: string }
