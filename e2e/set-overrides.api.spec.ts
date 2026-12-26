// Acceptance criteria of slice 4d (corrected BPM and key), against the API.
import { type APIRequestContext, request as playwright } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'
import { alternatives, regenerate, trackIdsOf } from './set-alternatives'
import { songs } from './set-bans'
import { createSet, edit, entries, flatten, makeGap, read, warned, type SetDetail } from './set-edit'

const NOBODY = '00000000-0000-4000-8000-000000000000'

interface Sound {
  bpm: number | null
  camelot: string | null
}
type Shown = ReturnType<typeof entries>[number] & {
  camelot?: string | null
  correction?: (Sound & { original: Sound }) | null
}
const at = (set: SetDetail, index: number) => entries(set)[index] as Shown

test.beforeEach(async ({ request }) => {
  await signIn(request)
})

const put = (
  request: APIRequestContext,
  id: string,
  entry: string,
  data: unknown,
  headers: Record<string, string> = origin,
) => request.put(`${WEB}/api/sets/${id}/entries/${entry}/correction`, { headers, data: data as object })

/** A correction over the current revision that must be accepted. */
async function correct(request: APIRequestContext, id: string, entry: string, sound: Sound) {
  const { revision } = await read(request, id)
  const response = await put(request, id, entry, { revision, ...sound })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as SetDetail
}
const restore = (request: APIRequestContext, id: string, entry: string) =>
  correct(request, id, entry, { bpm: null, camelot: null })

async function made(request: APIRequestContext, over: object = {}) {
  const id = await createSet(request, over)
  await flatten(id)
  return { id, list: await songs(id), set: await read(request, id) }
}

const share = (set: string, entry: string, track: string) =>
  sql(`update set_tracks set track_id = '${track}' where set_id = '${set}' and id = '${entry}'`)
const overrides = () => sql('select track_id, bpm, camelot from track_overrides order by track_id')
const unrevised = (set: SetDetail) => ({ ...set, revision: 0 })

test('1 and 4: a correction recalculates the transitions, and returning to the original undoes it', async ({ request }) => {
  const { id, list, set } = await made(request)
  const entry = list[2]!.entry
  expect(warned(set)).toEqual([])

  const faster = await correct(request, id, entry, { bpm: 132, camelot: null })
  expect(faster.revision).toBe(set.revision + 1)
  expect(at(faster, 2)).toMatchObject({
    bpm: 132,
    camelot: '8A',
    correction: { bpm: 132, camelot: null, original: { bpm: 126, camelot: '8A' } },
  })
  expect(warned(faster)).toEqual([2, 3])
  expect(at(faster, 2).transition).toMatchObject({ warnings: ['bpm'] })
  expect(at(faster, 2).transition!.percent).toBeCloseTo(4.76, 1)
  expect(at(faster, 3).transition!.percent).toBeCloseTo(-4.55, 1)
  expect(await read(request, id)).toEqual(faster)

  // It replaces what was written: the key alone brings the original BPM back.
  const keyed = await correct(request, id, entry, { bpm: null, camelot: '3B' })
  expect(at(keyed, 2)).toMatchObject({
    bpm: 126,
    camelot: '3B',
    correction: { bpm: null, camelot: '3B', original: { bpm: 126, camelot: '8A' } },
  })
  expect(at(keyed, 2).transition).toMatchObject({ percent: 0, warnings: ['key'] })
  expect(warned(keyed)).toEqual([2, 3])
  expect(await overrides()).toEqual([{ track_id: list[2]!.track, bpm: null, camelot: '3B' }])

  const back = await restore(request, id, entry)
  expect(unrevised(back)).toEqual(unrevised(set))
  expect(back.revision).toBe(set.revision + 3)
  expect(await read(request, id)).toEqual(back)
  expect(await overrides()).toEqual([])
})

test('1 and 4: it is worth in every set of the user, also to write data a track did not have', async ({ request }) => {
  const first = await made(request)
  const second = await made(request, { name: 'Otra' })
  const track = first.list[2]!.track!
  const place = second.list[4]!.entry
  await share(second.id, place, track)
  await sql(`update set_tracks set bpm = null, camelot = null where track_id = '${track}'`)
  const firstBefore = await read(request, first.id)
  const before = await read(request, second.id)
  expect(at(before, 4)).toMatchObject({ bpm: null, camelot: null, correction: null, transition: { percent: null } })

  await correct(request, first.id, first.list[2]!.entry, { bpm: 132, camelot: '8A' })
  const after = await read(request, second.id)
  expect(at(after, 4)).toMatchObject({ bpm: 132, camelot: '8A', correction: { original: { bpm: null, camelot: null } } })
  expect(warned(after)).toEqual([4, 5])

  // And it is undone from the other set.
  await restore(request, second.id, place)
  expect(unrevised(await read(request, first.id))).toEqual(unrevised(firstBefore))
  expect(unrevised(await read(request, second.id))).toEqual(unrevised(before))
})

