// Acceptance criteria of the expiry of the catalog, through the built API.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { APIRequestContext } from '@playwright/test'
import { expire, freshApi, lookups, reccoMode } from './catalog-expiry'
import { testDatabaseUrl, WEB } from './env'
import { expect, origin, signIn, sql, test } from './helpers'
import { regenerate, trackIdsOf } from './set-alternatives'
import { ban, bans, songs } from './set-bans'
import { createSet, edit, entries, flatten, makeGap, read, type SetDetail } from './set-edit'
import { askExport, tracker, uris } from './set-export'

test.beforeEach(async ({ request }) => {
  await reccoMode()
  await signIn(request)
})
test.afterEach(() => reccoMode())

const column = async (query: string) => (await sql(query)).map((row) => Object.values(row)[0] as string)
const referenced = () =>
  column(`select track_id from set_tracks where track_id is not null
    union select spotify_id from bans where kind = 'track'
    union select track_id from track_overrides order by 1`)
const allTracks = () => column('select spotify_id from tracks order by 1')

/** All that a set says but the names, credits and energy, which are the catalog's data. */
const unnamed = (set: SetDetail) =>
  JSON.parse(JSON.stringify(set, (key, value) => (['title', 'artists', 'artistIds', 'energy'].includes(key) ? undefined : value)))

/** A set with a pin, a removed song and a gap. */
async function markedSet(request: APIRequestContext) {
  const id = await createSet(request)
  await flatten(id)
  await makeGap(id, 4)
  const list = await songs(id)
  await edit(request, id, list[1]!.entry, { pinned: true })
  await edit(request, id, list[2]!.entry, { removed: true })
  return { id, list }
}

test('1: rows written without the new column, as the version before does, count as just fetched', async () => {
  await sql(`insert into tracks (spotify_id, title, title_key, popularity, source)
    values ('old-version', 't', 't', 0, 'reccobeats')`)
  expect(
    await column("select (fetched_at > now() - interval '1 minute')::text from tracks where spotify_id = 'old-version'"),
  ).toEqual(['true'])
})

test('1: the migration applies over the previous version with data, which the old queries still serve', async () => {
  const pg = createRequire(new URL('../apps/api/package.json', import.meta.url))('pg')
  const name = `setcraft_migration_${process.pid}`
  const url = new URL(testDatabaseUrl())
  url.pathname = `/${name}`
  const folder = new URL('../apps/api/drizzle/', import.meta.url)
  const files = readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()
  const added = files.findIndex((f) => f.startsWith('0015_'))
  expect(added).toBeGreaterThan(0)
  await sql(`create database ${name}`)
  const client = new pg.Client({ connectionString: url.href })
  try {
    await client.connect()
    const apply = async (some: string[]) => {
      for (const file of some) {
        for (const statement of readFileSync(new URL(file, folder), 'utf8').split('--> statement-breakpoint')) {
          await client.query(statement)
        }
      }
    }
    const oldInsert = (id: string) =>
      client.query(`insert into tracks (spotify_id, title, title_key, popularity, source)
        values ('${id}', 't', 't', 0, 'reccobeats')`)
    await apply(files.slice(0, added))
    await oldInsert('before')
    await apply([files[added]!])
    await oldInsert('after')
    const { rows } = await client.query('select spotify_id, fetched_at is not null as dated from tracks order by 1')
    expect(rows).toEqual([
      { spotify_id: 'after', dated: true },
      { spotify_id: 'before', dated: true },
    ])
  } finally {
    await client.end()
    await sql(`drop database ${name}`)
  }
})

test('2 and 5: a purge keeps all that is used, and everything that uses it goes on working', async ({ request }) => {
  const playlists = await tracker()
  const { id, list } = await markedSet(request)
  await ban(request, id, list[6]!.entry)
  const shown = await songs(id)
  const { revision } = await read(request, id)
  const corrected = await request.put(`${WEB}/api/sets/${id}/entries/${shown[7]!.entry}/correction`, {
    headers: origin,
    data: { revision, bpm: 127, camelot: null },
  })
  expect(corrected.status(), await corrected.text()).toBe(200)
  // A song used only by a correction: its set goes.
  const other = await createSet(request, { name: 'Otra' })
  await flatten(other)
  const alone = (await allTracks()).find((track) => !list.some((s) => s.track === track))!
  await sql(`insert into track_overrides (user_id, track_id, bpm) select id, '${alone}', 100 from users`)
  expect((await request.delete(`${WEB}/api/sets/${other}`, { headers: origin })).status()).toBe(204)

  const before = await read(request, id)
  const used = await referenced()
  expect(used).toContain(alone)
  expect(used).toContain(list[2]!.track) // Removed from the set, but it can come back.
  expect(used).toContain(list[6]!.track) // Banned.
  expect((await allTracks()).length).toBeGreaterThan(used.length)
  const listed = await bans(request)
  await expire()
  // Nothing fetched again: what stays is what the purge left.
  await reccoMode({ down: true })

  const api = await freshApi(3110)
  try {
    expect((await request.get(`${api.url}/api/sets`)).status()).toBe(200)
    expect(await allTracks()).toEqual(used)
    expect(await column(`select distinct artist_id from track_artists where track_id not in (select spotify_id from tracks)`)).toEqual([])
    expect(await column('select spotify_id from artists a where loaded_at is not null and not exists (select 1 from track_artists t where t.artist_id = a.spotify_id)')).toEqual([])
    expect(await read(request, id)).toEqual(before)
    expect(await bans(request)).toEqual(listed)
    const overrides = await request.get(`${WEB}/api/corrections`)
    expect(overrides.status()).toBe(200)
    expect(Object.values((await overrides.json()) as Record<string, unknown[]>)[0]).toHaveLength(2)
  } finally {
    await api.stop()
  }

  const back = await edit(request, id, list[2]!.entry, { removed: false })
  expect(entries(back).map((e) => e.id)).toContain(list[2]!.entry)
  const exported = await askExport(request, id)
  expect(exported.status(), await exported.text()).toBeLessThan(300)
  expect((await playlists()).map((p) => p.uris)).toEqual([await uris(id)])

  await reccoMode()
  const again = await createSet(request, { name: 'Después' })
  expect((await trackIdsOf(again)).length).toBeGreaterThan(5)
  expect(await trackIdsOf(again)).not.toContain(list[6]!.track)
  const remade = await regenerate(request, id, { revision: (await read(request, id)).revision })
  expect(remade.status(), await remade.text()).toBe(200)
})

