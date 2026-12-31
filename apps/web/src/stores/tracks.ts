import { trackRefSchema, trackSearchSchema, type TrackRef } from '@setcraft/shared'
import { defineStore } from 'pinia'
import type { SearchFailure } from './artists'
import { useSessionStore } from './session'

/** `data`: the catalog does not know it. */
export type AddTrackFailure = 'expired' | 'data' | 'permission' | 'limit' | 'failed'

export const useTracksStore = defineStore('tracks', () => {
  const session = useSessionStore()

  async function send(path: string, init: RequestInit = {}, timeout = 30_000) {
    const response = await fetch(`/api/tracks${path}`, { ...init, signal: AbortSignal.timeout(timeout) })
    if (response.status === 401) session.expire()
    return response
  }

  const errorOf = async (response: Response) =>
    ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error

  async function search(query: string): Promise<TrackRef[] | SearchFailure> {
    try {
      // Longer than a renewal of the Spotify access plus the search.
      const response = await send(`?${new URLSearchParams({ q: query })}`)
      if (response.status === 401) return 'expired'
      if (response.status === 429) return 'limit'
      if (response.status === 403 && (await errorOf(response)) === 'spotify_permission_ended') return 'permission'
      if (!response.ok) return 'failed'
      return trackSearchSchema.parse(await response.json()).tracks
    } catch {
      return 'failed'
    }
  }

  /** Checks and keeps the track: the name that comes back is the one of the catalog. */
  async function add(id: string): Promise<TrackRef | AddTrackFailure> {
    try {
      // Longer than the server may take to ask the catalog.
      const response = await send(
        '',
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) },
        70_000,
      )
      if (response.status === 401) return 'expired'
      if (response.status === 429) return 'limit'
      if (response.status === 422 && (await errorOf(response)) === 'track_without_data') return 'data'
      if (response.status === 403 && (await errorOf(response)) === 'spotify_permission_ended') return 'permission'
      if (!response.ok) return 'failed'
      return trackRefSchema.parse(await response.json())
    } catch {
      return 'failed'
    }
  }

  return { search, add }
})
