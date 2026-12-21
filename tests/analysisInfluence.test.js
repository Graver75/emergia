import { expect, it } from 'vitest'
import { explainCommand, explainRuns, peakExample, skillMark } from '../src/analysis/influence'

// Probe rows include the largest change (one decision) and separate counts
// for projections towards the base, material, turn and marker.
const probe = [
  'n0.0',
  280,
  0,
  0.60861,
  1.15743,
  30,
  [0.45454, -0.003],
  [-0.70289, -0.7113],
  2,
  0.11574,
  -1.16951,
  0,
  0,
  0.58702,
  0,
  0,
  280,
  150,
  130,
  6,
  0,
  6,
  0,
  0,
  0,
  12,
  4,
  8,
]

it('explains the change when a unit is disabled using only known directions', () => {
  expect(explainCommand(probe, 'home')).toContain('к базе усилилась в 150 из 280 случаев, ослабла в 130')
  expect(explainCommand(probe, 'collect')).toContain('к материалу ослабла в 6 из 6')
  expect(explainCommand(probe, 'marker')).toContain('к метке ослабла в 8 из 12')
  expect(explainCommand(probe, 'escape')).not.toContain('к базе')
  expect(explainCommand(['l12', ...probe.slice(1)], 'home')).toMatch(/^Без связи/)
  expect(peakExample(probe)).toEqual({ label: 'Тяга X', before: '→ +0,45', after: '← -0,7' })
})

it('distinguishes no data, no measurable change and older reports without projections', () => {
  expect(explainCommand(undefined, 'home')).toMatch(/Не хватило/)
  const same = ['n0.0', 5, 0, 0, 0]
  expect(explainCommand(same, 'home')).toMatch(/не изменило/)
  expect(peakExample(same)).toBeUndefined()
  expect(explainCommand(probe.slice(0, 9), 'home')).toContain('меняет команды')
})

it('keeps test and episode results separate even if opposite effects cancel out', () => {
  const test = { source: 'tests', delta: 0.4, count: 5, with: 4, without: 2 }
  const episode = { source: 'episodes', delta: -1, count: 1, with: 0, without: 1 }
  expect(skillMark([])).toBe('')
  expect(skillMark([{ delta: 0 }])).toBe('=')
  expect(skillMark([test])).toBe('+')
  expect(skillMark([episode])).toBe('−')
  expect(skillMark([test, episode])).toBe('±')
  const message = explainRuns([test, episode])
  expect(message).toContain('в испытаниях · с нейроном 4 из 5, без него 2 из 5')
  expect(message).toContain('в эпизодах · с нейроном 0 из 1, без него 1 из 1')
})
