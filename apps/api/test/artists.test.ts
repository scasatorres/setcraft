// Reference artists through HTTP, with a real PostgreSQL and the two outside services
// faked over HTTP, so the Spotify adapter is the real one.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { referenceArtistsSchema, setDetailSchema } from '@setcraft/shared'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { referenceArtists } from '../src/modules/sets'

const name = `setcraft_artists_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`
const PUBLIC_URL = 'https://setcraft.example'

const sha = (value: string) => createHash('sha1').update(value).digest('hex').slice(0, 22)
const link = (kind: string, id: string) => `https://open.spotify.com/${kind}/${id}`
const EMPTY = sha('empty')
const [first, second, third] = [sha('one'), sha('two'), sha('three')]

// Fake Spotify.
/** Whose login it is. */
let account: string
let spotify: { expiresIn: number; searchStatus: number; refresh: 'ok' | 'revoked' | 'rotate'; delay: number }
/** What the refreshes and the searches were asked with. */
let refreshed: string[]
let searched: string[]
/** The only access token the search accepts. */
let goodToken: string
const fakeSpotify = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url!, 'http://x')
  const json = (status: number, body: unknown) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  let body = ''
  request.on('data', (chunk) => (body += chunk))
  request.on('end', () => {
    if (pathname === '/api/token') {
      const grant = new URLSearchParams(body)
      if (grant.get('grant_type') !== 'refresh_token') {
        return json(200, { access_token: goodToken, refresh_token: 'refresh-1', expires_in: spotify.expiresIn })
      }
      const used = grant.get('refresh_token')!
      // Like the real one with rotation, a refresh token only serves once.
      const spent = spotify.refresh === 'rotate' && refreshed.includes(used)
      refreshed.push(used)
      setTimeout(() => {
        if (spotify.refresh === 'revoked' || spent) return json(400, { error: 'invalid_grant' })
        goodToken = `access-${refreshed.length + 1}`
        const rotated = spotify.refresh === 'rotate' && { refresh_token: `refresh-${refreshed.length + 1}` }
        json(200, { access_token: goodToken, expires_in: 3600, ...rotated })
      }, spotify.delay)
      return
    }
    if (pathname === '/v1/me') return json(200, { id: account })
    searched.push(searchParams.get('q')!)
    if (request.headers.authorization !== `Bearer ${goodToken}`) return json(401, {})
    // Two with the same name.
    json(spotify.searchStatus, {
      artists: { items: [first, second].map((id) => ({ id, name: 'Spotify name', followers: 3 })) },
    })
  })
})

// Fake ReccoBeats: any artist has 10 tracks, but EMPTY, which has none.
let down = false
let catalogCalls = 0
const reccoBeats = createServer((request, response) => {
  catalogCalls++
  const { pathname, searchParams } = new URL(request.url!, 'http://x')
  const json = (body: unknown) =>
    response.writeHead(down ? 500 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (pathname === '/v1/artist') {
    const ids = searchParams.get('ids')!.split(',')
    return json({ content: ids.map((id) => ({ id, name: `Catalog ${id}`, href: link('artist', id) })) })
  }
  if (pathname === '/v1/audio-features') {
    const ids = searchParams.get('ids')!.split(',')
    return json({ content: ids.map((id) => ({ href: link('track', id), tempo: 126, key: 9, mode: 0, energy: 0.5 })) })
  }
  const artist = pathname.split('/')[3]!
  json({
    totalPages: 1,
    content: Array.from({ length: artist === EMPTY ? 0 : 10 }, (_, n) => ({
      trackTitle: `Song ${n} of ${artist}`,
      href: link('track', sha(`${artist}:${n}`)),
      artists: [{ name: `Catalog ${artist}`, href: link('artist', artist) }],
      popularity: n,
    })),
  })
})

let pool: pg.Pool
let base: string
const servers: Server[] = [fakeSpotify, reccoBeats]

const listening = async (server: Server) => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
async function admin(statement: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  await client.query(statement)
  await client.end()
}
const rows = async (query: string) => (await pool.query(query)).rows
const count = async (table: string) => (await rows(`select count(*)::int as n from ${table}`))[0].n as number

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

async function signIn(invitation?: string) {
  const login = await call('/api/auth/login', { method: 'POST', json: invitation ? { invitation } : {} })
  const state = new URL(login.body.url).searchParams.get('state')!
  const response = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie: login.cookie('setcraft_oauth') })
  return response.cookie('setcraft_session')!
}

