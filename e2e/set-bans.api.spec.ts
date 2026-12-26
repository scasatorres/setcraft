// Acceptance criteria of slice 4c (bans), through the API.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { count, expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'
import { allAlternatives, pool, regenerate, trackIdsOf } from './set-alternatives'
import { addArtist, artistOf, askBan, ban, bans, lift, only, songs, tracksOf } from './set-bans'
import { createSet, edit, entries, flatten, makeGap, patch, read } from './set-edit'

const PLACE = 7
// The banned song is taken from before it, so that place is now one earlier.
const AT = PLACE - 1
const NOBODY = '00000000-0000-4000-8000-000000000000'

test.beforeEach(async ({ request }) => {
  await signIn(request)
})

async function made(request: APIRequestContext, over: object = {}) {
  const id = await createSet(request, over)
  await flatten(id)
  return { id, list: await songs(id), set: await read(request, id) }
}

/** Puts a song of one set in a place of another, so that both hold it. */
const share = (set: string, entry: string, track: string) =>
  sql(`update set_tracks set track_id = '${track}' where set_id = '${set}' and id = '${entry}'`)

async function friend(user = 'friend-id', label = 'Lucía') {
  const owner = await ownerApi()
  const { code } = await invite(owner, label)
  const context = await playwright.newContext()
  await spotifyMode({ user })
  expect(await enter(context, code)).not.toContain('estado=')
  await sql('delete from usage_counters')
  return { owner, context }
}

test('1: a banned song leaves the set, also when pinned, and no other set changes', async ({ request }) => {
  const { id, list } = await made(request)
  const other = await made(request, { name: 'Otra' })
  const target = list[2]!
  await share(other.id, other.list[0]!.entry, target.track!)
  const before = await read(request, other.id)
  await edit(request, id, target.entry, { pinned: true })
  const { revision } = await read(request, id)
  const song = (await sql(`select title from tracks where spotify_id = '${target.track}'`))[0]!.title as string

  const after = await ban(request, id, target.entry)

  expect(after.revision).toBe(revision + 1)
  expect(await read(request, id)).toEqual(after)
  expect(entries(after).map((e) => e.id)).toEqual(list.filter((s) => s !== target).map((s) => s.entry))
  expect(await songs(id)).toEqual(list.filter((s) => s !== target))
  expect(await read(request, other.id)).toEqual(before)
  expect(await bans(request)).toEqual([
    { id: expect.any(String), kind: 'track', name: song, artists: [(await artistOf(target.track!)).name] },
  ])
})

test('1: a banned artist leaves the set with every song of theirs, pinned or not, and only there', async ({ request }) => {
  const { id, list } = await made(request)
  const target = list[2]!
  const artist = await artistOf(target.track!)
  const theirs = await tracksOf(artist.id)
  // A second song of theirs, pinned, and a third one elsewhere.
  const spare = theirs.filter((t) => !list.some((s) => s.track === t))
  await share(id, list[5]!.entry, spare[0]!)
  await share(id, list[9]!.entry, spare[1]!)
  await edit(request, id, list[5]!.entry, { pinned: true })
  const other = await made(request, { name: 'Otra' })
  await share(other.id, other.list[0]!.entry, spare[2]!)
  const before = await read(request, other.id)
  const now = await songs(id)
  const kept = now.filter((s) => !theirs.includes(s.track!))
  expect(now.length - kept.length).toBeGreaterThanOrEqual(3)

  const after = await ban(request, id, target.entry, artist.id)

  expect(await songs(id)).toEqual(kept)
  expect(entries(after).map((e) => e.id)).toEqual(kept.map((s) => s.entry))
  expect(await read(request, other.id)).toEqual(before)
  expect(await bans(request)).toEqual([{ id: expect.any(String), kind: 'artist', name: artist.name, artists: [] }])
})

test('1: any of the artists of a song can be banned', async ({ request }) => {
  const { id, list } = await made(request)
  const second = await addArtist(list[2]!.track!)
  await ban(request, id, list[2]!.entry, second.id)
  const theirs = await tracksOf(second.id)
  expect((await songs(id)).filter((s) => theirs.includes(s.track!))).toEqual([])
  expect((await bans(request)).map((b) => b.name)).toEqual([second.name])
})

