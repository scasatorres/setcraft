import { describe, expect, it } from 'vitest'
import { titleKey } from '../src/modules/catalog'
import {
  banned,
  camelot,
  generateSet,
  moveEntry,
  placeInSet,
  placeMustHaves,
  rankAlternatives,
  remainingMinutes,
  tastesOf,
  transition,
  type Candidate,
  type EngineInput,
  type SetPlace,
  corrected, correctTracks, uncorrected } from '../src/modules/sets'

/** A candidate at 126 BPM in 8A by its own artist, unless told otherwise. */
const song = (id: string, over: Partial<Candidate> = {}): Candidate => ({
  id,
  titleKey: id,
  isrc: null,
  artistIds: [`artist-${id}`],
  bpm: 126,
  key: 9,
  mode: 0,
  energy: 0.5,
  popularity: 10,
  ...over,
})

/** Plenty of songs from 118 to 136 BPM, all by different artists. */
const plenty = Array.from({ length: 300 }, (_, i) =>
  song(`t${i}`, { bpm: 118 + (i % 19), popularity: i % 40, energy: (i % 10) / 10 }),
)

const make = (over: Partial<EngineInput> = {}) =>
  generateSet({ profile: 'house', duration: 60, bpm: 126, seed: 7, candidates: plenty, used: [], ...over })
const entries = (phases: ReturnType<typeof make>) => phases.flatMap((phase) => phase.entries)
const trackIds = (phases: ReturnType<typeof make>) => entries(phases).flatMap((e) => ('trackId' in e ? [e.trackId] : []))
const gaps = (phases: ReturnType<typeof make>) => entries(phases).flatMap((e) => ('gap' in e ? [e.gap] : []))

describe('phases', () => {
  it('splits 60 minutes of house into 15 positions, 3/3/3/5/1', () => {
    const phases = make()

    expect(phases.map((p) => p.key)).toEqual(['warm', 'rise', 'known', 'peak', 'close'])
    expect(phases.map((p) => p.entries.length)).toEqual([3, 3, 3, 5, 1])
    expect(phases.map((p) => p.minutes)).toEqual([12, 12, 12, 18, 6])
    expect(phases.map((p) => [p.bpmFrom, p.bpmTo])).toEqual([[121, 123], [123, 126], [125, 127], [126, 129], [128, 122]])
  })

  it('gives every phase a track in the shortest set', () => {
    expect(make({ duration: 20 }).map((p) => p.entries.length)).toEqual([1, 1, 1, 1, 1])
    expect(entries(make({ duration: 240 }))).toHaveLength(60)
  })

  it('has four phases in techno', () => {
    const phases = make({ profile: 'techno', bpm: 132 })

    expect(phases.map((p) => p.key)).toEqual(['warm', 'rise', 'peak', 'close'])
    expect(entries(phases)).toHaveLength(15)
  })

  it('follows the BPM of each phase', () => {
    const phases = make()
    const bpm = (i: number) => phases[i]!.entries.map((e) => ('bpm' in e ? e.bpm! : NaN))

    for (const value of bpm(0)) expect(value).toBeLessThanOrEqual(126)
    for (const value of bpm(3)) expect(value).toBeGreaterThanOrEqual(123)
  })
})

