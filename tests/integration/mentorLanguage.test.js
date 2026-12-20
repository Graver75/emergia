import { test, expect } from 'vitest'
import { navigation, playerText, returnChecks } from '../../src/assistant/mentorLanguage'
test('mentor uses the actual destination and distinguishes missing signals', () => {
  expect(navigation({ wires: [95, 96] })).toBe('своя база')
  expect(navigation({ wires: [95, 96], kit: { source: 'marker' } })).toBe('метка Оператора')
  expect(navigation({ wires: [] })).toContain('не полностью')
})
test('mentor translates old jargon without changing code samples', () => {
  const text = 'дополнительный груз не поместится; направление с источником `home`'
  expect(playerText(text)).not.toMatch(/home|дополнительный груз/)
  expect(playerText(text, 'Дай технический разбор')).toBe(text)
  expect(playerText('Мой танчик Home')).toBe('Мой танчик Home')
  expect(playerText('```source=home```')).toBe('```source=home```')
})
test('only show recorded checks relevant to the question', () => {
  const refs = [
    { type: 'blueprint' },
    { type: 'local', label: 'Копия', check: { Возврат: { score: 0, n: 10 } } },
  ]
  expect(returnChecks('почему не едет домой?', refs)).toEqual([{ label: 'Копия', score: 0, n: 10 }])
  expect(returnChecks('как выбрать сенсор?', refs)).toEqual([])
  expect(returnChecks('возврат', [])).toEqual([])
})
test('player sees game names instead of tool identifiers and fictional controls', () => {
  const text = 'без `local` или `blueprint` нельзя понять. На `local` нажмите «Предложить конструкцию».'
  expect(playerText(text)).toContain('без копии сети или схемы')
  expect(playerText(text)).not.toMatch(/local|blueprint|нажмите/)
})
