import { spawn } from 'node:child_process'
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { SPOTIFY, testDatabaseUrl, WEB } from './env'
import { count, expect, origin, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const list = async (owner: APIRequestContext) => (await owner.get(`${WEB}/api/invitations`)).json()
const taken = async (owner: APIRequestContext) => {
  const { seats } = await list(owner)
  return seats.people + seats.pending
}
const create = (owner: APIRequestContext, data: unknown) =>
  owner.post(`${WEB}/api/invitations`, { headers: origin, data: data as object })
const check = async (request: APIRequestContext, invitation: string) =>
  (await request.post(`${WEB}/api/auth/invitation`, { headers: origin, data: { invitation } })).json()
const members = async () => Number((await sql("select count(*) as n from users where role = 'member'"))[0]!.n)

async function friend(user = 'friend-id') {
  const context = await playwright.newContext()
  await spotifyMode({ user })
  return context
}

test('1: the label takes 1 to 40 characters and the list never gives the link back', async () => {
  const owner = await ownerApi()
  for (const data of [{}, { label: '' }, { label: '    ' }, { label: 'a'.repeat(41) }, { label: 5 }]) {
    expect((await create(owner, data)).status(), JSON.stringify(data)).toBe(400)
  }
  expect(await count('invitations')).toBe(0)

  const short = await invite(owner, 'a')
  const long = await invite(owner, 'b'.repeat(40))

  expect(short.link).toBe(`${WEB}/invitacion#${short.code}`)
  const listed = JSON.stringify(await list(owner))
  for (const { code } of [short, long]) expect(listed).not.toContain(code)
})

test('4: a link lasts 7 days, and each state is told apart and lets nobody in', async () => {
  const owner = await ownerApi()
  const { code } = await invite(owner)
  const [row] = await sql('select extract(epoch from expires_at - created_at) / 86400 as days from invitations')
  expect(Number(row!.days)).toBeCloseTo(7, 3)

  const cases = [
    ['expired', 'caducada', "update invitations set expires_at = now() - interval '1 second'"],
    ['revoked', 'anulada', "update invitations set revoked_at = now(), expires_at = now() + interval '1 day'"],
    ['invalid', 'invalido', 'delete from invitations'],
  ] as const
  for (const [status, state, change] of cases) {
    await sql(change)
    const person = await friend()
    expect(await check(person, code)).toEqual({ status })
    expect(await enter(person, code)).toContain(`estado=${state}`)
    expect((await person.get(`${WEB}/api/me`)).status()).toBe(401)
    await person.dispose()
  }
  expect(await members()).toBe(0)
})

test('2, 3, 4, 7: a link lets one person in once, who returns without it', async () => {
  const owner = await ownerApi()
  const first = await invite(owner)
  const second = await invite(owner, 'Otra')

  const stranger = await friend('stranger-id')
  expect(await enter(stranger)).toContain('estado=sin-invitacion')
  expect(await members()).toBe(0)

  const person = await friend()
  expect(await enter(person, first.code)).not.toContain('estado=')
  expect((await (await person.get(`${WEB}/api/me`)).json()).role).toBe('member')
  expect((await list(owner)).invitations.map((i: { status: string }) => i.status).sort()).toEqual(['pending', 'used'])

  // Returns without a link, with their own used one and with an unused one.
  for (const code of [undefined, first.code, second.code]) {
    const again = await friend()
    expect(await enter(again, code), String(code)).not.toContain('estado=')
    await again.dispose()
  }
  expect((await check(person, second.code)).status).toBe('valid')
  // The owner does not spend it either.
  const again = await friend('owner-id')
  expect(await enter(again, second.code)).not.toContain('estado=')
  expect((await check(person, second.code)).status).toBe('valid')

  const other = await friend('other-id')
  expect(await enter(other, first.code)).toContain('estado=usada')
  expect(await members()).toBe(1)
})

test('5: two simultaneous uses of one link create one user', async () => {
  const owner = await ownerApi()
  for (let round = 0; round < 3; round++) {
    await sql("delete from invitations; delete from users where role = 'member'; delete from usage_counters")
    const { code } = await invite(owner)
    // The logins go one after the other: what must coincide is the use of the link.
    const logins = []
    for (const user of ['one', 'two']) {
      const context = await playwright.newContext()
      const login = await context.post(`${WEB}/api/auth/login`, { headers: origin, data: { invitation: code } })
      expect(login.status(), await login.text()).toBe(200)
      const authorize = await context.get((await login.json()).url, { maxRedirects: 0 })
      const callback = new URL(authorize.headers().location!)
      callback.searchParams.set('code', `user:${user}-${round}`)
      logins.push({ context, callback })
    }

    const answers = await Promise.all(
      logins.map(({ context, callback }) => context.get(callback.href, { maxRedirects: 0 })),
    )

    const locations = answers.map((answer) => answer.headers().location!)
    expect(locations.filter((location) => location.includes('estado=usada')), locations.join()).toHaveLength(1)
    expect(await members()).toBe(1)
    await Promise.all(logins.map(({ context }) => context.dispose()))
  }
})

test('6: never more than 5 seats, and revoking or expiring frees one', async () => {
  const owner = await ownerApi()
  const person = await friend()
  expect(await enter(person, (await invite(owner)).code)).not.toContain('estado=')

  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => create(owner, { label: `p${i}` })))

  expect(answers.filter((a) => a.ok())).toHaveLength(4)
  for (const a of answers.filter((a) => !a.ok())) expect(a.status()).toBe(409)
  expect(await taken(owner)).toBe(5)

  const pending = (await list(owner)).invitations.filter((i: { status: string }) => i.status === 'pending')
  expect((await owner.post(`${WEB}/api/invitations/${pending[0].id}/revoke`, { headers: origin })).ok()).toBe(true)
  expect(await taken(owner)).toBe(4)
  await invite(owner)
  expect((await create(owner, { label: 'x' })).status()).toBe(409)

  await sql(`update invitations set expires_at = now() - interval '1 second' where id = '${pending[1].id}'`)
  expect(await taken(owner)).toBe(4)
  await invite(owner)
  expect((await create(owner, { label: 'x' })).status()).toBe(409)
})

