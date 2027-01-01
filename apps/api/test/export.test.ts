import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { exportedSchema, setDetailSchema } from '@setcraft/shared'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'

// Its own database, as the other tests that delete users.
const name = `setcraft_export_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`
const PUBLIC_URL = 'https://setcraft.example'

let pool: pg.Pool
let base: string
let spotify: string
let fake: ChildProcess
let server: ReturnType<ReturnType<typeof createApp>['listen']>

async function admin(statement: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  await client.query(statement)
  await client.end()
}

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((resolve) => probe.once('listening', resolve))
  const { port } = probe.address() as AddressInfo
  await new Promise((resolve) => probe.close(resolve))
  return port
}

beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
  // The same fake the browser tests use.
  const port = await freePort()
  fake = spawn(process.execPath, [fileURLToPath(new URL('../../../e2e/fake-spotify.mjs', import.meta.url))], {
    env: { FAKE_SPOTIFY_PORT: String(port) },
  })
  spotify = `http://127.0.0.1:${port}`
  await vi.waitFor(() => fetch(`${spotify}/_mode`), { timeout: 10_000 })
  const { auth } = loadConfig({
    DATABASE_URL: url.href,
    SPOTIFY_CLIENT_ID: 'fake',
    OWNER_SPOTIFY_ID: 'owner-id',
    APP_SECRET: 'fictitious-secret-only-for-these-tests',
    PUBLIC_URL,
    SPOTIFY_ACCOUNTS_URL: spotify,
    SPOTIFY_API_URL: spotify,
  })
  server = createApp(pool, { auth }).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}, 30_000)

afterAll(async () => {
  server?.close()
  fake?.kill()
  await pool?.end()
  await admin(`drop database if exists ${name} with (force)`)
})

const mode = (settings: object = {}) =>
  fetch(`${spotify}/_mode`, { method: 'POST', body: JSON.stringify(settings) })

interface Playlist {
  id: string
  name: string
  public: boolean
  uris: string[]
}
const fakeState = async () =>
  (await (await fetch(`${spotify}/_playlists`)).json()) as {
    playlists: Playlist[]
    requests: { method: string; path: string }[]
  }
/** What the fake received since `from`. */
const since = async (from: number) =>
  (await fakeState()).requests.slice(from).map((request) => `${request.method} ${request.path.replace(/FakePlaylist\d+/, ':id')}`)
const received = async () => (await fakeState()).requests.length
const playlistOf = async (address: string) =>
  (await fakeState()).playlists.find((playlist) => address.endsWith(`/${playlist.id}`))!