describe('settings', () => {
  const keys = (phases: ReturnType<typeof make>) => phases.map((p) => p.key)
  const minutes = (phases: ReturnType<typeof make>) => phases.map((p) => p.minutes)

  it('spreads the time of a removed phase among the others', () => {
    const phases = make({ phases: [{ key: 'close' }, { key: 'warm' }, { key: 'rise' }, { key: 'peak' }] })

    // 20, 20, 30 and 10 of 80 make 25, 25, 37.5 and 12.5 %: whole 25, 25, 38 and 12.
    expect(keys(phases)).toEqual(['warm', 'rise', 'peak', 'close'])
    expect(minutes(phases)).toEqual([15, 15, 23, 7])
    expect(entries(phases)).toHaveLength(15)
  })

  it('gives the whole set to the only phase left', () => {
    const phases = make({ phases: [{ key: 'peak' }] })

    expect(minutes(phases)).toEqual([60])
    expect(entries(phases)).toHaveLength(15)
  })

  it('takes the shares asked for', () => {
    const shares = [10, 10, 10, 60, 10]
    const phases = make({
      phases: (['warm', 'rise', 'known', 'peak', 'close'] as const).map((key, i) => ({ key, share: shares[i]! })),
    })

    expect(minutes(phases)).toEqual([6, 6, 6, 36, 6])
  })

  it('looks for the BPM asked for a phase, also far from the chosen one', () => {
    const candidates = Array.from({ length: 30 }, (_, i) => song(`t${i}`, { bpm: 90 }))

    const phases = make({ bpm: 180, candidates, phases: [{ key: 'peak', bpm: { from: 90, to: 90 } }] })

    expect(phases[0]).toMatchObject({ bpmFrom: 90, bpmTo: 90 })
    expect(entries(phases)[0]).toMatchObject({ bpm: 90 })
  })

  it('counts the minutes per song', () => {
    expect(entries(make({ trackMinutes: 3 }))).toHaveLength(20)
    expect(entries(make({ trackMinutes: 7.5 }))).toHaveLength(8)
  })

  it('keeps two per artist in any hour with other minutes per song', () => {
    const star = Array.from({ length: 30 }, (_, i) => song(`star${i}`, { artistIds: ['star'], popularity: 100 }))
    const rest = Array.from({ length: 200 }, (_, i) =>
      song(`t${i}`, { artistIds: [`artist-${i % 40}`], bpm: [121, 123.5, 129.5][i % 3], popularity: 1 }),
    )

    const positions = entries(make({ duration: 180, trackMinutes: 3, candidates: [...star, ...rest] })).map(
      (entry) => 'trackId' in entry && entry.trackId.startsWith('star'),
    )

    // 20 songs of 3 minutes are an hour.
    for (let from = 0; from < positions.length; from++) {
      expect(positions.slice(from, from + 20).filter(Boolean).length).toBeLessThanOrEqual(2)
    }
  })

  // Same BPM and energy: only popularity tells them apart. The id says the rank.
  const ranked = Array.from({ length: 100 }, (_, i) => song(`p${String(i).padStart(2, '0')}`, { popularity: i }))
  const rank = (over: Partial<EngineInput>) => {
    const ids = trackIds(make({ candidates: ranked, phases: [{ key: 'warm' }], duration: 20, ...over }))
    return ids.reduce((sum, id) => sum + Number(id.slice(1)), 0) / ids.length
  }

  it('follows the popularity of the whole set', () => {
    // The warm-up looks for 20: moved by 50 down or up.
    expect(rank({ popularity: 0 })).toBeLessThan(15)
    expect(rank({ popularity: 100 })).toBeGreaterThan(55)
  })

  it('prefers the popularity of a phase to that of the set', () => {
    expect(rank({ popularity: 0, phases: [{ key: 'warm', popularity: 90 }] })).toBeGreaterThan(75)
  })
})