const search = (cookie: string, q = 'fisher') => call(`/api/artists?q=${encodeURIComponent(q)}`, { cookie })
const add = (cookie: string, id: unknown) => call('/api/artists', { method: 'POST', cookie, json: { id } })
const list = async (cookie: string, profile = 'house') =>
  referenceArtistsSchema.parse((await call(`/api/artists/reference/${profile}`, { cookie })).body)
const create = (cookie: string, over: object = {}) =>
  call('/api/sets', {
    method: 'POST',
    cookie,
    json: { profile: 'house', duration: 20, bpm: 126, name: 'House', ...over },
  })
async function artistsOf(cookie: string, id: string) {
  const set = setDetailSchema.parse((await call(`/api/sets/${id}`, { cookie })).body)
  const entries = set.phases.flatMap((phase) => phase.entries)
  return new Set(entries.flatMap((entry) => (entry.type === 'track' ? entry.artists : [])))
}
const addThree = async (cookie: string) => {
  for (const id of [first, second, third]) await add(cookie, id)
}
const expire = () => pool.query("update spotify_tokens set access_expires_at = now() - interval '1 second'")
const initialHouse = referenceArtists.house.map((artist) => artist.id)

beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
  fakeSpotify.listen(0, '127.0.0.1')
  reccoBeats.listen(0, '127.0.0.1')
  const accounts = await listening(fakeSpotify)
  const { auth } = loadConfig({
    DATABASE_URL: url.href,
    SPOTIFY_CLIENT_ID: 'client',
    OWNER_SPOTIFY_ID: 'owner-id',
    APP_SECRET: 'x'.repeat(48),
    PUBLIC_URL,
    SPOTIFY_ACCOUNTS_URL: accounts,
    SPOTIFY_API_URL: accounts,
  })
  const app = createApp(pool, { auth, reccoBeatsUrl: `${await listening(reccoBeats)}/v1` }).listen(0, '127.0.0.1')
  servers.push(app)
  base = await listening(app)
})

afterAll(async () => {
  for (const server of servers) server.close()
  await pool.end()
  await admin(`drop database ${name} with (force)`)
})