async function call(path: string, options: { method?: string; cookie?: string; json?: unknown } = {}) {
  const { method = 'GET', cookie, json } = options
  const response = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      origin: PUBLIC_URL,
      ...(cookie && { cookie }),
      ...(json !== undefined && { 'content-type': 'application/json' }),
    },
    body: json === undefined ? undefined : JSON.stringify(json),
  })
  const text = await response.text()
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: text.startsWith('{') ? JSON.parse(text) : undefined,
    cookie: (name: string) =>
      response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`))?.split(';')[0],
  }
}

async function signIn(account = 'owner-id', invitation?: string) {
  const login = await call('/api/auth/login', { method: 'POST', json: invitation ? { invitation } : {} })
  const state = new URL(login.body.url).searchParams.get('state')!
  const response = await call(`/api/auth/callback?code=user:${account}&state=${state}`, {
    cookie: login.cookie('setcraft_oauth'),
  })
  return response.cookie('setcraft_session')!
}

const trackId = (n: number) => `Track${String(n).padStart(17, '0')}`

/** A set as the database keeps it: each entry is a track number, or null for a gap. */
async function makeSet(entries: (number | null | { track: number; removed?: boolean; banned?: boolean })[], setName = 'Friday') {
  const { rows } = await pool.query(
    `insert into sets (user_id, name, profile, duration, bpm, seed, artist_ids, missing_artist_ids)
     select id, $1, 'house', 60, 126, 1, '{}', '{}' from users where spotify_id = 'owner-id' returning id`,
    [setName],
  )
  const id = rows[0].id as string
  for (const [position, entry] of entries.entries()) {
    const item = typeof entry === 'number' ? { track: entry, removed: false, banned: false } : entry
    if (item) {
      await pool.query(
        `insert into tracks (spotify_id, title, title_key, popularity, source) values ($1, 'T', 't', 1, 'reccobeats')
         on conflict do nothing`,
        [trackId(item.track)],
      )
    }
    await pool.query(
      `insert into set_tracks (set_id, position, phase_position, track_id, removed, banned, gap_reason, gap_bpm_from, gap_bpm_to)
       values ($1, $2, 0, $3, $4, $5, $6, $7, $7)`,
      [id, position, item && trackId(item.track), item?.removed ?? false, item?.banned ?? false, item ? null : 'bpm', item ? null : 120],
    )
  }
  return id
}

let cookie: string
beforeEach(async () => {
  await mode()
  await pool.query('delete from users')
  await pool.query('delete from usage_counters')
  cookie = await signIn()
})

const exportSet = (id: string, json: object = {}, as = cookie) =>
  call(`/api/sets/${id}/export`, { method: 'POST', cookie: as, json })
const stored = async (id: string) => (await pool.query('select * from exports where set_id = $1', [id])).rows[0]
const exportOfDetail = async (id: string) =>
  setDetailSchema.shape.export.parse((await call(`/api/sets/${id}`, { cookie })).body.export)

describe('POST /api/sets/:id/export', () => {
  it('creates a private playlist with the tracks of the set in order, without gaps, removed or banned', async () => {
    // The third has no BPM, as every track here: it goes too.
    const id = await makeSet([3, null, 1, { track: 4, removed: true }, { track: 5, removed: true, banned: true }, 2])

    const response = await exportSet(id, { name: 'Mine' })

    expect(response.status).toBe(200)
    const body = exportedSchema.parse(response.body)
    expect(body).toMatchObject({ total: 3, created: true })
    expect(body.url).toMatch(/^https:\/\/open\.spotify\.com\/playlist\/FakePlaylist/)
    expect(await playlistOf(body.url)).toMatchObject({
      name: 'Mine',
      public: false,
      uris: [3, 1, 2].map((n) => `spotify:track:${trackId(n)}`),
    })
    expect(await stored(id)).toMatchObject({ state: 'done', claimed_at: null })
    expect(await exportOfDetail(id)).toEqual({ state: 'done', url: body.url })
    expect(response.text).not.toContain('fake-access-token')
  })

  it('says the set changed since it was sent, until it is as it was or is sent again', async () => {
    const id = await makeSet([1, null, 2])
    const { url: playlist } = (await exportSet(id)).body
    const gone = (removed: boolean) => pool.query('update set_tracks set removed = $2 where set_id = $1 and position = 2', [id, removed])

    await gone(true)
    expect(await exportOfDetail(id)).toEqual({ state: 'done', url: playlist, changed: true })
    await gone(false)
    expect(await exportOfDetail(id)).toEqual({ state: 'done', url: playlist })
    await gone(true)
    await exportSet(id, { confirmUpdate: true })
    expect(await exportOfDetail(id)).toEqual({ state: 'done', url: playlist })
  })

  it('says an exported set has changes after adding a must-have, until that is undone', async () => {
    const id = await makeSet([1, null, 2])
    await pool.query(
      `insert into tracks (spotify_id, title, title_key, popularity, source) values ($1, 'N', 'n', 1, 'reccobeats') on conflict do nothing`,
      [trackId(9)],
    )
    await pool.query(
      `insert into set_phases (set_id, position, key, minutes, bpm_from, bpm_to) values ($1, 0, 'warm', 12, 120, 122)`,
      [id],
    )
    // Only a track with its artists is one of the catalog.
    const artist = 'Artist000000000000009a'
    await pool.query(`insert into artists (spotify_id, name) values ($1, 'A') on conflict do nothing`, [artist])
    await pool.query(
      'insert into track_artists (track_id, artist_id, position) values ($1, $2, 0) on conflict do nothing',
      [trackId(9), artist],
    )
    const { url: playlist } = (await exportSet(id)).body

    const added = await call(`/api/sets/${id}/must-haves`, { method: 'POST', cookie, json: { revision: 0, trackId: trackId(9) } })

    expect(added.status).toBe(200)
    expect(added.body.set.export).toEqual({ state: 'done', url: playlist, changed: true })
    const undone = await call(`/api/sets/${id}/must-haves/${added.body.entryId}/undo`, {
      method: 'POST', cookie, json: { revision: added.body.set.revision, done: added.body.done },
    })
    expect(undone.body.export).toEqual({ state: 'done', url: playlist })
  })

  it('updates the same playlist, renamed to the current name of the set', async () => {
    const id = await makeSet([1, 2])
    const first = (await exportSet(id, { name: 'Typed' })).body
    await pool.query("update sets set name = 'Renamed' where id = $1", [id])
    await pool.query('update set_tracks set removed = true where set_id = $1 and position = 0', [id])
    const from = await received()

    const second = await exportSet(id, { confirmUpdate: true })

    expect(second.body).toEqual({ url: first.url, total: 1, created: false })
    expect(await playlistOf(first.url)).toMatchObject({ name: 'Renamed', uris: [`spotify:track:${trackId(2)}`] })
    expect(await since(from)).toEqual([
      'GET /v1/me/playlists',
      'PUT /v1/playlists/:id',
      'PUT /v1/playlists/:id/items',
    ])
  })

  it('sends more than a hundred tracks in batches, and retries a half export from the start', async () => {
    const id = await makeSet(Array.from({ length: 120 }, (_, n) => n))
    await mode({ addStatus: 500 })

    const failed = await exportSet(id, { name: 'Long' })

    expect(failed.status).toBe(502)
    expect(failed.body).toEqual({ error: 'export_partial', added: 100, total: 120 })
    const { url } = (await exportOfDetail(id))!
    expect((await exportOfDetail(id))!.state).toBe('partial')
    expect((await playlistOf(url!)).uris).toHaveLength(100)

    await mode()
    const from = await received()
    const count = (await fakeState()).playlists.length
    const retried = await exportSet(id)

    expect(retried.body).toEqual({ url, total: 120, created: false })
    // Never completed, so it keeps the name it was created with.
    expect(await playlistOf(url!)).toMatchObject({
      name: 'Long',
      uris: Array.from({ length: 120 }, (_, n) => `spotify:track:${trackId(n)}`),
    })
    expect(await since(from)).toEqual([
      'GET /v1/me/playlists',
      'PUT /v1/playlists/:id/items',
      'POST /v1/playlists/:id/items',
    ])
    expect((await fakeState()).playlists).toHaveLength(count)
  })

  it('does not replace a whole playlist without the agreement to', async () => {
    const id = await makeSet([1, 2])
    const { url } = (await exportSet(id)).body
    await pool.query('update set_tracks set removed = true where set_id = $1 and position = 0', [id])
    const before = await stored(id)
    const from = await received()

    const response = await exportSet(id, { name: 'From a stale screen', createNew: true })

    expect([response.status, response.body]).toEqual([409, { error: 'confirm_update' }])
    expect(await since(from)).toEqual(['GET /v1/me/playlists'])
    expect(await stored(id)).toEqual(before)
    expect((await playlistOf(url)).uris).toHaveLength(2)
  })

  it.each([
    [{ status: 429, retryAfter: 60 }, 429, { error: 'spotify_limit', quota: false }],
    [{ status: 403 }, 403, { error: 'spotify_permission' }],
  ])('says what is missing when writing stops with %j', async (failure, status, body) => {
    const id = await makeSet(Array.from({ length: 120 }, (_, n) => n))
    await mode({ addStatus: failure.status })

    const response = await exportSet(id)

    expect([response.status, response.body]).toEqual([status, { ...body, added: 100, total: 120 }])
    expect((await stored(id)).state).toBe('partial')
  })

  it('warns of a possible duplicate when the new playlist cannot be remembered', async () => {
    const id = await makeSet([1])
    await pool.query(`
      create function refuse_playlist() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$;
      create trigger refuse_playlist before update on exports for each row
        when (new.playlist_id is not null) execute function refuse_playlist()`)
    try {
      const response = await exportSet(id)

      expect([response.status, response.body]).toEqual([502, { error: 'create_unconfirmed' }])
      expect(await stored(id)).toBeUndefined()
    } finally {
      await pool.query('drop trigger refuse_playlist on exports; drop function refuse_playlist()')
    }
  })

  it('keeps the playlist it created when no track gets in', async () => {
    const id = await makeSet([1])
    await mode({ itemsStatus: 500 })

    expect((await exportSet(id)).body).toEqual({ error: 'export_partial', added: 0, total: 1 })
    expect(await stored(id)).toMatchObject({ state: 'partial', claimed_at: null, exported_at: null })
    expect((await stored(id)).playlist_id).toBeTruthy()
  })

  it('says a deleted playlist is gone, and creates another only when asked', async () => {
    const id = await makeSet([1])
    const first = (await exportSet(id)).body
    const playlistId = first.url.split('/').pop()
    await fetch(`${spotify}/_playlists/delete`, { method: 'POST', body: JSON.stringify({ id: playlistId }) })

    const gone = await exportSet(id)

    expect([gone.status, gone.body]).toEqual([409, { error: 'playlist_gone' }])
    expect(await stored(id)).toMatchObject({ playlist_id: playlistId, state: 'done' })

    const another = await exportSet(id, { createNew: true })

    expect(another.body).toMatchObject({ created: true, total: 1 })
    expect(another.body.url).not.toBe(first.url)
    // Asked again with the permission to create, the one that exists is updated.
    const again = await exportSet(id, { createNew: true, confirmUpdate: true })
    expect(again.body).toMatchObject({ url: another.body.url, created: false })
  })

  it('finds a playlist past the first page of the library', async () => {
    const id = await makeSet([1])
    const { url } = (await exportSet(id)).body
    // Fifty newer ones push it to the second page.
    for (let n = 0; n < 50; n++) await exportSet(await makeSet([1]))
    const from = await received()

    const again = await exportSet(id, { confirmUpdate: true })

    expect(again.body).toMatchObject({ url, created: false })
    expect((await since(from)).filter((call) => call === 'GET /v1/me/playlists')).toHaveLength(2)
  }, 30_000)

  it('creates one playlist for two simultaneous requests', async () => {
    const id = await makeSet([1, 2])
    const before = (await fakeState()).playlists.length

    const answers = await Promise.all([exportSet(id), exportSet(id)])

    const statuses = answers.map((answer) => answer.status).sort()
    // The second is refused while the first runs, or updates its playlist if it came after.
    expect(statuses[0]).toBe(200)
    expect([200, 409]).toContain(statuses[1])
    expect((await fakeState()).playlists).toHaveLength(before + 1)
  })

  it('refuses while one is running, and takes over an abandoned one', async () => {
    const id = await makeSet([1])
    await pool.query('insert into exports (set_id, claimed_at) values ($1, now())', [id])

    expect((await exportSet(id)).body).toEqual({ error: 'export_running' })
    expect(await exportOfDetail(id)).toEqual({ state: 'exporting', url: null })

    await pool.query("update exports set claimed_at = now() - interval '5 minutes' where set_id = $1", [id])
    expect((await exportSet(id)).status).toBe(200)
  })

  it('asks to sign in again with a permission given before reading playlists was asked', async () => {
    await mode({ scope: 'playlist-modify-private' })
    cookie = await signIn()
    const id = await makeSet([1])
    const from = await received()

    const response = await exportSet(id)

    expect([response.status, response.body]).toEqual([403, { error: 'spotify_permission' }])
    expect(await since(from)).toEqual([])
    expect(await stored(id)).toBeUndefined()

    await mode()
    cookie = await signIn()
    expect((await exportSet(id)).status).toBe(200)
  })

  it('asks the same for a permission stored before its scope was kept', async () => {
    const id = await makeSet([1])
    await pool.query('update spotify_tokens set scope = null')

    expect((await exportSet(id)).body).toEqual({ error: 'spotify_permission' })
  })

  it('renews an expired access, and asks to sign in again when the permission ended', async () => {
    const id = await makeSet([1])
    await pool.query("update spotify_tokens set access_expires_at = now() - interval '1 hour'")
    await mode({ revoked: true })

    const refused = await exportSet(id)

    expect([refused.status, refused.body]).toEqual([403, { error: 'spotify_permission' }])
    expect((await call(`/api/sets/${id}`, { cookie })).status).toBe(200)

    await mode()
    expect((await exportSet(id)).status).toBe(200)
  })

  it('waits a short rate limit out', async () => {
    const id = await makeSet([1])
    await mode({ limited: { times: 2, retryAfter: 0 } })

    expect((await exportSet(id)).status).toBe(200)
  })

  it.each([
    ['a long rate limit', { times: 1, retryAfter: 120 }, false],
    ['a used up quota', { times: 1, retryAfter: 1, quota: true }, true],
  ])('tells the wait of %s without trying again', async (_case, limited, quota) => {
    const id = await makeSet([1])
    await mode({ limited })
    const from = await received()

    const response = await exportSet(id)

    expect([response.status, response.body]).toEqual([429, { error: 'spotify_limit', quota }])
    expect(response.headers.get('retry-after')).toBe(String(limited.retryAfter))
    expect(await since(from)).toEqual(['POST /v1/me/playlists'])
    expect(await stored(id)).toBeUndefined()
  })

  it('does not take a failed check for a deleted playlist', async () => {
    const id = await makeSet([1])
    await exportSet(id)
    const before = await stored(id)
    await mode({ limited: { times: 1, retryAfter: 60 } })

    expect((await exportSet(id, { createNew: true })).status).toBe(429)
    expect(await stored(id)).toEqual(before)
  })

  it.each([
    [500, 'create_unconfirmed'],
    [400, 'spotify_unavailable'],
  ])('reads a %i to the creation as %s', async (createStatus, error) => {
    const id = await makeSet([1])
    await mode({ createStatus })

    const response = await exportSet(id)

    expect([response.status, response.body]).toEqual([502, { error }])
    expect(await stored(id)).toBeUndefined()
  })

  it('answers 404 for the set of another person, and 401 without access', async () => {
    const id = await makeSet([1])
    await pool.query("insert into users (spotify_id, role) values ('other', 'member')")
    await pool.query("update sets set user_id = (select id from users where spotify_id = 'other') where id = $1", [id])

    expect((await exportSet(id)).status).toBe(404)
    expect((await exportSet('not-a-uuid')).status).toBe(404)
    expect((await call(`/api/sets/${id}/export`, { method: 'POST', json: {} })).status).toBe(401)
    expect(await stored(id)).toBeUndefined()
  })

  it('has nothing to export with only gaps, and refuses an unreadable request', async () => {
    const id = await makeSet([null])

    expect((await exportSet(id)).status).toBe(422)
    expect((await exportSet(id, { name: ' ' })).status).toBe(400)
  })

  it('forgets the playlist with the set', async () => {
    const id = await makeSet([1])
    await exportSet(id)

    await call(`/api/sets/${id}`, { method: 'DELETE', cookie })

    expect(await stored(id)).toBeUndefined()
  })
})
