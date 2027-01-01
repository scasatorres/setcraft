import { randomBytes } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { createCatalog, reccoBeats, type Features, type SourceTrack } from '../src/modules/catalog'

// Its own database: these tests empty the catalog.
const name = `setcraft_catalog_${randomBytes(4).toString('hex')}`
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
  await pool.query('delete from tracks; delete from artists')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const track = (id: string, artists = ['a']): SourceTrack => ({
  spotifyId: id,
  title: `Song ${id}`,
  isrc: null,
  durationMs: null,
  popularity: 1,
  artists: artists.map((spotifyId) => ({ spotifyId, name: spotifyId })),
})
const data: Features = { bpm: 124, key: 9, mode: 0, energy: 0.5 }

/** The outside service, answering what each test says. */
function source(tracks: (artist: string) => SourceTrack[], features = (ids: string[]) => ids) {
  return {
    artists: async (ids: string[]) => ids.map((id) => ({ spotifyId: id, sourceId: id, name: id })),
    tracks: async (id: string) => tracks(id),
    track: async () => null,
    lookup: async () => [],
    features: async (ids: string[]) => new Map(features(ids).map((id) => [id, data])),
  }
}
const outOfDate = () => pool.query("update artists set loaded_at = now() - interval '31 days'")

describe('catalog', () => {
  it('does not mark as loaded an artist without any BPM, and loads them once there is one', async () => {
    let bpm: number | null = null
    const fake = source((id) => [track(`${id}-1`, [id]), track(`${id}-2`, [id])])
    const catalog = createCatalog(drizzle(pool), {
      ...fake,
      features: async (ids) => new Map(ids.map((id) => [id, { ...data, bpm }])),
    })

    expect(await catalog.add('a')).toBeNull()
    await expect(catalog.load(['a'])).rejects.toThrow()
    expect(await catalog.loadedNames(['a'])).toEqual(new Map())

    bpm = 124
    expect(await catalog.add('a')).toBe('a')
    expect((await catalog.load(['a'])).tracks).toHaveLength(2)
  })

  it('loads at once two artists who credit each other', async () => {
    for (let round = 0; round < 20; round++) {
      const [a, b] = [`a${round}`, `b${round}`]
      // Both writes start at the same time.
      const waiting: (() => void)[] = []
      const together = () =>
        new Promise<void>((resolve) => {
          waiting.push(resolve)
          if (waiting.length === 2) waiting.forEach((go) => go())
        })
      const fake = source((id) => [track(`${id}-own`, [a, b])])
      const catalog = createCatalog(drizzle(pool), {
        ...fake,
        features: async (ids) => {
          await together()
          return fake.features(ids)
        },
      })

      const loaded = await catalog.load([a, b])

      expect(loaded.missing, `round ${round}`).toEqual([])
    }
  }, 30_000)

  it.each([
    ['no tracks', () => []],
    ['no features at all', () => [track('t1', ['b'])]],
  ])('does not count an artist answered with %s as loaded', async (_name, answer) => {
    let good = false
    const fake = source(
      (id) => (id === 'a' ? [track('t0')] : good ? [track('t1', ['b'])] : answer()),
      (ids) => ids.filter((id) => good || id === 't0'),
    )
    const catalog = createCatalog(drizzle(pool), fake)

    expect((await catalog.load(['a', 'b'])).missing).toEqual(['b'])

    good = true
    expect((await catalog.load(['a', 'b'])).missing).toEqual([])
  })

  it('does not count an unreadable answer as loaded', async () => {
    const server = (await import('node:http')).createServer((request, response) => {
      const body = request.url!.startsWith('/artist?')
        ? { content: [{ id: 'x', name: 'A', href: 'https://open.spotify.com/artist/a' }] }
        : { content: [{ nothing: 'readable' }] }
      response.end(JSON.stringify(body))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    const catalog = createCatalog(drizzle(pool), reccoBeats(`http://127.0.0.1:${port}`))

    await expect(catalog.load(['a'])).rejects.toThrow('did not answer')
    server.close()
  })

  it('keeps the BPM and key it had when a reload omits them', async () => {
    let omit = false
    const fake = source(
      () => [track('t0'), track('t1')],
      (ids) => (omit ? ids.filter((id) => id !== 't1') : ids),
    )
    const catalog = createCatalog(drizzle(pool), fake)
    await catalog.load(['a'])
    await outOfDate()
    omit = true

    const { tracks } = await catalog.load(['a'])

    expect(tracks.find((t) => t.id === 't1')).toMatchObject(data)
  })
})
