// Acceptance criteria of slice 4b (alternatives and "regenerate what is not pinned"), through the API.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite } from './invitations'
import {
  allAlternatives,
  alternatives,
  askAlternatives,
  catalogDown,
  generations,
  loseCatalog,
  pool,
  regenerate,
  trackIdsOf,
} from './set-alternatives'
import { createSet, edit, entries, flatten, makeGap, patch, read, warned, type SetDetail } from './set-edit'

test.beforeEach(async () => {
  await sql('delete from sets')
  await catalogDown(false)
})
test.afterEach(() => catalogDown(false))

/** The second of the three "known" songs, whose phase takes 126 BPM. */
const PLACE = 7
const UNKNOWN = '00000000-0000-4000-8000-000000000000'

async function setUp(request: APIRequestContext, over: object = {}) {
  await signIn(request)
  const id = await createSet(request, over)
  await flatten(id)
  const set = await read(request, id)
  expect(entries(set)).toHaveLength(15)
  return { id, set, entry: entries(set)[PLACE]!.id }
}

const titlesOf = (set: SetDetail) => entries(set).flatMap((e) => (e.type === 'track' ? [e.title!] : []))
/** Where each pinned entry is, and what it holds. */
const pinnedPlaces = (set: SetDetail) =>
  set.phases.flatMap((phase, p) => phase.entries.flatMap((e, i) => (e.pinned ? [{ p, i, id: e.id, title: e.title }] : [])))

async function expectNoRepeats(set: string, others: string[] = []) {
  const own = await trackIdsOf(set)
  expect(new Set(own).size, 'a song twice in the set').toBe(own.length)
  for (const other of others) {
    const theirs = new Set(await trackIdsOf(other))
    expect(own.filter((t) => theirs.has(t)), 'songs of another set').toEqual([])
  }
}

// ---------- Alternatives ----------

for (const [count, pages] of [[0, [0]], [1, [1]], [3, [3]], [4, [3, 1]], [7, [3, 3, 1]]] as const) {
  test(`alternatives come three at a time: ${count} candidates`, async ({ request }) => {
    const { id, entry } = await setUp(request)
    const chosen = await pool(id, PLACE, count)
    const seen: string[] = []
    for (const [page, size] of pages.entries()) {
      const answer = await alternatives(request, id, entry, page)
      expect(answer.alternatives, `page ${page}`).toHaveLength(size)
      expect(answer.more, `page ${page}`).toBe(page < pages.length - 1)
      expect(answer.missingArtists).toEqual([])
      seen.push(...answer.alternatives.map((a) => a.trackId))
    }
    expect(seen.sort()).toEqual(chosen.map((c) => c.trackId).sort())
    const past = await alternatives(request, id, entry, pages.length)
    expect([past.alternatives, past.more]).toEqual([[], false])
  })
}

test('asking for alternatives changes nothing and does not count as a generation', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  expect(await generations()).toBe(1)
  for (let i = 0; i < 25; i++) await alternatives(request, id, entry, i % 3)
  expect(await generations()).toBe(1)
  expect(await read(request, id)).toEqual(set)
})

test('3: no alternative is a song of the set nor, without repeats, of another set of the user', async ({ request }) => {
  const { id, entry } = await setUp(request)
  const other = await createSet(request, { name: 'Otra noche' })
  const taken = new Set([...(await trackIdsOf(id)), ...(await trackIdsOf(other))])
  expect(taken.size).toBe(30)
  const all = await allAlternatives(request, id, entry)
  expect(all.length).toBeGreaterThan(3)
  expect(new Set(all.map((a) => a.trackId)).size, 'an alternative offered twice').toBe(all.length)
  expect(all.filter((a) => taken.has(a.trackId))).toEqual([])
})

