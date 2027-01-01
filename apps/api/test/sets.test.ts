import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { alternativesSchema, banListSchema, correctionListSchema, setDetailSchema, setListSchema, type SetDetail } from '@setcraft/shared'
import type { Express } from 'express'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { referenceArtists } from '../src/modules/sets'
import type { MusicService } from '../src/modules/identity'

// Its own database: these tests delete users, and the development one may hold one.
const name = `setcraft_sets_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`

const PUBLIC_URL = 'https://setcraft.example'

// The accounts service, the only other outside one: the code of the login is the account.
const music: MusicService = {
  authorizationUrl: ({ state }) => `https://music.example/authorize?${new URLSearchParams({ state })}`,
  exchangeCode: async ({ code }) => ({
    accessToken: code,
    refreshToken: 'r',
    accessExpiresAt: new Date(Date.now() + 3600_000),
  }),
  currentUserId: async (accessToken) => accessToken,
  refreshTokens: async () => {
    throw new Error('Not used here')
  },
  searchArtists: async () => [],
}

// A fake ReccoBeats: each artist has 20 tracks, from 120 to 131 BPM.
let down = false
/** Artists it does not know. */
let unknown: string[] = []
let catalogCalls = 0
const spotifyId = (artist: string, n: number) =>
  createHash('sha1').update(`${artist}:${n}`).digest('hex').slice(0, 22)
