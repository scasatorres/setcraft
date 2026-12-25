import {
  artistSchema,
  artistSearchSchema,
  referenceArtistsSchema,
  type Artist,
  type ProfileId,
  type ReferenceArtists,
} from '@setcraft/shared'
import { defineStore } from 'pinia'
import { useSessionStore } from './session'

/** `permission`: Spotify ended it, so only signing in again brings the search back. */
export type SearchFailure = 'expired' | 'permission' | 'limit' | 'failed'
/** `tracks`: the catalog has nothing of theirs to use. */
export type AddFailure = 'expired' | 'tracks' | 'limit' | 'failed'

export const useArtistsStore = defineStore('artists', () => {
  const session = useSessionStore()

  async function send(path: string, init: RequestInit = {}, timeout = 20_000) {
    const response = await fetch(`/api/artists${path}`, { ...init, signal: AbortSignal.timeout(timeout) })
    if (response.status === 401) session.expire()
    return response
  }

  const errorOf = async (response: Response) =>
    ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error

  async function reference(profile: ProfileId): Promise<ReferenceArtists | 'expired' | 'failed'> {
    try {
      const response = await send(`/reference/${profile}`)
      if (response.status === 401) return 'expired'
      if (!response.ok) return 'failed'
      return referenceArtistsSchema.parse(await response.json())
    } catch {
      return 'failed'
    }
  }

  async function search(query: string): Promise<Artist[] | SearchFailure> {
    try {
      // Longer than a renewal of the Spotify access plus the search.
      const response = await send(`?${new URLSearchParams({ q: query })}`, {}, 30_000)
      if (response.status === 401) return 'expired'
      if (response.status === 429) return 'limit'
      if (response.status === 403 && (await errorOf(response)) === 'spotify_permission_ended') return 'permission'
      if (!response.ok) return 'failed'
      return artistSearchSchema.parse(await response.json()).artists
    } catch {
      return 'failed'
    }
  }

  /** Checks and loads the artist: the name that comes back is the one of the catalog. */
  async function add(id: string): Promise<Artist | AddFailure> {
    try {
      // Longer than the server may take to load an artist.
      const response = await send(
        '',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) },
        70_000,
      )
      if (response.status === 401) return 'expired'
      if (response.status === 429) return 'limit'
      if (response.status === 422 && (await errorOf(response)) === 'artist_without_tracks') return 'tracks'
      if (!response.ok) return 'failed'
      return artistSchema.parse(await response.json())
    } catch {
      return 'failed'
    }
  }

  return { reference, search, add }
})
