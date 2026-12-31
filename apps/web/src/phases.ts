import { PROFILES, type PhaseKey } from '@setcraft/shared'

// Written out in full so Tailwind finds them. Always shown next to the name of the phase.
export const phaseColor: Record<PhaseKey, { fill: string; border: string; edge: string; card: string; svg: string }> = {
  warm: { fill: 'bg-phase-warm', border: 'border-phase-warm', edge: 'border-l-phase-warm', card: 'border-l-phase-warm!', svg: 'fill-phase-warm' },
  rise: { fill: 'bg-phase-rise', border: 'border-phase-rise', edge: 'border-l-phase-rise', card: 'border-l-phase-rise!', svg: 'fill-phase-rise' },
  known: { fill: 'bg-phase-known', border: 'border-phase-known', edge: 'border-l-phase-known', card: 'border-l-phase-known!', svg: 'fill-phase-known' },
  peak: { fill: 'bg-phase-peak', border: 'border-phase-peak', edge: 'border-l-phase-peak', card: 'border-l-phase-peak!', svg: 'fill-phase-peak' },
  close: { fill: 'bg-phase-close', border: 'border-phase-close', edge: 'border-l-phase-close', card: 'border-l-phase-close!', svg: 'fill-phase-close' },
}

/** Where there is no set yet: the access screen and the empty list. */
export const samplePhases = PROFILES.house.phases.map(({ key, share }) => ({ key, minutes: share }))