describe('repetition', () => {
  it('gives the same set for the same seed, whatever the order of the candidates', () => {
    expect(make({ candidates: [...plenty].reverse() })).toEqual(make())
    expect(trackIds(make({ seed: 8 }))).not.toEqual(trackIds(make()))
  })

  it('never repeats a track, a version of it or a recording', () => {
    const versions = [
      song('original', { titleKey: 'sol', artistIds: ['a'] }),
      song('remix', { titleKey: 'sol', artistIds: ['b', 'a'] }),
      song('cover', { titleKey: 'sol', artistIds: ['c'] }),
      song('single', { titleKey: 'x', isrc: 'ISRC1' }),
      song('album', { titleKey: 'y', isrc: 'ISRC1' }),
    ]

    const ids = trackIds(make({ candidates: versions }))

    expect(ids).toContain('cover')
    expect(ids.filter((id) => id === 'original' || id === 'remix')).toHaveLength(1)
    expect(ids.filter((id) => id === 'single' || id === 'album')).toHaveLength(1)
  })

  it('leaves out the songs already used, also in other versions', () => {
    const used = [song('old', { titleKey: 'sol', artistIds: ['a'] })]

    const phases = make({ candidates: [song('new', { titleKey: 'sol', artistIds: ['a'] })], used })

    expect(trackIds(phases)).toEqual([])
    expect(gaps(phases)).toContain('used')
  })

  it('never puts an artist in consecutive positions, also across a gap', () => {
    const candidates = Array.from({ length: 10 }, (_, i) => song(`a${i}`, { artistIds: ['same'] }))

    const phases = make({ candidates })

    expect(trackIds(phases)).toHaveLength(1)
    expect(gaps(phases)).toContain('artist')
  })

  it('takes two per artist per hour while there are candidates enough', () => {
    const candidates = Array.from({ length: 120 }, (_, i) =>
      song(`t${i}`, { artistIds: [`artist-${i % 10}`], bpm: 118 + (i % 13) }),
    )
    const most = (duration: number) => {
      const counts = new Map<string, number>()
      for (const id of trackIds(make({ candidates, duration }))) {
        const artist = candidates.find((c) => c.id === id)!.artistIds[0]!
        counts.set(artist, (counts.get(artist) ?? 0) + 1)
      }
      return Math.max(...counts.values())
    }

    expect(most(60)).toBe(2)
    expect(most(120)).toBeLessThanOrEqual(4)
  })

  it.each([90, 120])('takes at most two of an artist in any hour of %i minutes', (duration) => {
    // The star fits the familiar phase far better than anyone else.
    const star = Array.from({ length: 20 }, (_, i) =>
      song(`star${i}`, { artistIds: ['star'], bpm: 126, popularity: 100, energy: 0.65 }),
    )
    const rest = Array.from({ length: 200 }, (_, i) =>
      song(`t${i}`, { artistIds: [`artist-${i % 40}`], bpm: [121, 123.5, 129.5][i % 3], popularity: 1, energy: 0 }),
    )

    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const positions = entries(make({ duration, seed, candidates: [...star, ...rest] })).map(
        (entry) => 'trackId' in entry && entry.trackId.startsWith('star'),
      )
      for (let from = 0; from < positions.length; from++) {
        // 15 tracks of 4 minutes are an hour.
        expect(positions.slice(from, from + 15).filter(Boolean).length, `seed ${seed}`).toBeLessThanOrEqual(2)
      }
    }
  })

  it('raises the cap only as much as needed to fill', () => {
    // Three artists for 15 positions: five each.
    const candidates = Array.from({ length: 120 }, (_, i) =>
      song(`t${i}`, { artistIds: [`artist-${i % 3}`], bpm: 118 + (i % 13) }),
    )

    const ids = trackIds(make({ candidates }))

    const counts = [0, 1, 2].map((artist) => ids.filter((id) => Number(id.slice(1)) % 3 === artist).length)
    expect(counts).toEqual([5, 5, 5])
  })
})

describe('transitions', () => {
  it('reads the Camelot key', () => {
    expect(camelot(0, 1)).toBe('8B')
    expect(camelot(9, 0)).toBe('8A')
    expect(camelot(4, 0)).toBe('9A')
    expect(camelot(7, 1)).toBe('9B')
    expect(camelot(null, 1)).toBeNull()
  })

  it.each([
    ['same key', '8A', 126, '8A', []],
    ['relative', '8A', 126, '8B', []],
    ['neighbour', '12A', 126, '1A', []],
    ['two apart', '8A', 126, '10A', ['key']],
    ['neighbour of the other mode', '8A', 126, '9B', ['key']],
    ['3 % up', '8A', 129.78, '8A', []],
    ['over 3 % up', '8A', 130, '8A', ['bpm']],
    ['over 3 % down', '8A', 122, '8A', ['bpm']],
  ])('warns for %s', (_name, from, bpm, to, warnings) => {
    expect(transition({ bpm: 126, camelot: from }, { bpm, camelot: to }).warnings).toEqual(warnings)
  })

  it('cannot check a transition without BPM', () => {
    expect(transition({ bpm: null, camelot: null }, { bpm: 126, camelot: '8A' })).toMatchObject({
      percent: null,
      warnings: [],
    })
  })

  it('never proposes a jump over 6 %', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const phases = make({ seed, candidates: plenty.filter((_, i) => i % 7 === 0) })
      let previous: number | undefined
      for (const entry of entries(phases)) {
        if ('gap' in entry) previous = undefined
        else {
          if (previous) expect(Math.abs(entry.bpm! - previous) / previous).toBeLessThanOrEqual(0.06)
          previous = entry.bpm!
        }
      }
    }
  })

  it('keeps the 6 % limit across a track without BPM', () => {
    const candidates = [
      song('first', { bpm: 118 }),
      // 6.9 % above the first one.
      ...Array.from({ length: 10 }, (_, i) => song(`k${i}`, { bpm: 126.2 })),
      ...Array.from({ length: 3 }, (_, i) => song(`u${i}`, { bpm: null, key: null })),
    ]

    const phases = make({ candidates })

    expect(trackIds(phases).some((id) => id.startsWith('u'))).toBe(true)
    let last: number | undefined
    for (const entry of entries(phases)) {
      if ('gap' in entry) last = undefined
      else if (entry.bpm !== null) {
        if (last) expect(Math.abs(entry.bpm - last) / last).toBeLessThanOrEqual(0.06)
        last = entry.bpm
      }
    }
  })

  it('brings half and double BPM next to the chosen one', () => {
    const phases = make({ candidates: [song('half', { bpm: 63 }), song('double', { bpm: 252 })] })

    expect(entries(phases).flatMap((e) => ('bpm' in e ? [e.bpm] : []))).toEqual([126, 126])
  })
})

