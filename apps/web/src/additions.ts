import type { AddFailure } from './stores/artists'

/** The artist being added to a list, and what came of the last one. */
export interface Addition {
  /** ID of the artist being checked. */
  adding: string | null
  failure: { reason: Exclude<AddFailure, 'expired'>; name: string } | null
  added: string | null
}

export const noAddition = (): Addition => ({ adding: null, failure: null, added: null })