const owners = new Map<string, number>()
const reccoBeats = createServer((request, response) => {
  catalogCalls++
  const { pathname, searchParams } = new URL(request.url!, 'http://x')
  const json = (body: unknown) =>
    response.writeHead(down ? 500 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const link = (kind: string, id: string) => `https://open.spotify.com/${kind}/${id}`
  if (pathname === '/v1/artist') {
    const ids = searchParams.get('ids')!.split(',').filter((id) => !unknown.includes(id))
    return json({ content: ids.map((id) => ({ id, name: `Name of ${id}`, href: link('artist', id) })) })
  }
  if (pathname === '/v1/audio-features') {
    return json({
      content: searchParams
        .get('ids')!
        .split(',')
        .map((id) => ({ href: link('track', id), tempo: 120 + (owners.get(id)! % 12), key: 9, mode: 0, energy: 0.5 })),
    })
  }
  if (pathname === '/v1/track') {
    const ids = searchParams.get('ids')!.split(',').filter((id) => owners.has(id))
    return json({
      content: ids.map((id) => ({
        trackTitle: `Fresh ${id}`,
        href: link('track', id),
        artists: [{ name: 'Someone', href: link('artist', 'someone') }],
        popularity: 1,
      })),
    })
  }
  const artist = pathname.split('/')[3]!
  json({
    totalPages: 1,
    content: Array.from({ length: 20 }, (_, n) => {
      const id = spotifyId(artist, n)
      owners.set(id, n)
      return {
        trackTitle: `Song ${n} of ${artist}`,
        href: link('track', id),
        artists: [{ name: `Name of ${artist}`, href: link('artist', artist) }],
        isrc: null,
        durationMs: 200000,
        popularity: n,
      }
    }),
  })
})

let pool: pg.Pool
let base: string
let catalogUrl: string
const servers: Server[] = [reccoBeats]

async function listen(app: Express | Server) {
  const server = app.listen(0, '127.0.0.1')
  servers.push(server)
  await new Promise((resolve) => server.once('listening', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function admin(statement: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  await client.query(statement)
  await client.end()
}

const count = async (table: string) =>
  (await pool.query(`select count(*)::int as n from ${table}`)).rows[0].n as number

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
    body: text.startsWith('{') ? JSON.parse(text) : undefined,
    cookie: (name: string) =>
      response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`))?.split(';')[0],
  }
}

async function signIn(account = 'owner-id', invitation?: string) {
  const login = await call('/api/auth/login', { method: 'POST', json: invitation ? { invitation } : {} })
  const state = new URL(login.body.url).searchParams.get('state')!
  const response = await call(`/api/auth/callback?code=${account}&state=${state}`, {
    cookie: login.cookie('setcraft_oauth'),
  })
  return response.cookie('setcraft_session')!
}

async function member(owner: string, account: string) {
  const invitation = await call('/api/invitations', { method: 'POST', cookie: owner, json: { label: account } })
  return signIn(account, new URL(invitation.body.link).hash.slice(1))
}

const input = { profile: 'house', duration: 60, bpm: 126, name: 'House, 25 dic' }
const create = (cookie: string, over: object = {}) =>
  call('/api/sets', { method: 'POST', cookie, json: { ...input, ...over } })
const read = async (cookie: string, id: string): Promise<SetDetail> =>
  setDetailSchema.parse((await call(`/api/sets/${id}`, { cookie })).body)
const tracksOf = (set: SetDetail) =>
  set.phases.flatMap((phase) => phase.entries).flatMap((entry) => (entry.type === 'track' ? [entry] : []))

beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
  catalogUrl = `${await listen(reccoBeats)}/v1`
  const { auth } = loadConfig({
    DATABASE_URL: url.href,
    SPOTIFY_CLIENT_ID: 'client',
    OWNER_SPOTIFY_ID: 'owner-id',
    APP_SECRET: 'x'.repeat(48),
    PUBLIC_URL,
  })
  base = await listen(createApp(pool, { auth, music, reccoBeatsUrl: catalogUrl }))
})

afterAll(async () => {
  for (const server of servers) server.close()
  await pool.end()
  await admin(`drop database ${name}`)
})

beforeEach(async () => {
  down = false
  unknown = []
  catalogCalls = 0
  await pool.query('delete from sets; delete from invitations; delete from users; delete from usage_counters')
  await pool.query('delete from tracks; delete from artists')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('making a set', () => {
  it('needs a signed-in user', async () => {
    expect((await create('')).status).toBe(401)
    expect((await call('/api/sets')).status).toBe(401)
    expect((await call('/api/sets/00000000-0000-4000-8000-000000000000')).status).toBe(401)
  })

  it('refuses a write from another origin', async () => {
    const response = await fetch(`${base}/api/sets`, { method: 'POST', headers: { origin: 'https://evil.example' } })

    expect(response.status).toBe(403)
  })

  it.each([
    { duration: 19 },
    { duration: 241 },
    { duration: 60.5 },
    { bpm: 79 },
    { profile: 'pop' },
    { name: '  ' },
  ])('refuses %j', async (over) => {
    const cookie = await signIn()

    expect((await create(cookie, over)).status).toBe(400)
    expect(await count('usage_counters where key like \'generation:%\'')).toBe(0)
  })

  it('keeps it, with its phases, tracks and Spotify links', async () => {
    const cookie = await signIn()

    const created = await create(cookie)

    expect(created.status).toBe(201)
    const set = await read(cookie, created.body.id)
    expect(set).toMatchObject({ name: 'House, 25 dic', profile: 'house', duration: 60, bpm: 126, missingArtists: [] })
    expect(set.phases.map((p) => p.entries.length)).toEqual([3, 3, 3, 5, 1])
    const tracks = tracksOf(set)
    expect(tracks).toHaveLength(15)
    expect(tracks[0]!.transition).toBeNull()
    expect(tracks[1]!.transition).toMatchObject({ from: '8A', to: '8A' })
    expect(tracks[0]!.url).toMatch(/^https:\/\/open\.spotify\.com\/track\/[0-9a-f]{22}$/)
    expect(tracks[0]!.artists[0]).toMatch(/^Name of /)

    const list = setListSchema.parse((await call('/api/sets', { cookie })).body)
    expect(list.sets).toHaveLength(1)
    expect(list.sets[0]).toMatchObject({ id: created.body.id, name: 'House, 25 dic' })
    expect(list.sets[0]!.phases.map((p) => p.minutes)).toEqual([12, 12, 12, 18, 6])
  })

  it('loads the catalog once and reuses it', async () => {
    const cookie = await signIn()
    await create(cookie)
    const calls = catalogCalls

    await create(cookie)

    expect(calls).toBeGreaterThan(12)
    expect(catalogCalls).toBe(calls)
  })

  it('numbers repeated names and shares no track between sets', async () => {
    const cookie = await signIn()
    const first = await read(cookie, (await create(cookie)).body.id)
    const second = await read(cookie, (await create(cookie)).body.id)
    const third = await read(cookie, (await create(cookie)).body.id)

    expect([first.name, second.name, third.name]).toEqual(['House, 25 dic', 'House, 25 dic (2)', 'House, 25 dic (3)'])
    const urls = [first, second, third].flatMap((set) => tracksOf(set).map((t) => t.url))
    expect(new Set(urls).size).toBe(urls.length)
  })

  it('says which artists are missing', async () => {
    const [first] = referenceArtists.house
    unknown = [first!.id]
    const cookie = await signIn()

    const set = await read(cookie, (await create(cookie)).body.id)

    expect(set.missingArtists).toEqual([first!.name])
  })

  it('says which artists it was asked for, by ID and name', async () => {
    const chosen = referenceArtists.house.slice(0, 3)
    const cookie = await signIn()

    const set = await read(cookie, (await create(cookie, { artistIds: chosen.map((artist) => artist.id) })).body.id)

    expect(set.referenceArtists).toEqual(chosen.map(({ id, name }) => ({ id, name })))
  })

  it('uses what it had when a reload fails', async () => {
    const cookie = await signIn()
    await create(cookie)
    await pool.query("update artists set loaded_at = now() - interval '31 days' where loaded_at is not null")
    down = true

    expect((await create(cookie)).status).toBe(201)
  })

  it('answers 503 when no artist can be loaded, and does not count it', async () => {
    down = true
    const cookie = await signIn()

    const response = await create(cookie)

    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: 'catalog_unavailable' })
    expect(await count('sets')).toBe(0)
    expect(await count("usage_counters where key like 'generation:%'")).toBe(0)
  })

  it('allows 20 in 24 hours to each user', async () => {
    const cookie = await signIn()
    for (let i = 0; i < 20; i++) expect((await create(cookie, { duration: 20 })).status).toBe(201)

    const refused = await create(cookie)

    expect(refused.status).toBe(429)
    expect(refused.body).toEqual({ error: 'too_many_sets' })
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(23 * 3600)
    expect(await count('sets')).toBe(20)
    // The window slides.
    await pool.query("update usage_counters set window_start = window_start - interval '25 hours'")
    expect((await create(cookie)).status).toBe(201)
  }, 20_000)
})

describe('tuning a set', () => {
  const tuned = {
    popularity: 80,
    trackMinutes: 5,
    phases: [
      { key: 'warm', share: 25, bpm: { from: 122, to: 124 }, popularity: 10 },
      { key: 'peak', share: 75 },
    ],
  }

  it('makes it as asked and remembers what was asked', async () => {
    const cookie = await signIn()

    const created = await create(cookie, tuned)

    expect(created.status).toBe(201)
    const set = await read(cookie, created.body.id)
    expect(set.phases.map((p) => [p.key, p.minutes, p.bpmFrom, p.bpmTo, p.entries.length])).toEqual([
      ['warm', 15, 122, 124, 3],
      ['peak', 45, 126, 129, 9],
    ])
    expect(set.trackMinutes).toBe(5)
    expect(set.settings).toEqual(tuned)
  })

  it('keeps what a client that sends none of it had', async () => {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body

    const set = await read(cookie, id)

    expect(set).toMatchObject({ trackMinutes: 4, settings: {} })
    // As one made before there were settings.
    await pool.query('update sets set settings = null')
    expect(await read(cookie, id)).toMatchObject({ trackMinutes: 4, settings: {} })
  })

  it.each([
    { popularity: 101 },
    { popularity: 50.5 },
    { trackMinutes: 1 },
    { trackMinutes: 11 },
    // Two songs of 10 minutes for five phases.
    { duration: 20, trackMinutes: 10 },
    { phases: [] },
    { phases: [{ key: 'warm' }, { key: 'warm' }] },
    { profile: 'techno', phases: [{ key: 'known' }] },
    { phases: [{ key: 'warm', share: 60 }, { key: 'peak', share: 60 }] },
    { phases: [{ key: 'warm', share: 100 }, { key: 'peak' }] },
    { phases: [{ key: 'warm', bpm: { from: 69, to: 120 } }] },
    { phases: [{ key: 'warm', bpm: { from: 120 } }] },
    { phases: [{ key: 'warm', popularity: -1 }] },
    { allowRepeated: 'yes' },
  ])('refuses %j and does not count it', async (over) => {
    const cookie = await signIn()

    expect((await create(cookie, over)).status).toBe(400)
    expect(await count('sets')).toBe(0)
    expect(await count("usage_counters where key like 'generation:%'")).toBe(0)
  })

  it('brings songs of other sets only when they are allowed, never twice in one', async () => {
    const cookie = await signIn()
    // One artist fewer than the minimum is not possible: three, with 60 songs in all.
    const artistIds = referenceArtists.house.slice(0, 3).map((artist) => artist.id)
    const urls = async (over: object) =>
      tracksOf(await read(cookie, (await create(cookie, { artistIds, ...over })).body.id)).map((track) => track.url)
    const before: string[] = []
    for (let i = 0; i < 3; i++) before.push(...(await urls({ duration: 120 })))

    const without = await urls({})
    const repeated = await urls({ allowRepeated: true })

    expect(without.filter((url) => before.includes(url))).toEqual([])
    expect(repeated.filter((url) => [...before, ...without].includes(url)).length).toBeGreaterThan(0)
    expect(new Set(repeated).size).toBe(repeated.length)
  })
})

describe('duplicating a set', () => {
  const duplicate = (cookie: string, id: string) => call(`/api/sets/${id}/duplicate`, { method: 'POST', cookie })
  const copy = async (cookie: string, id: string) => {
    const response = await duplicate(cookie, id)
    expect(response.status).toBe(201)
    return read(cookie, response.body.id)
  }
  const edit = async (cookie: string, set: SetDetail, entryId: string, change: object) => {
    const json = { revision: set.revision, ...change }
    const response = await call(`/api/sets/${set.id}/entries/${entryId}`, { method: 'PATCH', cookie, json })
    expect(response.status).toBe(200)
    return setDetailSchema.parse(response.body)
  }
  const withoutIds = (set: SetDetail) =>
    // Positions too: the copy leaves no room for what was removed.
    set.phases.map((phase) => ({ ...phase, entries: phase.entries.map((entry) => ({ ...entry, id: '', position: 0 })) }))
  const idsOf = (set: SetDetail) => set.phases.flatMap((phase) => phase.entries).map((entry) => entry.id)

  it('does not cut an emoji in half to make room for the number', async () => {
    const cookie = await signIn()
    // Sixty UTF-16 units: the cut for « (2)» falls inside the emoji.
    const { id } = (await create(cookie, { name: `${'x'.repeat(55)}🎧xxx` })).body

    expect((await copy(cookie, id)).name).toBe(`${'x'.repeat(55)} (2)`)
  })

  it('has the same songs, order, phases, marks, gaps and duration, under a numbered name', async () => {
    const [missing] = referenceArtists.house
    unknown = [missing!.id]
    const cookie = await signIn()
    const { id } = (await create(cookie, { trackMinutes: 5, popularity: 80 })).body
    let source = await read(cookie, id)
    const [pinned, , moved] = source.phases[0]!.entries
    source = await edit(cookie, source, pinned!.id, { pinned: true })
    source = await edit(cookie, source, moved!.id, { move: { phase: 1, index: 0 } })
    source = await edit(cookie, source, source.phases[2]!.entries[0]!.id, { removed: true })
    const [marked, gap] = source.phases[3]!.entries
    await pool.query('update set_tracks set must_have = true where id = $1', [marked!.id])
    await pool.query(
      "update set_tracks set track_id = null, bpm = null, camelot = null, gap_reason = 'used', gap_bpm_from = 124, gap_bpm_to = 128 where id = $1",
      [gap!.id],
    )
    await pool.query("insert into exports (set_id, playlist_id, state) values ($1, 'playlist', 'done')", [id])
    source = await read(cookie, id)

    const made = await copy(cookie, id)

    expect(withoutIds(made)).toEqual(withoutIds(source))
    expect(made.phases.map((p) => p.minutes)).toEqual(source.phases.map((p) => p.minutes))
    expect(made).toMatchObject({
      name: 'House, 25 dic (2)',
      revision: 0,
      // One song of 5 minutes was removed.
      duration: 55,
      askedDuration: 60,
      trackMinutes: 5,
      settings: source.settings,
      missingArtists: [missing!.name],
      referenceArtists: source.referenceArtists,
      export: null,
    })
    expect(idsOf(made).filter((entry) => idsOf(source).includes(entry))).toEqual([])
    expect(await count('set_tracks where removed')).toBe(1)
    const list = setListSchema.parse((await call('/api/sets', { cookie })).body)
    expect(list.sets.map((set) => set.duration)).toEqual([55, 55])
    expect((await copy(cookie, id)).name).toBe('House, 25 dic (3)')
  })

  it('makes a set of its own', async () => {
    const cookie = await signIn()
    const source = await read(cookie, (await create(cookie)).body.id)
    const made = await copy(cookie, source.id)

    await edit(cookie, made, made.phases[0]!.entries[0]!.id, { removed: true })

    expect(await read(cookie, source.id)).toEqual(source)
    expect((await call(`/api/sets/${source.id}`, { method: 'DELETE', cookie })).status).toBe(204)
    expect(tracksOf(await read(cookie, made.id))).toHaveLength(14)
  })

  it('also copies a set with everything removed', async () => {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body
    await pool.query('update set_tracks set removed = true')

    const made = await copy(cookie, id)

    expect(made.duration).toBe(0)
    expect(idsOf(made)).toEqual([])
  })

  it('does not count as a generation', async () => {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body

    await copy(cookie, id)

    expect(await count("usage_counters where key like 'generation:%'")).toBe(1)
  })

  it("is not for another person's set, nor without signing in", async () => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const { id } = (await create(owner)).body

    expect((await duplicate(friend, id)).status).toBe(404)
    expect((await duplicate(owner, 'not-an-id')).status).toBe(404)
    expect((await duplicate('', id)).status).toBe(401)
    expect(await count('sets')).toBe(1)
  })

  it('allows 30 in 10 minutes to each user', async () => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const { id } = (await create(owner, { duration: 20 })).body
    const other = (await create(friend, { duration: 20 })).body.id
    for (let i = 0; i < 30; i++) expect((await duplicate(owner, id)).status).toBe(201)

    const refused = await duplicate(owner, id)

    expect(refused.status).toBe(429)
    expect(refused.body).toEqual({ error: 'too_many_copies' })
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(9 * 60)
    expect(Number(refused.headers.get('retry-after'))).toBeLessThanOrEqual(600)
    expect(await count('sets')).toBe(32)
    expect((await duplicate(friend, other)).status).toBe(201)
    await pool.query("update usage_counters set window_start = window_start - interval '11 minutes'")
    expect((await duplicate(owner, id)).status).toBe(201)
  }, 20_000)
})

describe('whose a set is', () => {
  it("hides another person's", async () => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const { id } = (await create(owner)).body

    expect((await call(`/api/sets/${id}`, { cookie: friend })).status).toBe(404)
    expect((await call('/api/sets', { cookie: friend })).body).toEqual({ sets: [] })
    expect((await call('/api/sets/not-an-id', { cookie: owner })).status).toBe(404)
  })

  const empty = async () => {
    for (const table of ['sets', 'set_phases', 'set_tracks']) expect(await count(table)).toBe(0)
  }

  it('goes when the account is deleted', async () => {
    const owner = await signIn()
    await create(owner)

    expect((await call('/api/me', { method: 'DELETE', cookie: owner })).status).toBe(204)

    await empty()
  })

  it('goes when the access is withdrawn', async () => {
    const owner = await signIn()
    await create(await member(owner, 'friend'))
    const list = await call('/api/invitations', { cookie: owner })

    await call(`/api/invitations/${list.body.invitations[0].id}/withdraw`, { method: 'POST', cookie: owner })

    await empty()
  })

  it('goes when the owner changes', async () => {
    await create(await signIn())
    const { auth } = loadConfig({
      DATABASE_URL: url.href,
      SPOTIFY_CLIENT_ID: 'client',
      OWNER_SPOTIFY_ID: 'new-owner',
      APP_SECRET: 'x'.repeat(48),
      PUBLIC_URL,
    })
    const previous = base
    base = await listen(createApp(pool, { auth, music, reccoBeatsUrl: catalogUrl }))

    await signIn('new-owner')

    await empty()
    base = previous
  })
})

const missing = '00000000-0000-4000-8000-000000000000'
const rename = (cookie: string, id: string, json: unknown = { name: 'Friday' }) =>
  call(`/api/sets/${id}`, { method: 'PATCH', cookie, json })
const remove = (cookie: string, id: string) => call(`/api/sets/${id}`, { method: 'DELETE', cookie })
const listed = async (cookie: string) => setListSchema.parse((await call('/api/sets', { cookie })).body).sets

describe('the energy of a set', () => {
  it('comes with each track, or null when unknown', async () => {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body
    expect(tracksOf(await read(cookie, id)).map((track) => track.energy)).toEqual(Array(15).fill(0.5))

    await pool.query('update tracks set energy = null')

    expect(tracksOf(await read(cookie, id)).map((track) => track.energy)).toEqual(Array(15).fill(null))
  })
})

describe('renaming and deleting a set', () => {
  it('needs a signed-in user and the origin of the web', async () => {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body

    expect((await rename('', id)).status).toBe(401)
    expect((await remove('', id)).status).toBe(401)
    for (const method of ['PATCH', 'DELETE']) {
      const response = await fetch(`${base}/api/sets/${id}`, {
        method,
        headers: { cookie, origin: 'https://evil.example' },
      })
      expect(response.status).toBe(403)
    }
    expect(await listed(cookie)).toHaveLength(1)
  })

  it("answers 404 for another person's, an unknown one and a broken ID, and changes nothing", async () => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const { id } = (await create(owner)).body

    for (const target of [id, missing, 'nope']) {
      expect((await rename(friend, target)).status).toBe(404)
      expect((await remove(friend, target)).status).toBe(404)
    }

    expect(await listed(owner)).toMatchObject([{ id, name: 'House, 25 dic' }])
    expect(tracksOf(await read(owner, id))).toHaveLength(15)
  })

  it('renames it, also to the name of another one', async () => {
    const cookie = await signIn()
    const first = (await create(cookie)).body.id
    const second = (await create(cookie, { name: 'Other' })).body.id

    expect((await rename(cookie, first, { name: `  ${'x'.repeat(60)} ` })).status).toBe(204)
    expect((await rename(cookie, second, { name: 'x'.repeat(60) })).status).toBe(204)

    expect((await read(cookie, first)).name).toBe('x'.repeat(60))
    expect((await listed(cookie)).map((set) => set.name)).toEqual(['x'.repeat(60), 'x'.repeat(60)])
  })

  it.each([{}, { name: '   ' }, { name: 'x'.repeat(61) }, { name: 5 }, { name: 'a\u0000b' }])('refuses the name %j', async (json) => {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body

    expect((await rename(cookie, id, json)).status).toBe(400)
    expect((await read(cookie, id)).name).toBe('House, 25 dic')
  })

  it('takes its phases and tracks with it, and frees its songs', async () => {
    const cookie = await signIn()
    // Three artists only, and the longest sets: the first one takes most of what there is.
    const over = { duration: 240, artistIds: referenceArtists.house.slice(0, 3).map((artist) => artist.id) }
    const urls = async (id: string) => tracksOf(await read(cookie, id)).map((track) => track.url)
    const first = (await create(cookie, over)).body.id
    const taken = await urls(first)
    const second = (await create(cookie, over)).body.id
    const left = await urls(second)
    expect(left.filter((url) => taken.includes(url))).toEqual([])

    expect((await remove(cookie, first)).status).toBe(204)
    expect((await remove(cookie, second)).status).toBe(204)

    expect((await call(`/api/sets/${first}`, { cookie })).status).toBe(404)
    expect(await listed(cookie)).toEqual([])
    expect([await count('set_phases'), await count('set_tracks')]).toEqual([0, 0])
    const third = (await create(cookie, over)).body.id
    const again = await urls(third)
    expect(again.length).toBeGreaterThan(left.length)
    expect(again.filter((url) => taken.includes(url))).not.toEqual([])
    expect((await remove(cookie, first)).status).toBe(404)
  })

  it('does not give back the generation it used', async () => {
    const cookie = await signIn()
    const ids: string[] = []
    for (let i = 0; i < 20; i++) ids.push((await create(cookie)).body.id)

    expect((await remove(cookie, ids[0]!)).status).toBe(204)

    expect((await create(cookie)).status).toBe(429)
  })
})

describe('editing the entries of a set', () => {
  async function made() {
    const cookie = await signIn()
    const { id } = (await create(cookie)).body
    return { cookie, id: id as string, set: await read(cookie, id) }
  }
  const patch = (cookie: string, id: string, entry: string, json: object) =>
    call(`/api/sets/${id}/entries/${entry}`, { method: 'PATCH', cookie, json })
  const ids = (set: SetDetail) => set.phases.map((phase) => phase.entries.map((entry) => entry.id))
  const minutes = (set: SetDetail) => set.phases.map((phase) => phase.minutes)

  it('keeps a pin after reading again, and lets it go', async () => {
    const { cookie, id, set } = await made()
    const [first] = tracksOf(set)

    const pinned = await patch(cookie, id, first!.id, { revision: set.revision, pinned: true })

    expect(pinned.status).toBe(200)
    expect(pinned.body.revision).toBe(set.revision + 1)
    expect(tracksOf(await read(cookie, id)).map((track) => track.pinned)).toEqual([true, ...Array(14).fill(false)])
    await patch(cookie, id, first!.id, { revision: set.revision + 1, pinned: false })
    expect(tracksOf(await read(cookie, id))[0]!.pinned).toBe(false)
  })

  it('removes a track, recalculating, and brings it back to its place', async () => {
    const { cookie, id, set } = await made()
    // A far one and a near one around the removed track: the jump is read over the gap it leaves.
    await pool.query(
      `update set_tracks set bpm = case position when 0 then 100 when 1 then 120 else 130 end
       where set_id = $1 and position < 3`,
      [id],
    )
    const [first, second, third] = tracksOf(set)

    const removed = setDetailSchema.parse((await patch(cookie, id, second!.id, { revision: 0, removed: true })).body)

    expect(removed).toEqual(await read(cookie, id))
    expect(tracksOf(removed).map((track) => track.id)).not.toContain(second!.id)
    expect(tracksOf(removed)).toHaveLength(14)
    expect(tracksOf(removed)[1]).toMatchObject({ id: third!.id, transition: { percent: 30, warnings: ['bpm'] } })
    expect(removed).toMatchObject({ duration: 56, askedDuration: 60 })
    expect(minutes(removed)).toEqual([8, 12, 12, 18, 6])
    expect(listedOne(await listed(cookie))).toMatchObject({ duration: 56, phases: [{ minutes: 8 }, {}, {}, {}, {}] })

    const back = setDetailSchema.parse((await patch(cookie, id, second!.id, { revision: 1, removed: false })).body)

    expect(ids(back)).toEqual(ids(set))
    expect(tracksOf(back)[0]!.id).toBe(first!.id)
    expect(back.duration).toBe(60)
    expect(minutes(back)).toEqual([12, 12, 12, 18, 6])
  })

  it('moves a track to another phase, recalculating', async () => {
    const { cookie, id, set } = await made()
    const [warm, rise] = ids(set)

    const moved = await patch(cookie, id, warm![0]!, { revision: 0, move: { phase: 1, index: 1 } })

    expect(moved.status).toBe(200)
    const after = await read(cookie, id)
    expect(ids(after).slice(0, 2)).toEqual([warm!.slice(1), [rise![0], warm![0], ...rise!.slice(1)]])
    expect(tracksOf(after)[0]!.transition).toBeNull()
    expect(minutes(after)).toEqual([8, 16, 12, 18, 6])
    expect(after.duration).toBe(60)
    const positions = await pool.query('select position from set_tracks where set_id = $1 order by position', [id])
    expect(positions.rows.map((row) => row.position)).toEqual([...Array(15).keys()])
  })

  const pins = (set: SetDetail) => tracksOf(set).filter((track) => track.pinned).map((track) => track.id)

  it('pins what is moved, and not what is left where it was', async () => {
    const { cookie, id, set } = await made()
    const [warm] = ids(set)

    const stayed = await patch(cookie, id, warm![1]!, { revision: 0, move: { phase: 0, index: 1 } })
    expect(stayed.status).toBe(200)
    expect(pins(await read(cookie, id))).toEqual([])

    await patch(cookie, id, warm![1]!, { revision: 1, move: { phase: 0, index: 0 } })
    expect(pins(await read(cookie, id))).toEqual([warm![1]])
  })

  it.each([false, true])('undoes a move: the order, the minutes and the mark (%s) come back', async (before) => {
    const { cookie, id, set } = await made()
    const [warm] = ids(set)
    await patch(cookie, id, warm![1]!, { revision: 0, pinned: before })
    await patch(cookie, id, warm![1]!, { revision: 1, move: { phase: 2, index: 0 } })

    const undone = await patch(cookie, id, warm![1]!, { revision: 2, move: { phase: 0, index: 1, pinned: before } })

    expect(undone.status).toBe(200)
    const after = await read(cookie, id)
    expect(ids(after)).toEqual(ids(set))
    expect(minutes(after)).toEqual(minutes(set))
    expect(pins(after)).toEqual(before ? [warm![1]] : [])
  })

  it('takes nothing but a mark with a move, and only from whose set it is', async () => {
    const { cookie, id, set } = await made()
    const [first] = tracksOf(set)
    const move = { phase: 1, index: 0, pinned: false }

    for (const bad of [{ ...move, pinned: 'false' }, { ...move, removed: false }]) {
      expect((await patch(cookie, id, first!.id, { revision: 0, move: bad })).status).toBe(400)
    }
    expect((await patch('', id, first!.id, { revision: 0, move })).status).toBe(401)
    expect((await patch(await member(cookie, 'friend'), id, first!.id, { revision: 0, move })).status).toBe(404)
    expect(await read(cookie, id)).toEqual(set)
  })

  it('refuses an edit over an older revision, changing nothing', async () => {
    const { cookie, id, set } = await made()
    const [first, second] = tracksOf(set)
    await patch(cookie, id, first!.id, { revision: 0, pinned: true })
    const before = await read(cookie, id)

    for (const change of [{ pinned: true }, { removed: true }, { move: { phase: 1, index: 0 } }]) {
      const refused = await patch(cookie, id, second!.id, { revision: 0, ...change })
      expect([refused.status, refused.body]).toEqual([409, { error: 'stale_revision' }])
    }

    expect(await read(cookie, id)).toEqual(before)
  })

  it('takes only one of two edits sent at once over the same revision', async () => {
    const { cookie, id, set } = await made()
    const [first, second] = tracksOf(set)

    const answers = await Promise.all(
      [first!, second!].map((track) => patch(cookie, id, track.id, { revision: 0, removed: true })),
    )

    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(tracksOf(await read(cookie, id))).toHaveLength(14)
  })

  it("answers 404 for another person's set and for what is not in it", async () => {
    const { cookie, id, set } = await made()
    const friend = await member(cookie, 'friend')
    const entry = tracksOf(set)[0]!.id
    const other = (await create(cookie)).body.id
    const change = { revision: 0, pinned: true }

    expect((await patch(friend, id, entry, change)).status).toBe(404)
    expect((await patch(friend, id, entry, { ...change, revision: 7 })).status).toBe(404)
    expect((await patch(cookie, missing, entry, change)).status).toBe(404)
    expect((await patch(cookie, 'nope', entry, change)).status).toBe(404)
    expect((await patch(cookie, other, entry, change)).status).toBe(404)
    expect((await patch(cookie, id, 'nope', change)).status).toBe(404)
    expect((await patch('', id, entry, change)).status).toBe(401)
    expect(await read(cookie, id)).toEqual(set)
  })

  it.each([
    {},
    { revision: 0 },
    { pinned: true },
    { revision: 0, pinned: true, removed: true },
    { revision: 0, move: { phase: 5, index: 0 } },
    { revision: 0, move: { phase: 0, index: 9 } },
    { revision: 0, move: { phase: 0, index: -1 } },
  ])('refuses %j, keeping the revision', async (json) => {
    const { cookie, id, set } = await made()

    expect((await patch(cookie, id, tracksOf(set)[0]!.id, json)).status).toBe(400)
    expect((await read(cookie, id)).revision).toBe(0)
  })

  it('removes a gap, which cannot be pinned nor moved', async () => {
    const { cookie, id, set } = await made()
    const entry = tracksOf(set)[0]!.id
    await pool.query(
      `update set_tracks set track_id = null, gap_reason = 'bpm', gap_bpm_from = 120, gap_bpm_to = 124 where id = $1`,
      [entry],
    )

    expect((await patch(cookie, id, entry, { revision: 0, pinned: true })).status).toBe(400)
    expect((await patch(cookie, id, entry, { revision: 0, move: { phase: 1, index: 0 } })).status).toBe(400)
    const removed = await patch(cookie, id, entry, { revision: 0, removed: true })

    expect(removed.status).toBe(200)
    expect(removed.body.phases[0].entries).toHaveLength(2)
  })

  it('lets another set use a song that was removed, and only that one', async () => {
    const { cookie, id, set } = await made()
    // The catalog is left with the songs of the first set: whatever the seed, another can only take what it lets go.
    await pool.query(
      'delete from tracks where spotify_id not in (select track_id from set_tracks where track_id is not null)',
    )
    const gone = tracksOf(set)[0]!
    await patch(cookie, id, gone.id, { revision: 0, removed: true })

    const next = await read(cookie, (await create(cookie)).body.id)

    expect(tracksOf(next).map((track) => track.url)).toEqual([gone.url])
    expect(await read(cookie, id)).toMatchObject({ duration: 56, askedDuration: 60 })
  })

  it('lasts nothing once everything is removed', async () => {
    const { cookie, id, set } = await made()
    let revision = 0
    for (const track of tracksOf(set)) await patch(cookie, id, track.id, { revision: revision++, removed: true })

    expect(await read(cookie, id)).toMatchObject({ duration: 0, askedDuration: 60 })
  })
})

describe('alternatives and making again', () => {
  async function made(over: object = {}) {
    const cookie = await signIn()
    const { id } = (await create(cookie, over)).body
    return { cookie, id: id as string, set: await read(cookie, id) }
  }
  const ask = (cookie: string, id: string, entry: string, revision: number, page = 0) =>
    call(`/api/sets/${id}/entries/${entry}/alternatives`, { method: 'POST', cookie, json: { revision, page } })
  const use = (cookie: string, id: string, entry: string, revision: number, trackId: string) =>
    call(`/api/sets/${id}/entries/${entry}`, { method: 'PATCH', cookie, json: { revision, trackId } })
  const regenerate = (cookie: string, id: string, revision: number) =>
    call(`/api/sets/${id}/regenerate`, { method: 'POST', cookie, json: { revision } })
  const pin = (cookie: string, id: string, entry: string, revision: number) =>
    call(`/api/sets/${id}/entries/${entry}`, { method: 'PATCH', cookie, json: { revision, pinned: true } })
  const trackId = (url: string) => url.split('/').at(-1)!
  const urls = (set: SetDetail) => tracksOf(set).map((track) => track.url)
  const generations = () => count('usage_counters where key like \'generation:%\'')
  /** As if every artist had been loaded long ago: the next use asks the catalog again. */
  const age = () => pool.query(`update artists set loaded_at = loaded_at - interval '40 days' where loaded_at is not null`)

  it('offers three, then other three, none of the set nor of the other sets, without counting', async () => {
    const first = await made()
    const { id } = (await create(first.cookie)).body
    const set = await read(first.cookie, id)
    const entry = tracksOf(set)[0]!.id
    const counted = await generations()

    const one = alternativesSchema.parse((await ask(first.cookie, id, entry, 0)).body)
    const two = alternativesSchema.parse((await ask(first.cookie, id, entry, 0, 1)).body)

    const offered = [...one.alternatives, ...two.alternatives].map((a) => a.url)
    expect(offered).toHaveLength(6)
    expect(new Set(offered).size).toBe(6)
    expect(offered.filter((url) => [...urls(set), ...urls(first.set)].includes(url))).toEqual([])
    expect(one.more).toBe(true)
    expect(await generations()).toBe(counted)
    expect(await read(first.cookie, id)).toEqual(set)
  })

  it('places the one used, recalculating, in a track or in a gap', async () => {
    const { cookie, id, set } = await made()
    const [first, second] = tracksOf(set)
    await pin(cookie, id, second!.id, 0)
    const [chosen] = alternativesSchema.parse((await ask(cookie, id, second!.id, 1)).body).alternatives

    const used = setDetailSchema.parse((await use(cookie, id, second!.id, 1, chosen!.trackId)).body)

    expect(used).toEqual(await read(cookie, id))
    expect(used.revision).toBe(2)
    expect(tracksOf(used)[1]).toMatchObject({ id: second!.id, pinned: false, url: chosen!.url, bpm: chosen!.bpm })
    expect(tracksOf(used)[1]!.transition).not.toBeNull()
    expect(urls(used)).not.toContain(second!.url)

    await pool.query(
      `update set_tracks set track_id = null, bpm = null, camelot = null, gap_reason = 'bpm',
         gap_bpm_from = 120, gap_bpm_to = 124 where id = $1`,
      [first!.id],
    )
    const [filler] = alternativesSchema.parse((await ask(cookie, id, first!.id, 2)).body).alternatives
    const filled = setDetailSchema.parse((await use(cookie, id, first!.id, 2, filler!.trackId)).body)

    expect(filled.phases[0]!.entries[0]).toMatchObject({ type: 'track', id: first!.id, url: filler!.url })
  })

  it('refuses a track that is not an alternative, such as one of the set or a removed one', async () => {
    const { cookie, id, set } = await made()
    const [first, second] = tracksOf(set)
    await call(`/api/sets/${id}/entries/${first!.id}`, { method: 'PATCH', cookie, json: { revision: 0, removed: true } })

    for (const url of [first!.url, second!.url, 'https://open.spotify.com/track/aaaaaaaaaaaaaaaaaaaaaa']) {
      const refused = await use(cookie, id, second!.id, 1, trackId(url))
      expect([refused.status, refused.body]).toEqual([409, { error: 'track_unavailable' }])
    }
    expect((await ask(cookie, id, first!.id, 1)).status).toBe(404)
    expect((await read(cookie, id)).revision).toBe(1)
  })

  it('keeps the pinned ones in place and replaces the rest, counting one generation', async () => {
    const { cookie, id, set } = await made()
    const tracks = tracksOf(set)
    const pinned = [tracks[2]!, tracks[9]!]
    await pin(cookie, id, pinned[0]!.id, 0)
    await pin(cookie, id, pinned[1]!.id, 1)

    const answered = await regenerate(cookie, id, 2)

    expect(answered.status).toBe(200)
    const after = setDetailSchema.parse(answered.body)
    expect(after).toEqual(await read(cookie, id))
    expect(after.revision).toBe(3)
    expect(tracksOf(after)).toHaveLength(15)
    for (const i of [2, 9]) expect(tracksOf(after)[i]).toMatchObject({ id: tracks[i]!.id, url: tracks[i]!.url, pinned: true })
    // The catalog has songs enough: none of those replaced comes back.
    const replaced = urls(set).filter((_, i) => i !== 2 && i !== 9)
    expect(urls(after).filter((url) => replaced.includes(url))).toEqual([])
    expect(new Set(urls(after)).size).toBe(15)
    expect(await generations()).toBe(2)
  })

  it('discards what was removed, and stays as short', async () => {
    const { cookie, id, set } = await made()
    const [first] = tracksOf(set)
    await call(`/api/sets/${id}/entries/${first!.id}`, { method: 'PATCH', cookie, json: { revision: 0, removed: true } })
    const short = await read(cookie, id)

    const after = setDetailSchema.parse((await regenerate(cookie, id, 1)).body)

    expect(after).toMatchObject({ duration: 56, askedDuration: 60 })
    expect(after.phases.map((p) => [p.minutes, p.entries.length])).toEqual(
      short.phases.map((p) => [p.minutes, p.entries.length]),
    )
    expect(urls(after)).not.toContain(first!.url)
    expect(await count('set_tracks where removed')).toBe(0)
  })

  it('counts towards the 20 of the day, but asking for alternatives does not', async () => {
    const { cookie, id, set } = await made()
    let revision = 0
    for (; revision < 19; revision++) expect((await regenerate(cookie, id, revision)).status).toBe(200)

    const refused = await regenerate(cookie, id, revision)

    expect([refused.status, refused.body]).toEqual([429, { error: 'too_many_sets' }])
    expect((await create(cookie)).status).toBe(429)
    expect((await ask(cookie, id, tracksOf(await read(cookie, id))[0]!.id, revision)).status).toBe(200)
    expect((await read(cookie, id)).revision).toBe(19)
    expect(set.revision).toBe(0)
    // Twenty sets made in a row: more than the default 5 s with the whole suite running.
  }, 20_000)

  it('refuses when everything is pinned, without counting', async () => {
    const { cookie, id, set } = await made()
    let revision = 0
    for (const track of tracksOf(set)) await pin(cookie, id, track.id, revision++)

    const refused = await regenerate(cookie, id, revision)

    expect([refused.status, refused.body]).toEqual([400, { error: 'nothing_to_regenerate' }])
    expect(await generations()).toBe(1)
  })

  it("refuses a stale revision and hides another person's set", async () => {
    const { cookie, id, set } = await made()
    const friend = await member(cookie, 'friend')
    const [first] = tracksOf(set)
    const [chosen] = alternativesSchema.parse((await ask(cookie, id, first!.id, 0)).body).alternatives

    expect((await ask(friend, id, first!.id, 0)).status).toBe(404)
    expect((await use(friend, id, first!.id, 0, chosen!.trackId)).status).toBe(404)
    expect((await regenerate(friend, id, 0)).status).toBe(404)
    expect((await regenerate(cookie, 'nope', 0)).status).toBe(404)
    for (const answer of [
      await ask(cookie, id, first!.id, 4),
      await use(cookie, id, first!.id, 4, chosen!.trackId),
      await regenerate(cookie, id, 4),
    ]) {
      expect([answer.status, answer.body]).toEqual([409, { error: 'stale_revision' }])
    }
    expect(await read(cookie, id)).toEqual(set)
    expect(await generations()).toBe(1)
  })

  it('takes only one of two regenerations sent at once', async () => {
    const { cookie, id } = await made()

    const answers = await Promise.all([regenerate(cookie, id, 0), regenerate(cookie, id, 0)])

    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
    expect(await generations()).toBe(2)
  })

  it('answers 503 when the catalog gives nothing, changing and counting nothing', async () => {
    const { cookie, id, set } = await made()
    const [first] = tracksOf(set)
    const [chosen] = alternativesSchema.parse((await ask(cookie, id, first!.id, 0)).body).alternatives
    // Never loaded again: there is nothing to fall back to.
    await pool.query('update artists set loaded_at = null')
    down = true

    for (const answer of [
      await ask(cookie, id, first!.id, 0),
      await use(cookie, id, first!.id, 0, chosen!.trackId),
      await regenerate(cookie, id, 0),
    ]) {
      expect([answer.status, answer.body]).toEqual([503, { error: 'catalog_unavailable' }])
    }
    expect((await read(cookie, id)).revision).toBe(0)
    expect(urls(await read(cookie, id))).toEqual(urls(set))
    expect(await generations()).toBe(1)
  })

  it('uses what it had when a reload fails', async () => {
    const { cookie, id, set } = await made()
    await age()
    down = true

    const answered = await ask(cookie, id, tracksOf(set)[0]!.id, 0)

    expect(answered.status).toBe(200)
    expect(answered.body.alternatives).toHaveLength(3)
  })
})

describe('bans', () => {
  const ban = (cookie: string, id: string, entry: string, json: object) =>
    call(`/api/sets/${id}/entries/${entry}/ban`, { method: 'POST', cookie, json })
  const patch = (cookie: string, id: string, entry: string, json: object) =>
    call(`/api/sets/${id}/entries/${entry}`, { method: 'PATCH', cookie, json })
  const listedBans = async (cookie: string) => banListSchema.parse((await call('/api/bans', { cookie })).body).bans
  const lift = (cookie: string, id: string) => call(`/api/bans/${id}`, { method: 'DELETE', cookie })
  const urls = (set: SetDetail) => tracksOf(set).map((track) => track.url)
  const made = async (cookie: string, over: object = {}) => {
    const { id } = (await create(cookie, over)).body
    return { id: id as string, set: await read(cookie, id) }
  }
  const offered = async (cookie: string, id: string, entry: string) => {
    const { revision } = await read(cookie, id)
    const path = `/api/sets/${id}/entries/${entry}/alternatives`
    const { body } = await call(path, { method: 'POST', cookie, json: { revision, page: 0 } })
    return alternativesSchema.parse(body).alternatives.map((alternative) => alternative.url)
  }
  /** Leaves one song of 126 BPM in the catalog: whatever the seed, a set takes it unless banned. */
  async function oneSong(cookie: string) {
    await create(cookie)
    await pool.query('delete from sets')
    await pool.query(
      `delete from tracks where spotify_id <> (select spotify_id from tracks where bpm = 126 order by spotify_id limit 1)`,
    )
    const track = (await pool.query('select spotify_id from tracks')).rows[0].spotify_id as string
    const artist = (await pool.query('select artist_id from track_artists')).rows[0].artist_id as string
    return { track, artist, url: `https://open.spotify.com/track/${track}` }
  }

  it.each(['track', 'artist'] as const)(
    'takes a banned %s out of this set, pinned too, and never proposes it until lifted',
    async (kind) => {
      const cookie = await signIn()
      const song = await oneSong(cookie)
      const { id, set } = await made(cookie)
      const other = await made(cookie, { allowRepeated: true })
      const [entry] = tracksOf(set)
      expect(entry!.url).toBe(song.url)
      await patch(cookie, id, entry!.id, { revision: 0, pinned: true })

      const asked = kind === 'artist' ? { kind, artistId: song.artist } : { kind }
      const banned = await ban(cookie, id, entry!.id, { revision: 1, ...asked })

      expect(banned.status).toBe(200)
      const after = setDetailSchema.parse(banned.body)
      expect(after).toEqual(await read(cookie, id))
      expect(urls(after)).not.toContain(song.url)
      expect(after).toMatchObject({ revision: 2, duration: 60 - 4 * tracksOf(set).length })
      // The other saved set stays as it was.
      expect(await read(cookie, other.id)).toEqual(other.set)
      expect(await listedBans(cookie)).toMatchObject([
        kind === 'artist'
          ? { kind, name: `Name of ${song.artist}`, artists: [] }
          : { kind, name: entry!.title, artists: entry!.artists },
      ])

      // It cannot be brought back, nor proposed by any way.
      const back = await patch(cookie, id, entry!.id, { revision: 2, removed: false })
      expect([back.status, back.body]).toEqual([409, { error: 'banned' }])
      const next = await made(cookie, { allowRepeated: true })
      expect(urls(next.set)).toEqual([])
      const gap = next.set.phases[0]!.entries[0]!.id
      expect(await offered(cookie, next.id, gap)).toEqual([])
      const used = await patch(cookie, next.id, gap, { revision: 0, trackId: song.track })
      expect([used.status, used.body]).toEqual([409, { error: 'track_unavailable' }])
      const regenerated = await call(`/api/sets/${next.id}/regenerate`, { method: 'POST', cookie, json: { revision: 0 } })
      expect(urls(setDetailSchema.parse(regenerated.body))).toEqual([])

      const [listed] = await listedBans(cookie)
      expect((await lift(cookie, listed!.id)).status).toBe(204)

      expect(await listedBans(cookie)).toEqual([])
      expect(urls((await made(cookie, { allowRepeated: true })).set)).toContain(song.url)
    },
  )

  it('offers again in the same set what was lifted, crediting each artist once', async () => {
    const cookie = await signIn()
    const song = await oneSong(cookie)
    const { id, set } = await made(cookie)
    const [entry] = tracksOf(set)
    await ban(cookie, id, entry!.id, { revision: 0, kind: 'track' })
    await lift(cookie, (await listedBans(cookie))[0]!.id)
    // Any gap whose BPM reaches it will do.
    let at: string | undefined
    for (const gap of (await read(cookie, id)).phases.flatMap((phase) => phase.entries)) {
      if ((await offered(cookie, id, gap.id)).includes(song.url)) at = gap.id
      if (at) break
    }
    const used = await patch(cookie, id, at!, { revision: 1, trackId: song.track })

    expect(used.status).toBe(200)
    expect(tracksOf(setDetailSchema.parse(used.body))).toMatchObject([{ url: song.url, artists: entry!.artists }])
  })

  it('bans any of the artists of a track, taking every track of theirs out', async () => {
    const cookie = await signIn()
    const { id, set } = await made(cookie)
    const [first, second] = tracksOf(set)
    // The first one is credited to the artist of the second too.
    await pool.query(
      `insert into track_artists (track_id, artist_id, position) values ($1, $2, 1) on conflict do nothing`,
      [first!.url.split('/').at(-1), second!.artistIds[0]],
    )

    const banned = await ban(cookie, id, first!.id, { revision: 0, kind: 'artist', artistId: second!.artistIds[0] })

    const left = tracksOf(setDetailSchema.parse(banned.body))
    expect(left.map((track) => track.id)).not.toContain(first!.id)
    expect(left.map((track) => track.id)).not.toContain(second!.id)
    expect(left.flatMap((track) => track.artistIds)).not.toContain(second!.artistIds[0])
    const next = await made(cookie)
    expect(tracksOf(next.set).flatMap((track) => track.artistIds)).not.toContain(second!.artistIds[0])
  })

  it("keeps one person's bans from another", async () => {
    const owner = await signIn()
    const song = await oneSong(owner)
    const friend = await member(owner, 'friend')
    const mine = await made(owner)
    const [entry] = tracksOf(mine.set)
    const asked = { revision: 0, kind: 'track' }

    expect((await ban(friend, mine.id, entry!.id, asked)).status).toBe(404)
    expect((await ban('', mine.id, entry!.id, asked)).status).toBe(401)
    expect((await ban(owner, mine.id, entry!.id, asked)).status).toBe(200)

    expect(await listedBans(friend)).toEqual([])
    expect(urls((await made(friend)).set)).toContain(song.url)
    const [listed] = await listedBans(owner)
    expect((await lift(friend, listed!.id)).status).toBe(404)
    expect((await lift(owner, 'nope')).status).toBe(404)
    expect((await call('/api/bans')).status).toBe(401)
    expect(await listedBans(owner)).toHaveLength(1)
  })

  it('refuses a ban over an older revision, of a gap or of an artist not in the track', async () => {
    const cookie = await signIn()
    const { id, set } = await made(cookie)
    const [first, second] = tracksOf(set)

    const stale = await ban(cookie, id, first!.id, { revision: 1, kind: 'track' })
    expect([stale.status, stale.body]).toEqual([409, { error: 'stale_revision' }])
    const foreign = { revision: 0, kind: 'artist', artistId: 'z'.repeat(22) }
    expect((await ban(cookie, id, first!.id, foreign)).status).toBe(400)
    expect((await ban(cookie, id, first!.id, { revision: 0, kind: 'artist' })).status).toBe(400)
    expect((await ban(cookie, id, 'nope', { revision: 0, kind: 'track' })).status).toBe(404)
    await pool.query(
      `update set_tracks set track_id = null, gap_reason = 'bpm', gap_bpm_from = 120, gap_bpm_to = 124 where id = $1`,
      [second!.id],
    )
    expect((await ban(cookie, id, second!.id, { revision: 0, kind: 'track' })).status).toBe(400)

    expect((await read(cookie, id)).revision).toBe(0)
    expect(await count('bans')).toBe(0)
  })

  it.each(['deletes their data', 'loses access'])('goes away when the person %s', async (way) => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const { id, set } = await made(friend)
    await ban(friend, id, tracksOf(set)[0]!.id, { revision: 0, kind: 'track' })
    expect(await count('bans')).toBe(1)

    if (way === 'loses access') {
      const { body } = await call('/api/invitations', { cookie: owner })
      await call(`/api/invitations/${body.invitations[0].id}/withdraw`, { method: 'POST', cookie: owner })
    } else await call('/api/me', { method: 'DELETE', cookie: friend })

    expect(await count('bans')).toBe(0)
  })
})

