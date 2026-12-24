import { createHash } from 'node:crypto'
import { request as playwright, type APIRequestContext, type APIResponse } from '@playwright/test'
import { API_AHEAD, WEB, WEB_WITHOUT_SPOTIFY } from './env'
import { count, expect, origin, signIn, spotifyMode, sql, startLogin, test } from './helpers'

const DAY = 24 * 60 * 60
const sessionCookie = async (request: APIRequestContext) =>
  (await request.storageState()).cookies.find((cookie) => cookie.name === 'setcraft_session')

async function expectNoSession(request: APIRequestContext, response: APIResponse) {
  expect(response.status()).toBeLessThan(400)
  expect(await sessionCookie(request)).toBeUndefined()
  expect((await request.get(`${WEB}/api/me`)).status()).toBe(401)
  expect(await count('web_sessions')).toBe(0)
}

test('1: the owner gets a session that keeps working', async ({ request }) => {
  await signIn(request)

  for (let reload = 0; reload < 2; reload++) {
    expect((await request.get(`${WEB}/api/me`)).status()).toBe(200)
  }
  expect(await count('users')).toBe(1)
})

test('2: another account needs an invitation and no user is created', async ({ request }) => {
  await spotifyMode({ user: 'stranger-id' })

  const response = await signIn(request)

  expect(response.headers().location).toContain('sin-invitacion')
  await expectNoSession(request, response)
  for (const table of ['users', 'spotify_tokens']) expect(await count(table)).toBe(0)
})

const tampered: [string, (callback: URL) => void][] = [
  ['an altered state', (url) => url.searchParams.set('state', `${url.searchParams.get('state')}x`)],
  ['an empty state', (url) => url.searchParams.set('state', '')],
  ['a repeated state', (url) => url.searchParams.append('state', 'other')],
  ['no state', (url) => url.searchParams.delete('state')],
  ['no code', (url) => url.searchParams.delete('code')],
]

for (const [name, tamper] of tampered) {
  test(`3: opens no session with ${name}`, async ({ request }) => {
    const { callback } = await startLogin(request)
    tamper(callback)

    const response = await request.get(callback.href, { maxRedirects: 0 })

    expect(response.headers().location).toMatch(/\/entrar\?estado=/)
    await expectNoSession(request, response)
  })
}

test('3: opens no session from a browser that did not start the login', async ({ request }) => {
  const { callback } = await startLogin(request)
  const other = await playwright.newContext()

  const response = await other.get(callback.href, { maxRedirects: 0 })

  expect(response.headers().location).toMatch(/\/entrar\?estado=/)
  await expectNoSession(other, response)
  await other.dispose()
})

test('3: opens no session with the state of another login', async ({ request }) => {
  const other = await playwright.newContext()
  const foreign = await startLogin(other)
  const { callback } = await startLogin(request)
  callback.searchParams.set('state', foreign.callback.searchParams.get('state')!)

  const response = await request.get(callback.href, { maxRedirects: 0 })

  await expectNoSession(request, response)
  await other.dispose()
})

test('3: opens no session once the login has expired', async ({ request }) => {
  // The control: the server with the clock ahead completes a login it started itself.
  const onAhead = (url: URL) => `${API_AHEAD}${url.pathname}${url.search}`
  const cookieOf = (response: APIResponse) =>
    response.headers()['set-cookie']!.split(';')[0]!
  const started = await request.post(`${API_AHEAD}/api/auth/login`, { headers: origin })
  const authorize = await request.get((await started.json()).url, { maxRedirects: 0 })
  const control = await request.get(onAhead(new URL(authorize.headers().location!)), {
    headers: { cookie: cookieOf(started) },
    maxRedirects: 0,
  })
  expect(control.headers()['set-cookie']).toContain('setcraft_session=')
  await sql('delete from users')

  const { response: login, callback } = await startLogin(request)
  const response = await request.get(onAhead(callback), {
    headers: { cookie: cookieOf(login) },
    maxRedirects: 0,
  })

  expect(response.headers().location).toMatch(/\/entrar\?estado=/)
  expect(response.headers()['set-cookie'] ?? '').not.toContain('setcraft_session=')
  expect(await count('web_sessions')).toBe(0)
})

test('3: opens no session when the permission is denied', async ({ request }) => {
  await spotifyMode({ deny: true })

  const response = await signIn(request)

  expect(response.headers().location).toContain('denegado')
  await expectNoSession(request, response)
})

test('3: opens no session when Spotify fails to give the profile', async ({ request }) => {
  await spotifyMode({ profileStatus: 500 })

  const response = await signIn(request)

  await expectNoSession(request, response)
})