test('8: a failure at Spotify does not spend the link, which works on the retry', async () => {
  const owner = await ownerApi()
  const { code } = await invite(owner)
  const failures = [
    [{ profileStatus: 500 }, 'no-disponible'],
    [{ profileStatus: 403 }, 'sin-alta'],
    [{ deny: true }, 'denegado'],
  ] as const
  for (const [mode, state] of failures) {
    const person = await friend()
    await spotifyMode({ user: 'friend-id', ...mode })
    expect(await enter(person, code)).toContain(`estado=${state}`)
    expect((await check(person, code)).status).toBe('valid')
    expect(await members()).toBe(0)
    await person.dispose()
  }
  const person = await friend()
  expect(await enter(person, code)).not.toContain('estado=')
  expect(await members()).toBe(1)
})

test('9: an invited person and an anonymous one cannot use the invitation API', async () => {
  const owner = await ownerApi()
  const { code } = await invite(owner)
  const person = await friend()
  await enter(person, (await invite(owner, 'Amiga')).code)
  const [{ id }] = (await list(owner)).invitations
  const anonymous = await playwright.newContext()

  for (const [context, status] of [[person, 403], [anonymous, 401]] as const) {
    for (const response of [
      await context.get(`${WEB}/api/invitations`),
      await create(context, { label: 'x' }),
      await context.post(`${WEB}/api/invitations/${id}/revoke`, { headers: origin }),
      await context.delete(`${WEB}/api/invitations/${id}`, { headers: origin }),
    ]) {
      expect(response.status(), response.url()).toBe(status)
    }
  }
  expect(await count('invitations')).toBe(2)
  expect((await check(person, code)).status).toBe('valid')
})