describe('gaps and tracks without BPM', () => {
  it('says why, and which BPM it looked for', () => {
    const phases = make({ candidates: [song('slow', { bpm: 100 })] })

    expect(trackIds(phases)).toEqual([])
    expect(phases[0]!.entries[0]).toEqual({ gap: 'bpm', bpmFrom: 117, bpmTo: 125 })
  })

  it('says the jump is too big when only a distant BPM is left', () => {
    // 122.5 fits the first position; the second asks for 122 and only 118 to 126 fit there.
    const candidates = [song('a', { bpm: 117.5 }), song('b', { bpm: 125.6 })]

    expect(gaps(make({ candidates }))).toContain('transition')
  })

  it('uses tracks without BPM only where there would be a gap', () => {
    const unknown = Array.from({ length: 20 }, (_, i) => song(`u${i}`, { bpm: null, key: null }))

    expect(trackIds(make({ candidates: [...plenty, ...unknown] })).filter((id) => id.startsWith('u'))).toEqual([])
  })

  it('lets them be at most 20 % of the tracks', () => {
    const unknown = Array.from({ length: 40 }, (_, i) => song(`u${i}`, { bpm: null, key: null }))
    const share = (known: Candidate[]) => {
      const ids = trackIds(make({ candidates: [...known, ...unknown] }))
      return [ids.filter((id) => id.startsWith('u')).length, ids.length]
    }

    expect(share([])).toEqual([0, 0])
    const [without, total] = share(Array.from({ length: 8 }, (_, i) => song(`k${i}`, { bpm: 126 })))
    expect(without).toBeGreaterThan(0)
    expect(without! / total!).toBeLessThanOrEqual(0.2)
  })
})

describe('titleKey', () => {
  it.each([
    'Losing It',
    'Losing It - Radio Edit',
    'LOSING IT (Extended Mix)',
    'Losing It [Remix]',
    'Losing It feat. Someone',
    'Lósing  It – Live',
  ])('reads "%s" as the same song', (title) => {
    expect(titleKey(title)).toBe('losing it')
  })

  it('keeps something of a title that is all brackets', () => {
    expect(titleKey('(Intro)')).toBe('intro')
    expect(titleKey('???')).toBe('???')
  })
})

const placed = (id: string, phasePosition: number, removed = false) => ({ id, phasePosition, homePhase: null, removed })
const where = (entries: ReturnType<typeof placed>[] | null) =>
  entries?.map((entry) => `${entry.id}${entry.phasePosition}${entry.removed ? 'x' : ''}`)

describe('moving an entry', () => {
  const entries = [placed('a', 0), placed('r', 0, true), placed('b', 0), placed('c', 1)]

  it('puts it at that place of the phase, leaving what was removed where it was', () => {
    expect(where(moveEntry(entries, 'c', 0, 1))).toEqual(['a0', 'r0x', 'c0', 'b0'])
    expect(where(moveEntry(entries, 'a', 1, 1))).toEqual(['r0x', 'b0', 'c1', 'a1'])
    expect(where(moveEntry(entries, 'c', 0, 2))).toEqual(['a0', 'r0x', 'b0', 'c0'])
    expect(where(moveEntry(entries, 'a', 2, 0))).toEqual(['r0x', 'b0', 'c1', 'a2'])
  })

  it('remembers the phase it was made in', () => {
    const once = moveEntry(entries, 'c', 0, 0)!

    expect(moveEntry(once, 'c', 2, 0)!.at(-1)).toMatchObject({ phasePosition: 2, homePhase: 1 })
  })

  it('refuses what is not there, removed, or a place past the end', () => {
    expect(moveEntry(entries, 'z', 0, 0)).toBeNull()
    expect(moveEntry(entries, 'r', 0, 0)).toBeNull()
    expect(moveEntry(entries, 'c', 0, 3)).toBeNull()
  })
})