test('2, 3: a banned song is no alternative and is in no new or regenerated set until the ban is lifted', async ({
  request,
}) => {
  const { id, list } = await made(request)
  const [chosen] = await pool(id, PLACE, 1)
  await share(id, list[2]!.entry, chosen!.trackId)
  await ban(request, id, list[2]!.entry)
  await only([chosen!.trackId])
  const at = entries(await read(request, id))[AT]!.id

  expect(await allAlternatives(request, id, at)).toEqual([])
  const fresh = await createSet(request, { name: 'Sin ella', allowRepeated: true })
  expect(await trackIdsOf(fresh)).toEqual([])
  const { revision } = await read(request, id)
  expect((await regenerate(request, id, { revision })).status()).toBe(200)
  expect(await trackIdsOf(id)).not.toContain(chosen!.trackId)

  expect((await lift(request, (await bans(request))[0]!.id)).status()).toBe(204)
  expect(await bans(request)).toEqual([])
  const again = await createSet(request, { name: 'Con ella', allowRepeated: true })
  expect(await trackIdsOf(again)).toEqual([chosen!.trackId])
})

test('3: once the ban is lifted the song is offered as an alternative again', async ({ request }) => {
  const { id, list } = await made(request)
  const [chosen] = await pool(id, PLACE, 1)
  await share(id, list[2]!.entry, chosen!.trackId)
  await ban(request, id, list[2]!.entry)
  await only([chosen!.trackId])
  const at = entries(await read(request, id))[AT]!.id
  expect(await allAlternatives(request, id, at)).toEqual([])

  expect((await lift(request, (await bans(request))[0]!.id)).status()).toBe(204)

  expect((await allAlternatives(request, id, at)).map((a) => a.trackId)).toEqual([chosen!.trackId])
})

test('2, 3: no song of a banned artist is proposed anywhere until the ban is lifted', async ({ request }) => {
  const { id, list } = await made(request)
  const artist = await artistOf(list[2]!.track!)
  const theirs = await tracksOf(artist.id)
  await ban(request, id, list[2]!.entry, artist.id)
  const banned = (tracks: string[]) => tracks.filter((t) => theirs.includes(t))

  // Theirs are the only songs that could be proposed.
  await only(theirs)
  const at = entries(await read(request, id))[AT]!.id
  expect(await allAlternatives(request, id, at)).toEqual([])
  const fresh = await createSet(request, { name: 'Sin esa persona', allowRepeated: true })
  expect(await trackIdsOf(fresh)).toEqual([])
  const { revision } = await read(request, id)
  expect((await regenerate(request, id, { revision })).status()).toBe(200)
  expect(banned(await trackIdsOf(id))).toEqual([])

  expect((await lift(request, (await bans(request))[0]!.id)).status()).toBe(204)
  const again = await createSet(request, { name: 'Con ella', allowRepeated: true })
  expect(banned(await trackIdsOf(again)).length).toBeGreaterThan(0)
  expect(await trackIdsOf(again)).toHaveLength(banned(await trackIdsOf(again)).length)
  const here = entries(await read(request, id))[0]!.id
  expect((await allAlternatives(request, id, here)).length).toBeGreaterThan(0)
})

test('2: a song banned as a second credit does not come back under the first artist', async ({ request }) => {
  const { id, list } = await made(request)
  const [chosen] = await pool(id, PLACE, 1)
  const second = await addArtist(chosen!.trackId)
  await share(id, list[2]!.entry, chosen!.trackId)
  await ban(request, id, list[2]!.entry, second.id)
  await only([chosen!.trackId])
  const at = entries(await read(request, id))[AT]!.id
  expect(await allAlternatives(request, id, at)).toEqual([])
  expect(await trackIdsOf(await createSet(request, { name: 'Nueva', allowRepeated: true }))).toEqual([])
})

