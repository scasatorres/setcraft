// Steps shared by the export tests (slice 5). The playlists live in the fake Spotify.
import type { APIRequestContext } from '@playwright/test'
import { SPOTIFY, WEB } from './env'
import { expect, origin } from './helpers'
import { songs } from './set-bans'

export interface Playlist {
  id: string
  owner: string
  name: string
  public: boolean
  followed: boolean
  uris: string[]
}

/** The playlists of one test: the fake keeps those of the whole run. */
export async function tracker() {
  const all = async () => ((await (await fetch(`${SPOTIFY}/_playlists`)).json()) as { playlists: Playlist[] }).playlists
  const before = new Set((await all()).map((p) => p.id))
  return async () => (await all()).filter((p) => !before.has(p.id))
}

export async function deleteInSpotify(id: string) {
  const response = await fetch(`${SPOTIFY}/_playlists/delete`, { method: 'POST', body: JSON.stringify({ id }) })
  expect(response.ok).toBe(true)
}

/** The songs a set shows now, in its order, as Spotify addresses them. */
export const uris = async (set: string) =>
  (await songs(set)).filter((s) => s.track).map((s) => `spotify:track:${s.track}`)

export const askExport = (request: APIRequestContext, set: string, data: object = {}) =>
  request.post(`${WEB}/api/sets/${set}/export`, { headers: origin, data })