beforeEach(async () => {
  account = 'owner-id'
  spotify = { expiresIn: 3600, searchStatus: 200, refresh: 'ok', delay: 0 }
  refreshed = []
  searched = []
  goodToken = 'access-1'
  down = false
  catalogCalls = 0
  await pool.query('delete from sets; delete from invitations; delete from users; delete from usage_counters')
  await pool.query('delete from tracks; delete from artists')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('access', () => {
  it('needs a signed-in user', async () => {
    for (const response of [await search(''), await add('', first), await call('/api/artists/reference/house')]) {
      expect(response.status).toBe(401)
    }
    expect(searched).toEqual([])
    expect(catalogCalls).toBe(0)
  })

  it('refuses adding from another origin', async () => {
    const response = await fetch(`${base}/api/artists`, { method: 'POST', headers: { origin: 'https://evil.example' } })

    expect(response.status).toBe(403)
  })
})

describe('searching', () => {
  it('gives identifiers and names, also repeated ones, stores nothing and shows no token', async () => {
    const cookie = await signIn()

    const response = await search(cookie, '  fisher ')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      artists: [
        { id: first, name: 'Spotify name' },
        { id: second, name: 'Spotify name' },
      ],
    })
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(searched).toEqual(['fisher'])
    expect(response.text).not.toMatch(/access-|refresh-/)
    expect(await count('artists')).toBe(0)
  })

  it.each(['', '?q=', '?q=%20%20', `?q=${'x'.repeat(101)}`, '?q=a&q=b'])('refuses «%s»', async (query) => {
    const cookie = await signIn()

    expect((await call(`/api/artists${query}`, { cookie })).status).toBe(400)
    expect(searched).toEqual([])
  })

  it('admits 60 a minute to each user', async () => {
    const cookie = await signIn()
    for (let i = 0; i < 60; i++) expect((await search(cookie)).status).toBe(200)

    const refused = await search(cookie)

    expect(refused.status).toBe(429)
    expect(refused.body).toEqual({ error: 'too_many_attempts' })
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(searched).toHaveLength(60)
    await pool.query("update usage_counters set window_start = window_start - interval '1 minute'")
    expect((await search(cookie)).status).toBe(200)
  })

  it('renews an expired token, keeping the refresh token when none comes', async () => {
    const cookie = await signIn()
    const [before] = await rows('select * from spotify_tokens')
    await expire()

    expect((await search(cookie)).status).toBe(200)

    const [after] = await rows('select * from spotify_tokens')
    expect(refreshed).toEqual(['refresh-1'])
    expect(after.refresh_token).toBe(before.refresh_token)
    expect(after.access_token).not.toBe(before.access_token)
    expect(after.authorized_at).toEqual(before.authorized_at)
    expect(after.access_expires_at.getTime()).toBeGreaterThan(Date.now() + 3500_000)
    expect(JSON.stringify(after)).not.toContain(goodToken)
    // The new one serves the next search.
    expect((await search(cookie)).status).toBe(200)
    expect(refreshed).toHaveLength(1)
  })

  it('stores the refresh token that comes, and uses it the next time', async () => {
    spotify.refresh = 'rotate'
    const cookie = await signIn()

    await expire()
    await search(cookie)
    await expire()

    expect((await search(cookie)).status).toBe(200)
    expect(refreshed).toEqual(['refresh-1', 'refresh-2'])
  })

  it('renews once for simultaneous searches, also when the answer is slow', async () => {
    spotify = { ...spotify, refresh: 'rotate', delay: 4000 }
    const cookie = await signIn()
    await expire()

    const responses = await Promise.all(Array.from({ length: 12 }, () => search(cookie)))

    expect(responses.map((response) => response.status)).toEqual(Array(12).fill(200))
    expect(refreshed).toEqual(['refresh-1'])
  }, 20_000)

  it('renews a token Spotify rejects before its time', async () => {
    const cookie = await signIn()
    goodToken = 'another'

    expect((await search(cookie)).status).toBe(200)
    expect(refreshed).toHaveLength(1)
  })

  it('asks to sign in again once the permission ended, and keeps the sets and the access', async () => {
    const cookie = await signIn()
    expect((await create(cookie)).status).toBe(201)
    spotify.refresh = 'revoked'
    await expire()

    const response = await search(cookie)

    expect(response.status).toBe(403)
    expect(response.body).toEqual({ error: 'spotify_permission_ended' })
    expect((await call('/api/me', { cookie })).status).toBe(200)
    expect(await count('sets')).toBe(1)
    // A set can still be made, with the current list.
    expect((await create(cookie)).status).toBe(201)
  })

  it('works again after signing in again', async () => {
    const cookie = await signIn()
    spotify.refresh = 'revoked'
    await expire()
    await search(cookie)
    goodToken = 'access-new'

    const again = await signIn()

    expect((await search(again)).status).toBe(200)
  })

  it('says when Spotify fails, without logging what was searched, and lets the set be made', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    spotify.searchStatus = 500
    const cookie = await signIn()

    const response = await search(cookie, 'private words')

    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: 'spotify_unavailable' })
    expect(log.mock.calls.join()).not.toMatch(/private|access-|refresh-/)
    expect((await create(cookie, { artistIds: initialHouse.slice(0, 3) })).status).toBe(201)
  })
})

describe('adding an artist', () => {
  it('loads them and answers with the name of the catalog, once', async () => {
    const cookie = await signIn()

    const response = await add(cookie, first)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ id: first, name: `Catalog ${first}` })
    const calls = catalogCalls
    expect((await add(cookie, first)).body).toEqual(response.body)
    expect(catalogCalls).toBe(calls)
    expect(searched).toEqual([])
  })

  it('rejects one without tracks', async () => {
    const response = await add(await signIn(), EMPTY)

    expect(response.status).toBe(422)
    expect(response.body).toEqual({ error: 'artist_without_tracks' })
    expect(await count('artists')).toBe(0)
  })

  it('says when the catalog does not answer', async () => {
    down = true

    const response = await add(await signIn(), first)

    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: 'catalog_unavailable' })
    expect(await count('artists')).toBe(0)
  })

  it.each([undefined, 7, '', 'short', `${'a'.repeat(21)}/`, 'a'.repeat(23)])('refuses the ID %j', async (id) => {
    expect((await add(await signIn(), id)).status).toBe(400)
    expect(catalogCalls).toBe(0)
  })

  it('admits 40 in ten minutes to each user', async () => {
    const cookie = await signIn()
    for (let i = 0; i < 40; i++) expect((await add(cookie, first)).status).toBe(200)

    expect((await add(cookie, first)).status).toBe(429)
  })
})

