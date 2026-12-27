import { test, expect } from 'vitest'
import { decision } from '../src/ui/decisionLog'

const material = (index: number, value: number) => ({ index, value, group: 'ring', name: 'Материал' })
const action = (key: string, value: number) => ({ key, value, label: key })
test('bearing relative to hull is converted to map thrust', () => {
  const data = {
    arc: 67,
    inputs: [material(63, 1), material(67, 0), material(68, 1)],
    actions: [action('fy', 1)],
  }
  expect(decision(data, Math.PI / 2).observation).toContain('Впереди')
  expect(decision(data, Math.PI / 2).command).toContain('к материалу')
  expect(decision(data, 0).command).not.toContain('к материалу')
  expect(decision(data).command).not.toContain('к материалу')
})
test('an anonymous range measurement does not invent a type or bearing', () => {
  const data = { arc: 67, inputs: [material(66, 0.45)], actions: [action('fx', 1)] }
  expect(decision(data, 0).observation).toBe('Рядом — объект.')
  expect(decision(data, 0).command).not.toContain('к объекту')
})
test('base is named only if its signal matches thrust', () => {
  const inputs = [
    { group: 'point', index: 95, value: -1, name: 'К базе по X' },
    { group: 'point', index: 96, value: 0, name: 'К базе по Y' },
  ]
  const data = { arc: 67, inputs, actions: [action('fx', -1)] }
  expect(decision(data).command).toContain('к базе')
  expect(decision({ ...data, actions: [action('fx', 1)] }).command).not.toContain('к базе')
})
