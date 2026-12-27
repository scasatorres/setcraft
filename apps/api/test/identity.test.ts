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
  refreshTokens: async () => {
    throw new Error('Not used here')
  },
  searchArtists: async () => [],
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
  json?: unknown
}

async function call(path: string, options: Options = {}) {
  const { method = 'GET', cookie, origin = PUBLIC_URL, headers = {}, json } = options
  const response = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(origin && { origin }),
      ...(cookie && { cookie }),
      ...(json !== undefined && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: json === undefined ? undefined : typeof json === 'string' ? json : JSON.stringify(json),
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

async function startLogin(invitation?: string) {
  const response = await call('/api/auth/login', {
    method: 'POST',
    json: invitation === undefined ? undefined : { invitation },
  })
  return {
    response,
    state: new URL(response.body.url).searchParams.get('state')!,
    cookie: response.cookie('setcraft_oauth')!,
  }
}

async function signIn(invitation?: string) {
  const { state, cookie } = await startLogin(invitation)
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
  await pool.query('delete from invitations; delete from users; delete from usage_counters')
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
    expect(me.body).toEqual({ role: 'owner', waiting: 0 })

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

describe('appearance', () => {
  const patch = (cookie: string | undefined, json: unknown) => call('/api/me/appearance', { method: 'PATCH', cookie, json })
  const me = async (cookie: string) => (await call('/api/me', { cookie })).body

  it('is kept in the account, so another device reads it, and null goes back to the system', async () => {
    const first = (await signIn()).cookie
    const second = (await signIn()).cookie
    expect(await me(first)).toEqual({ role: 'owner', waiting: 0 })

    const saved = await patch(first, { theme: 'dark', glass: false })

    expect(saved.status).toBe(204)
    expect(saved.headers.get('cache-control')).toBe('no-store')
    expect(await me(second)).toEqual({ role: 'owner', waiting: 0, theme: 'dark', glass: false })
    expect((await patch(second, { theme: null, glass: true })).status).toBe(204)
    expect(await me(first)).toEqual({ role: 'owner', waiting: 0, glass: true })
    expect((await patch(second, { theme: null, glass: null })).status).toBe(204)
    expect(await me(first)).toEqual({ role: 'owner', waiting: 0 })
  })

  it('changes only the field sent, null included', async () => {
    const { cookie } = await signIn()
    await patch(cookie, { theme: 'dark', glass: false })

    expect((await patch(cookie, { glass: true })).status).toBe(204)
    expect(await me(cookie)).toEqual({ role: 'owner', waiting: 0, theme: 'dark', glass: true })
    expect((await patch(cookie, { theme: null })).status).toBe(204)
    expect(await me(cookie)).toEqual({ role: 'owner', waiting: 0, glass: true })
  })

  it('changes only that of who asks', async () => {
    const { cookie } = await signIn()
    await pool.query("insert into users (spotify_id, role, theme) values ('other', 'member', 'light')")

    expect((await patch(cookie, { theme: 'dark', glass: null })).status).toBe(204)

    const { rows } = await pool.query("select theme, glass from users where spotify_id = 'other'")
    expect(rows).toEqual([{ theme: 'light', glass: null }])
  })

  it('saves nothing without a session', async () => {
    await signIn()

    const response = await patch(undefined, { theme: 'dark', glass: false })

    expect(response.status).toBe(401)
    const { rows } = await pool.query('select theme, glass from users')
    expect(rows).toEqual([{ theme: null, glass: null }])
  })

  it.each([
    ['an unknown theme', { theme: 'system', glass: null }],
    ['text for a switch', { theme: null, glass: 'false' }],
    ['nothing to change', {}],
    ['another field', { theme: 'dark', glass: null, role: 'owner' }],
    ['no body', undefined],
    ['broken JSON', '{"theme":'],
  ])('refuses %s', async (_case, body) => {
    const { cookie } = await signIn()

    const response = await patch(cookie, body)

    expect(response.status).toBe(400)
    expect(await me(cookie)).toEqual({ role: 'owner', waiting: 0 })
  })
})

describe('protections', () => {
  it.each([
    ['POST', '/api/auth/login', 'https://evil.example'],
    ['POST', '/api/auth/logout', null],
    ['DELETE', '/api/me', 'https://setcraft.example.evil.example'],
    ['PATCH', '/api/me/appearance', 'https://evil.example'],
    ['PATCH', '/api/me/appearance', null],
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

  it.each(['/api/auth/login', '/api/auth/invitation'])(
    'answers every simultaneous request to %s, admitting at most ten',
    async (path) => {
      for (let round = 0; round < 30; round++) {
        await pool.query('delete from usage_counters')

        const responses = await Promise.all(
          Array.from({ length: 12 }, () => call(path, { method: 'POST', json: { invitation: 'x' } })),
        )

        const statuses = responses.map((response) => response.status)
        expect(statuses.filter((status) => status !== 200 && status !== 429)).toEqual([])
        expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(10)
      }
    },
  )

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
        ['PATCH', '/api/me/appearance'],
        ['GET', '/api/auth/callback'],
      ] as const) {
        const response = await call(path, { method })
        expect(response.status).toBe(503)
        expect(response.body).toEqual({ error: 'login_unavailable' })
      }
    },
  )
})

describe('invitations', () => {
  const owner = async () => (await signIn()).cookie

  async function invite(cookie: string, label = 'Lucía') {
    const response = await call('/api/invitations', { method: 'POST', cookie, json: { label } })
    expect(response.status).toBe(201)
    const [address, code] = (response.body.link as string).split('#')
    expect(address).toBe(`${PUBLIC_URL}/invitacion`)
    return code!
  }

  /** Signs in as another Spotify account, with or without a link. */
  async function enterAs(account: string, code?: string) {
    spotifyId = account
    const { response, cookie } = await signIn(code)
    return { to: response.headers.get('location'), cookie }
  }

  const list = async (cookie: string) => (await call('/api/invitations', { cookie })).body
  const check = (invitation: string) =>
    call('/api/auth/invitation', { method: 'POST', json: { invitation } })
  const act = (cookie: string, id: string, what: 'revoke' | 'remove') =>
    call(`/api/invitations/${id}${what === 'revoke' ? '/revoke' : ''}`, {
      method: what === 'revoke' ? 'POST' : 'DELETE',
      cookie,
    })
  const members = async () =>
    (await pool.query("select count(*)::int as n from users where role = 'member'")).rows[0].n
  const expire = () => pool.query("update invitations set expires_at = now() - interval '1 second'")

  it('gives the link once, and keeps only a hash of its code', async () => {
    const cookie = await owner()

    const code = await invite(cookie, '  Lucía del barrio ')

    expect(code).toHaveLength(43)
    const listed = await call('/api/invitations', { cookie })
    expect(listed.text).not.toContain(code)
    expect(listed.body.seats).toEqual({ people: 0, pending: 1, max: 5 })
    const [entry] = listed.body.invitations
    expect(entry).toMatchObject({ label: 'Lucía del barrio', status: 'pending', usedAt: null })
    const days = (Date.parse(entry.expiresAt) - Date.parse(entry.createdAt)) / 86_400_000
    expect(days).toBeCloseTo(7, 5)
    const stored = JSON.stringify((await pool.query('select * from invitations')).rows)
    expect(stored).not.toContain(code)
    expect(stored).not.toContain(Buffer.from(code).toString('hex'))
  })

  it('says which invitation was created', async () => {
    const cookie = await owner()

    const created = await call('/api/invitations', { method: 'POST', cookie, json: { label: 'x' } })

    expect(created.body.id).toBe((await list(cookie)).invitations[0].id)
  })

  it('does not spend a link that expired while its login waited for its turn', async () => {
    const code = await invite(await owner())
    spotifyId = 'friend'
    const { state, cookie } = await startLogin(code)
    // Holds the turn of the invitations, as a simultaneous creation would.
    const holder = await pool.connect()
    try {
      await holder.query("begin; select pg_advisory_xact_lock(hashtext('setcraft:invitations'))")
      const login = call(`/api/auth/callback?code=abc&state=${state}`, { cookie })
      await vi.waitFor(async () => {
        const { rows } = await pool.query(
          `select 1 from pg_locks l join pg_database d on d.oid = l.database
           where d.datname = current_database() and l.locktype = 'advisory' and not l.granted`,
        )
        expect(rows).toHaveLength(1)
      })
      // The link expires after the login began its transaction.
      await holder.query('update invitations set expires_at = clock_timestamp(); commit')

      expect((await login).headers.get('location')).toBe('/entrar?estado=caducada')
    } finally {
      // Destroyed, not returned to the pool: a failure above would leave the lock held.
      holder.release(true)
    }
    expect(await members()).toBe(0)
  })

  it.each([[{}], [{ label: '   ' }], [{ label: 'x'.repeat(41) }]])(
    'does not create one with %j',
    async (json) => {
      const response = await call('/api/invitations', { method: 'POST', cookie: await owner(), json })

      expect(response.status).toBe(400)
      expect(await count('invitations')).toBe(0)
    },
  )

  it('lets the invited person in, marks it used and lets them return without it', async () => {
    const cookie = await owner()
    const code = await invite(cookie)
    const before = await check(code)
    expect(before.body.status).toBe('valid')
    expect(Date.parse(before.body.expiresAt)).toBeGreaterThan(Date.now())
    expect(before.text).not.toContain('Lucía')

    const first = await enterAs('friend', code)

    expect(first.to).toBe('/')
    expect((await call('/api/me', { cookie: first.cookie })).body).toEqual({ role: 'member' })
    const after = await list(cookie)
    expect(after.seats).toEqual({ people: 1, pending: 0, max: 5 })
    expect(after.invitations[0]).toMatchObject({ status: 'used', usedAt: expect.any(String) })
    expect((await check(code)).body).toEqual({ status: 'used' })
    expect((await enterAs('friend')).to).toBe('/')
    expect((await enterAs('stranger', code)).to).toBe('/entrar?estado=usada')
    expect(await members()).toBe(1)
  })

  it('does not spend a link on the owner nor on someone who already has access', async () => {
    const cookie = await owner()
    await enterAs('friend', await invite(cookie))
    const code = await invite(cookie, 'Otra')

    expect((await enterAs('owner-id', code)).to).toBe('/')
    expect((await enterAs('friend', code)).to).toBe('/')

    expect((await check(code)).body.status).toBe('valid')
  })

  it.each([
    ['expired', 'caducada', expire],
    ['revoked', 'anulada', () => pool.query('update invitations set revoked_at = now()')],
    ['invalid', 'invalido', () => pool.query('delete from invitations')],
  ] as const)('keeps out a link that is %s', async (status, reason, spoil) => {
    const code = await invite(await owner())
    // The login starts while the link still serves.
    spotifyId = 'friend'
    const { state, cookie } = await startLogin(code)
    await spoil()

    const response = await call(`/api/auth/callback?code=abc&state=${state}`, { cookie })

    expect(response.headers.get('location')).toBe(`/entrar?estado=${reason}`)
    expect(response.cookie('setcraft_session')).toBeUndefined()
    expect((await check(code)).body).toEqual({ status })
    expect(await members()).toBe(0)
  })

  it.each([
    ['Spotify fails', '/entrar?estado=no-disponible', 'code=abc', 'unavailable'],
    ['the account is not admitted', '/entrar?estado=sin-alta', 'code=abc', 'not_registered'],
    ['the permission is denied', '/entrar?estado=denegado', 'error=access_denied', undefined],
  ] as const)('is still good after %s', async (_case, location, query, reason) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const code = await invite(await owner())
    spotifyId = 'friend'
    failure = reason && new MusicServiceError(reason, 'Spotify answered 403')
    const { state, cookie } = await startLogin(code)

    const response = await call(`/api/auth/callback?${query}&state=${state}`, { cookie })

    expect(response.headers.get('location')).toBe(location)
    failure = undefined
    expect((await enterAs('friend', code)).to).toBe('/')
  })

  it('lets in only one of two simultaneous uses', async () => {
    const code = await invite(await owner())
    const logins = [await startLogin(code), await startLogin(code)]
    let account = 0
    const app = createApp(pool, {
      auth: loadConfig(env).auth,
      music: { ...music, currentUserId: async () => `friend-${account++}` },
    })
    base = await listen(app)

    const responses = await Promise.all(
      logins.map(({ state, cookie }) => call(`/api/auth/callback?code=abc&state=${state}`, { cookie })),
    )

    const locations = responses.map((response) => response.headers.get('location')).sort()
    expect(locations).toEqual(['/', '/entrar?estado=usada'])
    expect(await members()).toBe(1)
  })

  it('never holds more than five seats, also when creating at once', async () => {
    const cookie = await owner()
    await enterAs('friend', await invite(cookie))
    const create = () => call('/api/invitations', { method: 'POST', cookie, json: { label: 'x' } })

    const statuses = (await Promise.all(Array.from({ length: 10 }, create))).map((r) => r.status)

    expect(statuses.filter((status) => status === 201)).toHaveLength(4)
    expect(statuses.filter((status) => status === 409)).toHaveLength(6)
    expect((await list(cookie)).seats).toEqual({ people: 1, pending: 4, max: 5 })
  })

  it('frees the seat when revoked or expired, and only those can be removed', async () => {
    const cookie = await owner()
    for (let seat = 0; seat < 5; seat++) await invite(cookie)
    const [first, second] = (await list(cookie)).invitations
    expect((await act(cookie, first.id, 'remove')).status).toBe(409)

    expect((await act(cookie, first.id, 'revoke')).status).toBe(204)
    expect((await act(cookie, first.id, 'revoke')).status).toBe(409)
    await pool.query("update invitations set expires_at = now() where id = $1", [second.id])
    expect((await act(cookie, second.id, 'revoke')).status).toBe(409)

    expect((await list(cookie)).seats.pending).toBe(3)
    expect((await act(cookie, first.id, 'remove')).status).toBe(204)
    expect((await act(cookie, second.id, 'remove')).status).toBe(204)
    expect((await act(cookie, 'not-an-id', 'remove')).status).toBe(404)
    expect((await list(cookie)).invitations).toHaveLength(3)
  })

  it('keeps the label of someone who deleted their data, without their Spotify ID', async () => {
    const cookie = await owner()
    const friend = await enterAs('friend-spotify-id', await invite(cookie))
    const [used] = (await list(cookie)).invitations
    expect((await act(cookie, used.id, 'remove')).status).toBe(409)
    expect((await act(cookie, used.id, 'revoke')).status).toBe(409)

    await call('/api/me', { method: 'DELETE', cookie: friend.cookie })

    const after = await list(cookie)
    expect(after.seats).toEqual({ people: 0, pending: 0, max: 5 })
    expect(after.invitations[0]).toMatchObject({ label: 'Lucía', status: 'left' })
    const { rows } = await pool.query('select u.*, i.* from invitations i full join users u on true')
    expect(JSON.stringify(rows)).not.toContain('friend-spotify-id')
    expect((await act(cookie, used.id, 'remove')).status).toBe(204)
  })

  const withdraw = (cookie: string, id: string) =>
    call(`/api/invitations/${id}/withdraw`, { method: 'POST', cookie })

  it('withdraws one access: the person, their tokens, sessions and invitation go at once', async () => {
    const cookie = await owner()
    // Two with the same label: only the chosen one goes.
    const friend = await enterAs('friend', await invite(cookie))
    const [first] = (await list(cookie)).invitations
    const otherCode = await invite(cookie)
    const other = await enterAs('other', otherCode)
    // A second device of the same person.
    const phone = await enterAs('friend')

    expect((await withdraw(cookie, first.id)).status).toBe(204)

    const after = await list(cookie)
    expect(after.seats).toEqual({ people: 1, pending: 0, max: 5 })
    expect(after.invitations).toHaveLength(1)
    expect(after.invitations[0].id).not.toBe(first.id)
    const { rows } = await pool.query('select spotify_id from users order by spotify_id')
    expect(rows).toEqual([{ spotify_id: 'other' }, { spotify_id: 'owner-id' }])
    expect(await count('spotify_tokens')).toBe(2)
    expect(await count('web_sessions')).toBe(2)
    for (const session of [friend.cookie, phone.cookie]) {
      expect((await call('/api/me', { cookie: session })).status).toBe(401)
    }
    expect((await call('/api/me', { cookie: other.cookie })).status).toBe(200)
    expect((await enterAs('friend')).to).toBe('/entrar?estado=sin-invitacion')
    expect((await enterAs('friend', await invite(cookie))).to).toBe('/')
  })

  it('deletes nothing else when the withdrawal is repeated, also at once', async () => {
    const cookie = await owner()
    await enterAs('friend', await invite(cookie))
    const [used] = (await list(cookie)).invitations
    await enterAs('other', await invite(cookie, 'Otra'))

    const twice = await Promise.all([withdraw(cookie, used.id), withdraw(cookie, used.id)])

    expect(twice.map((response) => response.status).sort()).toEqual([204, 409])
    expect((await withdraw(cookie, used.id)).status).toBe(409)
    expect(await count('users')).toBe(2)
    expect(await count('invitations')).toBe(1)
  })

  it('withdraws nothing from an invitation that is not in use', async () => {
    const cookie = await owner()
    await invite(cookie)
    const [pending] = (await list(cookie)).invitations

    expect((await withdraw(cookie, pending.id)).status).toBe(409)
    expect((await withdraw(cookie, 'not-an-id')).status).toBe(404)

    const friend = await enterAs('friend', await invite(cookie, 'Otra'))
    const used = (await list(cookie)).invitations.find((i: { status: string }) => i.status === 'used')
    await call('/api/me', { method: 'DELETE', cookie: friend.cookie })
    expect((await withdraw(cookie, used.id)).status).toBe(409)
    expect(await count('invitations')).toBe(2)
  })

  it('never withdraws the owner, even with an invitation that points to them', async () => {
    const cookie = await owner()
    await invite(cookie)
    // No path of the app leaves this: the guard is for data that should not exist.
    await pool.query('update invitations set used_at = now(), user_id = (select id from users)')
    const [entry] = (await list(cookie)).invitations

    expect((await withdraw(cookie, entry.id)).status).toBe(409)

    expect((await call('/api/me', { cookie })).status).toBe(200)
    expect(await count('invitations')).toBe(1)
  })

  it.each([
    ['GET', '/api/invitations'],
    ['POST', '/api/invitations'],
    ['POST', '/api/invitations/00000000-0000-4000-8000-000000000000/revoke'],
    ['DELETE', '/api/invitations/00000000-0000-4000-8000-000000000000'],
    ['POST', '/api/invitations/00000000-0000-4000-8000-000000000000/withdraw'],
    ['POST', '/api/invitations/00000000-0000-4000-8000-000000000000/registered'],
  ])('leaves %s %s to the owner', async (method, path) => {
    const friend = await enterAs('friend', await invite(await owner()))

    expect((await call(path, { method })).status).toBe(401)
    expect((await call(path, { method, cookie: friend.cookie })).status).toBe(403)
    expect(await count('invitations')).toBe(1)
  })

  describe('an account that Spotify does not admit', () => {
    const registered = (cookie: string, id: string) =>
      call(`/api/invitations/${id}/registered`, { method: 'POST', cookie })
    const me = async (cookie: string) => (await call('/api/me', { cookie })).body

    async function fail(reason: 'not_registered' | 'unavailable', code?: string) {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      failure = new MusicServiceError(reason, 'Spotify answered 403')
      const { to } = await enterAs('friend', code)
      failure = undefined
      return to
    }

    it('is noted on its pending invitation, which stays good, with the last attempt', async () => {
      const cookie = await owner()
      // Two with the same label: only the one tried is noted.
      const code = await invite(cookie)
      await invite(cookie)

      expect(await fail('not_registered', code)).toBe('/entrar?estado=sin-alta')
      await pool.query("update invitations set rejected_at = '2020-01-01' where rejected_at is not null")
      await fail('not_registered', code)

      const { invitations: entries } = await list(cookie)
      const noted = entries.filter((entry: { rejectedAt: string | null }) => entry.rejectedAt)
      expect(noted).toHaveLength(1)
      expect(noted[0].status).toBe('pending')
      expect(Date.parse(noted[0].rejectedAt)).toBeGreaterThan(Date.now() - 60_000)
      expect(await me(cookie)).toEqual({ role: 'owner', waiting: 1 })
      expect((await check(code)).body.status).toBe('valid')
    })

    it('is cleared by the owner once, and comes back if refused again', async () => {
      const cookie = await owner()
      const code = await invite(cookie)
      await fail('not_registered', code)
      const [entry] = (await list(cookie)).invitations

      expect((await registered(cookie, entry.id)).status).toBe(204)
      expect((await registered(cookie, entry.id)).status).toBe(409)
      expect((await registered(cookie, 'x')).status).toBe(404)
      expect(await me(cookie)).toEqual({ role: 'owner', waiting: 0 })
      expect((await list(cookie)).invitations[0].rejectedAt).toBeNull()

      await fail('not_registered', code)
      expect(await me(cookie)).toEqual({ role: 'owner', waiting: 1 })
    })

    it.each([
      ['the person gets in', async (code: string) => void (await enterAs('friend', code))],
      ['it expires', async () => void (await expire())],
      ['it is revoked', async () => void (await pool.query('update invitations set revoked_at = now()'))],
    ])('stops counting when %s', async (_case, end) => {
      const cookie = await owner()
      const code = await invite(cookie)
      await fail('not_registered', code)

      await end(code)

      expect(await me(cookie)).toEqual({ role: 'owner', waiting: 0 })
      const [entry] = (await list(cookie)).invitations
      expect(entry.rejectedAt).toBeNull()
      expect((await registered(cookie, entry.id)).status).toBe(409)
    })

    it.each([
      ['there is no link', 'not_registered', () => undefined],
      ['the link is another', 'not_registered', () => 'unknown'],
      ['Spotify fails otherwise', 'unavailable', (code: string) => code],
    ] as const)('notes nothing when %s', async (_case, reason, sent) => {
      const code = await invite(await owner())

      await fail(reason, sent(code))

      expect((await pool.query('select rejected_at from invitations')).rows).toEqual([{ rejected_at: null }])
    })

    it.each(['revoked_at = now()', 'expires_at = now()'])('notes nothing on a link with %s', async (change) => {
      const code = await invite(await owner())
      spotifyId = 'friend'
      failure = new MusicServiceError('not_registered', 'Spotify answered 403')
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const { state, cookie } = await startLogin(code)
      await pool.query(`update invitations set ${change}`)

      await call(`/api/auth/callback?code=abc&state=${state}`, { cookie })

      expect((await pool.query('select rejected_at from invitations')).rows).toEqual([{ rejected_at: null }])
    })

    it('tells the person the same when it cannot be noted', async () => {
      const code = await invite(await owner())
      await pool.query('alter table invitations add constraint no_notes check (rejected_at is null)')
      try {
        expect(await fail('not_registered', code)).toBe('/entrar?estado=sin-alta')
      } finally {
        await pool.query('alter table invitations drop constraint no_notes')
      }
    })
  })

  it('turns an invited person into the owner, and asks the former one for a link', async () => {
    const cookie = await owner()
    await enterAs('friend', await invite(cookie))
    await enterAs('other', await invite(cookie, 'Otra'))
    base = await listen(
      createApp(pool, { auth: loadConfig({ ...env, OWNER_SPOTIFY_ID: 'friend' }).auth, music }),
    )

    expect((await enterAs('owner-id')).to).toBe('/entrar?estado=sin-invitacion')
    const friend = await enterAs('friend')

    expect((await call('/api/me', { cookie: friend.cookie })).body).toEqual({ role: 'owner', waiting: 0 })
    expect((await list(friend.cookie)).invitations.map((i: { label: string }) => i.label)).toEqual(['Otra'])
    const { rows } = await pool.query('select spotify_id, role from users order by role')
    expect(rows).toEqual([
      { spotify_id: 'other', role: 'member' },
      { spotify_id: 'friend', role: 'owner' },
    ])
    expect((await enterAs('owner-id', await invite(friend.cookie))).to).toBe('/')
  })

  it('limits the checks of links on their own counter', async () => {
    for (let attempt = 0; attempt < 10; attempt++) expect((await check('x')).status).toBe(200)

    const eleventh = await check('x')

    expect(eleventh.status).toBe(429)
    expect(Number(eleventh.headers.get('retry-after'))).toBeGreaterThan(590)
    expect((await startLogin()).response.status).toBe(200)
  })

  it.each(['/api/auth/login', '/api/auth/invitation'])(
    'refuses a large or broken body on %s without logging it',
    async (path) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})

      const large = await call(path, { method: 'POST', json: { invitation: 'x'.repeat(2000) } })
      const broken = await call(path, { method: 'POST', json: '{"invitation": secret-code}' })

      expect(large.status).toBe(413)
      expect(broken.status).toBe(400)
      expect(log.mock.calls.join()).not.toContain('secret')
    },
  )
})