test('1 and 4: generating, alternatives and regenerating use the corrected data and keep the original', async ({ request }) => {
  await createSet(request)
  // Only the songs without tempo can be chosen, and only because of what was written.
  const written = (await sql('select spotify_id from tracks where bpm is null')).map((r) => r.spotify_id as string)
  expect(written.length).toBeGreaterThan(5)
  await sql(`insert into track_overrides (user_id, track_id, bpm, camelot)
    select u.id, t.spotify_id, case when t.bpm is null then 126 else 40 end,
      case when t.bpm is null then '5A' end from users u, tracks t`)
  await sql('delete from sets')
  const corrected = { bpm: 126, camelot: '5A', correction: { bpm: 126, camelot: '5A', original: { bpm: null } } }
  const allCorrected = async (set: string, from: SetDetail) => {
    const tracks = await trackIdsOf(set)
    expect(tracks.length).toBeGreaterThan(1)
    expect(tracks.filter((t) => !written.includes(t))).toEqual([])
    for (const entry of entries(from).filter((e) => e.type === 'track')) expect(entry).toMatchObject(corrected)
  }

  const id = await createSet(request, { name: 'Nueva' })
  const set = await read(request, id)
  await allCorrected(id, set)

  const list = await songs(id)
  const first = list.find((s) => s.track)!
  await edit(request, id, first.entry, { pinned: true })
  const offered = (await alternatives(request, id, first.entry)).alternatives
  expect(offered.length).toBeGreaterThan(0)
  for (const found of offered) {
    expect(written).toContain(found.trackId)
    expect(found).toMatchObject({ bpm: 126, camelot: '5A', corrected: true })
  }

  const response = await regenerate(request, id, { revision: (await read(request, id)).revision })
  expect(response.status(), await response.text()).toBe(200)
  await allCorrected(id, (await response.json()) as SetDetail)

  // What was kept in the sets is the data of the catalog, not the correction.
  await sql('delete from track_overrides')
  for (const entry of entries(await read(request, id)).filter((e) => e.type === 'track')) {
    expect(entry).toMatchObject({ bpm: null, correction: null })
  }
})

test('2: nobody else sees the correction, nor can write it', async ({ request }) => {
  const { id, list, set } = await made(request)
  const entry = list[2]!.entry
  await makeGap(id, 6)

  const owner = await ownerApi()
  const { code } = await invite(owner, 'Lucía')
  const context = await playwright.newContext()
  await spotifyMode({ user: 'friend-id' })
  expect(await enter(context, code)).not.toContain('estado=')
  await sql('delete from usage_counters')
  const theirs = await made(context, { name: 'De Lucía' })
  await share(theirs.id, theirs.list[2]!.entry, list[2]!.track!)
  const before = await read(context, theirs.id)

  await correct(owner, id, entry, { bpm: 132, camelot: '3B' })
  expect(await read(context, theirs.id)).toEqual(before)
  expect(at(before, 2)).toMatchObject({ bpm: 126, camelot: '8A', correction: null })

  const mine = await read(owner, id)
  const body = { revision: mine.revision, bpm: 100, camelot: '1A' }
  // Another user's set, a set or entry that is not there, an entry of another set and a gap.
  const gap = (await songs(id))[6]!.entry
  const own = (await read(context, theirs.id)).revision
  // Over someone else's set the answer is 404 whatever the revision, so that none is given away.
  for (const revision of [mine.revision, 99]) {
    expect((await put(context, id, entry, { ...body, revision })).status()).toBe(404)
  }
  // In a set of one's own, over its current revision.
  for (const [who, set, place, revision] of [
    [context, theirs.id, entry, own],
    [owner, NOBODY, entry, mine.revision],
    [owner, id, NOBODY, mine.revision],
    [owner, id, theirs.list[0]!.entry, mine.revision],
    [owner, 'nonsense', entry, mine.revision],
  ] as const) {
    expect((await put(who, set, place, { ...body, revision })).status(), `${set} ${place}`).toBe(404)
  }
  // A gap has no track to correct.
  expect((await put(owner, id, gap, body)).status()).toBe(400)
  const anonymous = await playwright.newContext()
  expect((await put(anonymous, id, entry, body)).status()).toBe(401)
  expect((await put(owner, id, entry, body, { origin: 'http://evil.example.com' })).status()).toBe(403)
  expect(await read(owner, id)).toEqual(mine)
  expect(await read(context, theirs.id)).toEqual(before)
  expect(await overrides()).toEqual([{ track_id: list[2]!.track, bpm: 132, camelot: '3B' }])
  expect(set.revision).toBeLessThan(mine.revision)
})

test('3 and 409: invalid or stale requests change nothing; the limits are accepted', async ({ request }) => {
  const { id, list, set } = await made(request)
  const entry = list[2]!.entry
  const good = { revision: set.revision, bpm: 124, camelot: '8A' }
  const bad: unknown[] = [
    { ...good, bpm: 39.99 },
    { ...good, bpm: 250.01 },
    { ...good, bpm: 0 },
    { ...good, bpm: -124 },
    { ...good, bpm: '124' },
    { ...good, bpm: '' },
    { ...good, camelot: '13A' },
    { ...good, camelot: '8a' },
    { ...good, camelot: '' },
    { ...good, energy: 1 },
    { revision: set.revision, bpm: 124 },
    { revision: set.revision, camelot: '8A' },
    { bpm: 124, camelot: '8A' },
    {},
    '{"revision":',
  ]
  for (const data of bad) {
    const response = await put(request, id, entry, data, { ...origin, 'content-type': 'application/json' })
    expect(response.status(), JSON.stringify(data)).toBe(400)
  }
  for (const revision of [set.revision + 1, set.revision + 7]) {
    expect((await put(request, id, entry, { ...good, revision })).status()).toBe(409)
  }
  expect(await read(request, id)).toEqual(set)
  expect(await overrides()).toEqual([])

  for (const bpm of [40, 250, 124.5]) {
    await correct(request, id, entry, { bpm, camelot: null })
    expect(await overrides()).toEqual([{ track_id: list[2]!.track, bpm, camelot: null }])
  }
  // The revision read before the last change is stale now, also to go back to the original.
  const now = await read(request, id)
  const stale = await put(request, id, entry, { revision: now.revision - 1, bpm: null, camelot: null })
  expect(stale.status()).toBe(409)
  expect(await read(request, id)).toEqual(now)
  expect(await overrides()).toEqual([{ track_id: list[2]!.track, bpm: 124.5, camelot: null }])
})
