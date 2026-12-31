// Tracks asked for, through HTTP with a real PostgreSQL, and a scripted Spotify and ReccoBeats.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mustHaveAddedSchema, setDetailSchema, type SetDetail } from '@setcraft/shared'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type AppOptions } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { MusicServiceError, spotifyMusicService } from '../src/modules/identity'

const name = `setcraft_tracks_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`
const PUBLIC_URL = 'https://setcraft.example'

const sha = (value: string) => createHash('sha1').update(value).digest('hex').slice(0, 22)
const link = (kind: string, id: string) => `https://open.spotify.com/${kind}/${id}`

/** What ReccoBeats knows of single tracks, by Spotify ID. */
interface Known { isrc?: string; tempo?: number | null }
const known: Record<string, Known> = {}
let down = false

const reccoBeats = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url!, 'http://x')
  const json = (body: unknown, status = 200) =>
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (down) return json({}, 500)
  const ids = searchParams.get('ids')?.split(',') ?? []
  const entry = (id: string, title: string, isrc: string | null, artist: string) => ({
    trackTitle: title,
    href: link('track', id),
    artists: [{ name: `Artist ${artist}`, href: link('artist', sha(artist)) }],
    isrc,
    durationMs: 200000,
    popularity: 50,
  })
  if (pathname === '/v1/artist') {
    return json({ content: ids.map((id) => ({ id, name: `Artist ${id}`, href: link('artist', id) })) })
  }
  if (pathname === '/v1/track') {
    return json({
      content: ids.flatMap((ref) =>
        Object.entries(known)
          .filter(([id, track]) => id === ref || track.isrc === ref)
          .map(([id, track]) => entry(id, `Chosen ${id.slice(0, 4)}`, track.isrc ?? null, id)),
      ),
    })
  }
  if (pathname === '/v1/audio-features') {
    return json({
      content: ids.flatMap((id) => {
        const tempo = id in known ? known[id]!.tempo : 120 + (parseInt(id.slice(0, 4), 16) % 13)
        return tempo === null ? [] : [{ href: link('track', id), tempo: tempo ?? 126, key: 9, mode: 0, energy: 0.5 }]
      }),
    })
  }
  const artist = pathname.split('/')[3]!
  json({
    totalPages: 1,
    content: Array.from({ length: 30 }, (_, n) => entry(sha(`${artist}:${n}`), `Song ${artist} ${n}`, null, artist)),
  })
})

const isrcs: Record<string, string> = {}
let searchFailure: MusicServiceError | undefined
const music: NonNullable<AppOptions['music']> = {
  authorizationUrl: ({ state }) => `https://music.example/authorize?${new URLSearchParams({ state })}`,
  exchangeCode: async ({ code }) => ({ accessToken: code, refreshToken: 'r', accessExpiresAt: new Date(Date.now() + 3600_000) }),
  currentUserId: async (accessToken) => accessToken,
  refreshTokens: async () => { throw new Error('unexpected token refresh') },
  searchArtists: async () => [],
}
const musicTracks: NonNullable<AppOptions['musicTracks']> = {
  refreshTokens: music.refreshTokens,
  searchTracks: async (_token, query) => {
    if (searchFailure) throw searchFailure
    return [{ id: sha(query), title: query, artists: ['Someone'] }]
  },
  trackIsrc: async (_token, id) => isrcs[id] ?? null,
}

let pool: pg.Pool
let base: string
let server: Server

const listening = async (s: Server) => {
  await new Promise((resolve) => s.once('listening', resolve))
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
}
async function admin(statement: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  await client.query(statement)
  await client.end()
}

