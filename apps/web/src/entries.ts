// Where the entries of a set are, and where moving one takes it. Pure.
import type { SetDetail, SetEntry } from '@setcraft/shared'

type Phases = SetDetail['phases']
export type TrackEntry = Extract<SetEntry, { type: 'track' }>
export type GapEntry = Extract<SetEntry, { type: 'gap' }>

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
