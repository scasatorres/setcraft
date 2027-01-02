import type { SetEntry } from '@setcraft/shared'
import { describe, expect, it } from 'vitest'
import { curve } from '../src/curve'

const track = (position: number, bpm: number | null, energy: number | null, warned = false): SetEntry => ({
  type: 'track',
  id: `t${position}`,
  pinned: false,
  mustHave: false,
  position,
  title: 'Same title',
  artists: ['One'], artistIds: [],
  vote: null,
  bpm,
  camelot: null,
  energy,
  url: 'https://open.spotify.com/track/t',
  correction: null,
  transition: warned ? { percent: 4, from: null, to: null, warnings: ['bpm'] } : null,
})
const gap = (position: number): SetEntry => ({ type: 'gap', id: `g${position}`, position, reason: 'bpm', bpmFrom: 120, bpmTo: 128 })
const phase = (key: 'warm' | 'peak', entries: SetEntry[]) => ({ key, minutes: 12, bpmFrom: 120, bpmTo: 128, entries })

describe('the curve of a set', () => {
  // Five columns of 200: a track, a warned one, a gap, one without data, one alone.
  const drawn = curve(
    [
      phase('warm', [track(0, 126, 0.3), track(1, 134, 0.5, true), gap(2)]),
      phase('peak', [track(3, null, null), track(4, 118, 0.9)]),
    ],
    126,
  )

  it('draws the energy of each track in its column, with the color of its phase', () => {
    expect(drawn.bars).toEqual([
      { position: 0, phase: 'warm', x: 2, y: 84, width: 196, height: 36 },
      { position: 1, phase: 'warm', x: 202, y: 60, width: 196, height: 60 },
      { position: 4, phase: 'peak', x: 802, y: 12, width: 196, height: 108 },
    ])
  })

  it('boxes the gap and the track without data, and marks warnings and gaps', () => {
    expect(drawn.boxes).toEqual([
      { position: 2, kind: 'gap', phase: 'warm', x: 403, y: 106, width: 194, height: 13 },
      { position: 3, kind: 'noEnergy', phase: 'peak', x: 603, y: 84, width: 194, height: 35 },
    ])
    // No key is known for any of them: all but the warned one are "?".
    expect(drawn.marks.map((item) => item.mark)).toEqual(['?', '!', '?', '?', '?'])
  })

  it('breaks the BPM line where there is none, keeping a point that is alone', () => {
    expect(drawn.lines).toEqual(['100,60 300,8', '850,112 950,112'])
    expect(drawn.range).toBe(8)
  })

  it('leaves unmarked a track with its BPM and key, and says where each dot goes', () => {
    const known = curve([phase('warm', [{ ...track(0, 126, 0.5), camelot: '8A' } as SetEntry, gap(1)])], 126)

    expect(known.marks.map((item) => item.mark)).toEqual(['', '?'])
    expect(known.dots).toEqual([60, null])
  })

  it('sums up what it draws', () => {
    expect(drawn).toMatchObject({
      bpm: { min: 118, max: 134 },
      energy: { min: 3, max: 9 },
      phases: [{ key: 'warm', energy: 4 }, { key: 'peak', energy: 9 }],
      warnings: 1,
      gaps: 1,
      noBpm: 1,
      noEnergy: 1,
    })
  })

  it('widens the scale for a BPM further than 8 from the chosen one', () => {
    const wide = curve([phase('warm', [track(0, 113.5, 0.5), track(1, 126, 0)])], 126)

    expect(wide.range).toBe(13)
    expect(wide.bars[1]).toMatchObject({ y: 118, height: 2 })
  })

  it('has no figures to give with only gaps', () => {
    expect(curve([phase('warm', [gap(0)])], 126)).toMatchObject({ bpm: null, energy: null, lines: [], bars: [] })
  })
})