test('10: after deleting their data the label stays as left, the seat is free and the ID is gone', async () => {
  const owner = await ownerApi()
  const { code } = await invite(owner)
  const person = await friend('friend-to-forget')
  await enter(person, code)
  expect(await taken(owner)).toBe(1)

  expect((await person.delete(`${WEB}/api/me`, { headers: origin })).status()).toBe(204)

  expect((await list(owner)).invitations).toMatchObject([{ label: 'Lucía', status: 'left' }])
  expect(await taken(owner)).toBe(0)
  for (const { table_name } of await sql("select table_name from information_schema.tables where table_schema = 'public'")) {
    expect(JSON.stringify(await sql(`select * from "${table_name}"`)), String(table_name)).not.toContain('friend-to-forget')
  }
  const again = await friend('friend-to-forget')
  expect(await enter(again, code)).toContain('estado=usada')
  expect(await members()).toBe(0)
})

test('11: the plain code is in no table and in no server log', async () => {
  // Its own server, to read everything it writes.
  const port = 3109
  const api = `http://127.0.0.1:${port}`
  const server = spawn('node', ['scripts/serve-function.mjs'], {
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: testDatabaseUrl(),
      SPOTIFY_CLIENT_ID: 'fake',
      OWNER_SPOTIFY_ID: 'owner-id',
      APP_SECRET: 'fictitious-secret-only-for-browser-tests',
      PUBLIC_URL: WEB,
      SPOTIFY_ACCOUNTS_URL: SPOTIFY,
      SPOTIFY_API_URL: SPOTIFY,
    },
  })
  let logs = ''
  server.stdout.on('data', (chunk) => (logs += chunk))
  server.stderr.on('data', (chunk) => (logs += chunk))
  try {
    await expect.poll(() => fetch(`${api}/api/health`).then((r) => r.ok, () => false)).toBe(true)
    const owner = await ownerApi()
    const { code } = await invite(owner)
    const person = await friend()
    const post = (path: string, data: string) =>
      person.post(`${api}/api/auth/${path}`, { headers: { ...origin, 'content-type': 'application/json' }, data })

    expect((await post('invitation', JSON.stringify({ invitation: code }))).status()).toBe(200)
    // Broken bodies, which a careless error handler would print.
    for (const path of ['invitation', 'login']) await post(path, `{"invitation":"${code}"`)
    for (const profileStatus of [500, 200]) {
      await spotifyMode({ user: 'friend-id', profileStatus })
      const login = await post('login', JSON.stringify({ invitation: code }))
      const authorize = await person.get((await login.json()).url, { maxRedirects: 0 })
      const callback = new URL(authorize.headers().location!)
      await person.get(`${api}${callback.pathname}${callback.search}`, { maxRedirects: 0 })
      expect(authorize.url() + authorize.headers().location).not.toContain(code)
    }
    expect(await members()).toBe(1)

    for (const { table_name } of await sql("select table_name from information_schema.tables where table_schema = 'public'")) {
      const rows = JSON.stringify(await sql(`select * from "${table_name}"`))
      for (const form of [code, Buffer.from(code).toString('hex'), Buffer.from(code).toString('base64')]) {
        expect(rows, String(table_name)).not.toContain(form)
      }
    }
    expect(logs).not.toContain(code)
  } finally {
    server.kill()
  }
})

test('5: simultaneous logins from one address are all answered', async ({ request }) => {
  const statuses: number[] = []
  for (let round = 0; round < 20; round++) {
    await sql('delete from usage_counters')
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => request.post(`${WEB}/api/auth/login`, { headers: origin })),
    )
    statuses.push(...answers.map((answer) => answer.status()))
  }
  expect(statuses.filter((status) => status !== 200)).toEqual([])
})
