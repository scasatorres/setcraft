// What can be tuned of a set, as it is written in the form.
import {
  PROFILES,
  resolvePhases,
  SET_LIMITS,
  split,
  type PhaseKey,
  type PhaseSetting,
  type ProfileId,
  type SetSettings,
} from '@setcraft/shared'

/** A whole number within limits, also pasted with its unit. Otherwise null. */
export function readWhole(text: unknown, unit: string, { min, max }: { min: number; max: number }) {
  const match = typeof text === 'string' ? new RegExp(`^\\s*(\\d+)\\s*(${unit})?\\s*$`, 'i').exec(text) : null
  const value = match ? Number(match[1]) : NaN
  return value >= min && value <= max ? value : null
}

/** Minutes per song, with a comma or a point. */
export function readTrackMinutes(text: string) {
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*(min)?\s*$/i.exec(text)
  const value = match ? Number(match[1]!.replace(',', '.')) : NaN
  return value >= SET_LIMITS.trackMinutes.min && value <= SET_LIMITS.trackMinutes.max ? value : null
}

/** «121 a 123», «121-123», «121 to 123 BPM» or a single number for the whole phase. */
export function readRange(text: string) {
  const match = /^\s*(\d+)\s*(?:bpm)?\s*(?:(?:a|to|-|–|—|→)?\s*(\d+)\s*(?:bpm)?)?\s*$/i.exec(text)
  if (!match) return null
  const [from, to] = [Number(match[1]), Number(match[2] ?? match[1])]
  const { min, max } = SET_LIMITS.phaseBpm
  return from >= min && from <= max && to >= min && to <= max ? { from, to } : null
}

/** What was changed in the phases of a profile. What is not here follows the profile. */
export interface Tuning {
  removed: PhaseKey[]
  /** Once one is written, all of them are kept: they have to add up to 100. */
  shares: Partial<Record<PhaseKey, string>> | null
  bpm: Partial<Record<PhaseKey, string>>
  popularity: Partial<Record<PhaseKey, number>>
}

/** Starting from the settings of another set, when they are given. `write` puts a range as the screen does. */
export function tuningFrom(
  profile: ProfileId,
  phases: PhaseSetting[] | undefined,
  write: (range: { from: number; to: number }) => string,
): Tuning {
  const tuning: Tuning = { removed: [], shares: null, bpm: {}, popularity: {} }
  // Phases of another profile say nothing about this one.
  const own = phases?.filter((phase) => PROFILES[profile].phases.some((base) => base.key === phase.key))
  if (!own?.length) return tuning
  tuning.removed = PROFILES[profile].phases.map((p) => p.key).filter((key) => !own.some((p) => p.key === key))
  for (const { key, share, bpm, popularity } of own) {
    if (share !== undefined) (tuning.shares ??= {})[key] = String(share)
    if (bpm) tuning.bpm[key] = write(bpm)
    if (popularity !== undefined) tuning.popularity[key] = popularity
  }
  return tuning
}

const kept = (profile: ProfileId, tuning: Tuning) =>
  PROFILES[profile].phases.filter((phase) => !tuning.removed.includes(phase.key))

/** Each phase that stays, with what its fields show and what they are read as. */
export function phaseForms(profile: ProfileId, bpm: number, popularity: number, tuning: Tuning) {
  const phases = kept(profile, tuning).map(({ key }) => ({ key }))
  return resolvePhases(profile, bpm, { popularity, phases }).map((phase) => {
    const share = tuning.shares?.[phase.key] ?? String(phase.share)
    const written = tuning.bpm[phase.key]
    return {
      key: phase.key,
      share,
      shareValue: readWhole(share, '%', SET_LIMITS.share),
      /** For the sizes while what is written cannot be read. */
      weight: readWhole(share, '%', SET_LIMITS.share) ?? phase.share,
      /** Null while it follows the profile. */
      bpmText: written ?? null,
      bpm: written === undefined ? { from: phase.bpmFrom, to: phase.bpmTo } : readRange(written),
      popularity: tuning.popularity[phase.key] ?? phase.popularity,
      ownPopularity: tuning.popularity[phase.key] !== undefined,
    }
  })
}

/** Applies `shares` of the given total to those phases, if all of them can be read. */
function rescale(profile: ProfileId, tuning: Tuning, keys: PhaseKey[], total: number) {
  // What cannot be read counts as the profile has it: the rest could not make room otherwise.
  const values = keys.map(
    (key) =>
      readWhole(tuning.shares![key], '%', SET_LIMITS.share) ??
      PROFILES[profile].phases.find((phase) => phase.key === key)!.share,
  )
  const parts = split(total, values)
  keys.forEach((key, i) => (tuning.shares![key] = String(parts[i])))
}

export function removePhase(profile: ProfileId, tuning: Tuning, key: PhaseKey) {
  if (kept(profile, tuning).length < 2) return
  tuning.removed.push(key)
  if (tuning.shares) rescale(profile, tuning, kept(profile, tuning).map((phase) => phase.key), 100)
}

export function restorePhase(profile: ProfileId, tuning: Tuning, key: PhaseKey) {
  tuning.removed = tuning.removed.filter((removed) => removed !== key)
  if (!tuning.shares) return
  // It comes back with the share of its profile, and the others make room.
  const share = PROFILES[profile].phases.find((phase) => phase.key === key)!.share
  const others = kept(profile, tuning).flatMap((phase) => (phase.key === key ? [] : [phase.key]))
  rescale(profile, tuning, others, 100 - share)
  tuning.shares[key] = String(share)
}

/** What has to be sent of the phases: nothing if they are those of the profile. */
export function phaseSettings(profile: ProfileId, tuning: Tuning): SetSettings['phases'] {
  const phases = kept(profile, tuning).map(({ key }) => {
    const bpm = tuning.bpm[key] === undefined ? null : readRange(tuning.bpm[key])
    return {
      key,
      ...(tuning.shares && { share: readWhole(tuning.shares[key], '%', SET_LIMITS.share)! }),
      ...(bpm && { bpm }),
      ...(tuning.popularity[key] !== undefined && { popularity: tuning.popularity[key] }),
    }
  })
  const changed = tuning.removed.length || phases.some((phase) => Object.keys(phase).length > 1)
  return changed ? phases : undefined
}

/** The only way popularity is told: the number is never shown. */
export function popularityWord(popularity: number) {
  if (popularity <= 33) return 'low'
  return popularity <= 66 ? 'mid' : 'high'
}

/** What a phase is, in a line. `t` is that of the screen, so it follows its language. */
export function phaseSummary(
  t: (key: string, values?: Record<string, unknown>) => string,
  phase: ReturnType<typeof phaseForms>[number],
) {
  return t('create.phaseSummary', {
    share: phase.shareValue ?? phase.share,
    bpm: phase.bpm ? t('create.range', phase.bpm) : phase.bpmText,
    popularity: t(`create.popularityWords.${popularityWord(phase.popularity)}`),
  })
}
