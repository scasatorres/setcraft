import type { SetDetail, SetEntry } from '@setcraft/shared'
import { describe, expect, it } from 'vitest'
import { entryPlace, movedTo, phaseSummary, placeOf, step } from '../src/entries'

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

describe('dropping on a closed phase', () => {
  const set = phases(['a', 'b'], ['c'], ['d', 'e'])

  it('comes in at the start going down and at the end going up', () => {
    expect(entryPlace(set, 'a', 2)).toEqual({ phase: 2, index: 0 })
    expect(entryPlace(set, 'e', 0)).toEqual({ phase: 0, index: 2 })
    expect(entryPlace(phases(['a'], []), 'a', 1)).toEqual({ phase: 1, index: 0 })
  })

  it('leaves it where it was over its own phase', () => {
    expect(entryPlace(set, 'b', 0)).toEqual({ phase: 0, index: 1 })
  })
})

describe('what a closed phase says', () => {
  const song = (bpm: number | null, energy: number | null, warnings: string[] = []) =>
    ({ type: 'track', bpm, energy, transition: { warnings } }) as unknown as SetEntry
  const gap = { type: 'gap' } as SetEntry

  it('takes what comes in and goes out from the first and last songs with BPM', () => {
    const summary = phaseSummary([gap, song(null, 0), song(122, 0.4, ['bpm', 'key']), song(124, null), song(null, 0.9)])

    expect(summary).toMatchObject({ songs: 4, gaps: 1, warnings: 1, first: { bpm: 122 }, last: { bpm: 124 } })
    expect(summary.energy).toEqual({ from: 0, to: 9 })
  })

  it('has nothing to say of one without songs or data', () => {
    expect(phaseSummary([])).toEqual({ songs: 0, gaps: 0, warnings: 0, first: null, last: null, energy: null })
    expect(phaseSummary([song(null, null)])).toMatchObject({ songs: 1, first: null, last: null, energy: null })
  })
})