describe('the minutes left after editing', () => {
  const four = (phase: number, ids: string[]) => ids.map((id) => placed(id, phase))

  it('are the planned ones while nothing is edited', () => {
    expect(remainingMinutes([12, 6], [...four(0, ['a', 'b', 'c']), ...four(1, ['d'])], 4)).toEqual([12, 6])
  })

  it('lose those of what is removed, down to nothing for an empty phase', () => {
    const entries = [placed('a', 0, true), ...four(0, ['b', 'c']), placed('d', 1, true)]

    expect(remainingMinutes([12, 6], entries, 4)).toEqual([10, 0])
    expect(remainingMinutes([12, 6], entries.map((entry) => ({ ...entry, removed: true })), 4)).toEqual([0, 0])
  })

  it('go with a track to another phase, and the total stays', () => {
    const entries = moveEntry([...four(0, ['a', 'b', 'c']), ...four(1, ['d', 'e', 'f'])], 'a', 1, 0)!

    expect(remainingMinutes([12, 12], entries, 4)).toEqual([8, 16])
    const emptied = moveEntry([placed('a', 0), ...four(1, ['d'])], 'a', 1, 0)!
    expect(remainingMinutes([12, 6], emptied, 4)).toEqual([0, 18])
  })
})

describe('the alternatives of a position', () => {
  const phase = { key: 'warm' as const, bpmFrom: 124, bpmTo: 124, popularity: 20 }
  const place = { profile: 'house' as const, phase, index: 0, positions: 1, others: [], used: [] }
  const at = (bpm: number, camelot = '8A') => ({ artistIds: ['neighbour'], bpm, camelot })
  const ids = (list: ReturnType<typeof rankAlternatives>) => list.map((c) => c.trackId)

  it('offers only what keeps within 6 % of the position and of its neighbours', () => {
    const candidates = [
      song('fits', { bpm: 124 }),
      song('half', { bpm: 62 }),
      song('far', { bpm: 140 }),
      song('unknown', { bpm: null }),
    ]

    expect(ids(rankAlternatives({ ...place, candidates })).sort()).toEqual(['fits', 'half'])
    expect(ids(rankAlternatives({ ...place, candidates, previous: at(112) }))).toEqual([])
    expect(ids(rankAlternatives({ ...place, candidates, next: at(140) }))).toEqual([])
  })

  it('repeats no song, whatever the version, nor the artist of a neighbour', () => {
    const used = [song('taken', { titleKey: 'one', isrc: 'X', artistIds: ['a'] })]
    const candidates = [
      song('taken', { artistIds: ['a'] }),
      song('version', { titleKey: 'one', artistIds: ['a'] }),
      song('recording', { isrc: 'X' }),
      song('neighbours', { artistIds: ['neighbour'] }),
      song('twin-1', { titleKey: 'two', artistIds: ['b'] }),
      song('twin-2', { titleKey: 'two', artistIds: ['b'] }),
    ]

    const found = rankAlternatives({ ...place, used, candidates, previous: at(124) })

    expect(ids(found)).toEqual(['twin-1'])
  })

  it('puts first what is near the BPM and goes without warnings', () => {
    // A minor is 8A; a G major, 9B, clashes with it.
    const candidates = [
      song('a-clash', { bpm: 124, key: 7, mode: 1 }),
      song('b-away', { bpm: 130, key: 9, mode: 0 }),
      song('c-clean', { bpm: 124, key: 9, mode: 0 }),
    ]

    const found = rankAlternatives({ ...place, candidates, previous: at(124) })

    expect(ids(found)).toEqual(['c-clean', 'a-clash', 'b-away'])
    expect(found.map((c) => c.warnings)).toEqual([[], ['key'], ['bpm']])
  })
})

