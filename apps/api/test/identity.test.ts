import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Express } from 'express'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { MusicServiceError, type MusicService } from '../src/modules/identity'

// Its own database: these tests delete users, and the development one may hold one.
const name = `setcraft_identity_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`

const PUBLIC_URL = 'https://setcraft.example'
const env = {
  DATABASE_URL: url.href,
  SPOTIFY_CLIENT_ID: 'client',
  OWNER_SPOTIFY_ID: 'owner-id',
  APP_SECRET: 'x'.repeat(48),
  PUBLIC_URL,
}

let spotifyId = 'owner-id'
let failure: MusicServiceError | undefined
const music: MusicService = {
  authorizationUrl: ({ state, codeChallenge, redirectUri }) =>
    `https://music.example/authorize?${new URLSearchParams({ state, codeChallenge, redirectUri })}`,
  exchangeCode: async () => ({
    accessToken: 'secret-access-token',
    refreshToken: 'secret-refresh-token',
    accessExpiresAt: new Date(Date.now() + 3600_000),
  }),
  currentUserId: async () => {
    if (failure) throw failure
    return spotifyId
  },
}

let pool: pg.Pool
let base: string
const servers: Server[] = []

async function listen(app: Express) {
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

interface Options {
  method?: string
  cookie?: string
  origin?: string | null
  headers?: Record<string, string>
}

async function call(path: string, options: Options = {}) {
  const { method = 'GET', cookie, origin = PUBLIC_URL, headers = {} } = options
  const response = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: { ...(origin && { origin }), ...(cookie && { cookie }), ...headers },
  })
  const text = await response.text()
  return {
    status: response.status,
    headers: response.headers,
    text,
    body: text.startsWith('{') ? JSON.parse(text) : undefined,
    setCookies: response.headers.getSetCookie(),
    /** `name=value` of a cookie set by the response, ready to send back. */
    cookie: (name: string) =>
      response.headers
        .getSetCookie()
        .find((line) => line.startsWith(`${name}=`))
        ?.split(';')[0],
  }
}

async function startLogin() {
  const response = await call('/api/auth/login', { method: 'POST' })
  return {
    response,
    state: new URL(response.body.url).searchParams.get('state')!,
    cookie: response.cookie('setcraft_oauth')!,
  }
}

async function signIn() {
  const { state, cookie } = await startLogin()
  const response = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie })
  return { response, cookie: response.cookie('setcraft_session')! }
}

beforeAll(async () => {
  await admin(`create database ${name}`)
  await runMigrations(url.href)
  pool = createPool(url.href)
})

afterAll(async () => {
  await pool.end()
  await admin(`drop database ${name} with (force)`)
})

beforeEach(async () => {
  spotifyId = 'owner-id'
  failure = undefined
  await pool.query('delete from users; delete from usage_counters')
  base = await listen(createApp(pool, { auth: loadConfig(env).auth, music }))
})

