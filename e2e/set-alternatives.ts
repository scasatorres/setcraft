// Steps shared by the alternatives and regeneration tests (slice 4b).
import type { APIRequestContext } from '@playwright/test'
import { RECCOBEATS, WEB } from './env'
import { expect, origin, sql } from './helpers'
import { read } from './set-edit'

export interface Alternative {
  trackId: string
  title: string
  artists: string[]
  bpm: number
  camelot: string | null
  warnings: string[]
}
export interface Page {
  alternatives: Alternative[]
  more: boolean
  missingArtists: string[]
}

export const askAlternatives = (request: APIRequestContext, id: string, entry: string, data: object) =>
  request.post(`${WEB}/api/sets/${id}/entries/${entry}/alternatives`, { headers: origin, data })

export const regenerate = (request: APIRequestContext, id: string, data: object) =>
  request.post(`${WEB}/api/sets/${id}/regenerate`, { headers: origin, data })

export async function alternatives(request: APIRequestContext, id: string, entry: string, page = 0) {
  const { revision } = await read(request, id)
  const response = await askAlternatives(request, id, entry, { revision, page })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as Page
}

/** Every page, checking that each holds three but for the last, which says there are no more. */
export async function allAlternatives(request: APIRequestContext, id: string, entry: string) {
  const all: Alternative[] = []
  for (let page = 0; ; page++) {
    expect(page, 'pages never end').toBeLessThan(400)
    const { alternatives: found, more } = await alternatives(request, id, entry, page)
    all.push(...found)
    if (!more) {
      expect(found.length).toBeLessThanOrEqual(3)
      return all
    }
    expect(found).toHaveLength(3)
  }
}

export async function catalogDown(down: boolean) {
  const response = await fetch(`${RECCOBEATS}/_mode`, { method: 'POST', body: JSON.stringify({ down }) })
  expect(response.ok).toBe(true)
}

/** The catalog fails and nothing of it is kept: it has to be asked again. */
export async function loseCatalog() {
  await sql('update artists set loaded_at = null')
  await catalogDown(true)
}

export const trackIdsOf = async (set: string) =>
  (await sql(`select track_id from set_tracks where set_id = '${set}' and track_id is not null order by position`)).map(
    (r) => r.track_id as string,
  )

/**
 * Leaves exactly `count` songs that can take the place at `position`: at 126 BPM and 8A, in no
 * set and by none of the artists around it. Everything else in the catalog loses its tempo.
 */
export async function pool(set: string, position: number, count: number) {
  await sql(`update tracks set bpm = null where spotify_id not in (select track_id from set_tracks where track_id is not null)`)
  const chosen = await sql(`
    update tracks set bpm = 126, key = 9, mode = 0 where spotify_id in (
      select t.spotify_id from tracks t
      where t.spotify_id not in (select track_id from set_tracks where track_id is not null)
        and not exists (select 1 from track_artists a where a.track_id = t.spotify_id and a.artist_id in (
          select b.artist_id from set_tracks s join track_artists b on b.track_id = s.track_id
          where s.set_id = '${set}' and s.position between ${position - 1} and ${position + 1}))
      order by t.spotify_id limit ${count})
    returning spotify_id, title`)
  expect(chosen).toHaveLength(count)
  return chosen.map((r) => ({ trackId: r.spotify_id as string, title: r.title as string }))
}

export const generations = async () =>
  Number((await sql(`select coalesce(sum(count), 0) as n from usage_counters where key like 'generation:%'`))[0]!.n)
