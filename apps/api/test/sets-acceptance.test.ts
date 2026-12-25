// Acceptance criteria of "create a set", through HTTP with a real PostgreSQL and a scripted ReccoBeats.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PROFILES, setDetailSchema, type ProfileId, type SetDetail } from '@setcraft/shared'
import pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { referenceArtists } from '../src/modules/sets'
import type { MusicService } from '../src/modules/identity'

const name = `setcraft_accept_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`
const PUBLIC_URL = 'https://setcraft.example'

const music: MusicService = {
  authorizationUrl: ({ state }) => `https://music.example/authorize?${new URLSearchParams({ state })}`,
  exchangeCode: async ({ code }) => ({ accessToken: code, refreshToken: 'r', accessExpiresAt: new Date(Date.now() + 3600_000) }),
  currentUserId: async (accessToken) => accessToken,
  // Making a set never renews access nor searches: doing it must fail loudly.
  refreshTokens: async () => { throw new Error('unexpected token refresh') },
  searchArtists: async () => { throw new Error('unexpected artist search') },
}

interface Song { title?: string; tempo?: number | null; key?: number; mode?: number; popularity?: number }
type Script = (artist: number, n: number) => Song
interface Fault { status: number; retryAfter?: number }

const roster = [...referenceArtists.house, ...referenceArtists.techno]
const sha = (value: string) => createHash('sha1').update(value).digest('hex').slice(0, 22)
const link = (kind: string, id: string) => `https://open.spotify.com/${kind}/${id}`
const varied: Script = (artist, n) => ({ tempo: 120 + ((artist + n) % 13), key: 9, mode: 0 })
let script: Script = varied
let tracksEach = 30
let fault: (path: string, search: URLSearchParams) => Fault | undefined = () => undefined
const known = new Map<string, Song>()

const reccoBeats = createServer((request, response) => {
  const { pathname, searchParams } = new URL(request.url!, 'http://x')
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))
  const failure = fault(pathname, searchParams)
  if (failure) return json(failure.status, {}, failure.retryAfter === undefined ? {} : { 'retry-after': String(failure.retryAfter) })
  if (pathname === '/v1/artist') {
    return json(200, { content: searchParams.get('ids')!.split(',').map((id) => ({ id, name: `Artist ${id}`, href: link('artist', id) })) })
  }
  if (pathname === '/v1/audio-features') {
    return json(200, {
      content: searchParams.get('ids')!.split(',').map((id) => {
        const song = known.get(id)!
        return { href: link('track', id), tempo: song.tempo ?? null, key: song.key ?? 9, mode: song.mode ?? 0, energy: 0.5 }
      }),
    })
  }
  const artist = pathname.split('/')[3]!
  const index = roster.findIndex((a) => a.id === artist)
  json(200, {
    totalPages: 1,
    content: Array.from({ length: tracksEach }, (_, n) => {
      const id = sha(`${artist}:${n}`)
      const song = script(index, n)
      known.set(id, song)
      return {
        trackTitle: song.title ?? `Song ${index}-${n}`,
        href: link('track', id),
        artists: [{ name: `Artist ${artist}`, href: link('artist', artist) }],
        isrc: null,
        durationMs: 200000,
        popularity: song.popularity ?? n,
      }
    }),
  })
})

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
const count = async (table: string) => (await pool.query(`select count(*)::int as n from ${table}`)).rows[0].n as number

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
const input = { profile: 'house', duration: 60, bpm: 126, name: 'House' }
const create = (cookie: string, over: object = {}) => call('/api/sets', { method: 'POST', cookie, json: { ...input, ...over } })
async function made(cookie: string, over: object = {}): Promise<SetDetail> {
  const created = await create(cookie, over)
  expect(created.status, JSON.stringify(created.body)).toBe(201)
  return setDetailSchema.parse((await call(`/api/sets/${created.body.id}`, { cookie })).body)
}
const entries = (set: SetDetail) => set.phases.flatMap((p) => p.entries)
const tracksOf = (set: SetDetail) => entries(set).flatMap((e) => (e.type === 'track' ? [e] : []))
const generations = async () => {
  const { rows } = await pool.query("select coalesce(sum(count),0)::int as n from usage_counters where key like 'generation:%'")
  return rows[0].n as number
}