test('3: with repeats allowed, the songs of other sets may come, never those of this one', async ({ request }) => {
  await signIn(request)
  const other = await createSet(request, { name: 'Otra noche' })
  const id = await createSet(request, { allowRepeated: true })
  await flatten(id)
  const entry = entries(await read(request, id))[PLACE]!.id
  const own = new Set(await trackIdsOf(id))
  // Every song of the other set can go there.
  await sql(`update tracks set bpm = 126, key = 9, mode = 0 where spotify_id in (select track_id from set_tracks where set_id = '${other}')`)
  const theirs = (await trackIdsOf(other)).filter((t) => !own.has(t))
  expect(theirs.length).toBeGreaterThan(0)
  const offered = (await allAlternatives(request, id, entry)).map((a) => a.trackId)
  expect(offered.filter((t) => own.has(t))).toEqual([])
  expect(offered.filter((t) => theirs.includes(t)).length).toBeGreaterThan(0)
})

test('3: a removed song that can come back is not offered, so that undoing never repeats it', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  const gone = entries(set)[1]!
  const goneTrack = (await trackIdsOf(id))[1]!
  await sql(`update tracks set bpm = 126, key = 9, mode = 0 where spotify_id = '${goneTrack}'`)
  await edit(request, id, gone.id, { removed: true })
  const offered = (await allAlternatives(request, id, entry)).map((a) => a.trackId)
  expect(offered).not.toContain(goneTrack)
  const used = await patch(request, id, entry, { revision: (await read(request, id)).revision, trackId: goneTrack })
  expect(used.status()).toBeGreaterThanOrEqual(400)
  expect(used.status()).toBeLessThan(500)
  await edit(request, id, gone.id, { removed: false })
  await expectNoRepeats(id)
})

test('2: using an alternative places it there and recalculates the transitions', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  const [chosen] = await pool(id, PLACE, 1)
  // It clashes with the 8A around it.
  await sql(`update tracks set key = 1, mode = 1 where spotify_id = '${chosen!.trackId}'`)
  expect(warned(set)).toEqual([])
  const [offered] = (await alternatives(request, id, entry)).alternatives
  expect(offered).toMatchObject({ trackId: chosen!.trackId, title: chosen!.title, bpm: 126, camelot: '3B', warnings: ['key'] })

  const after = await edit(request, id, entry, { trackId: chosen!.trackId })
  expect(after.revision).toBe(set.revision + 1)
  expect(entries(after)).toHaveLength(15)
  expect(entries(after)[PLACE]).toMatchObject({ id: entry, type: 'track', title: chosen!.title, bpm: 126, camelot: '3B' })
  expect(warned(after)).toEqual([PLACE, PLACE + 1])
  expect(titlesOf(after)).toEqual(titlesOf(set).map((t, i) => (i === PLACE ? chosen!.title : t)))
  expect(await read(request, id)).toEqual(after)
  await expectNoRepeats(id)
  expect(await generations()).toBe(1)
})

test('2: an empty slot gets candidates, and using one fills it', async ({ request }) => {
  const { id } = await setUp(request)
  await makeGap(id, PLACE)
  const before = await read(request, id)
  const gap = entries(before)[PLACE]!
  expect(gap.type).toBe('gap')
  const chosen = await pool(id, PLACE, 4)
  const first = await alternatives(request, id, gap.id)
  expect([first.alternatives.length, first.more]).toEqual([3, true])
  const second = await alternatives(request, id, gap.id, 1)
  expect([second.alternatives.length, second.more]).toEqual([1, false])

  const pick = second.alternatives[0]!
  expect(chosen.map((c) => c.trackId)).toContain(pick.trackId)
  const after = await edit(request, id, gap.id, { trackId: pick.trackId })
  expect(entries(after)).toHaveLength(15)
  expect(entries(after)[PLACE]).toMatchObject({ id: gap.id, type: 'track', title: pick.title })
  expect(entries(after)[PLACE]!.transition?.percent).toBe(0)
  expect(entries(after)[PLACE + 1]!.transition?.percent).toBe(0)
  await expectNoRepeats(id)
})

test('3: a song that is not a valid candidate is refused and nothing changes', async ({ request }) => {
  const { id, entry } = await setUp(request)
  const other = await createSet(request, { name: 'Otra noche' })
  const set = await read(request, id)
  const wrong = [(await trackIdsOf(id))[0]!, (await trackIdsOf(other))[0]!, 'x'.repeat(22)]
  for (const trackId of wrong) {
    const response = await patch(request, id, entry, { revision: set.revision, trackId })
    expect(response.status(), `${trackId} ${await response.text()}`).toBeGreaterThanOrEqual(400)
    expect(response.status(), trackId).toBeLessThan(500)
  }
  expect(await read(request, id)).toEqual(set)
})

