// Where the entries of a set are, and where moving one takes it. Pure.
import type { SetDetail, SetEntry } from '@setcraft/shared'

type Phases = SetDetail['phases']
export type TrackEntry = Extract<SetEntry, { type: 'track' }>
export type GapEntry = Extract<SetEntry, { type: 'gap' }>

/** The Spotify ID of its song, which is what a vote is about. */
export const trackIdOf = (entry: TrackEntry) => entry.url.slice(entry.url.lastIndexOf('/') + 1)

/** `index` among the entries of the phase without the one that moves. */
export interface Place {
  phase: number
  index: number
}

export function placeOf(phases: Phases, id: string): Place {
  const phase = phases.findIndex((p) => p.entries.some((entry) => entry.id === id))
  return { phase, index: phases[phase]!.entries.findIndex((entry) => entry.id === id) }
}

/** The phases with that entry in the given place, before the server says how it sounds. */
export function movedTo(phases: Phases, id: string, { phase, index }: Place): Phases {
  const moved = phases.flatMap((p) => p.entries).find((entry) => entry.id === id)!
  return phases.map((p, i) => {
    const entries = p.entries.filter((entry) => entry !== moved)
    return { ...p, entries: i === phase ? entries.toSpliced(index, 0, moved) : entries }
  })
}

/** One place up or down, into the next phase at its ends. Null at the ends of the set. */
export function step(phases: Phases, id: string, direction: -1 | 1): Place | null {
  const { phase, index } = placeOf(phases, id)
  const others = (p: number) => phases[p]!.entries.filter((entry) => entry.id !== id).length
  if (direction < 0) {
    if (index > 0) return { phase, index: index - 1 }
    // Before the last one of the phase above.
    return phase > 0 ? { phase: phase - 1, index: Math.max(0, others(phase - 1) - 1) } : null
  }
  if (index < others(phase)) return { phase, index: index + 1 }
  // After the first one of the phase below.
  return phase < phases.length - 1 ? { phase: phase + 1, index: Math.min(1, others(phase + 1)) } : null
}

/** Which phase has that entry; -1 if none. */
export const phaseOf = (phases: Phases, id: string) => phases.findIndex((p) => p.entries.some((entry) => entry.id === id))

/**
 * Where an entry goes when dropped on a closed phase: the end it comes in by, the start going down
 * and the end going up. Over its own phase, nowhere else.
 */
export function entryPlace(phases: Phases, id: string, phase: number): Place {
  const from = placeOf(phases, id)
  if (from.phase === phase) return from
  return { phase, index: phase > from.phase ? 0 : phases[phase]!.entries.length }
}

/** What a phase says of itself when closed: how it is entered and left, by the songs with BPM. */
export function phaseSummary(entries: SetEntry[]) {
  const songs = entries.filter((entry): entry is TrackEntry => entry.type === 'track')
  const known = songs.filter((song) => song.bpm !== null)
  const energies = songs.flatMap((song) => (song.energy === null ? [] : [Math.round(song.energy * 10)]))
  return {
    songs: songs.length,
    gaps: entries.length - songs.length,
    warnings: songs.filter((song) => song.transition?.warnings.length).length,
    first: known[0] ?? null,
    last: known.at(-1) ?? null,
    energy: energies.length ? { from: energies[0]!, to: energies.at(-1)! } : null,
  }
}