describe('making a set again', () => {
  const stays = (id: string, bpm: number, artistIds = [id]) => ({
    ...{ id, titleKey: id, isrc: null, artistIds },
    bpm,
    camelot: '8A',
  })
  const slots = () =>
    make().map((phase, i) => phase.entries.map((_, j) => (i === 1 && j === 1 ? stays('pinned', 123) : null)))

  it('keeps each fixed track in its position, whatever the seed', () => {
    for (const seed of [1, 2, 3]) {
      const again = make({ seed, slots: slots() })

      expect(again[1]!.entries[1]).toEqual({ trackId: 'pinned', bpm: 123, camelot: '8A' })
      expect(again.map((phase) => phase.entries.length)).toEqual(slots().map((phase) => phase.length))
      expect(trackIds(again).filter((id) => id === 'pinned')).toHaveLength(1)
    }
  })

  it('does not put next to a fixed track one of its artists, or a jump of more than 6 %', () => {
    const slots = [[null, stays('pinned', 140, ['x'])]]
    const candidates = [song('jumps', { bpm: 122 }), song('same', { bpm: 122, artistIds: ['x'] })]

    const [phase] = make({ phases: [{ key: 'warm' }], candidates, slots })

    expect(phase!.entries[0]).toMatchObject({ gap: 'transition' })
  })

  it('brings back what is to be avoided only when there is nothing else', () => {
    const candidates = [song('old', { bpm: 122 }), song('new', { bpm: 123 })]
    const one = (avoid: Candidate[], seed: number) =>
      trackIds(make({ phases: [{ key: 'warm' }], candidates, slots: [[null]], avoid, seed }))

    for (const seed of [1, 2, 3]) expect(one([candidates[0]!], seed)).toEqual(['new'])
    expect(one(candidates, 1)).toHaveLength(1)
  })
})

describe('bans', () => {
  const is = banned({
    songs: [song('one', { isrc: 'ES1', artistIds: ['a'] })],
    artistIds: ['x'],
  })

  it.each([
    ['the banned track', song('one')],
    ['the same recording under another ID', song('two', { isrc: 'ES1' })],
    ['another version by one of its artists', song('two', { titleKey: 'one', artistIds: ['b', 'a'] })],
    ['a track that credits a banned artist after another', song('two', { artistIds: ['b', 'x'] })],
  ])('holds for %s', (_case, candidate) => {
    expect(is(candidate)).toBe(true)
  })

  it('does not hold for the same title by someone else, nor for other songs of the artist of a banned one', () => {
    expect(is(song('two', { titleKey: 'one', artistIds: ['b'] }))).toBe(false)
    expect(is(song('two', { artistIds: ['a'] }))).toBe(false)
  })
})

describe('corrected data', () => {
  const track = { id: 'a', bpm: null, key: null, mode: null }

  it('is what a track is proposed with, only where it was written', () => {
    const written = new Map([['a', { bpm: 124, camelot: '8A' }]])

    expect(correctTracks([track, { ...track, id: 'b' }], written)).toEqual([
      { id: 'a', bpm: 124, key: 9, mode: 0 },
      { id: 'b', bpm: null, key: null, mode: null },
    ])
    expect(correctTracks([{ ...track, bpm: 130, key: 0, mode: 1 }], new Map([['a', { bpm: null, camelot: '12B' }]]))).toEqual([
      { id: 'a', bpm: 130, key: 4, mode: 1 },
    ])
  })

  it('replaces only the written fields of an entry, reading halves as doubles', () => {
    const entry = { bpm: 126, camelot: '8A' }

    expect(corrected(entry, undefined, 126)).toEqual(entry)
    expect(corrected(entry, { bpm: 62, camelot: null }, 126)).toEqual({ bpm: 124, camelot: '8A' })
    expect(corrected({ bpm: null, camelot: null }, { bpm: null, camelot: '2B' }, 126)).toEqual({ bpm: null, camelot: '2B' })
  })

  it('gives back the data of the catalog, at the speed it was proposed', () => {
    expect(uncorrected({ bpm: 63, key: 9, mode: 0 }, 124)).toEqual({ bpm: 126, camelot: '8A' })
    expect(uncorrected({ bpm: null, key: null, mode: null }, 124)).toEqual({ bpm: null, camelot: null })
  })
})