test('3: a candidate that went into another set meanwhile is no longer placed', async ({ request }) => {
  const { id, entry } = await setUp(request)
  const other = await createSet(request, { name: 'Otra noche' })
  const [chosen] = await pool(id, PLACE, 1)
  expect((await alternatives(request, id, entry)).alternatives.map((a) => a.trackId)).toEqual([chosen!.trackId])
  await sql(`update set_tracks set track_id = '${chosen!.trackId}' where set_id = '${other}' and position = (select min(position) from set_tracks where set_id = '${other}')`)
  const set = await read(request, id)
  const response = await patch(request, id, entry, { revision: set.revision, trackId: chosen!.trackId })
  expect(response.status(), await response.text()).toBeGreaterThanOrEqual(400)
  expect(response.status()).toBeLessThan(500)
  expect(await read(request, id)).toEqual(set)
})

// ---------- Regenerate ----------

test('1: regenerating keeps the pinned songs in their place and changes the rest', async ({ request }) => {
  const { id, set } = await setUp(request)
  const all = entries(set)
  // The first, one in the middle and the last.
  for (const i of [0, PLACE, 14]) await edit(request, id, all[i]!.id, { pinned: true })
  const before = await read(request, id)
  const response = await regenerate(request, id, { revision: before.revision })
  expect(response.status(), await response.text()).toBe(200)
  const after = (await response.json()) as SetDetail
  expect(pinnedPlaces(after)).toHaveLength(3)
  expect(pinnedPlaces(after)).toEqual(pinnedPlaces(before))
  expect(entries(after)).toHaveLength(15)
  expect(after.phases.map((p) => p.entries.length)).toEqual(before.phases.map((p) => p.entries.length))
  expect(after.revision).toBeGreaterThan(before.revision)
  expect(titlesOf(after)).not.toEqual(titlesOf(before))
  expect(await read(request, id)).toEqual(after)
  await expectNoRepeats(id)
  expect(await generations()).toBe(2)
})

test('1: a song pinned after moving it to another phase stays where it was left', async ({ request }) => {
  const { id, set } = await setUp(request)
  const moved = entries(set)[1]!.id
  await edit(request, id, moved, { move: { phase: 3, index: 2 } })
  await edit(request, id, moved, { pinned: true })
  const before = await read(request, id)
  expect(pinnedPlaces(before)).toEqual([expect.objectContaining({ p: 3, i: 2, id: moved })])
  const response = await regenerate(request, id, { revision: before.revision })
  expect(response.status(), await response.text()).toBe(200)
  expect(pinnedPlaces(await read(request, id))).toEqual(pinnedPlaces(before))
  await expectNoRepeats(id)
})

test('1: with a song removed before it, the pinned one keeps its place and the removed one cannot duplicate', async ({ request }) => {
  const { id, set } = await setUp(request)
  const [a, , c] = set.phases[2]!.entries.map((e) => e.id) as [string, string, string]
  await edit(request, id, c, { pinned: true })
  await edit(request, id, a, { removed: true })
  const before = await read(request, id)
  const response = await regenerate(request, id, { revision: before.revision })
  expect(response.status(), await response.text()).toBe(200)
  const after = await read(request, id)
  expect(pinnedPlaces(after)).toEqual(pinnedPlaces(before))
  await expectNoRepeats(id)
  // "What you removed is discarded": it cannot be brought back over the new set.
  const undo = await patch(request, id, a, { revision: after.revision, removed: false })
  expect(undo.status()).toBe(404)
})

test('1 and 3: regenerating brings no song of another set, and pinning all but one changes only that one', async ({ request }) => {
  const { id, set } = await setUp(request)
  const other = await createSet(request, { name: 'Otra noche' })
  for (const [i, e] of entries(set).entries()) if (i !== PLACE) await edit(request, id, e.id, { pinned: true })
  const before = await read(request, id)
  const response = await regenerate(request, id, { revision: before.revision })
  expect(response.status(), await response.text()).toBe(200)
  const after = await read(request, id)
  expect(pinnedPlaces(after)).toHaveLength(14)
  expect(pinnedPlaces(after)).toEqual(pinnedPlaces(before))
  expect(entries(after)).toHaveLength(15)
  await expectNoRepeats(id, [other])
})

