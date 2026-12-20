import { expect, it } from 'vitest'
import { applyAnalysisGrant } from '../server/analysisGrant.mjs'

const player = () => ({
  name: 'crocs',
  tech: ['intervention', 'skills', 'neuroMap'],
  bank: 0,
  revision: 42,
  pin: 'neuroTrial',
})

it('grants only the missing analysis nodes once, without requiring any material', () => {
  const p = player()
  applyAnalysisGrant(p)
  applyAnalysisGrant(p)
  expect(p.tech).toEqual(['intervention', 'skills', 'neuroMap', 'neuroTrial', 'neuroDeep'])
  expect(p.bank).toBe(0)
  expect(p.revision).toBe(44)
  expect(p.pin).toBeUndefined()
})

it('rejects a different colony or a missing prerequisite before making any change', () => {
  for (const p of [{ ...player(), name: 'Crocs' }, { ...player(), tech: ['intervention'] }]) {
    const before = structuredClone(p)
    expect(() => applyAnalysisGrant(p)).toThrow()
    expect(p).toEqual(before)
  }
})