describe('corrections', () => {
  async function made(cookie?: string, over: object = {}) {
    const own = cookie ?? (await signIn())
    const { id } = (await create(own, over)).body
    return { cookie: own, id: id as string, set: await read(own, id) }
  }
  const correct = (cookie: string, id: string, entry: string, json: object) =>
    call(`/api/sets/${id}/entries/${entry}/correction`, { method: 'PUT', cookie, json })
  const sent = (revision: number, bpm: number | null, camelot: string | null = null) => ({ revision, bpm, camelot })
  const trackId = (url: string) => url.split('/').at(-1)!
  const byUrl = (set: SetDetail, url: string) => tracksOf(set).find((track) => track.url === url)!

  it('recalculates the transitions, only for who wrote it, and goes back to the original', async () => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const mine = await made(owner)
    const [, second] = tracksOf(mine.set)

    const answer = await correct(owner, mine.id, second!.id, sent(0, 150, '2B'))

    expect(answer.status).toBe(200)
    const after = setDetailSchema.parse(answer.body)
    expect(after).toEqual(await read(owner, mine.id))
    expect(tracksOf(after)[1]).toMatchObject({
      bpm: 150,
      camelot: '2B',
      correction: { bpm: 150, camelot: '2B', original: { bpm: second!.bpm, camelot: '8A' } },
      transition: { to: '2B', warnings: ['bpm', 'key'] },
    })
    expect(tracksOf(after)[2]!.transition).toMatchObject({ from: '2B', warnings: ['bpm', 'key'] })
    const theirs = await made(friend)
    expect(tracksOf(theirs.set).every((track) => track.correction === null && track.camelot === '8A')).toBe(true)
    expect((await correct(friend, mine.id, second!.id, sent(1, 100))).status).toBe(404)
    expect((await correct('', mine.id, second!.id, sent(1, 100))).status).toBe(401)

    const back = setDetailSchema.parse((await correct(owner, mine.id, second!.id, sent(1, null))).body)

    expect(tracksOf(back)).toEqual(tracksOf(mine.set))
    expect(await count('track_overrides')).toBe(0)
  })

  it('counts in every set of the user, each field on its own, halves read as doubles', async () => {
    const first = await made()
    // Only the tracks of the first have a BPM, so the next one repeats them.
    await pool.query('update tracks set bpm = null where not (spotify_id = any($1))', [
      tracksOf(first.set).map((track) => trackId(track.url)),
    ])
    const second = await made(first.cookie, { allowRepeated: true })
    const shared = tracksOf(first.set).find((track) => byUrl(second.set, track.url))!

    await correct(first.cookie, first.id, shared.id, sent(0, 62))

    expect(byUrl(await read(first.cookie, second.id), shared.url)).toMatchObject({ bpm: 124, camelot: '8A' })
    await correct(first.cookie, first.id, shared.id, sent(1, null, '3A'))
    expect(byUrl(await read(first.cookie, second.id), shared.url)).toMatchObject({ bpm: shared.bpm, camelot: '3A' })
  })

  it('proposes with the corrected data, keeping the original ones underneath', async () => {
    const { cookie, id, set } = await made()
    const [first, second] = tracksOf(set)
    const before = tracksOf(set).map((track) => trackId(track.url))
    // The only track left with a BPM to propose is one that had none.
    await pool.query('update tracks set bpm = null where not (spotify_id = any($1))', [before])
    // Not by the artist of the next one, which would rule it out.
    const [spare] = (
      await pool.query(
        `select spotify_id from tracks where bpm is null and spotify_id not in
           (select track_id from track_artists where artist_id = $1) limit 1`,
        [second!.artistIds[0]],
      )
    ).rows
    await pool.query(
      `insert into track_overrides (user_id, track_id, bpm, camelot)
       select user_id, $1, 121.5, '5B' from sets`,
      [spare.spotify_id],
    )

    const page = alternativesSchema.parse(
      (await call(`/api/sets/${id}/entries/${first!.id}/alternatives`, { method: 'POST', cookie, json: { revision: 0, page: 0 } })).body,
    )
    const offered = page.alternatives.find((a) => a.trackId === spare.spotify_id)

    expect(offered).toMatchObject({ bpm: 121.5, camelot: '5B', corrected: true })
    const used = setDetailSchema.parse(
      (await call(`/api/sets/${id}/entries/${first!.id}`, { method: 'PATCH', cookie, json: { revision: 0, trackId: spare.spotify_id } })).body,
    )
    expect(tracksOf(used)[0]).toMatchObject({
      bpm: 121.5,
      camelot: '5B',
      correction: { original: { bpm: null, camelot: '8A' } },
    })
  })

  it('keeps the original data of a corrected track when making and remaking a set', async () => {
    const { cookie, id, set } = await made()
    // Whatever is proposed, it is corrected: every track of the catalog is.
    await pool.query(
      `insert into track_overrides (user_id, track_id, camelot)
       select (select id from users), spotify_id, '5B' from tracks`,
    )
    const remade = setDetailSchema.parse(
      (await call(`/api/sets/${id}/regenerate`, { method: 'POST', cookie, json: { revision: set.revision } })).body,
    )
    const next = await made(cookie, { allowRepeated: true })

    for (const tracks of [tracksOf(remade), tracksOf(next.set)]) {
      expect(tracks.length).toBeGreaterThan(0)
      expect(tracks.every((track) => track.camelot === '5B' && track.correction!.original.camelot === '8A')).toBe(true)
    }
    const stored = await pool.query('select distinct camelot from set_tracks where track_id is not null')
    expect(stored.rows).toEqual([{ camelot: '8A' }])
  })

  it('refuses values that are not valid, an older revision, a gap or a removed track', async () => {
    const { cookie, id, set } = await made()
    const [first, second] = tracksOf(set)

    for (const json of [sent(0, 39), sent(0, 251), sent(0, 120, '13A'), { revision: 0, bpm: '124', camelot: null }, { revision: 0, bpm: 124 }]) {
      expect((await correct(cookie, id, first!.id, json)).status).toBe(400)
    }
    const stale = await correct(cookie, id, first!.id, sent(1, 124))
    expect([stale.status, stale.body]).toEqual([409, { error: 'stale_revision' }])
    await call(`/api/sets/${id}/entries/${first!.id}`, { method: 'PATCH', cookie, json: { revision: 0, removed: true } })
    expect((await correct(cookie, id, first!.id, sent(1, 124))).status).toBe(404)
    await pool.query(
      `update set_tracks set track_id = null, gap_reason = 'bpm', gap_bpm_from = 120, gap_bpm_to = 124 where id = $1`,
      [second!.id],
    )
    expect((await correct(cookie, id, second!.id, sent(1, 124))).status).toBe(400)
    expect(await count('track_overrides')).toBe(0)
  })

  it('lists them for their owner alone, and undoes one even without its set', async () => {
    const owner = await signIn()
    const friend = await member(owner, 'friend')
    const { id, set } = await made(owner)
    const [first] = tracksOf(set)
    await correct(owner, id, first!.id, sent(0, 150))
    await call(`/api/sets/${id}`, { method: 'DELETE', cookie: owner })
    const listed = async (cookie: string) =>
      correctionListSchema.parse((await call('/api/corrections', { cookie })).body).corrections
    const restore = (cookie: string) => call(`/api/corrections/${trackId(first!.url)}`, { method: 'DELETE', cookie })

    expect(await listed(owner)).toEqual([
      { trackId: trackId(first!.url), title: first!.title, artists: first!.artists, bpm: 150, camelot: null },
    ])
    expect(await listed(friend)).toEqual([])
    expect((await restore(friend)).status).toBe(404)
    expect((await restore('')).status).toBe(401)
    expect((await call('/api/corrections')).status).toBe(401)
    expect((await restore(owner)).status).toBe(204)
    expect(await listed(owner)).toEqual([])
  })

  it('goes away with the data of the person', async () => {
    const { cookie, id, set } = await made()
    await correct(cookie, id, tracksOf(set)[0]!.id, sent(0, 124))

    await call('/api/me', { method: 'DELETE', cookie })

    expect(await count('track_overrides')).toBe(0)
  })
})

