import { randomBytes } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { CatalogUnavailableError, createCatalog, type FoundSourceTrack, type SourceTrack } from '../src/modules/catalog'

// Its own database: these tests empty the catalog.
const name = `setcraft_expiry_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`

async function admin(statement: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  await client.query(statement)
  await client.end()
}

let pool: pg.Pool
beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
})
afterAll(async () => {
  await pool.end()
  await admin(`drop database ${name}`)
})
beforeEach(async () => {
  await pool.query('delete from sets; delete from users; delete from tracks; delete from artists')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const track = (id: string, artist: string, title = `Song ${id}`): SourceTrack => ({
  spotifyId: id,
  title,
  isrc: null,
  durationMs: null,
  popularity: 1,
  artists: [{ spotifyId: artist, name: artist }],
})

/** The outside service: what `lookup` and `track` answer is what each test says. */
function source(lookup: (ids: string[]) => Promise<FoundSourceTrack[]> = async () => []) {
  return {
    artists: async (ids: string[]) => ids.map((id) => ({ spotifyId: id, sourceId: id, name: id })),
    tracks: async (id: string) => [track(`${id}-1`, id), track(`${id}-2`, id)],
    track: vi.fn<(ref: string) => Promise<FoundSourceTrack | null>>(async () => null),
    features: async (ids: string[]) => new Map(ids.map((id) => [id, { bpm: 124, key: 9, mode: 0, energy: 0.5 }])),
    lookup: vi.fn(lookup),
  }
}

const catalogWith = (fake = source(), deadline?: number) => createCatalog(drizzle(pool), fake, deadline)

const age = (where = 'true', days = 31) =>
  pool.query(`update tracks set fetched_at = now() - interval '${days} days' where ${where}`)
const column = async (query: string) => (await pool.query(query)).rows.map((row) => Object.values(row)[0])
const trackIds = () => column('select spotify_id from tracks order by 1')
const artistRows = () =>
  pool.query('select spotify_id as id, loaded_at is not null as loaded from artists order by 1').then((r) => r.rows)

async function user() {
  const [id] = await column("insert into users (spotify_id, role) values ('u', 'owner') returning id")
  return id as string
}
/** A saved set holding these tracks, each with its own stored BPM. */
async function setWith(ids: string[]) {
  const owner = await user()
  const [set] = await column(
    `insert into sets (user_id, name, profile, duration, bpm, seed, artist_ids, missing_artist_ids)
     values ('${owner}', 's', 'house', 60, 124, 1, '{a}', '{}') returning id`,
  )
  for (const [position, id] of ids.entries()) {
    await pool.query(
      'insert into set_tracks (set_id, position, phase_position, track_id, removed) values ($1, $2, 0, $3, $4)',
      [set, position, id, position > 0],
    )
  }
  return owner
}

describe('purging the catalog', () => {
  it('deletes the expired tracks nobody uses, their credits and the artists left without any', async () => {
    const catalog = catalogWith()
    await catalog.load(['a', 'b', 'c'])
    // Used by a set (one in sight, one removed), by nobody, and still fresh.
    await setWith(['a-1', 'a-2'])
    await age("spotify_id not like 'c-%'")
    await age("spotify_id like 'c-%'", 29)

    await catalog.purgeExpired()

    expect(await trackIds()).toEqual(['a-1', 'a-2', 'c-1', 'c-2'])
    expect(await column("select count(*)::int from track_artists where artist_id = 'b'")).toEqual([0])
    expect(await artistRows()).toEqual([
      { id: 'a', loaded: true },
      { id: 'c', loaded: true },
    ])
  })

  it('keeps banned, voted and corrected tracks, and the name of a chosen artist but not as loaded', async () => {
    const catalog = catalogWith()
    await catalog.load(['a', 'b', 'c'])
    const owner = await user()
    await pool.query(
      `insert into bans (user_id, kind, spotify_id, name, artists) values ('${owner}', 'track', 'a-1', 'x', '{}');
       insert into track_overrides (user_id, track_id, bpm) values ('${owner}', 'a-2', 100);
       insert into track_votes (user_id, track_id, value, name, artists, artist_ids) values ('${owner}', 'c-1', -1, 'x', '{}', '{}');
       insert into reference_artists (user_id, profile, artist_id, position) values ('${owner}', 'house', 'b', 0)`,
    )
    await age()

    await catalog.purgeExpired()

    expect(await trackIds()).toEqual(['a-1', 'a-2', 'c-1'])
    expect(await artistRows()).toEqual([
      { id: 'a', loaded: true },
      { id: 'b', loaded: false },
      { id: 'c', loaded: true },
    ])
    expect(await catalog.names(['b'])).toEqual(new Map([['b', 'b']]))
    expect((await catalog.load(['b'])).tracks).toHaveLength(2)
  })

  it('does not take a purged artist for loaded while the source is down', async () => {
    const up = source()
    const catalog = catalogWith(up)
    await catalog.load(['a'])
    await setWith(['a-1'])
    await age()
    await pool.query("update artists set loaded_at = now() - interval '31 days'")

    await catalog.purgeExpired()

    expect(await artistRows()).toEqual([{ id: 'a', loaded: false }])
    up.artists = async () => {
      throw new Error('down')
    }
    await expect(catalog.load(['a'])).rejects.toThrow(CatalogUnavailableError)
  })

  it('goes on in the next request while there is more than a batch, and then waits', async () => {
    const catalog = catalogWith()
    const insert = (from: number, to: number) =>
      pool.query(
        `insert into tracks (spotify_id, title, title_key, popularity, source, fetched_at)
         select 'n' || n, 't', 't', 0, 'reccobeats', now() - interval '31 days' from generate_series(${from}, ${to}) n`,
      )
    const left = () => column('select count(*)::int from tracks').then((rows) => rows[0])
    await insert(1, 501)

    await catalog.purgeExpired()
    expect(await left()).toBe(1)
    await catalog.purgeExpired()
    expect(await left()).toBe(0)

    await insert(1, 1)
    await catalog.purgeExpired()
    expect(await left()).toBe(1)
  })

  it('does not delete, nor wait for, a track that a set being saved has taken', async () => {
    const catalog = catalogWith()
    const { tracks } = await catalog.load(['a'])
    await age()

    await drizzle(pool).transaction(async (tx) => {
      expect(await catalog.keep(tx, tracks.filter((t) => t.id === 'a-1'))).toHaveLength(1)

      await catalog.purgeExpired()

      expect(await trackIds()).toEqual(['a-1'])
    })
  })

  it('leaves out of a set being saved what a purge is deleting', async () => {
    const catalog = catalogWith()
    const { tracks } = await catalog.load(['a'])
    const purge = await pool.connect()
    try {
      await purge.query("begin; delete from tracks where spotify_id = 'a-1'")
      const saving = drizzle(pool).transaction((tx) => catalog.keep(tx, tracks))
      await new Promise((resolve) => setTimeout(resolve, 100))
      await purge.query('commit')

      expect((await saving).map((t) => t.id)).toEqual(['a-2'])
    } finally {
      purge.release()
    }
  })
})

describe('fetching expired tracks again', () => {
  const renamed = async (ids: string[]) =>
    ids.map((id) => ({
      ...track(id, 'a', `New ${id}`),
      artists: [{ spotifyId: 'x', name: 'New name' }],
      features: { bpm: 130, key: 1, mode: 1, energy: 0.9 },
    }))

  it('stores the new data, renaming artists that are not loaded, and leaves fresh ones alone', async () => {
    const fake = source(renamed)
    const catalog = catalogWith(fake)
    await catalog.load(['a'])
    await pool.query("insert into artists values ('x', 'Old name', null); insert into track_artists values ('a-1', 'x', 1)")
    await age("spotify_id = 'a-1'")

    await catalog.refreshTracks(['a-1', 'a-2'])

    expect(fake.lookup).toHaveBeenCalledExactlyOnceWith(['a-1'], expect.anything())
    expect((await catalog.tracks(['a-1']))[0]).toMatchObject({ title: 'New a-1', bpm: 130 })
    expect(await column("select name from artists where spotify_id = 'x'")).toEqual(['New name'])
    expect(await column("select fetched_at > now() - interval '1 minute' from tracks where spotify_id = 'a-1'")).toEqual([
      true,
    ])
  })

  it.each([
    ['fails', () => Promise.reject(new Error('down'))],
    ['no longer knows it', () => Promise.resolve([])],
    ['does not answer', () => new Promise<never>(() => {})],
  ])('keeps what there was, and asks no more for a day, when the source %s', async (_name, answer) => {
    const fake = source(answer)
    const catalog = catalogWith(fake, 100)
    await catalog.load(['a'])
    await age()

    await catalog.refreshTracks(['a-1'])
    await catalog.refreshTracks(['a-1'])

    expect(fake.lookup).toHaveBeenCalledTimes(1)
    expect((await catalog.tracks(['a-1']))[0]).toMatchObject({ title: 'Song a-1', bpm: 124 })

    await pool.query("update tracks set tried_at = now() - interval '2 days'")
    await catalog.refreshTracks(['a-1'])
    expect(fake.lookup).toHaveBeenCalledTimes(2)
  })

  it('tries again at once those it never got to ask for', async () => {
    const ids = Array.from({ length: 41 }, (_, n) => `t${String(n).padStart(2, '0')}`)
    await pool.query(
      `insert into tracks (spotify_id, title, title_key, popularity, source, fetched_at)
       select id, 't', 't', 0, 'reccobeats', now() - interval '31 days' from unnest($1::text[]) id`,
      [ids],
    )
    const slow = source(() => new Promise(() => {}))

    await catalogWith(slow, 50).refreshTracks(ids)

    expect(slow.lookup).toHaveBeenCalledTimes(1)
    expect(await column('select count(*)::int from tracks where tried_at is null')).toEqual([1])
  })

  it('asks for one found by its ISRC by that ISRC', async () => {
    const fake = source()
    fake.track.mockResolvedValue({ ...track('other', 'a', 'By ISRC'), features: null })
    const catalog = catalogWith(fake)
    await catalog.load(['a'])
    await pool.query("update tracks set isrc = 'GBAAA2400001' where spotify_id = 'a-1'")
    await age()

    await catalog.refreshTracks(['a-1'])

    expect(fake.track).toHaveBeenCalledWith('GBAAA2400001', expect.anything())
    expect((await catalog.tracks(['a-1']))[0]).toMatchObject({ title: 'By ISRC', isrc: 'GBAAA2400001', bpm: 124 })
    expect(await trackIds()).toEqual(['a-1', 'a-2'])
  })

  it('asks once when two requests open the same set at once', async () => {
    const fake = source(renamed)
    const catalog = catalogWith(fake)
    await catalog.load(['a'])
    await age()

    await Promise.all([catalog.refreshTracks(['a-1', 'a-2']), catalog.refreshTracks(['a-1', 'a-2'])])

    expect(fake.lookup.mock.calls.flatMap(([ids]) => ids).sort()).toEqual(['a-1', 'a-2'])
  })

  it('does not let a purge take an expired track that was just chosen', async () => {
    const catalog = catalogWith()
    await catalog.load(['a'])
    await age()

    // The source does not know it any more: what there was is held.
    expect(await catalog.addTrack('a-1', async () => null)).toMatchObject({ title: 'Song a-1' })
    await pool.query("update tracks set tried_at = now() - interval '23 hours' where spotify_id = 'a-1'")
    await catalog.addTrack('a-1', async () => null)
    // Two hours later: held by the second choice, not by the refresh of the first.
    await pool.query("update tracks set tried_at = tried_at - interval '2 hours' where spotify_id = 'a-1'")
    await catalog.purgeExpired()

    expect(await trackIds()).toEqual(['a-1'])
  })
})
