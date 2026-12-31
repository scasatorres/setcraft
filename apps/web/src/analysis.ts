// What the panel says of a whole set, from the entries in sight. Pure.
import type { Artist, SetDetail } from '@setcraft/shared'
import type { TrackEntry } from './entries'

export function analyse(phases: SetDetail['phases'], references: Artist[]) {
  const columns = phases.flatMap((phase) => phase.entries.map((entry) => ({ phase: phase.key, entry })))
  const songs = columns.flatMap(({ entry }) => (entry.type === 'track' ? [entry] : []))
  const noData = (track: TrackEntry) => track.bpm === null || track.camelot === null
  const forced = (track: TrackEntry) => !!track.transition?.warnings.includes('bpm')

  /** Worth a look: a gap, a warned transition or a song without BPM or key. */
  const review = columns
    .map((column, index) => ({ ...column, n: index + 1 }))
    .filter(({ entry }) => entry.type === 'gap' || !!entry.transition?.warnings.length || noData(entry))

  /** One per place of the set: the change of BPM into it, where it can be told. */
  const jumps = columns.map(({ phase, entry }, index) => {
    const percent = entry.type === 'track' ? (entry.transition?.percent ?? null) : null
    const previous = columns[index - 1]?.entry
    const from = percent !== null && previous?.type === 'track' ? previous.bpm : null
    return { id: entry.id, phase, n: index + 1, percent, from, entry, forced: entry.type === 'track' && forced(entry) }
  })
  const biggest = jumps
    .flatMap((jump) =>
      jump.entry.type === 'track' && jump.percent !== null && jump.from !== null && jump.entry.bpm !== null
        ? [{ ...jump, percent: jump.percent, from: jump.from, to: jump.entry.bpm, title: jump.entry.title }]
        : [],
    )
    .sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent))
    .slice(0, 3)

  const used = new Map<string, number>()
  for (const { camelot } of songs) if (camelot) used.set(camelot, (used.get(camelot) ?? 0) + 1)
  // Only where both keys are known; the clash is the one the server tells.
  const pairs = songs.flatMap(({ transition }) => (transition?.from && transition.to ? [transition] : []))

  const reference = new Set(references.map((artist) => artist.id))
  const artists = new Map<string, { id: string; name: string; songs: number; reference: boolean }>()
  for (const { artists: names, artistIds } of songs) {
    // By ID, as names repeat.
    const credited = new Map(names.map((name, i) => [artistIds[i] ?? name, name]))
    for (const [id, name] of credited) {
      const artist = artists.get(id) ?? { id, name, songs: 0, reference: reference.has(id) }
      artists.set(id, { ...artist, songs: artist.songs + 1 })
    }
  }

  return {
    review,
    jumps,
    biggest,
    keys: {
      used: new Map([...used].sort(([a], [b]) => parseInt(a) - parseInt(b) || a.localeCompare(b))),
      pairs: pairs.length,
      neighbours: pairs.filter((pair) => !pair.warnings.includes('key')).length,
    },
    artists: [...artists.values()].sort((a, b) => b.songs - a.songs || a.name.localeCompare(b.name)),
    export: {
      songs: songs.length,
      gaps: columns.length - songs.length,
      forced: songs.filter(forced).length,
      noData: songs.filter(noData).length,
      pinned: songs.filter((track) => track.pinned).length,
    },
  }
}
