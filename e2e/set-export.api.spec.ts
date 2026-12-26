// Acceptance criteria of slice 5 (export to Spotify), through the API of the built app.
import { request as playwright, type APIResponse } from '@playwright/test'
import { WEB } from './env'
import { expect, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'
import { ban } from './set-bans'
import { change, createSet, edit, entries, flatten, makeGap, read } from './set-edit'
import { askExport, deleteInSpotify, tracker, uris } from './set-export'

test.beforeEach(async ({ request }) => {
  await signIn(request)
})

/** An answer that must be `status`, and carries no token of Spotify. */
async function answer(response: APIResponse, status: number) {
  const text = await response.text()
  expect(response.status(), text).toBe(status)
  expect(text + JSON.stringify(response.headersArray())).not.toMatch(/fake-(access|refresh)-token/)
  return JSON.parse(text) as { url?: string; total?: number; created?: boolean; error?: string; added?: number }
}

test('1, 2: the playlist holds the songs as the set shows them now, and is updated in place', async ({ request }) => {
  const playlists = await tracker()
  const id = await createSet(request)
  await flatten(id)
  const all = await uris(id)
  const [removed, banned, noBpm, moved] = entries(await read(request, id)).map((e) => e.id)
  await edit(request, id, removed!, { removed: true })
  await ban(request, id, banned!)
  await change(id, 2, 'bpm = null, camelot = null')
  await makeGap(id, 4)
  await edit(request, id, moved!, { move: { phase: 1, index: 0 } })
  const expected = await uris(id)
  // The case is there: the song without BPM goes, the removed and the banned one do not.
  expect(entries(await read(request, id)).find((e) => e.id === noBpm)!.bpm).toBeNull()
  expect(expected).toContain(all[2])
  expect(expected).not.toContain(all[0])
  expect(expected).not.toContain(all[1])

  const first = await answer(await askExport(request, id), 200)

  expect(first).toMatchObject({ total: expected.length, created: true })
  let made = await playlists()
  expect(made).toHaveLength(1)
  expect(made[0]).toMatchObject({ name: 'Viernes en casa', public: false, uris: expected })
  expect(first.url).toBe(`https://open.spotify.com/playlist/${made[0]!.id}`)

  await edit(request, id, noBpm!, { removed: true })
  const second = await answer(await askExport(request, id, { confirmUpdate: true }), 200)

  expect(second).toEqual({ url: first.url, total: expected.length - 1, created: false })
  made = await playlists()
  expect(made).toHaveLength(1)
  expect(made[0]!.uris).toEqual(await uris(id))
  expect(JSON.stringify(await read(request, id))).not.toMatch(/fake-(access|refresh)-token/)
})

test('3, 4: failures around a deleted playlist never leave a second one behind', async ({ request }) => {
  const playlists = await tracker()
  const id = await createSet(request)
  const first = await answer(await askExport(request, id), 200)
  const old = first.url!.split('/').pop()!

  // Half an update, and the playlist deleted before trying again.
  await spotifyMode({ itemsStatus: 500 })
  expect(await answer(await askExport(request, id, { confirmUpdate: true }), 502)).toMatchObject({ error: 'export_partial', added: 0 })
  await spotifyMode()
  await deleteInSpotify(old)
  expect(await answer(await askExport(request, id), 409)).toEqual({ error: 'playlist_gone' })

  // The other one cannot be created: the set still knows the first was deleted.
  await spotifyMode({ createStatus: 400 })
  await answer(await askExport(request, id, { createNew: true }), 502)
  await spotifyMode()
  expect(await answer(await askExport(request, id), 409)).toEqual({ error: 'playlist_gone' })
  expect(await playlists()).toHaveLength(1)

  // The other one is created but gets no songs: trying again fills that one.
  await spotifyMode({ itemsStatus: 500 })
  expect(await answer(await askExport(request, id, { createNew: true }), 502)).toMatchObject({ error: 'export_partial' })
  await spotifyMode()
  const retried = await answer(await askExport(request, id, { createNew: true }), 200)

  const made = await playlists()
  expect(made).toHaveLength(2)
  expect(retried).toMatchObject({ created: false, url: `https://open.spotify.com/playlist/${made[1]!.id}` })
  expect(made[1]!.uris).toEqual(await uris(id))
})

test('5, 6: an invited user exports with their account and nobody exports the set of another', async ({ request }) => {
  const playlists = await tracker()
  const ofOwner = await createSet(request)
  const owner = await ownerApi()
  const { code } = await invite(owner)
  const friend = await playwright.newContext()
  await spotifyMode({ user: 'friend-id' })
  expect(await enter(friend, code)).not.toContain('estado=')
  await sql('delete from usage_counters')
  const ofFriend = await createSet(friend)

  await answer(await askExport(request, ofFriend), 404)
  await answer(await askExport(friend, ofOwner), 404)
  expect(await playlists()).toHaveLength(0)

  await answer(await askExport(friend, ofFriend), 200)

  const made = await playlists()
  expect(made.map((p) => p.owner)).toEqual(['friend-id'])
  expect(made[0]!.uris).toEqual(await uris(ofFriend))
  expect((await playwright.newContext().then((c) => askExport(c, ofOwner))).status()).toBe(401)
  await friend.dispose()
  await owner.dispose()
})

test('5: a session from before reading playlists was asked signs in again and keeps its sets', async ({ request }) => {
  const playlists = await tracker()
  await spotifyMode({ scope: 'playlist-modify-private' })
  await signIn(request)
  const id = await createSet(request)
  const before = await read(request, id)

  expect(await answer(await askExport(request, id), 403)).toEqual({ error: 'spotify_permission' })
  expect(await playlists()).toHaveLength(0)

  await spotifyMode()
  await signIn(request)
  expect((await request.get(`${WEB}/api/sets/${id}`)).status()).toBe(200)
  expect(await read(request, id)).toEqual(before)
  await answer(await askExport(request, id), 200)
  expect(await playlists()).toHaveLength(1)
})