async function call(path: string, options: { method?: string; cookie?: string; json?: unknown } = {}) {
  const { method = 'GET', cookie, json } = options
  const response = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: { origin: PUBLIC_URL, ...(cookie && { cookie }), ...(json !== undefined && { 'content-type': 'application/json' }) },
    body: json === undefined ? undefined : JSON.stringify(json),
  })
  const text = await response.text()
  return {
    status: response.status,
    body: text.startsWith('{') ? JSON.parse(text) : undefined,
    cookie: (key: string) => response.headers.getSetCookie().find((l) => l.startsWith(`${key}=`))?.split(';')[0],
  }
}
async function signIn() {
  const login = await call('/api/auth/login', { method: 'POST', json: {} })
  const state = new URL(login.body.url).searchParams.get('state')!
  const response = await call(`/api/auth/callback?code=owner-id&state=${state}`, { cookie: login.cookie('setcraft_oauth') })
  return response.cookie('setcraft_session')!
}
const add = (cookie: string, id: string) => call('/api/tracks', { method: 'POST', cookie, json: { id } })
const input = { profile: 'house', duration: 60, bpm: 126, name: 'House' }
const create = (cookie: string, over: object = {}) => call('/api/sets', { method: 'POST', cookie, json: { ...input, ...over } })
const read = async (cookie: string, id: string) => setDetailSchema.parse((await call(`/api/sets/${id}`, { cookie })).body)
const tracksOf = (set: SetDetail) => set.phases.flatMap((p) => p.entries).flatMap((e) => (e.type === 'track' ? [e] : []))
const asked = (set: SetDetail) => tracksOf(set).filter((t) => t.mustHave)

beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
  reccoBeats.listen(0, '127.0.0.1')
  const reccoBeatsUrl = `${await listening(reccoBeats)}/v1`
  const { auth } = loadConfig({ DATABASE_URL: url.href, SPOTIFY_CLIENT_ID: 'client', OWNER_SPOTIFY_ID: 'owner-id', APP_SECRET: 'x'.repeat(48), PUBLIC_URL })
  server = createApp(pool, { auth, music, musicTracks, reccoBeatsUrl }).listen(0, '127.0.0.1')
  base = await listening(server)
})
afterAll(async () => {
  server.close()
  reccoBeats.close()
  await pool.end()
  await admin(`drop database ${name}`)
})
beforeEach(async () => {
  for (const map of [known, isrcs]) for (const key of Object.keys(map)) delete map[key]
  down = false
  searchFailure = undefined
  await pool.query('delete from sets; delete from bans; delete from users; delete from usage_counters; delete from tracks; delete from artists')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('searching tracks', () => {
  it('answers what Spotify finds, without keeping any of it', async () => {
    const cookie = await signIn()

    const found = await call('/api/tracks?q=Losing+it', { cookie })

    expect(found.body).toEqual({ tracks: [{ id: sha('Losing it'), title: 'Losing it', artists: ['Someone'] }] })
    expect((await pool.query('select 1 from tracks')).rowCount).toBe(0)
  })

  it('needs a session and a text', async () => {
    expect((await call('/api/tracks?q=a')).status).toBe(401)
    expect((await call('/api/tracks?q=%20', { cookie: await signIn() })).status).toBe(400)
  })

  it.each([['revoked', 403, 'spotify_permission_ended'], ['unavailable', 503, 'spotify_unavailable']] as const)(
    'says when Spotify answers %s',
    async (reason, status, error) => {
      searchFailure = new MusicServiceError(reason, 'x')

      expect(await call('/api/tracks?q=a', { cookie: await signIn() })).toMatchObject({ status, body: { error } })
    },
  )

  it('limits the searches of a user', async () => {
    const cookie = await signIn()
    for (let i = 0; i < 60; i++) await call('/api/tracks?q=a', { cookie })

    expect((await call('/api/tracks?q=a', { cookie })).status).toBe(429)
  })

  it('reads the tracks of Spotify, leaving out the unreadable ones', async () => {
    const spotify = createServer((request, response) => {
      const item = { id: sha('one'), name: 'One', artists: [{ name: 'A' }, { name: 'B' }] }
      const body = request.url!.startsWith('/v1/search')
        ? { tracks: { items: [item, null, { id: 'short', name: 'x', artists: [] }] } }
        : { external_ids: { isrc: 'GBAAA2400001' } }
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }).listen(0, '127.0.0.1')
    const apiUrl = await listening(spotify)
    const adapter = spotifyMusicService({ clientId: 'c', accountsUrl: apiUrl, apiUrl })

    expect(await adapter.searchTracks('t', 'one')).toEqual([{ id: sha('one'), title: 'One', artists: ['A', 'B'] }])
    expect(await adapter.trackIsrc('t', sha('one'))).toBe('GBAAA2400001')
    spotify.close()
  })
})

describe('adding a track', () => {
  it('takes it from the catalog source by its ID, and then from the database', async () => {
    const cookie = await signIn()
    const id = sha('a')
    known[id] = { tempo: 124 }

    const first = await add(cookie, id)
    down = true

    expect(first).toMatchObject({ status: 200, body: { id, title: `Chosen ${id.slice(0, 4)}`, artists: [`Artist ${id}`] } })
    expect((await add(cookie, id)).body).toEqual(first.body)
  })

  it('tries the ISRC, and keeps it under the chosen ID', async () => {
    const cookie = await signIn()
    const id = sha('chosen')
    known[sha('other-release')] = { isrc: 'GBAAA2400001', tempo: 124 }
    isrcs[id] = 'GB-AAA-24-00001'

    expect(await add(cookie, id)).toMatchObject({ status: 200, body: { id } })
    const { rows } = await pool.query('select spotify_id, bpm, isrc from tracks')
    expect(rows).toEqual([{ spotify_id: id, bpm: 124, isrc: 'GBAAA2400001' }])
  })

  it('takes one without audio data', async () => {
    const id = sha('blank')
    known[id] = { tempo: null }

    expect((await add(await signIn(), id)).status).toBe(200)
  })

  it('refuses one the source does not know, and says when the source fails', async () => {
    const cookie = await signIn()

    expect(await add(cookie, sha('nothing'))).toMatchObject({ status: 422, body: { error: 'track_without_data' } })
    down = true
    expect(await add(cookie, sha('nothing'))).toMatchObject({ status: 503, body: { error: 'catalog_unavailable' } })
    expect((await add(cookie, 'short')).status).toBe(400)
  })
})

describe('a set with tracks asked for', () => {
  const chosen = async (cookie: string, count: number) => {
    const ids = Array.from({ length: count }, (_, i) => sha(`chosen-${i}`))
    for (const id of ids) {
      known[id] = { tempo: 126 }
      expect((await add(cookie, id)).status).toBe(200)
    }
    return ids
  }
  const urls = (set: SetDetail) => asked(set).map((t) => t.url).sort()

  it('holds all of them once, marked, even if banned or in another set', async () => {
    const cookie = await signIn()
    const ids = await chosen(cookie, 3)
    await create(cookie, { mustHaveIds: ids })
    await pool.query(
      "insert into bans (user_id, kind, spotify_id, name, artists) select id, 'track', $1, 'x', '{}' from users",
      [ids[0]],
    )

    const made = await create(cookie, { mustHaveIds: ids })
    const set = await read(cookie, made.body.id)

    expect(urls(set)).toEqual(ids.map((id) => link('track', id)).sort())
    expect(tracksOf(set)).toHaveLength(15)
  })

  it('gets longer to hold more than the duration takes', async () => {
    const cookie = await signIn()
    const ids = await chosen(cookie, 8)

    const made = await create(cookie, { duration: 20, mustHaveIds: ids })
    const set = await read(cookie, made.body.id)

    expect(asked(set)).toHaveLength(8)
    expect(set.duration).toBe(32)
    expect(set.askedDuration).toBe(20)
  })

  it('does not move or change them when made again, pinned or not', async () => {
    const cookie = await signIn()
    const ids = await chosen(cookie, 3)
    const made = await create(cookie, { mustHaveIds: ids })
    const before = await read(cookie, made.body.id)

    const after = setDetailSchema.parse(
      (await call(`/api/sets/${before.id}/regenerate`, { method: 'POST', cookie, json: { revision: before.revision } })).body,
    )

    const places = (set: SetDetail) => asked(set).map((t) => [t.id, t.position, t.url, t.bpm])
    expect(places(after)).toEqual(places(before))
    expect(asked(after)).toHaveLength(3)
  })

  const patch = (cookie: string, set: SetDetail, entry: string, change: object) =>
    call(`/api/sets/${set.id}/entries/${entry}`, { method: 'PATCH', cookie, json: { revision: set.revision, ...change } })
  const edited = async (cookie: string, set: SetDetail, entry: string, change: object) =>
    setDetailSchema.parse((await patch(cookie, set, entry, change)).body)
  const ban = (spotifyId: string) =>
    pool.query(
      "insert into bans (user_id, kind, spotify_id, name, artists) select id, 'track', $1, 'x', '{}' from users",
      [spotifyId],
    )
  const made = async (cookie: string, over: object = {}) => read(cookie, (await create(cookie, over)).body.id)

  it('takes one out and back again, though it was banned before it was chosen', async () => {
    const cookie = await signIn()
    const ids = await chosen(cookie, 1)
    await create(cookie)
    await ban(ids[0]!)
    const set = await made(cookie, { mustHaveIds: ids })
    const [track] = asked(set)

    const without = await edited(cookie, set, track!.id, { removed: true })
    const back = await edited(cookie, without, track!.id, { removed: false })

    expect(asked(back).map((t) => t.url)).toEqual([link('track', ids[0]!)])
  })

  it('does not bring back one that a ban took out of the set', async () => {
    const cookie = await signIn()
    const set = await made(cookie, { mustHaveIds: await chosen(cookie, 1) })
    const [track] = asked(set)
    const banned = await call(`/api/sets/${set.id}/entries/${track!.id}/ban`, {
      method: 'POST',
      cookie,
      json: { revision: set.revision, kind: 'track' },
    })

    const response = await patch(cookie, setDetailSchema.parse(banned.body), track!.id, { removed: false })

    expect(response).toMatchObject({ status: 409, body: { error: 'banned' } })
  })

  it('moves one without pinning it, and back', async () => {
    const cookie = await signIn()
    const set = await made(cookie, { mustHaveIds: await chosen(cookie, 1) })
    const [track] = asked(set)
    const phase = set.phases.findIndex((p) => p.entries.some((e) => e.id === track!.id))
    const index = set.phases[phase]!.entries.findIndex((e) => e.id === track!.id)
    const to = { phase: phase === 0 ? 1 : 0, index: 0 }

    const moved = await edited(cookie, set, track!.id, { move: to })
    expect(asked(moved)).toMatchObject([{ id: track!.id, pinned: false, mustHave: true }])
    expect(moved.phases[to.phase]!.entries[0]!.id).toBe(track!.id)

    const back = await edited(cookie, moved, track!.id, { move: { phase, index, pinned: false } })
    expect(back.phases[phase]!.entries[index]!.id).toBe(track!.id)
    expect(asked(back)).toMatchObject([{ pinned: false, mustHave: true }])
  })

  it('takes the mark off an entry given another track', async () => {
    const cookie = await signIn()
    const ids = await chosen(cookie, 1)
    const set = await made(cookie, { mustHaveIds: ids })
    const [track] = asked(set)
    const offered = await call(`/api/sets/${set.id}/entries/${track!.id}/alternatives`, {
      method: 'POST',
      cookie,
      json: { revision: set.revision, page: 0 },
    })

    const after = await edited(cookie, set, track!.id, { trackId: offered.body.alternatives[0].trackId })

    expect(asked(after)).toHaveLength(0)
    expect(tracksOf(after).find((t) => t.id === track!.id)).toMatchObject({ mustHave: false, pinned: false })
  })

  it.each([
    ['one not in the catalog', [sha('unknown')], 'unknown_track'],
    ['a repeated one', [sha('a'), sha('a')], 'bad_request'],
    ['more than 20', Array.from({ length: 21 }, (_, i) => sha(`${i}`)), 'bad_request'],
  ])('refuses %s', async (_name, mustHaveIds, error) => {
    expect(await create(await signIn(), { mustHaveIds })).toMatchObject({ status: 400, body: { error } })
  })
})

describe('adding a must-have to a saved set', () => {
  const chosen = async (cookie: string, key: string, tempo = 126, isrc?: string) => {
    const id = sha(key)
    known[id] = { tempo, isrc }
    expect((await add(cookie, id)).status).toBe(200)
    return id
  }
  const made = async (cookie: string, over: object = {}) => read(cookie, (await create(cookie, over)).body.id)
  const send = (cookie: string, set: SetDetail, trackId: string, over: object = {}) =>
    call(`/api/sets/${set.id}/must-haves`, { method: 'POST', cookie, json: { revision: set.revision, trackId, ...over } })
  const added = async (cookie: string, set: SetDetail, trackId: string, over: object = {}) => {
    const response = await send(cookie, set, trackId, over)
    expect(response.status).toBe(200)
    return mustHaveAddedSchema.parse(response.body)
  }
  const undo = (cookie: string, set: SetDetail, entry: string, done: string) =>
    call(`/api/sets/${set.id}/must-haves/${entry}/undo`, { method: 'POST', cookie, json: { revision: set.revision, done } })
  const undone = async (cookie: string, set: SetDetail, entry: string, done: string) => {
    const response = await undo(cookie, set, entry, done)
    expect(response.status).toBe(200)
    return setDetailSchema.parse(response.body)
  }
  /** Empties an entry, as if nothing had been found for it. */
  const hole = async (set: SetDetail, at: number, bpmFrom: number, bpmTo: number) => {
    await pool.query(
      "update set_tracks set track_id = null, bpm = null, camelot = null, gap_reason = 'used', gap_bpm_from = $3, gap_bpm_to = $4 where set_id = $1 and position = $2",
      [set.id, at, bpmFrom, bpmTo],
    )
  }
  const entriesOf = (set: SetDetail) => set.phases.flatMap((p) => p.entries)
  const content = (set: SetDetail) => ({ ...set, revision: undefined })
  const stored = async (set: SetDetail) =>
    (await pool.query('select * from set_tracks where set_id = $1 order by position', [set.id])).rows

  it('fills the gap it fits, and undoing brings the gap back', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'fits', 126)
    const first = await made(cookie)
    await hole(first, 7, 124, 128)
    const set = await read(cookie, first.id)
    const rows = await stored(set)

    const result = await added(cookie, set, id)

    expect(result).toMatchObject({ done: 'filled', entryId: entriesOf(set)[7]!.id })
    expect(entriesOf(result.set)[7]).toMatchObject({ type: 'track', mustHave: true, pinned: false, url: link('track', id) })
    expect(entriesOf(result.set)).toHaveLength(entriesOf(set).length)
    expect(result.set.duration).toBe(set.duration)

    const back = await undone(cookie, result.set, result.entryId, 'filled')

    expect(content(back)).toEqual(content(set))
    expect(await stored(set)).toEqual(rows)
  })

  it('makes the set one track longer without a gap that fits, and undoing leaves it as it was', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'far', 150)
    const first = await made(cookie)
    await hole(first, 7, 120, 122)
    const set = await read(cookie, first.id)
    const rows = await stored(set)

    const result = await added(cookie, set, id)

    expect(result.done).toBe('inserted')
    const after = entriesOf(result.set)
    expect(after).toHaveLength(entriesOf(set).length + 1)
    expect(after.map((e) => e.position)).toEqual(after.map((_, i) => i))
    expect(after.filter((e) => e.id !== result.entryId).map((e) => e.id)).toEqual(entriesOf(set).map((e) => e.id))
    expect(result.set.duration).toBe(set.duration + 4)

    const back = await undone(cookie, result.set, result.entryId, 'inserted')

    expect(content(back)).toEqual(content(set))
    expect(await stored(set)).toEqual(rows)
  })

  it('gives back the same minutes on undoing when a track counts for half a minute more', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'half', 150)
    const set = await made(cookie, { trackMinutes: 3.5 })
    const minutes = (of: SetDetail) => of.phases.map((phase) => phase.minutes)

    const result = await added(cookie, set, id)

    expect(result.done).toBe('inserted')
    expect(result.set.duration).toBe(set.duration + 4)
    const back = await undone(cookie, result.set, result.entryId, 'inserted')
    expect(minutes(back)).toEqual(minutes(set))
  })

  it('goes to the gap it was asked from, and marks the jump', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'jump', 150)
    const first = await made(cookie)
    await hole(first, 2, 124, 128)
    await hole(first, 7, 124, 128)
    const set = await read(cookie, first.id)

    const result = await added(cookie, set, id, { entryId: entriesOf(set)[7]!.id })

    expect(result).toMatchObject({ done: 'filled', entryId: entriesOf(set)[7]!.id })
    expect(entriesOf(result.set)[2]!.type).toBe('gap')
    const entry = tracksOf(result.set).find((t) => t.id === result.entryId)!
    expect(entry.transition?.warnings).toContain('bpm')
  })

  it('takes only a gap of the set as the one asked from', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'x')
    const set = await made(cookie)

    expect((await send(cookie, set, id, { entryId: entriesOf(set)[0]!.id })).status).toBe(400)
    expect((await send(cookie, set, id, { entryId: set.id })).status).toBe(404)
  })

  it.each([
    ['the same ID', false],
    ['the same recording', true],
  ])('marks where it is one already in the set by %s, without repeating it', async (_, byIsrc) => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'mine', 126, byIsrc ? 'GBAAA2400009' : undefined)
    const set = await made(cookie)
    let there = tracksOf(set)[3]!
    // Another entry holds it, under its own ID or under another one of the recording.
    const held = byIsrc ? await chosen(cookie, 'other-release', 126) : id
    if (byIsrc) await pool.query("update tracks set isrc = 'GBAAA2400009' where spotify_id = $1", [held])
    await pool.query('update set_tracks set track_id = $1 where id = $2', [held, there.id])

    const result = await added(cookie, set, id)

    expect(result).toMatchObject({ done: 'marked', entryId: there.id })
    expect(entriesOf(result.set).map((e) => e.id)).toEqual(entriesOf(set).map((e) => e.id))
    there = asked(result.set)[0]!
    expect(there.url).toBe(link('track', held))
    expect(await send(cookie, result.set, id)).toMatchObject({ status: 409, body: { error: 'already_must_have' } })

    expect(asked(await undone(cookie, result.set, there.id, 'marked'))).toEqual([])
  })

  it('takes no more than twenty, not even by bringing one back', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'one-more')
    const set = await made(cookie, { duration: 90 })
    await pool.query('update set_tracks set must_have = true where set_id = $1 and position < 20', [set.id])
    const full = await read(cookie, set.id)

    expect(await send(cookie, full, id)).toMatchObject({ status: 409, body: { error: 'too_many_must_haves' } })
    expect(await read(cookie, set.id)).toEqual(full)

    const patch = (from: SetDetail, removed: boolean) =>
      call(`/api/sets/${set.id}/entries/${tracksOf(full)[0]!.id}`, { method: 'PATCH', cookie, json: { revision: from.revision, removed } })
    const without = setDetailSchema.parse((await patch(full, true)).body)
    const again = await added(cookie, without, id)
    expect(await patch(again.set, false)).toMatchObject({ status: 409, body: { error: 'too_many_must_haves' } })
  })

  it('does not count as one of the sets of the day', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'free')
    const set = await made(cookie)
    const used = async () => (await pool.query('select * from usage_counters order by 1, 2, 3')).rows
    const before = await used()

    await added(cookie, set, id)

    expect(await used()).toEqual(before)
  })

  it('changes nothing for a set seen before its last change, of another user, or without a session', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'x')
    const set = await made(cookie)
    const { set: changed, entryId } = await added(cookie, set, id)
    const other = await chosen(cookie, 'y')

    expect(await send(cookie, set, other)).toMatchObject({ status: 409, body: { error: 'stale_revision' } })
    expect((await undo(cookie, set, entryId, 'inserted')).status).toBe(409)
    expect((await send('', changed, other)).status).toBe(401)
    expect((await undo('', changed, entryId, 'inserted')).status).toBe(401)

    const rows = await stored(set)
    await pool.query(
      "with u as (insert into users (spotify_id, role) values ('someone-else', 'member') returning id) update sets set user_id = u.id from u",
    )
    expect((await send(cookie, changed, other)).status).toBe(404)
    expect((await undo(cookie, changed, entryId, 'inserted')).status).toBe(404)
    expect(await stored(set)).toEqual(rows)
  })

  it('refuses what is not a track of the catalog, or not what was done', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'x', 150)
    const set = await made(cookie)

    expect(await send(cookie, set, sha('never-added'))).toMatchObject({ status: 400, body: { error: 'unknown_track' } })
    expect((await send(cookie, set, 'short')).status).toBe(400)
    expect((await send(cookie, set, id, { phase: 1 })).status).toBe(400)

    const { set: changed, entryId } = await added(cookie, set, id)
    // It was inserted: there is no gap to bring back.
    expect((await undo(cookie, changed, entryId, 'filled')).status).toBe(400)
    expect((await undo(cookie, changed, tracksOf(set)[0]!.id, 'inserted')).status).toBe(400)
    expect((await undo(cookie, changed, entryId, 'removed')).status).toBe(400)
    expect(await read(cookie, set.id)).toEqual(changed)
  })
})