test('2: banning a song also bans its other versions', async ({ request }) => {
  const { id, list } = await made(request)
  const [one, version] = await pool(id, PLACE, 2)
  const artist = await artistOf(one!.trackId)
  await sql(`update track_artists set artist_id = '${artist.id}' where track_id = '${version!.trackId}'`)
  await sql(`update tracks set title = a.title || ' - Extended Mix', title_key = a.title_key from tracks a
    where a.spotify_id = '${one!.trackId}' and tracks.spotify_id = '${version!.trackId}'`)
  await share(id, list[2]!.entry, one!.trackId)
  await share(id, list[4]!.entry, version!.trackId)

  await ban(request, id, list[2]!.entry)

  const shown = (await songs(id)).map((s) => s.track)
  expect(shown).not.toContain(one!.trackId)
  expect(shown).not.toContain(version!.trackId)
  await only([version!.trackId])
  expect(await trackIdsOf(await createSet(request, { name: 'Nueva', allowRepeated: true }))).toEqual([])
})

test('2: nothing banned is brought back by undoing a removal or by using an old alternative', async ({ request }) => {
  const { id, list } = await made(request)
  const artist = await artistOf(list[2]!.track!)
  const spare = (await tracksOf(artist.id)).filter((t) => !list.some((s) => s.track === t))
  await share(id, list[5]!.entry, spare[0]!)
  await edit(request, id, list[5]!.entry, { removed: true })
  await ban(request, id, list[2]!.entry, artist.id)

  for (const gone of [list[5]!, list[2]!]) {
    const { revision } = await read(request, id)
    const undo = await patch(request, id, gone.entry, { revision, removed: false })
    expect(undo.status(), await undo.text()).toBeGreaterThanOrEqual(400)
    expect(undo.status()).toBeLessThan(500)
    expect((await songs(id)).map((s) => s.entry)).not.toContain(gone.entry)
  }
  const { revision } = await read(request, id)
  const at = (await songs(id))[0]!
  const use = await patch(request, id, at.entry, { revision, trackId: spare[1]! })
  expect(use.status(), await use.text()).toBeGreaterThanOrEqual(400)
  expect(use.status()).toBeLessThan(500)
  expect((await songs(id))[0]).toEqual(at)
})

test('2: a new set can be asked for after banning, even every artist of the catalog', async ({ request }) => {
  const { id, list } = await made(request)
  await ban(request, id, list[0]!.entry, (await artistOf(list[0]!.track!)).id)
  for (;;) {
    const next = (await songs(id))[0]
    if (!next) break
    await ban(request, id, next.entry, (await artistOf(next.track!)).id)
  }
  expect(entries(await read(request, id))).toEqual([])
  const response = await request.post(`${WEB}/api/sets`, {
    headers: origin,
    data: { profile: 'house', duration: 60, bpm: 126, name: 'Nada', allowRepeated: true },
  })
  expect(response.status(), await response.text()).toBeLessThan(500)
})

test('the same thing banned again from another set leaves it too, listed once', async ({ request }) => {
  const { id, list } = await made(request)
  const other = await made(request, { name: 'Otra' })
  await share(other.id, other.list[0]!.entry, list[2]!.track!)
  await ban(request, id, list[2]!.entry)
  await ban(request, other.id, other.list[0]!.entry)
  expect((await songs(other.id)).map((s) => s.entry)).not.toContain(other.list[0]!.entry)
  expect(await bans(request)).toHaveLength(1)
})

test('404: another person can neither ban in my set nor see or lift my bans', async () => {
  const { owner, context } = await friend()
  const mine = await made(owner)
  await ban(owner, mine.id, mine.list[0]!.entry)
  const [own] = await bans(owner)
  const set = await read(owner, mine.id)

  const entry = (await songs(mine.id))[0]!.entry
  expect((await askBan(context, mine.id, entry, { revision: set.revision, kind: 'track' })).status()).toBe(404)
  expect((await askBan(context, mine.id, entry, { revision: 99, kind: 'track' })).status()).toBe(404)
  expect((await lift(context, own!.id)).status()).toBe(404)
  expect(await bans(context)).toEqual([])
  expect(await read(owner, mine.id)).toEqual(set)
  expect(await bans(owner)).toEqual([own])
  expect(await count('bans')).toBe(1)
})

