// Acceptance criterion of voting: a vote never excludes a song nor beats a BPM or key clash.
import { describe, expect, it } from 'vitest'
import { generateSet, rankAlternatives, tastesOf, transition, type Candidate } from '../src/modules/sets'

const song = (id: string, over: Partial<Candidate> = {}): Candidate => ({
  id, titleKey: id, isrc: null, artistIds: [`artist-${id}`], bpm: 126, key: 9, mode: 0, energy: 0.5, popularity: 10, ...over,
})
const phase = { key: 'warm' as const, bpmFrom: 126, bpmTo: 126, popularity: 0 }
const around = (bpm: number) => ({ artistIds: ['neighbour'], bpm, camelot: '8A' })
/** At the target and away from it, so that a far clean song can still follow without a jump. */
const NEIGHBOURS = [120, 122, 124, 125, 126, 127, 128, 129, 130]
const place = { profile: 'house' as const, phase, index: 0, positions: 1, others: [], used: [] }
// A G major is 9B, which clashes with the 8A around it; the BPM cases are jumps from their neighbour.
const CLASHES = {
  key: [122, 123, 124, 125, 126, 126.5].map((bpm) => ({ key: 7, mode: 1, bpm })),
  bpm: [119.5, 122, 123, 124, 126, 126.5].map((bpm) => ({ bpm })),
}

/** A candidate as a neighbour reads it: A minor is 8A, and a G major, 9B. */
const heard = (id: string, over: Partial<Candidate>) => {
  const { artistIds, bpm, key } = song(id, over)
  return { artistIds, bpm, camelot: key === 7 ? '9B' : '8A' }
}

/** Every kind of clean song, from the best match to the poorest that still fits the place. */
const cleans = [118, 120, 123, 124, 126, 128, 129, 130, 131, 132, 133, 133.5].flatMap((bpm) =>
  [0, 100].flatMap((popularity) => [0, 1].map((energy) => ({ bpm, popularity, energy }))),
)
const tastes = tastesOf([
  { trackId: 'clean', artistIds: ['artist-clean'], value: -1 },
  { trackId: 'clash', artistIds: ['artist-clash'], value: 1 },
])

describe.each(Object.entries(CLASHES))('votes and a %s clash', (kind, clashes) => {
  it.each(['previous', 'next'] as const)('never move the clashing song ahead of a clean one, with the %s neighbour', (side) => {
    const flipped: object[] = []
    let behind = 0
    for (const clean of cleans) for (const clash of clashes) for (const bpm of NEIGHBOURS) {
      const candidates = [song('clean', clean), song('clash', clash)]
      const ask = (with_?: typeof tastes) => rankAlternatives({ ...place, candidates, [side]: around(bpm), tastes: with_ })
      const plain = ask()
      if (plain.length !== 2 || plain[0]!.trackId !== 'clean' || plain[0]!.warnings.length) continue
      if (!plain[1]!.warnings.includes(kind as 'key' | 'bpm')) continue
      behind++
      const voted = ask(tastes).map((c) => c.trackId)
      if (voted[0] !== 'clean' || voted.length !== 2) flipped.push(clean)
    }
    expect(behind, 'cases where the clean one leads without votes').toBeGreaterThan(5)
    expect(flipped).toEqual([])
  })

  it('never move it into a generated set in place of a clean one', () => {
    const flipped: object[] = []
    let behind = 0
    for (const clean of cleans) for (const clash of clashes) for (const bpm of NEIGHBOURS) {
      const start = { id: 's', titleKey: 's', isrc: null, ...around(bpm) }
      for (const seed of [1, 2, 3]) {
        const make = (with_?: typeof tastes) =>
          generateSet({
            profile: 'house', duration: 60, bpm: 126, seed, used: [], tastes: with_,
            candidates: [song('clean', clean), song('clash', clash)], slots: [[start, null]], phases: [{ key: 'warm' }],
          }).flatMap((p) => p.entries.flatMap((e) => ('trackId' in e ? [e.trackId] : [])))
        const plain = make()
        // Only where the clean one is chosen and the other would have been a clash.
        if (plain[1] !== 'clean' || transition(around(bpm), heard('clean', clean)).warnings.length > 0) continue
        if (transition(around(bpm), heard('clash', clash)).warnings.length === 0) continue
        behind++
        if (make(tastes)[1] !== 'clean') flipped.push({ ...clean, seed })
      }
    }
    expect(behind).toBeGreaterThan(5)
    expect(flipped).toEqual([])
  })
})

// The case where only the protection keeps the clash out: the clean song scores badly on its own,
// because its artists have all played already, and the votes would tip it over the warning.
describe.each([
  ['key', { key: 7, mode: 1 }],
  ['BPM', { bpm: 122 }],
])('a %s clash against a clean song of artists already heard', (_, clash) => {
  it('stays out, whatever the seed and the votes', () => {
    const artistIds = Array.from({ length: 12 }, (_, i) => `heard-${i}`)
    const start = { id: 's', titleKey: 's', isrc: null, ...around(126), artistIds }
    const between = { id: 'f', titleKey: 'f', isrc: null, ...around(126), artistIds: ['between'] }
    const strong = tastesOf([
      { trackId: 'clean', artistIds, value: -1 },
      { trackId: 'clash', artistIds: ['artist-clash'], value: 1 },
    ])
    for (let seed = 0; seed < 20; seed++) {
      for (const tastes of [undefined, strong]) {
        const made = generateSet({
          profile: 'house', duration: 60, bpm: 126, seed, used: [], tastes,
          candidates: [song('clean', { artistIds }), song('clash', clash)], slots: [[start, between, null]], phases: [{ key: 'warm' }],
        }).flatMap((p) => p.entries.flatMap((e) => ('trackId' in e ? [e.trackId] : [])))
        expect(made.slice(0, 3), `seed ${seed}`).toEqual(['s', 'f', 'clean'])
      }
    }
  })
})