test('4: no response or readable cookie holds Spotify tokens; the database hides them', async ({ request }) => {
  const { response: login, callback } = await startLogin(request)
  const back = await request.get(callback.href, { maxRedirects: 0 })
  const me = await request.get(`${WEB}/api/me`)
  const secrets = ['fake-access-token', 'fake-refresh-token'].flatMap((token) => [
    token,
    Buffer.from(token).toString('base64').replace(/=+$/, ''),
    Buffer.from(token).toString('hex'),
  ])
  const cookies = (await request.storageState()).cookies
  const visible = [
    ...(await Promise.all(
      [login, back, me].map(async (r) => JSON.stringify(r.headersArray()) + (await r.text())),
    )),
    JSON.stringify(cookies),
  ].join()
  for (const secret of secrets) expect(visible).not.toContain(secret)
  for (const cookie of cookies) expect(cookie.httpOnly, cookie.name).toBe(true)

  const tokens = await sql('select * from spotify_tokens')
  expect(tokens).toHaveLength(1)
  for (const secret of secrets) expect(JSON.stringify(tokens)).not.toContain(secret)

  const id = (await sessionCookie(request))!.value
  const sessions = await sql('select * from web_sessions')
  expect(sessions).toHaveLength(1)
  expect(JSON.stringify(sessions)).not.toContain(id)
  expect(JSON.stringify(sessions)).not.toContain(Buffer.from(id).toString('hex'))
  expect(sessions[0]!.id_hash).not.toBe(createHash('md5').update(id).digest('hex'))
})

test('5: signing out invalidates the cookie on the server, only for that device', async ({ request }) => {
  await signIn(request)
  const stolen = `setcraft_session=${(await sessionCookie(request))!.value}`
  const other = await playwright.newContext()
  await signIn(other)

  expect((await request.post(`${WEB}/api/auth/logout`, { headers: origin })).status()).toBe(204)

  const anonymous = await playwright.newContext()
  expect((await anonymous.get(`${WEB}/api/me`, { headers: { cookie: stolen } })).status()).toBe(401)
  expect((await other.get(`${WEB}/api/me`)).status()).toBe(200)
  await anonymous.dispose()
  await other.dispose()
})

test('5: deleting the data leaves no row of the user and closes every device', async ({ request }) => {
  await signIn(request)
  const other = await playwright.newContext()
  await signIn(other)

  expect((await request.delete(`${WEB}/api/me`, { headers: origin })).status()).toBe(204)

  const tables = await sql(
    "select table_name from information_schema.tables where table_schema = 'public' and table_name <> 'usage_counters'",
  )
  expect(tables.length).toBeGreaterThanOrEqual(3)
  for (const { table_name } of tables) expect(await count(String(table_name)), String(table_name)).toBe(0)
  expect((await other.get(`${WEB}/api/me`)).status()).toBe(401)
  await other.dispose()
})

test('6: a session idle for 30 days stops working, and use renews it', async ({ request }) => {
  await signIn(request)
  const left = async () =>
    Number((await sql('select extract(epoch from expires_at - now()) as s from web_sessions'))[0]!.s) / DAY
  expect(await left()).toBeGreaterThan(29.9)
  expect(await left()).toBeLessThanOrEqual(30)

  await sql("update web_sessions set expires_at = now() + interval '1 minute'")
  expect((await request.get(`${WEB}/api/me`)).status()).toBe(200)
  expect(await left()).toBeGreaterThan(29.9)

  await sql("update web_sessions set expires_at = now() - interval '1 second'")
  expect((await request.get(`${WEB}/api/me`)).status()).toBe(401)
})

test('6: the cookie of a session in use does not die 30 days after signing in', async ({ request }) => {
  const maxAge = (response: APIResponse) =>
    Number(/setcraft_session=[^\n]*?Max-Age=(\d+)/i.exec(response.headers()['set-cookie'] ?? '')?.[1] ?? 0)
  const login = await signIn(request)

  const use = await request.get(`${WEB}/api/me`)

  // Either use sends the cookie again, or the first one already outlives any renewal.
  expect(Math.max(maxAge(use), maxAge(login) > 31 * DAY ? maxAge(login) : 0)).toBeGreaterThanOrEqual(30 * DAY - 60)
})

for (const foreign of ['https://evil.example', 'null', `${WEB}.evil.example`, 'http://127.0.0.1:9999']) {
  test(`7: refuses writes from origin ${foreign}`, async ({ request }) => {
    await signIn(request)
    const headers = { origin: foreign }

    for (const response of [
      await request.post(`${WEB}/api/auth/login`, { headers }),
      await request.post(`${WEB}/api/auth/logout`, { headers }),
      await request.delete(`${WEB}/api/me`, { headers }),
    ]) {
      expect(response.status(), response.url()).toBe(403)
    }
    expect((await request.get(`${WEB}/api/me`)).status()).toBe(200)
    expect(await count('users')).toBe(1)
  })
}

test('7: the 11th login in 10 minutes answers 429 with Retry-After', async ({ request }) => {
  for (let attempt = 1; attempt <= 10; attempt++) {
    expect((await request.post(`${WEB}/api/auth/login`, { headers: origin })).status()).toBe(200)
  }

  const response = await request.post(`${WEB}/api/auth/login`, { headers: origin })

  expect(response.status()).toBe(429)
  const wait = Number(response.headers()['retry-after'])
  expect(wait).toBeGreaterThan(0)
  expect(wait).toBeLessThanOrEqual(600)

  await sql("update usage_counters set window_start = window_start - interval '10 minutes'")
  expect((await request.post(`${WEB}/api/auth/login`, { headers: origin })).status()).toBe(200)
})

test('8: without Spotify settings the health check is 200 and login is unavailable', async ({ request }) => {
  const health = await request.get(`${WEB_WITHOUT_SPOTIFY}/api/health`)
  expect(health.status()).toBe(200)

  const login = await request.post(`${WEB_WITHOUT_SPOTIFY}/api/auth/login`, {
    headers: { origin: WEB_WITHOUT_SPOTIFY },
  })
  expect(login.status()).toBe(503)
})
