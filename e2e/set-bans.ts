// Steps shared by the ban tests (slice 4c).
import type { APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, sql } from './helpers'
import { read, type SetDetail, entries } from './set-edit'

export interface Ban {
  id: string
  kind: 'track' | 'artist'
  name: string
  artists: string[]
}

export const askBan = (
  request: APIRequestContext,
  id: string,
  entry: string,
  data: object,
  headers: Record<string, string> = origin,
) => request.post(`${WEB}/api/sets/${id}/entries/${entry}/ban`, { headers, data })

/** A ban over the current revision that must be accepted. Without artist, of the song. */
export async function ban(request: APIRequestContext, id: string, entry: string, artistId?: string) {
  const { revision } = await read(request, id)
  const data = artistId ? { revision, kind: 'artist', artistId } : { revision, kind: 'track' }
  const response = await askBan(request, id, entry, data)
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as SetDetail
}

export async function bans(request: APIRequestContext) {
  const response = await request.get(`${WEB}/api/bans`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { bans: Ban[] }).bans
}

export const lift = (request: APIRequestContext, id: string, headers: Record<string, string> = origin) =>
  request.delete(`${WEB}/api/bans/${id}`, { headers })

export const entryIds = (set: SetDetail) => entries(set).map((e) => e.id)

/** The song of each entry of a set as it is shown, or null for a gap. */
export async function songs(set: string) {
  const rows = await sql(
    `select id, track_id from set_tracks where set_id = '${set}' and not removed order by position`,
  )
  return rows.map((r) => ({ entry: r.id as string, track: r.track_id as string | null }))
}

export const artistOf = async (track: string) =>
  (await sql(`select a.spotify_id as id, a.name from track_artists t join artists a on a.spotify_id = t.artist_id
    where t.track_id = '${track}' order by t.position limit 1`))[0] as { id: string; name: string }

export const tracksOf = async (artist: string) =>
  (await sql(`select track_id from track_artists where artist_id = '${artist}'`)).map((r) => r.track_id as string)

/** Adds a second credit to a song: another artist of the catalog. */
export async function addArtist(track: string) {
  const first = await artistOf(track)
  const other = (await sql(`select spotify_id as id, name from artists where spotify_id <> '${first.id}' order by spotify_id limit 1`))[0] as {
    id: string
    name: string
  }
  await sql(`insert into track_artists (track_id, artist_id, position) values ('${track}', '${other.id}', 1)`)
  return other
}

/** Only these songs can be proposed from now on: at 126 BPM and 8A, the rest without tempo. */
export async function only(tracks: string[]) {
  await sql('update tracks set bpm = null')
  await sql(`update tracks set bpm = 126, key = 9, mode = 0 where spotify_id in (${tracks.map((t) => `'${t}'`).join()})`)
}
