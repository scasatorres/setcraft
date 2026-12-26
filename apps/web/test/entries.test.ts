import type { SetDetail } from '@setcraft/shared'
import { describe, expect, it } from 'vitest'
import { movedTo, placeOf, step } from '../src/entries'

const phases = (...lists: string[][]) =>
  lists.map((ids) => ({ entries: ids.map((id) => ({ id })) })) as unknown as SetDetail['phases']
const ids = (list: SetDetail['phases']) => list.map((phase) => phase.entries.map((entry) => entry.id))

describe('moving one step', () => {
  const set = phases(['a', 'b'], [], ['c', 'd'])
  const after = (id: string, direction: -1 | 1) => {
    const place = step(set, id, direction)
    return place && ids(movedTo(set, id, place))
  }

  it('swaps inside a phase', () => {
    expect(after('a', 1)).toEqual([['b', 'a'], [], ['c', 'd']])
    expect(after('d', -1)).toEqual([['a', 'b'], [], ['d', 'c']])
  })

  it('goes into the next phase, also an empty one', () => {
    expect(after('b', 1)).toEqual([['a'], ['b'], ['c', 'd']])
    expect(after('c', -1)).toEqual([['a', 'b'], ['c'], ['d']])
    expect(step(phases(['a'], ['b', 'c']), 'a', 1)).toEqual({ phase: 1, index: 1 })
    expect(step(phases(['a', 'b'], ['c']), 'c', -1)).toEqual({ phase: 0, index: 1 })
  })

  it('stops at both ends of the set', () => {
    expect(step(set, 'a', -1)).toBeNull()
    expect(step(set, 'd', 1)).toBeNull()
    expect(placeOf(set, 'd')).toEqual({ phase: 2, index: 1 })
  })
})
