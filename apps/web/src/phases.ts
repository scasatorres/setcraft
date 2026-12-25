import { PROFILES, type PhaseKey } from '@setcraft/shared'

// Written out in full so Tailwind finds them. Always shown next to the name of the phase.
export const phaseColor: Record<PhaseKey, { fill: string; border: string }> = {
  warm: { fill: 'bg-warm', border: 'border-warm' },
  rise: { fill: 'bg-rise', border: 'border-rise' },
  known: { fill: 'bg-known', border: 'border-known' },
  peak: { fill: 'bg-peak', border: 'border-peak' },
  close: { fill: 'bg-close', border: 'border-close' },
}

/** Where there is no set yet: the access screen and the empty list. */
export const samplePhases = PROFILES.house.phases.map(({ key, share }) => ({ key, minutes: share }))

/** Minutes of each phase of a profile, as the server splits them. */
export function phaseMinutes(phases: { key: PhaseKey; share: number }[], duration: number) {
  const exact = phases.map((phase) => (duration * phase.share) / 100)
  const minutes = exact.map(Math.floor)
  const byRemainder = exact.map((_, i) => i).sort((a, b) => exact[b]! - minutes[b]! - (exact[a]! - minutes[a]!) || a - b)
  for (let i = 0, left = duration - minutes.reduce((a, b) => a + b, 0); i < left; i++) minutes[byRemainder[i]!]!++
  return phases.map((phase, i) => ({ key: phase.key, minutes: minutes[i]! }))
}
