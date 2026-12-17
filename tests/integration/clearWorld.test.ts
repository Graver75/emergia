import { describe, expect, it } from 'vitest'
import { command, session } from '../../src/protocol/session'
import { tick } from '../../src/engine/loop'
import { checkpoint, importFile } from '../../src/storage/codec'

describe('clear world', () => {
  it('clears only the active world and stays empty after stepping and restoring', () => {
    const s = session(123)
    command(s, { op: 'env', add: 'empty', name: 'Другой' })
    const other = s.runs[0]
    command(s, { op: 'place', kind: 'wall', x: 100, y: 100 })
    command(s, { op: 'place', kind: 'material', x: 300, y: 300 })
    command(s, { op: 'place', kind: 'ore', x: 500, y: 500 })
    command(s, { op: 'home', place: { x: 700, y: 700 } })
    command(s, { op: 'clearWorld' })
    expect(s.paused).toBe(true)
    expect(s.runs[0]).toBe(other)
    const restored = importFile(checkpoint(s), s)
    const w = restored.runs[restored.active]
    for (let i = 0; i < 2400; i++) tick(w, false)
    for (const items of [w.groups, w.tanks, w.loot, w.ores, w.shots, w.walls, w.popups])
      expect(items).toHaveLength(0)
    expect(w.home).toBeNull()
    expect(w.operator).toBeNull()
    expect(w.marker.active).toBe(false)
  })
})
