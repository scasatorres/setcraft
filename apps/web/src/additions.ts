import type { AddFailure } from './stores/artists'
import type { AddTrackFailure } from './stores/tracks'

/** The artist being added to a list, and what came of the last one. */
export interface Addition {
  /** ID of the artist being checked. */
  adding: string | null
  failure: { reason: Exclude<AddFailure, 'expired'>; name: string } | null
  added: string | null
}

export const noAddition = (): Addition => ({ adding: null, failure: null, added: null })

/** The same for the tracks asked for. */
export interface TrackAddition {
  /** ID of the track being checked. */
  adding: string | null
  failure: { reason: Exclude<AddTrackFailure, 'expired'>; title: string } | null
  added: string | null
}

export const noTrackAddition = (): TrackAddition => ({ adding: null, failure: null, added: null })
