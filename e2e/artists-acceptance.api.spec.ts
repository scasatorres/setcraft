// Acceptance criteria of the reference artists that only need HTTP, against the built API.
import { createHash } from 'node:crypto'
import type { APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { count, expect, origin, signIn, spotifyMode, sql, test } from './helpers'

const sha = (value: string) => createHash('sha1').update(value).digest('hex').slice(0, 22)

const search = (request: APIRequestContext) => request.get(`${WEB}/api/artists?q=nueve`)
const add = (request: APIRequestContext, id: string) =>
  request.post(`${WEB}/api/artists`, { headers: origin, data: { id } })
const create = (request: APIRequestContext, artistIds: string[]) =>
  request.post(`${WEB}/api/sets`, {
    headers: origin,
    data: { profile: 'house', duration: 20, bpm: 126, name: 'House de prueba', artistIds },
  })

/** Time passes for the Spotify access. */
const expire = () => sql("update spotify_tokens set access_expires_at = now() - interval '1 second'")

test.beforeEach(() => sql('delete from sets'))

test('5: a renewal that fails for a while is not an ended permission, and the next search works', async ({ request }) => {
  await signIn(request)
  await expire()
  await spotifyMode({ refreshStatus: 500 })
  const failed = await search(request)
  expect(failed.status(), await failed.text()).toBe(503)
  expect(await failed.json()).toEqual({ error: 'spotify_unavailable' })

  await spotifyMode()
  const after = await search(request)
  expect(after.status(), await after.text()).toBe(200)
})

test('2: sets made at once with their own lists are all made, and one of the lists is kept', async ({ request }) => {
  await signIn(request)
  const lists = [0, 1, 2, 3, 4].map((n) => [0, 1, 2].map((m) => sha(`at once ${n} ${m}`)))
  for (const id of lists.flat()) expect((await add(request, id)).status()).toBe(200)

  const statuses = (await Promise.all(lists.map((ids) => create(request, ids)))).map((r) => r.status())

  expect(statuses).toEqual([201, 201, 201, 201, 201])
  expect(await count('sets')).toBe(5)
  const kept = (await (await request.get(`${WEB}/api/artists/reference/house`)).json()) as { artists: { id: string }[] }
  expect(lists).toContainEqual(kept.artists.map((artist) => artist.id))
})
