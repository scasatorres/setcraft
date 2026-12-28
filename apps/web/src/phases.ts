import { PROFILES, type PhaseKey } from '@setcraft/shared'

// Written out in full so Tailwind finds them. Always shown next to the name of the phase.
export const phaseColor: Record<PhaseKey, { fill: string; border: string; edge: string; card: string; svg: string }> = {
  warm: { fill: 'bg-warm', border: 'border-warm', edge: 'border-l-warm', card: 'border-l-warm!', svg: 'fill-warm' },
  rise: { fill: 'bg-rise', border: 'border-rise', edge: 'border-l-rise', card: 'border-l-rise!', svg: 'fill-rise' },
  known: { fill: 'bg-known', border: 'border-known', edge: 'border-l-known', card: 'border-l-known!', svg: 'fill-known' },
  peak: { fill: 'bg-peak', border: 'border-peak', edge: 'border-l-peak', card: 'border-l-peak!', svg: 'fill-peak' },
  close: { fill: 'bg-close', border: 'border-close', edge: 'border-l-close', card: 'border-l-close!', svg: 'fill-close' },
}

/** Where there is no set yet: the access screen and the empty list. */
export const samplePhases = PROFILES.house.phases.map(({ key, share }) => ({ key, minutes: share }))