test('5: chosen artists whose songs were all purged still make and remake a set', async ({ request }) => {
  const first = await createSet(request)
  const artistIds = (await column('select artist_ids::text from sets'))[0]!.slice(1, -1).split(',')
  expect((await request.delete(`${WEB}/api/sets/${first}`, { headers: origin })).status()).toBe(204)
  await expire()
  const api = await freshApi(3111)
  try {
    expect((await request.get(`${api.url}/api/sets`)).status()).toBe(200)
    expect(await allTracks()).toEqual([])
    const made = await createSet(request, { artistIds })
    expect((await trackIdsOf(made)).length).toBeGreaterThan(5)
    const remade = await regenerate(request, made, { revision: (await read(request, made)).revision })
    expect(remade.status(), await remade.text()).toBe(200)
  } finally {
    await api.stop()
  }
})

test('3: opening a set fetches its songs again, changing only their names', async ({ request }) => {
  const { id, list } = await markedSet(request)
  const before = await read(request, id)
  expect(entries(before).some((e) => e.type === 'gap')).toBe(true)
  expect(entries(before).some((e) => e.pinned)).toBe(true)
  await expire()
  await reccoMode({ renamed: true })

  const after = await read(request, id)

  const names = entries(after).flatMap((e) => (e.type === 'track' ? [e.title!] : []))
  expect(names.length).toBeGreaterThan(5)
  expect(names.filter((title) => !title.startsWith('Nuevo '))).toEqual([])
  expect(unnamed(after)).toEqual(unnamed(before))
  // The removed one too: it comes back with its new name and the BPM it had.
  const back = await edit(request, id, list[2]!.entry, { removed: false })
  expect(entries(back).find((e) => e.id === list[2]!.entry)).toMatchObject({
    title: expect.stringMatching(/^Nuevo /),
    bpm: 126,
  })
})

for (const [name, mode] of [
  ['fails', { down: true }],
  ['no longer knows the songs', { lost: true }],
  ['does not answer', { hang: true }],
] as const) {
  test(`3: when ReccoBeats ${name} the set opens as it was, and is not asked again`, async ({ request }) => {
    const { id } = await markedSet(request)
    const before = await read(request, id)
    await expire()
    await reccoMode(mode)
    const calls = await lookups()

    let start = Date.now()
    expect(await read(request, id)).toEqual(before)
    const first = Date.now() - start
    test.info().annotations.push({ type: 'first open (ms)', description: String(first) })
    console.log(`first open when ReccoBeats ${name}: ${first} ms`)
    expect(first).toBeLessThan(4000)
    // A failing service is only counted when it is reached: the fake refuses before counting.
    const asked = await lookups()
    await reccoMode()
    start = Date.now()
    expect(await read(request, id)).toEqual(before)
    expect(Date.now() - start).toBeLessThan(1000)
    expect(await lookups()).toBe(asked)
    if (name !== 'fails') expect(asked).toBe(calls + 1)
  })
}

test('2 and 4: purging while sets are made and remade never fails nor takes what they use', async ({ request }) => {
  const id = await createSet(request)
  for (const port of [3112, 3113, 3114]) {
    await sql("delete from usage_counters where key like 'generation:%'")
    await sql(`insert into tracks (spotify_id, title, title_key, popularity, source, fetched_at)
      select 'unused-' || n, 't', 't', 0, 'reccobeats', now() - interval '31 days' from generate_series(1, 1200) n
      on conflict do nothing`)
    await expire()
    const api = await freshApi(port)
    try {
      const { revision } = await read(request, id)
      const [opened, made, remade, second] = await Promise.all([
        request.get(`${api.url}/api/sets`),
        request.post(`${WEB}/api/sets`, { headers: origin, data: { profile: 'house', duration: 60, bpm: 126, name: `N${port}` } }),
        request.post(`${WEB}/api/sets/${id}/regenerate`, { headers: origin, data: { revision } }),
        request.get(`${api.url}/api/sets/${id}`),
      ])
      expect(opened.status()).toBe(200)
      expect(made.status(), await made.text()).toBe(201)
      expect(remade.status(), await remade.text()).toBe(200)
      expect(second.status(), await second.text()).toBe(200)
      // Bounded: one request does not clear everything at once.
      const left = Number((await column("select count(*)::int from tracks where spotify_id like 'unused-%'"))[0])
      expect(left).toBeGreaterThan(0)
      expect(left).toBeLessThan(1200)
      expect(
        await column('select track_id from set_tracks where track_id is not null and track_id not in (select spotify_id from tracks)'),
      ).toEqual([])
    } finally {
      await api.stop()
    }
  }
})