describe('tracks asked for', () => {
  const house = { profile: 'house' as const, duration: 60, bpm: 126, candidates: plenty }
  const place = (mustHaves: Candidate[], over: object = {}) => placeMustHaves({ ...house, mustHaves, ...over })
  /** Which phase holds each one. */
  const phaseOf = (placed: ReturnType<typeof place>, id: string) =>
    placed.slots.findIndex((slots) => slots.some((slot) => slot?.id === id))
  const held = (placed: ReturnType<typeof place>) => placed.slots.flat().flatMap((slot) => (slot ? [slot.id] : []))

  it('puts each one where its BPM and energy fit, also written at half speed', () => {
    // Warm-up starts at 121 and calm; the peak reaches 129 with the most energy.
    const placed = place([
      song('high', { bpm: 129, energy: 1 }),
      song('low', { bpm: 121, energy: 0.2 }),
      song('half', { bpm: 60.5, energy: 0.2 }),
    ])

    expect(phaseOf(placed, 'low')).toBe(0)
    expect(phaseOf(placed, 'half')).toBe(0)
    expect(placed.slots.flat().find((slot) => slot?.id === 'half')!.bpm).toBe(121)
    expect(phaseOf(placed, 'high')).toBe(3)
    expect(placed.duration).toBe(60)
    expect(placed.slots.map((slots) => slots.length)).toEqual([3, 3, 3, 5, 1])
  })

  it('takes one without any data', () => {
    expect(held(place([song('blank', { bpm: null, key: null, mode: null, energy: null })]))).toEqual(['blank'])
  })

  it('does not put two of an artist in a row while there is another place', () => {
    const twins = ['a', 'b'].map((id) => song(id, { bpm: 121, energy: 0.2, artistIds: ['same'] }))

    const flat = place(twins).slots.flat()
    const [first, second] = flat.flatMap((slot, i) => (slot ? [i] : []))

    expect(second! - first!).toBeGreaterThan(1)
  })

  it('grows the positions and the minutes when there are more than the duration takes', () => {
    const many = Array.from({ length: 20 }, (_, i) => song(`m${i}`, { bpm: 121 + (i % 9) }))

    const placed = place(many, { duration: 20 })

    expect(held(placed).sort()).toEqual(many.map((m) => m.id).sort())
    expect(placed.slots.flat()).toHaveLength(20)
    expect(placed.duration).toBe(80)
  })

  it('gives the same set for the same input, whatever the order they were asked in', () => {
    const chosen = [song('x', { bpm: 123 }), song('y', { bpm: 123 }), song('z', { bpm: 127 })]
    const whole = (mustHaves: Candidate[]) =>
      generateSet({ ...house, ...place(mustHaves), seed: 7, used: [] })

    expect(whole(chosen)).toEqual(whole([...chosen].reverse()))
    expect(trackIds(whole(chosen))).toEqual(expect.arrayContaining(['x', 'y', 'z']))
    expect(new Set(trackIds(whole(chosen))).size).toBe(15)
  })
})

describe('a track asked for in a saved set', () => {
  const phases = [
    { key: 'warm' as const, bpmFrom: 120, bpmTo: 122 },
    { key: 'rise' as const, bpmFrom: 126, bpmTo: 128 },
  ]
  const held = (id: string, phase: number, over: Partial<Candidate> = {}): SetPlace => ({
    id,
    phase,
    track: song(id, { bpm: phase ? 127 : 121, ...over }),
    gap: null,
  })
  const gap = (id: string, phase: number, bpmFrom: number, bpmTo: number): SetPlace => ({
    id,
    phase,
    track: null,
    gap: { bpmFrom, bpmTo },
  })
  const place = (entries: SetPlace[], track: Candidate, gapId?: string) =>
    placeInSet({ profile: 'house', phases, entries, track, others: [], gapId })

  it('fills the gap whose BPM it fits, the closest of them', () => {
    const entries = [gap('low', 0, 118, 130), held('a', 0), gap('near', 1, 126, 128)]

    expect(place(entries, song('new', { bpm: 127 }))).toEqual({ entryId: 'near', bpm: 127 })
  })

  it('reads the BPM in half or double time, and takes one without BPM', () => {
    const entries = [held('a', 0), gap('g', 1, 126, 128)]

    expect(place(entries, song('half', { bpm: 63.5 }))).toEqual({ entryId: 'g', bpm: 127 })
    expect(place(entries, song('blank', { bpm: null }))).toEqual({ entryId: 'g', bpm: null })
  })

  it('takes a new position of the phase it sounds like when no gap fits', () => {
    const entries = [held('a', 0), held('b', 0), gap('g', 0, 120, 122), held('c', 1), held('d', 1)]

    expect(place(entries, song('new', { bpm: 127 }))).toMatchObject({ phase: 1, bpm: 127 })
  })

  it('goes to the gap asked for, however it sounds', () => {
    const entries = [gap('g', 0, 120, 122), gap('h', 1, 126, 128)]

    expect(place(entries, song('new', { bpm: 127 }), 'g')).toEqual({ entryId: 'g', bpm: 127 })
  })

  it('does not put it next to its artist while there is another place', () => {
    const twin = { artistIds: ['same'] }
    const entries = [held('a', 1, twin), held('b', 1), held('c', 1), held('d', 1)]

    const { index } = place(entries, song('new', { bpm: 127, ...twin }))

    expect(index).toBeGreaterThan(1)
  })
})