test('4: the bans of one person change nothing for another', async () => {
  const { owner, context } = await friend()
  const mine = await made(owner)
  const theirs = await made(context, { name: 'Suya' })
  // A song that fits a place of the friend's set, by the artist the owner is going to ban.
  const [chosen] = await pool(theirs.id, PLACE, 1)
  const artist = await artistOf(chosen!.trackId)
  await share(mine.id, mine.list[0]!.entry, chosen!.trackId)
  const set = await read(context, theirs.id)
  await ban(owner, mine.id, mine.list[0]!.entry, artist.id)
  expect(await read(context, theirs.id)).toEqual(set)
  expect(await bans(context)).toEqual([])

  await only([chosen!.trackId])
  const at = entries(await read(context, theirs.id))[PLACE]!.id
  expect((await allAlternatives(context, theirs.id, at)).map((a) => a.trackId)).toEqual([chosen!.trackId])
  const fresh = await createSet(context, { name: 'Nueva', allowRepeated: true })
  expect(await trackIdsOf(fresh)).toEqual([chosen!.trackId])

  // The friend bans the same artist: their own entry, with its own lifting.
  await ban(context, fresh, (await songs(fresh)).find((s) => s.track)!.entry, artist.id)
  expect(await bans(context)).toHaveLength(1)
  expect((await lift(context, (await bans(context))[0]!.id)).status()).toBe(204)
  expect(await bans(owner)).toHaveLength(1)
})

test('409: a ban over an old revision bans and changes nothing', async ({ request }) => {
  const { id, list, set } = await made(request)
  await edit(request, id, list[0]!.entry, { pinned: true })
  const now = await read(request, id)
  for (const data of [
    { revision: set.revision, kind: 'track' },
    { revision: set.revision, kind: 'artist', artistId: (await artistOf(list[2]!.track!)).id },
    { revision: now.revision + 5, kind: 'track' },
  ]) {
    expect((await askBan(request, id, list[2]!.entry, data)).status(), JSON.stringify(data)).toBe(409)
    expect(await read(request, id)).toEqual(now)
    expect(await bans(request)).toEqual([])
  }
})

test('simultaneous and repeated requests ban once and lift once, without server errors', async ({ request }) => {
  const { id, list, set } = await made(request)
  const data = { revision: set.revision, kind: 'track' }
  const statuses = (await Promise.all(Array.from({ length: 6 }, () => askBan(request, id, list[2]!.entry, data)))).map((r) => r.status())
  expect(statuses.filter((s) => s === 200)).toHaveLength(1)
  expect(statuses.filter((s) => s !== 200 && s !== 409 && s !== 404)).toEqual([])
  expect(await bans(request)).toHaveLength(1)
  expect(await songs(id)).toHaveLength(list.length - 1)

  const [only] = await bans(request)
  const lifted = (await Promise.all(Array.from({ length: 6 }, () => lift(request, only!.id)))).map((r) => r.status())
  lifted.push((await lift(request, only!.id)).status())
  expect(lifted.filter((s) => s === 204)).toHaveLength(1)
  expect(lifted.filter((s) => s !== 204 && s !== 404)).toEqual([])
})