test('1: several regenerations in a row keep the pins and never repeat another set', async ({ request }) => {
  const { id, set } = await setUp(request)
  const other = await createSet(request, { name: 'Otra noche' })
  const otherBefore = await trackIdsOf(other)
  await edit(request, id, entries(set)[4]!.id, { pinned: true })
  const pins = pinnedPlaces(await read(request, id))
  for (let i = 0; i < 4; i++) {
    const response = await regenerate(request, id, { revision: (await read(request, id)).revision })
    expect(response.status(), await response.text()).toBe(200)
    expect(pinnedPlaces(await read(request, id))).toEqual(pins)
    await expectNoRepeats(id, [other])
  }
  expect(await trackIdsOf(other)).toEqual(otherBefore)
})

test('a regeneration counts against the 20 a day; alternatives do not, and the day passes', async ({ request }) => {
  const { id } = await setUp(request, { allowRepeated: true })
  const now = async () => ({ revision: (await read(request, id)).revision })
  for (let n = 2; n <= 20; n++) {
    const response = await regenerate(request, id, await now())
    expect(response.status(), `generation ${n}: ${await response.text()}`).toBe(200)
  }
  expect(await generations()).toBe(20)
  const full = await read(request, id)
  expect((await regenerate(request, id, { revision: full.revision })).status()).toBe(429)
  const create = await request.post(`${WEB}/api/sets`, { headers: origin, data: { profile: 'house', duration: 60, bpm: 126, name: 'Una más' } })
  expect(create.status()).toBe(429)
  expect(await read(request, id)).toEqual(full)
  await alternatives(request, id, entries(full)[PLACE]!.id)
  expect(await generations()).toBe(20)

  // Some become older than a day: that many more, and no more.
  await sql(`update usage_counters set window_start = window_start - interval '25 hours'
    where id in (select id from usage_counters where key like 'generation:%' limit 2)`)
  for (let i = 0; i < 2; i++) expect((await regenerate(request, id, await now())).status()).toBe(200)
  expect((await regenerate(request, id, await now())).status()).toBe(429)
})

test('two regenerations at once make one change and count once', async ({ request }) => {
  const { id, set } = await setUp(request)
  const answers = await Promise.all([0, 1, 2].map(() => regenerate(request, id, { revision: set.revision })))
  expect(answers.map((r) => r.status()).sort()).toEqual([200, 409, 409])
  expect((await read(request, id)).revision).toBe(set.revision + 1)
  expect(await generations()).toBe(2)
})

// ---------- Catalog failures ----------

test('4: with the catalog down, alternatives and regeneration say so, change nothing and count nothing', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  await loseCatalog()
  for (const [what, response] of [
    ['alternatives', await askAlternatives(request, id, entry, { revision: set.revision, page: 0 })],
    ['regenerate', await regenerate(request, id, { revision: set.revision })],
  ] as const) {
    expect(response.status(), what).toBe(503)
  }
  expect(await read(request, id)).toEqual(set)
  expect(await generations()).toBe(1)
  // And once it is back, both work.
  await catalogDown(false)
  expect((await alternatives(request, id, entry)).alternatives).toHaveLength(3)
  expect((await regenerate(request, id, { revision: set.revision })).status()).toBe(200)
  expect(await generations()).toBe(2)
})

test('4: when only one artist does not answer, the alternatives name it', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  const reference = await request.get(`${WEB}/api/artists/reference/house`)
  const listed = ((await reference.json()) as { artists: { id: string; name: string }[] }).artists
  const artist = listed[0]!
  expect((await sql(`select 1 from artists where loaded_at is not null and spotify_id = '${artist.id}'`)).length).toBe(1)
  await sql(`update artists set loaded_at = null where spotify_id = '${artist.id}'`)
  await catalogDown(true)
  const answer = await alternatives(request, id, entry)
  expect(answer.missingArtists).toEqual([artist.name])
  expect(answer.alternatives).toHaveLength(3)
  expect(await read(request, id)).toEqual(set)
})