afterEach(() => {
  for (const server of servers.splice(0)) server.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('login', () => {
  it('starts with an encrypted, short, HttpOnly cookie that hides state and verifier', async () => {
    const { response, state } = await startLogin()

    expect(response.status).toBe(200)
    const [line] = response.setCookies
    expect(line).toMatch(/Max-Age=600;/)
    for (const attribute of ['Path=/api/auth', 'HttpOnly', 'Secure', 'SameSite=Lax']) {
      expect(line).toContain(attribute)
    }
    expect(line).not.toContain(state)
    const authorize = new URL(response.body.url)
    expect(authorize.searchParams.get('redirectUri')).toBe(`${PUBLIC_URL}/api/auth/callback`)
    expect(authorize.searchParams.get('codeChallenge')).toHaveLength(43)
  })

  it('signs the owner in, and keeps tokens encrypted and the session hashed', async () => {
    const { response, cookie } = await signIn()

    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/')
    const line = response.setCookies.find((value) => value.startsWith('setcraft_session='))!
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax']) expect(line).toContain(attribute)

    const me = await call('/api/me', { cookie })
    expect(me.status).toBe(200)
    expect(me.body).toEqual({ role: 'owner' })

    const { rows } = await pool.query(
      `select u.spotify_id, t.*, s.id_hash from users u
       join spotify_tokens t on t.user_id = u.id join web_sessions s on s.user_id = u.id`,
    )
    expect(rows).toHaveLength(1)
    expect(rows[0].spotify_id).toBe('owner-id')
    expect(Date.now() - rows[0].authorized_at.getTime()).toBeLessThan(10_000)
    const stored = JSON.stringify(rows)
    expect(stored).not.toContain('secret-')
    expect(stored).not.toContain(cookie.split('=')[1])
    const visible = [response, me].map((r) => r.text + r.setCookies.join()).join()
    expect(visible).not.toContain('secret-')
  })

  it('does not create a user for another account', async () => {
    spotifyId = 'someone-else'
    const { response, cookie } = await signIn()

    expect(response.headers.get('location')).toBe('/entrar?estado=sin-invitacion')
    expect(cookie).toBeUndefined()
    expect(await count('users')).toBe(0)
  })

  it.each([
    ['an altered state', (state: string) => `code=abc&state=${state}x`, true, 'no-disponible'],
    ['no state', () => 'code=abc', true, 'no-disponible'],
    ['no login cookie', (state: string) => `code=abc&state=${state}`, false, 'no-disponible'],
    ['no code', (state: string) => `state=${state}`, true, 'no-disponible'],
    ['the permission denied', (state: string) => `error=access_denied&state=${state}`, true, 'denegado'],
  ])('opens no session with %s', async (_case, query, withCookie, reason) => {
    const { state, cookie } = await startLogin()

    const response = await call(`/api/auth/callback?${query(state)}`, {
      cookie: withCookie ? cookie : undefined,
    })

    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe(`/entrar?estado=${reason}`)
    expect(response.cookie('setcraft_session')).toBeUndefined()
    expect(await count('web_sessions')).toBe(0)
  })

  it('opens no session with an altered login cookie', async () => {
    const { state, cookie } = await startLogin()
    const altered = `${cookie.slice(0, -2)}${cookie.endsWith('AA') ? 'BB' : 'AA'}`

    const response = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie: altered })

    expect(response.headers.get('location')).toBe('/entrar?estado=no-disponible')
  })

  it('opens no session once the ten minutes of the login are over', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { state, cookie } = await startLogin()
    vi.advanceTimersByTime(10 * 60 * 1000 + 1)

    const response = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie })

    expect(response.headers.get('location')).toBe('/entrar?estado=no-disponible')
    expect(await count('users')).toBe(0)
  })

  it.each([
    ['not_registered', 'sin-alta'],
    ['unavailable', 'no-disponible'],
  ] as const)('explains a Spotify failure: %s', async (reason, expected) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    failure = new MusicServiceError(reason, 'Spotify profile answered 403')

    const { response } = await signIn()

    expect(response.headers.get('location')).toBe(`/entrar?estado=${expected}`)
    expect(log.mock.calls.join()).not.toContain('secret-')
    expect(await count('users')).toBe(0)
  })
})

describe('web session', () => {
  it('stops working after 30 idle days, and each use renews it', async () => {
    const { cookie } = await signIn()
    await pool.query("update web_sessions set expires_at = now() + interval '1 minute'")

    expect((await call('/api/me', { cookie })).status).toBe(200)
    const { rows } = await pool.query(
      'select extract(epoch from expires_at - now()) / 86400 as days from web_sessions',
    )
    expect(Number(rows[0].days)).toBeGreaterThan(29.9)
    expect(Number(rows[0].days)).toBeLessThanOrEqual(30)

    await pool.query("update web_sessions set expires_at = now() - interval '1 second'")
    const expired = await call('/api/me', { cookie })
    expect(expired.status).toBe(401)
    expect(expired.body).toEqual({ error: 'session_expired' })
  })

  it.each([
    ['APP_SECRET', { APP_SECRET: 'y'.repeat(48) }],
    ['the owner', { OWNER_SPOTIFY_ID: 'another-owner' }],
  ])('stops working when %s changes', async (_what, change) => {
    const { cookie } = await signIn()

    base = await listen(createApp(pool, { auth: loadConfig({ ...env, ...change }).auth, music }))

    expect((await call('/api/me', { cookie })).status).toBe(401)
  })

  it('deletes a replaced owner once the new one signs in', async () => {
    await signIn()
    base = await listen(
      createApp(pool, { auth: loadConfig({ ...env, OWNER_SPOTIFY_ID: 'another-owner' }).auth, music }),
    )
    spotifyId = 'another-owner'

    await signIn()

    const { rows } = await pool.query('select spotify_id from users')
    expect(rows).toEqual([{ spotify_id: 'another-owner' }])
    expect(await count('web_sessions')).toBe(1)
  })

  it('tells a visitor without cookie that it is not signed in', async () => {
    expect((await call('/api/me')).body).toEqual({ error: 'unauthenticated' })
  })

  it('is invalidated on the server by logout', async () => {
    const { cookie } = await signIn()

    const logout = await call('/api/auth/logout', { method: 'POST', cookie })

    expect(logout.status).toBe(204)
    expect((await call('/api/me', { cookie })).status).toBe(401)
    expect(await count('web_sessions')).toBe(0)
  })

  it('leaves no row of the user after deleting the data, and the owner can return', async () => {
    const { cookie } = await signIn()
    await signIn() // a second device

    const deleted = await call('/api/me', { method: 'DELETE', cookie })

    expect(deleted.status).toBe(204)
    for (const table of ['users', 'spotify_tokens', 'web_sessions']) {
      expect(await count(table)).toBe(0)
    }
    const again = await signIn()
    expect((await call('/api/me', { cookie: again.cookie })).status).toBe(200)
  })

  it('does not delete anything without a session', async () => {
    await signIn()

    expect((await call('/api/me', { method: 'DELETE' })).status).toBe(401)
    expect(await count('users')).toBe(1)
  })
})