/** Camelot wheel: same code, relative key, or one step on the same ring. */
function clashes(a: string, b: string) {
  const [x, y] = [a, b].map((c) => ({ n: parseInt(c, 10), l: c.at(-1) }))
  if (x!.n === y!.n) return false
  const d = Math.abs(x!.n - y!.n)
  return !(x!.l === y!.l && (d === 1 || d === 11))
}

/** Criteria 2, 3 and 4 on any set. */
function check(set: SetDetail) {
  const list = entries(set)
  const tracks = tracksOf(set)
  expect(new Set(tracks.map((t) => t.url)).size, 'repeated track').toBe(tracks.length)
  list.forEach((entry, i) => {
    const before = list[i - 1]
    if (entry.type !== 'track' || before?.type !== 'track') return
    expect(entry.artists.filter((a) => before.artists.includes(a)), `same artist in a row at ${i}`).toEqual([])
    const t = entry.transition!
    expect(t, `transition at ${i}`).not.toBeNull()
    if (entry.bpm !== null && before.bpm !== null) {
      const percent = (Math.abs(entry.bpm - before.bpm) / before.bpm) * 100
      expect(percent, `jump at ${i}: ${before.bpm} to ${entry.bpm}`).toBeLessThanOrEqual(6.0001)
      expect(t.warnings.includes('bpm'), `bpm warning at ${i}: ${percent.toFixed(2)} %`).toBe(percent > 3.0001)
    }
    if (entry.camelot && before.camelot) {
      expect(t.warnings.includes('key'), `key warning ${before.camelot} to ${entry.camelot}`).toBe(clashes(before.camelot, entry.camelot))
    }
  })
  // A track without BPM between two others must not hide a jump of more than 6 %.
  let last: number | null = null
  for (const [i, entry] of list.entries()) {
    if (entry.type === 'gap') last = null
    else if (entry.bpm !== null) {
      if (last !== null) expect((Math.abs(entry.bpm - last) / last) * 100, `jump across unknown BPM at ${i}`).toBeLessThanOrEqual(6.0001)
      last = entry.bpm
    }
  }
  for (const entry of list) if (entry.type === 'gap') expect(entry.reason).toMatch(/^(bpm|used|artist|transition)$/)
  expect(tracks.filter((t) => t.bpm === null).length, 'tracks without BPM over 20 % of the set').toBeLessThanOrEqual(Math.floor(list.length * 0.2))
}

beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
  reccoBeats.listen(0, '127.0.0.1')
  const catalogUrl = `${await listening(reccoBeats)}/v1`
  const { auth } = loadConfig({ DATABASE_URL: url.href, SPOTIFY_CLIENT_ID: 'client', OWNER_SPOTIFY_ID: 'owner-id', APP_SECRET: 'x'.repeat(48), PUBLIC_URL })
  server = createApp(pool, { auth, music, reccoBeatsUrl: catalogUrl }).listen(0, '127.0.0.1')
  base = await listening(server)
})
afterAll(async () => {
  server.close()
  reccoBeats.close()
  await pool.end()
  await admin(`drop database ${name}`)
})
beforeEach(async () => {
  script = varied
  tracksEach = 30
  fault = () => undefined
  known.clear()
  await pool.query('delete from sets; delete from users; delete from usage_counters; delete from tracks; delete from artists')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('1: shape of the set', () => {
  it('splits house 60 min at 126 BPM in 3/3/3/4-5/1-2, every time', async () => {
    const cookie = await signIn()
    for (let i = 0; i < 8; i++) {
      await pool.query('delete from sets')
      const set = await made(cookie)
      const sizes = set.phases.map((p) => p.entries.length)
      expect(sizes.slice(0, 3)).toEqual([3, 3, 3])
      expect([4, 5]).toContain(sizes[3])
      expect([1, 2]).toContain(sizes[4])
      expect(sizes.reduce((a, b) => a + b)).toBe(15)
      expect(entries(set).map((e) => e.position)).toEqual(Array.from({ length: 15 }, (_, n) => n))
      check(set)
    }
  })

  it.each([
    ['house', 20], ['house', 23], ['house', 240], ['techno', 20], ['techno', 60], ['techno', 240],
  ] as [ProfileId, number][])('%s of %i minutes has one position per 4 minutes and all its phases', async (profile, duration) => {
    const cookie = await signIn()
    const set = await made(cookie, { profile, duration, bpm: PROFILES[profile].bpm })
    expect(Math.abs(entries(set).length - duration / 4)).toBeLessThanOrEqual(0.5)
    expect(set.phases.map((p) => p.key)).toEqual(PROFILES[profile].phases.map((p) => p.key))
    expect(set.phases.reduce((sum, p) => sum + p.minutes, 0)).toBe(duration)
    check(set)
  })

  it.each([80, 180])('accepts the limit of %i BPM', async (bpm) => {
    check(await made(await signIn(), { bpm }))
  })
})

describe('2: repetitions', () => {
  it('never repeats a version of a song of an artist', async () => {
    const suffixes = ['', ' - Radio Edit', ' (Extended Mix)', ' - Original Mix', ' (Remastered 2021)', ' - Edit', ' (Radio Edit)', ' - Extended', ' (feat. Guest)', ' [Extended Mix]']
    script = (artist, n) => ({ ...varied(artist, n), title: `Anthem ${artist}-${Math.floor(n / suffixes.length)}${suffixes[n % suffixes.length]}` })
    const cookie = await signIn()
    const titles = tracksOf(await made(cookie, { duration: 240 })).map((t) => `${t.artists[0]}|${t.title.match(/Anthem \d+-\d+/)![0]}`)
    expect(titles.filter((t, i) => titles.indexOf(t) !== i)).toEqual([])
  })

  it('keeps at most 2 tracks of an artist per hour when there are enough candidates', async () => {
    const cookie = await signIn()
    for (const duration of [60, 90, 120]) {
      await pool.query('delete from sets')
      const artists = tracksOf(await made(cookie, { duration })).map((t) => t.artists[0]!)
      // 12 artists with plenty of tracks, so no gaps: 15 positions of 4 minutes are one hour.
      for (let start = 0; start === 0 || start + 15 <= artists.length; start++) {
        const hour = artists.slice(start, start + 15)
        const most = Math.max(...hour.map((artist) => hour.filter((a) => a === artist).length))
        expect(most, `${duration} min, hour from position ${start + 1}`).toBeLessThanOrEqual(2)
      }
    }
  })
})

describe('3: transitions', () => {
  it.each([1, 2, 3, 4])('warns and never exceeds 6 %% with scattered BPM and keys (%i)', async (salt) => {
    script = (artist, n) => ({ tempo: 108 + ((artist * 7 + n * 5 * salt) % 37) + (n % 4) * 0.25, key: (artist + n * salt) % 12, mode: (n + salt) % 2 })
    const cookie = await signIn()
    check(await made(cookie, { duration: 240 }))
  })

  it('handles half and double tempo', async () => {
    script = (artist, n) => ({ tempo: n % 2 ? 63 + (n % 4) : 252 - (n % 4), key: 9, mode: 0 })
    const cookie = await signIn()
    const set = await made(cookie)
    check(set)
    for (const t of tracksOf(set)) expect(t.bpm).toBeLessThan(150)
  })
})

describe('4: gaps and unknown BPM', () => {
  it.each([20, 60, 240])('keeps tracks without BPM within 20 %% of a %i min set and explains every gap', async (duration) => {
    script = (artist, n) => ({ ...varied(artist, n), tempo: artist === 0 && n < 6 ? 126 : null })
    const cookie = await signIn()
    const set = await made(cookie, { duration })
    check(set)
    expect(entries(set).some((e) => e.type === 'gap')).toBe(true)
  })

  it('makes a set of explained gaps when nothing is near the BPM', async () => {
    script = () => ({ tempo: 100, key: 9, mode: 0 })
    const set = await made(await signIn(), { bpm: 140 })
    for (const e of entries(set)) expect(e).toMatchObject({ type: 'gap', reason: 'bpm' })
  })
})

describe('7: limit and catalog failures', () => {
  it('lets exactly 20 of 25 requests through when 24 of them arrive at once', async () => {
    const cookie = await signIn()
    await made(cookie, { duration: 20 })
    const statuses = (await Promise.all(Array.from({ length: 24 }, () => create(cookie, { duration: 20 })))).map((r) => r.status)
    expect(await count('sets')).toBeLessThanOrEqual(20)
    expect(await generations()).toBe(await count('sets'))
    // 19 were left: none of the first 20 generations may be told the limit is reached.
    expect(statuses.filter((s) => s === 201)).toHaveLength(19)
  }, 30_000)

  it('works again as soon as the catalog comes back', async () => {
    const cookie = await signIn()
    fault = () => ({ status: 500 })
    for (let i = 0; i < 3; i++) expect((await create(cookie)).status).toBe(503)
    expect(await generations()).toBe(0)
    fault = () => undefined
    const set = await made(cookie)
    expect(set.missingArtists).toEqual([])
    expect(tracksOf(set)).toHaveLength(15)
    expect(await generations()).toBe(1)
  })

  it('does not keep an artist as loaded when only its features failed', async () => {
    const cookie = await signIn()
    fault = (path) => (path === '/v1/audio-features' ? { status: 500 } : undefined)
    expect((await create(cookie)).status).toBe(503)
    expect(await generations()).toBe(0)
    fault = () => undefined
    const set = await made(cookie)
    expect(tracksOf(set)).toHaveLength(15)
    expect(tracksOf(set).every((t) => t.bpm !== null)).toBe(true)
  })

  it('names the artists that failed and loads them the next time', async () => {
    const failing = referenceArtists.house.slice(0, 3)
    fault = (path) => (failing.some((a) => path.includes(a.id)) ? { status: 500 } : undefined)
    const cookie = await signIn()
    const first = await made(cookie)
    expect([...first.missingArtists].sort()).toHaveLength(3)
    for (const [i, a] of failing.entries()) expect(first.missingArtists.join('|'), `artist ${i}`).toMatch(new RegExp(`${a.name}|${a.id}`, 'i'))
    fault = () => undefined
    expect((await made(cookie)).missingArtists).toEqual([])
    const again = setDetailSchema.parse((await call(`/api/sets/${first.id}`, { cookie })).body)
    expect(again.missingArtists).toEqual(first.missingArtists)
  })

  it('waits what a 429 asks and carries on', async () => {
    let refused = 0
    fault = () => (refused < 3 ? (refused++, { status: 429, retryAfter: 1 }) : undefined)
    const set = await made(await signIn())
    expect(refused).toBe(3)
    expect(set.missingArtists).toEqual([])
  }, 20_000)

  it('gives up within the 45 s budget, without counting it, when a 429 asks for an hour', async () => {
    fault = () => ({ status: 429, retryAfter: 3600 })
    const cookie = await signIn()
    const started = Date.now()
    const response = await create(cookie)
    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: 'catalog_unavailable' })
    expect(Date.now() - started).toBeLessThan(47_000)
    expect(await generations()).toBe(0)
  }, 50_000)
})