// ---------- Access and input ----------

test("another person's set is 404 for alternatives, regeneration and use; so is an entry of another set", async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  const { code } = await invite(request)
  const other = await playwright.newContext()
  await spotifyMode({ user: 'guest-id' })
  await enter(other, code)
  const theirs = await createSet(other)
  const trackId = (await trackIdsOf(theirs))[0]!
  for (const revision of [set.revision, 99]) {
    expect((await askAlternatives(other, id, entry, { revision, page: 0 })).status()).toBe(404)
    expect((await regenerate(other, id, { revision })).status()).toBe(404)
    expect((await patch(other, id, entry, { revision, trackId })).status()).toBe(404)
  }
  const own = await read(other, theirs)
  expect((await askAlternatives(other, theirs, entry, { revision: own.revision, page: 0 })).status()).toBe(404)
  expect((await patch(other, theirs, entry, { revision: own.revision, trackId })).status()).toBe(404)
  expect(await read(request, id)).toEqual(set)
  expect(await read(other, theirs)).toEqual(own)
  // Signing the guest in empties the counters: only their own set is left in them.
  expect(await generations()).toBe(1)
  await other.dispose()
})

test('a stale revision is 409 for alternatives, regeneration and use, and counts nothing', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  const [chosen] = await pool(id, PLACE, 1)
  await edit(request, id, entries(set)[0]!.id, { pinned: true })
  const now = await read(request, id)
  for (const revision of [set.revision, now.revision + 1]) {
    expect((await askAlternatives(request, id, entry, { revision, page: 0 })).status()).toBe(409)
    expect((await regenerate(request, id, { revision })).status()).toBe(409)
    expect((await patch(request, id, entry, { revision, trackId: chosen!.trackId })).status()).toBe(409)
  }
  expect(await read(request, id)).toEqual(now)
  expect(await generations()).toBe(1)
})

test('unknown ids are 404, no session 401, another origin 403 and bad bodies 400', async ({ request }) => {
  const { id, set, entry } = await setUp(request)
  const ok = { revision: set.revision, page: 0 }
  for (const [s, e] of [[UNKNOWN, entry], [id, UNKNOWN], ['nope', entry], [id, 'nope']] as const) {
    expect((await askAlternatives(request, s, e, ok)).status(), `${s} ${e}`).toBe(404)
  }
  for (const s of [UNKNOWN, 'nope']) expect((await regenerate(request, s, { revision: 0 })).status()).toBe(404)

  const anonymous = await playwright.newContext()
  expect((await askAlternatives(anonymous, id, entry, ok)).status()).toBe(401)
  expect((await regenerate(anonymous, id, { revision: set.revision })).status()).toBe(401)
  await anonymous.dispose()

  const urls = [`${WEB}/api/sets/${id}/entries/${entry}/alternatives`, `${WEB}/api/sets/${id}/regenerate`]
  for (const url of urls) {
    const data = url.endsWith('regenerate') ? { revision: set.revision } : ok
    expect((await request.post(url, { headers: { origin: 'https://evil.example.com' }, data })).status()).toBe(403)
    for (const bad of [{}, { ...data, revision: -1 }, { ...data, revision: '0' }, { ...data, extra: 1 }]) {
      expect((await request.post(url, { headers: origin, data: bad })).status(), `${url} ${JSON.stringify(bad)}`).toBe(400)
    }
  }
  for (const page of [-1, 0.5, '0', undefined]) {
    expect((await askAlternatives(request, id, entry, { revision: set.revision, page })).status(), String(page)).toBe(400)
  }
  // A page far past the end is empty, never a server error.
  const far = await askAlternatives(request, id, entry, { revision: set.revision, page: 1_000_000_000 })
  expect(far.status(), await far.text()).toBeLessThan(500)
  for (const bad of [{ trackId: 'short' }, { trackId: 5 }, { trackId: 'x'.repeat(22), pinned: true }]) {
    expect((await patch(request, id, entry, { revision: set.revision, ...bad })).status(), JSON.stringify(bad)).toBe(400)
  }
  expect(await read(request, id)).toEqual(set)
  expect(await generations()).toBe(1)
})