describe('limits and repeats of the tracks asked for', () => {
  const chosen = async (cookie: string, key: string, tempo = 126, isrc?: string) => {
    const id = sha(key)
    known[id] = { tempo, isrc }
    expect((await add(cookie, id)).status).toBe(200)
    return id
  }
  const made = async (cookie: string, over: object = {}) => read(cookie, (await create(cookie, over)).body.id)
  const addTo = async (cookie: string, set: SetDetail, trackId: string) => {
    const response = await call(`/api/sets/${set.id}/must-haves`, { method: 'POST', cookie, json: { revision: set.revision, trackId } })
    expect(response.status).toBe(200)
    return mustHaveAddedSchema.parse(response.body)
  }
  const patch = (cookie: string, set: SetDetail, entry: string, change: object) =>
    call(`/api/sets/${set.id}/entries/${entry}`, { method: 'PATCH', cookie, json: { revision: set.revision, ...change } })
  const copies = (set: SetDetail, id: string) => tracksOf(set).filter((t) => t.url === link('track', id)).length

  it('asks Spotify for ten tracks of what was typed, title or artist', async () => {
    const asked: URLSearchParams[] = []
    const spotify = createServer((request, response) => {
      const { searchParams } = new URL(request.url!, 'http://x')
      asked.push(searchParams)
      const items = Array.from({ length: Math.min(Number(searchParams.get('limit') ?? 20), 15) }, (_, i) => ({
        id: sha(`${i}`), name: `T${i}`, artists: [{ name: 'A' }],
      }))
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ tracks: { items } }))
    }).listen(0, '127.0.0.1')
    const apiUrl = await listening(spotify)

    const found = await spotifyMusicService({ clientId: 'c', accountsUrl: apiUrl, apiUrl }).searchTracks('t', 'Fisher')
    spotify.close()

    expect(found).toHaveLength(10)
    expect(Object.fromEntries(asked[0]!)).toMatchObject({ q: 'Fisher', type: 'track', limit: '10' })
  })

  it('does not fill the set with another release of a must-have', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'mine', 126, 'GBAAA2400007')
    await made(cookie)
    // Every other track of the catalog is now the same recording.
    await pool.query("update tracks set isrc = 'GBAAA2400007'")

    const set = await made(cookie, { mustHaveIds: [id] })

    expect(copies(set, id)).toBe(1)
    expect(tracksOf(set)).toHaveLength(1)
  })

  it('gets one track longer as soon as they pass a duration with its own minutes per track', async () => {
    const cookie = await signIn()
    const ids = []
    for (let i = 0; i < 7; i++) ids.push(await chosen(cookie, `short-${i}`))

    const fits = await made(cookie, { duration: 20, trackMinutes: 3.5, mustHaveIds: ids.slice(0, 6) })
    const over = await made(cookie, { duration: 20, trackMinutes: 3.5, mustHaveIds: ids })

    expect(tracksOf(fits)).toHaveLength(6)
    expect(fits.duration).toBe(20)
    expect(asked(over)).toHaveLength(7)
    expect(tracksOf(over)).toHaveLength(7)
    expect(over.duration).toBeGreaterThan(20)
  })

  it('keeps one added to a saved set, and its longer duration, when made again', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'late', 126)
    const { set, entryId } = await addTo(cookie, await made(cookie), id)
    const before = asked(set)[0]!

    const after = setDetailSchema.parse(
      (await call(`/api/sets/${set.id}/regenerate`, { method: 'POST', cookie, json: { revision: set.revision } })).body,
    )

    expect(asked(after).map((t) => [t.id, t.position, t.url])).toEqual([[entryId, before.position, link('track', id)]])
    expect(after.duration).toBe(set.duration)
    expect(tracksOf(after)).toHaveLength(tracksOf(set).length)
    expect(copies(after, id)).toBe(1)
  })

  it('does not repeat one taken out, added again and then brought back', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'again')
    const set = await made(cookie, { mustHaveIds: [id] })
    const gone = asked(set)[0]!.id
    const without = setDetailSchema.parse((await patch(cookie, set, gone, { removed: true })).body)
    const { set: again } = await addTo(cookie, without, id)
    expect(copies(again, id)).toBe(1)

    await patch(cookie, again, gone, { removed: false })

    expect(copies(await read(cookie, set.id), id)).toBe(1)
  })

  it('gives a pinned track its pin back when marking it is undone', async () => {
    const cookie = await signIn()
    const id = await chosen(cookie, 'pinned-one')
    const first = await made(cookie)
    const there = tracksOf(first)[3]!
    await pool.query('update set_tracks set track_id = $1, pinned = true where id = $2', [id, there.id])
    const set = await read(cookie, first.id)

    const result = await addTo(cookie, set, id)
    expect(result.done).toBe('marked')
    const back = await call(`/api/sets/${set.id}/must-haves/${there.id}/undo`, {
      method: 'POST', cookie, json: { revision: result.set.revision, done: 'marked' },
    })

    const entry = tracksOf(setDetailSchema.parse(back.body)).find((t) => t.id === there.id)!
    expect(entry).toMatchObject({ pinned: true, mustHave: false })
  })
})