test('refusals: anonymous, foreign site, unknown ids, gaps and bad bodies ban nothing', async ({ request }) => {
  const { id, list } = await made(request)
  await makeGap(id, 4)
  const set = await read(request, id)
  const revision = set.revision
  const entry = list[2]!.entry
  const anonymous = await playwright.newContext()
  const track = { revision, kind: 'track' }

  expect((await askBan(anonymous, id, entry, track)).status()).toBe(401)
  expect((await anonymous.get(`${WEB}/api/bans`)).status()).toBe(401)
  expect((await lift(anonymous, NOBODY)).status()).toBe(401)
  expect((await askBan(request, id, entry, track, { origin: 'https://elsewhere.example' })).status()).toBe(403)
  expect((await askBan(request, NOBODY, entry, track)).status()).toBe(404)
  expect((await askBan(request, id, NOBODY, track)).status()).toBe(404)
  expect((await askBan(request, id, 'not-an-id', track)).status()).toBe(404)
  expect((await lift(request, NOBODY)).status()).toBe(404)
  expect((await lift(request, 'not-an-id')).status()).toBe(404)

  const stranger = await artistOf(list.find((s) => s.track && s.track !== list[2]!.track)!.track!)
  const own = await artistOf(list[2]!.track!)
  const foreign = (await sql(`select spotify_id from artists where spotify_id <> '${own.id}' limit 1`))[0]!.spotify_id as string
  expect(stranger.id).toBeTruthy()
  for (const [where, data] of [
    [entry, {}],
    [entry, { revision }],
    [entry, { kind: 'track' }],
    [entry, { revision, kind: 'album' }],
    [entry, { revision, kind: 'artist' }],
    [entry, { revision, kind: 'artist', artistId: 'x' }],
    [entry, { revision, kind: 'artist', artistId: foreign }],
    [entry, { revision, kind: 'track', extra: 1 }],
    [list[4]!.entry, track],
  ] as const) {
    const response = await askBan(request, id, where, data)
    expect(response.status(), JSON.stringify(data)).toBeGreaterThanOrEqual(400)
    expect(response.status(), JSON.stringify(data)).toBeLessThan(500)
  }
  const [set2] = (await sql(`select revision from sets where id = '${id}'`)) as [{ revision: number }]
  expect(set2.revision).toBe(revision)
  expect(await read(request, id)).toEqual(set)
  expect(await count('bans')).toBe(0)

  expect((await lift(request, NOBODY, { origin: 'https://elsewhere.example' })).status()).toBe(403)
})

const nothingOf = async (table: string, user: string) =>
  expect(JSON.stringify(await sql(`select * from ${table}`)), table).not.toContain(user)

test('deleting the account deletes its bans and nobody else’s', async () => {
  const { owner, context } = await friend()
  const mine = await made(owner)
  await ban(owner, mine.id, mine.list[0]!.entry)
  const theirs = await made(context, { name: 'Suya' })
  await ban(context, theirs.id, theirs.list[0]!.entry)
  const user = (await sql("select id from users where role <> 'owner'"))[0]!.id as string
  expect(await count('bans')).toBe(2)

  expect((await context.delete(`${WEB}/api/me`, { headers: origin })).status()).toBe(204)

  expect(await count('bans')).toBe(1)
  await nothingOf('bans', user)
  expect(await bans(owner)).toHaveLength(1)
})

test('withdrawing an access deletes the bans of that person only', async () => {
  const { owner, context } = await friend()
  const mine = await made(owner)
  await ban(owner, mine.id, mine.list[0]!.entry)
  const theirs = await made(context, { name: 'Suya' })
  await ban(context, theirs.id, theirs.list[0]!.entry)
  const user = (await sql("select id from users where role <> 'owner'"))[0]!.id as string
  const { invitations } = await (await owner.get(`${WEB}/api/invitations`)).json()
  expect(await count('bans')).toBe(2)

  expect((await owner.post(`${WEB}/api/invitations/${invitations[0].id}/withdraw`, { headers: origin })).status()).toBe(204)

  expect(await count('bans')).toBe(1)
  await nothingOf('bans', user)
  expect(await bans(owner)).toHaveLength(1)
})

test('2: undoing a removal in another set does not bring back what has been banned since', async ({ request }) => {
  const { id, list } = await made(request)
  const other = await made(request, { name: 'Otra' })
  await share(other.id, other.list[0]!.entry, list[2]!.track!)
  await edit(request, other.id, other.list[0]!.entry, { removed: true })
  await ban(request, id, list[2]!.entry)

  const { revision } = await read(request, other.id)
  const undo = await patch(request, other.id, other.list[0]!.entry, { revision, removed: false })

  expect(undo.status(), await undo.text()).toBe(409)
  expect((await songs(other.id)).map((s) => s.entry)).not.toContain(other.list[0]!.entry)
})