describe('tastes', () => {
  const vote = (id: string, value: 1 | -1, artistIds = [`artist-${id}`]) => ({ trackId: id, artistIds, value })
  const phase = { key: 'warm' as const, bpmFrom: 124, bpmTo: 124, popularity: 20 }
  const place = { profile: 'house' as const, phase, index: 0, positions: 1, others: [], used: [] }
  const ids = (list: ReturnType<typeof rankAlternatives>) => list.map((c) => c.trackId)
  const equal = ['a', 'b', 'c'].map((id) => song(id, { bpm: 124 }))

  it('puts the liked one before and the disliked one after its equals, with any seed', () => {
    const tastes = tastesOf([vote('c', 1), vote('a', -1)])

    expect(ids(rankAlternatives({ ...place, candidates: equal, tastes }))).toEqual(['c', 'b', 'a'])
    for (let seed = 0; seed < 20; seed++) {
      const made = trackIds(make({ seed, candidates: equal.map((c) => ({ ...c, bpm: 126 })), duration: 20, tastes }))
      expect(made.slice(0, 3)).toEqual(['c', 'b', 'a'])
    }
  })

  it('gives 15 points to the song and 6 to its artist, capped at 20 together', () => {
    const tastes = tastesOf([vote('one', 1, ['x']), vote('two', 1, ['x']), vote('three', -1, ['y'])])

    expect(tastes.songs).toEqual(new Map([['one', 15], ['two', 15], ['three', -15]]))
    expect(tastes.artists).toEqual(new Map([['x', 6], ['y', -6]]))
    // The other song of a liked artist goes first, whatever the order of the ids.
    const candidates = [song('a', { bpm: 124 }), song('z', { bpm: 124, artistIds: ['x'] })]
    expect(ids(rankAlternatives({ ...place, candidates, tastes }))).toEqual(['z', 'a'])
    // 21 points of liking count as 20: 30 of popularity apart (3 points of score) decide.
    const capped = [
      song('one', { bpm: 124, artistIds: ['x'], popularity: 20 }),
      song('other', { bpm: 124, popularity: 20 }),
    ]
    const rank = (bpm: number) =>
      ids(rankAlternatives({ ...place, candidates: [capped[0]!, { ...capped[1]!, bpm }], tastes }))
    // 2.6 % away from the position is 26 points, and 2 % is about 20.
    expect(rank(124 * 1.021)[0]).toBe('one')
    expect(rank(124)[0]).toBe('one')
  })

  it('never excludes a disliked song', () => {
    const only = [song('a', { bpm: 124 })]
    const tastes = tastesOf([vote('a', -1)])

    expect(ids(rankAlternatives({ ...place, candidates: only, tastes }))).toEqual(['a'])
    expect(trackIds(make({ candidates: [song('a')], duration: 20, tastes }))).toEqual(['a'])
  })

  it.each([
    ['key', { bpm: 123, key: 7, mode: 1 }],
    ['BPM', { bpm: 122 }],
  ])('never lets a liking beat a %s clash', (_, clash) => {
    const previous = { artistIds: ['neighbour'], bpm: 126, camelot: '8A' }
    // The clean one is disliked and far in everything else; the clashing one, liked and exact.
    const candidates = [song('clean', { bpm: 126.5, popularity: 100, energy: 1 }), song('clash', clash)]
    const tastes = tastesOf([vote('clean', -1), vote('clash', 1)])
    const at123 = { ...phase, bpmFrom: 123, bpmTo: 123 }

    expect(ids(rankAlternatives({ ...place, phase: at123, candidates, previous, tastes }))).toEqual(['clean', 'clash'])
    const start = { id: 's', titleKey: 's', isrc: null, ...previous }
    for (let seed = 0; seed < 20; seed++) {
      const made = make({ seed, candidates, slots: [[start, null]], phases: [{ key: 'warm' }], tastes })
      expect(trackIds(made)).toEqual(['s', 'clean'])
    }
  })

  it('changes nothing without votes, nor for songs and artists nobody voted', () => {
    for (const seed of [1, 2, 3]) {
      expect(make({ seed, tastes: tastesOf([]) })).toEqual(make({ seed }))
      expect(make({ seed, tastes: tastesOf([vote('elsewhere', 1)]) })).toEqual(make({ seed }))
    }
  })
})