describe('protections', () => {
  it.each([
    ['POST', '/api/auth/login', 'https://evil.example'],
    ['POST', '/api/auth/logout', null],
    ['DELETE', '/api/me', 'https://setcraft.example.evil.example'],
  ])('refuses %s %s from origin %s', async (method, path, origin) => {
    const { cookie } = await signIn()

    const response = await call(path, { method, origin, cookie })

    expect(response.status).toBe(403)
    expect((await call('/api/me', { cookie })).status).toBe(200)
  })

  it('limits the 11th login in ten minutes per address, ignoring forged headers', async () => {
    for (let attempt = 1; attempt <= 10; attempt++) {
      expect((await startLogin()).response.status).toBe(200)
    }

    const response = await call('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '203.0.113.9' },
    })

    expect(response.status).toBe(429)
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(590)
    expect(Number(response.headers.get('retry-after'))).toBeLessThanOrEqual(600)
    expect(await count('usage_counters')).toBe(10)
    const { rows } = await pool.query('select key from usage_counters')
    expect(rows[0].key).not.toContain('127.0.0.1')

    await pool.query("update usage_counters set window_start = window_start - interval '10 minutes'")
    expect((await startLogin()).response.status).toBe(200)
    // The expired attempts are cleaned up.
    expect(await count('usage_counters')).toBe(1)
  })

  it('does not admit more than ten simultaneous attempts', async () => {
    const attempts = Array.from({ length: 25 }, () => call('/api/auth/login', { method: 'POST' }))

    const admitted = (await Promise.all(attempts)).filter((r) => r.status === 200)

    expect(admitted.length).toBeLessThanOrEqual(10)
  })

  it('counts each address the proxy reports on its own', async () => {
    base = await listen(
      createApp(pool, {
        auth: loadConfig(env).auth,
        music,
        clientIp: (request) => request.get('x-real-ip'),
      }),
    )
    const from = (ip: string) =>
      call('/api/auth/login', { method: 'POST', headers: { 'x-real-ip': ip } })
    for (let attempt = 0; attempt < 10; attempt++) await from('203.0.113.1')

    expect((await from('203.0.113.1')).status).toBe(429)
    expect((await from('203.0.113.2')).status).toBe(200)
  })
})

describe('without Spotify configuration', () => {
  it.each(['SPOTIFY_CLIENT_ID', 'OWNER_SPOTIFY_ID', 'APP_SECRET', 'PUBLIC_URL'])(
    'keeps the health check and turns the login off when %s is empty',
    async (missing) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      base = await listen(createApp(pool, { auth: loadConfig({ ...env, [missing]: '' }).auth }))

      expect((await call('/api/health')).status).toBe(200)
      for (const [method, path] of [
        ['POST', '/api/auth/login'],
        ['GET', '/api/me'],
        ['GET', '/api/auth/callback'],
      ] as const) {
        const response = await call(path, { method })
        expect(response.status).toBe(503)
        expect(response.body).toEqual({ error: 'login_unavailable' })
      }
    },
  )
})