describe('the list of a profile', () => {
  it('starts as the initial one', async () => {
    const found = await list(await signIn())

    expect(found.artists).toEqual(referenceArtists.house)
    expect(found.initial).toEqual(referenceArtists.house)
  })

  it('decides where the tracks come from, and is the next one of that profile and person only', async () => {
    const cookie = await signIn()
    await addThree(cookie)

    const created = await create(cookie, { artistIds: [third, first, second] })

    expect(created.status).toBe(201)
    for (const artist of await artistsOf(cookie, created.body.id)) {
      expect([first, second, third].map((id) => `Catalog ${id}`)).toContain(artist)
    }
    expect((await list(cookie)).artists.map((a) => a.id)).toEqual([third, first, second])
    expect((await list(cookie)).artists[0]!.name).toBe(`Catalog ${third}`)
    expect((await list(cookie, 'techno')).artists).toEqual(referenceArtists.techno)

    // Without a list, the saved one is used.
    const next = await create(cookie)
    for (const artist of await artistsOf(cookie, next.body.id)) expect(artist).toMatch(/^Catalog /)
    const [{ artist_ids }] = await rows(`select artist_ids from sets where id = '${next.body.id}'`)
    expect(artist_ids).toEqual([third, first, second])

    // Another person keeps their own.
    const invitation = await call('/api/invitations', { method: 'POST', cookie, json: { label: 'friend' } })
    account = 'friend-id'
    const other = await signIn(new URL(invitation.body.link).hash.slice(1))
    expect((await list(other)).artists).toEqual(referenceArtists.house)
  })

  it('goes back to the initial one, which is not stored', async () => {
    const cookie = await signIn()
    await addThree(cookie)
    await create(cookie, { artistIds: [first, second, third] })

    await create(cookie, { artistIds: [...initialHouse].reverse() })

    expect((await list(cookie)).artists).toEqual(referenceArtists.house)
    expect(await count('reference_artists')).toBe(0)
  })

  it.each([
    ['two', () => initialHouse.slice(0, 2)],
    ['twenty-one', () => Array.from({ length: 21 }, (_, i) => sha(`${i}`))],
    ['a repeated one', () => [initialHouse[0], initialHouse[0], initialHouse[1]]],
    ['a bad ID', () => [...initialHouse.slice(0, 3), 'nope']],
  ])('does not make a set with %s', async (_case, artistIds) => {
    const cookie = await signIn()

    expect((await create(cookie, { artistIds: artistIds() })).status).toBe(400)
    expect(catalogCalls).toBe(0)
    expect(await count('sets')).toBe(0)
  })

  it('takes 3 and 20', async () => {
    const cookie = await signIn()
    const ids = Array.from({ length: 20 }, (_, i) => sha(`many ${i}`))
    for (const id of ids) await add(cookie, id)

    expect((await create(cookie, { artistIds: ids })).status).toBe(201)
    expect((await create(cookie, { artistIds: ids.slice(0, 3) })).status).toBe(201)
  })

  it('takes no artist that was not added', async () => {
    const cookie = await signIn()

    const response = await create(cookie, { artistIds: [first, second, third] })

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'unknown_artist' })
    expect(catalogCalls).toBe(0)
  })

  it('is not saved when the set is not made', async () => {
    const cookie = await signIn()
    down = true

    expect((await create(cookie, { artistIds: initialHouse.slice(0, 3) })).status).toBe(503)

    expect(await count('reference_artists')).toBe(0)
  })

  it('goes with the account', async () => {
    const cookie = await signIn()
    await create(cookie, { artistIds: initialHouse.slice(0, 3) })
    expect(await count('reference_artists')).toBe(3)

    await call('/api/me', { method: 'DELETE', cookie })

    expect(await count('reference_artists')).toBe(0)
  })

  it('does not exist for another profile', async () => {
    expect((await call('/api/artists/reference/pop', { cookie: await signIn() })).status).toBe(404)
  })
})