const listedOne = <T>(list: T[]) => list[0]

describe('an expired catalog', () => {
  const expire = () => pool.query("update tracks set fetched_at = now() - interval '31 days'")
  const stored = (set: SetDetail) => tracksOf(set).map(({ id, url, bpm, camelot, position }) => ({ id, url, bpm, camelot, position }))

  it('shows fresh data when a set is opened, without changing the set', async () => {
    const cookie = await signIn()
    const id = (await create(cookie)).body.id
    const before = await read(cookie, id)
    await expire()

    const after = await read(cookie, id)

    expect(tracksOf(after)[0]!.title).toMatch(/^Fresh /)
    expect(stored(after)).toEqual(stored(before))
  })

  it('opens the set with what there is when ReccoBeats fails', async () => {
    const cookie = await signIn()
    const id = (await create(cookie)).body.id
    await expire()
    down = true

    const set = await read(cookie, id)

    expect(tracksOf(set)[0]!.title).toMatch(/^Song /)
    const calls = catalogCalls
    await read(cookie, id)
    expect(catalogCalls).toBe(calls)
  })

  it('makes a set with a chosen artist whose tracks were deleted', async () => {
    const cookie = await signIn()
    const chosen = referenceArtists.house.slice(0, 2).map((artist) => artist.id)
    const mine = 'm'.repeat(22)
    chosen.push(mine)
    await call('/api/artists', { method: 'POST', cookie, json: { id: mine } })
    const first = await create(cookie, { artistIds: chosen })
    expect(first.status).toBe(201)
    await call(`/api/sets/${first.body.id}`, { method: 'DELETE', cookie })
    await expire()
    // What the purge leaves of it.
    await pool.query('delete from tracks')
    await pool.query('update artists set loaded_at = null where spotify_id = $1', [mine])

    const shown = await call('/api/artists/reference/house', { cookie })
    expect(shown.body.artists.map((a: { name: string }) => a.name)).toContain(`Name of ${mine}`)
    expect((await create(cookie, { artistIds: chosen })).status).toBe(201)
  })

  it('purges on an ordinary request', async () => {
    const cookie = await signIn()
    await create(cookie)
    await pool.query('delete from sets')
    await expire()
    // The app of the other tests has purged within the hour.
    const { auth } = loadConfig({
      DATABASE_URL: url.href,
      SPOTIFY_CLIENT_ID: 'client',
      OWNER_SPOTIFY_ID: 'owner-id',
      APP_SECRET: 'x'.repeat(48),
      PUBLIC_URL,
    })
    const fresh = await listen(createApp(pool, { auth, music, reccoBeatsUrl: catalogUrl }))

    await fetch(`${fresh}/api/sets`, { headers: { cookie } })

    expect(await count('tracks')).toBe(0)
    expect(await count('artists')).toBe(0)
  })

  it.each([
    ['corrections', "insert into track_overrides (user_id, track_id, bpm) select id, $1, 100 from users"],
    ['bans', "insert into bans (user_id, kind, spotify_id, name, artists) select id, 'track', $1, 'x', '{}' from users"],
  ])('fetches again the tracks of the list of %s', async (list, insert) => {
    const cookie = await signIn()
    const set = await read(cookie, (await create(cookie)).body.id)
    const id = tracksOf(set)[0]!.url.split('/').at(-1)!
    await pool.query(insert, [id])
    await expire()

    expect((await call(`/api/${list}`, { cookie })).status).toBe(200)

    const { rows } = await pool.query('select spotify_id from tracks where title like $1', ['Fresh %'])
    expect(rows).toEqual([{ spotify_id: id }])
  })
})
