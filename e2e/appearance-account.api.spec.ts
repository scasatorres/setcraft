// Acceptance criteria of the visual refresh, slice 5: the appearance saved in the account.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const ME = `${WEB}/api/me`
const URL_APPEARANCE = `${WEB}/api/me/appearance`
const me = async (request: APIRequestContext) => (await (await request.get(ME)).json()) as { theme?: unknown; glass?: unknown }
const patch = (request: APIRequestContext, data: unknown, headers: Record<string, string> = origin) =>
  request.patch(URL_APPEARANCE, { headers, data: data as object })
const saved = () => sql('select role, theme, glass from users order by role')

test('a choice is kept in the account, for every device, until it is taken back', async ({ request }) => {
  await signIn(request)
  expect(await me(request), 'no choice: follows the system').not.toHaveProperty('theme')
  expect(await me(request)).not.toHaveProperty('glass')

  const response = await patch(request, { theme: 'dark', glass: false })
  expect(response.status()).toBe(204)
  const other = await playwright.newContext()
  await signIn(other)
  expect(await me(other)).toMatchObject({ theme: 'dark', glass: false })

  expect((await patch(other, { theme: null, glass: true })).status()).toBe(204)
  expect(await me(request)).toMatchObject({ glass: true })
  expect(await me(request)).not.toHaveProperty('theme')

  expect((await patch(request, { theme: null, glass: null })).status()).toBe(204)
  expect(await saved()).toEqual([{ role: 'owner', theme: null, glass: null }])
  await other.dispose()
})

test('without a session nothing is read or saved', async ({ request }) => {
  const owner = await ownerApi()
  expect((await patch(owner, { theme: 'light', glass: true })).status()).toBe(204)

  expect((await patch(request, { theme: 'dark', glass: false })).status()).toBe(401)
  expect((await request.get(ME)).status()).toBe(401)
  expect(await saved()).toEqual([{ role: 'owner', theme: 'light', glass: true }])

  // A session that was closed counts as none.
  const before = await owner.storageState()
  expect((await owner.post(`${WEB}/api/auth/logout`, { headers: origin })).status()).toBe(204)
  const stale = await playwright.newContext({ storageState: before })
  expect((await patch(stale, { theme: 'dark', glass: false })).status()).toBe(401)
  expect(await saved()).toEqual([{ role: 'owner', theme: 'light', glass: true }])
  await stale.dispose()
  await owner.dispose()
})

test('each user changes only their own appearance', async ({ request }) => {
  const owner = await ownerApi()
  await spotifyMode({ user: 'one' })
  expect(await enter(request, (await invite(owner, 'Marta')).code)).not.toContain('estado=')

  expect((await patch(owner, { theme: 'light', glass: true })).status()).toBe(204)
  expect((await patch(request, { theme: 'dark', glass: false })).status()).toBe(204)
  const [mine] = await sql("select id from users where role = 'owner'")
  for (const extra of [{ id: mine!.id }, { userId: mine!.id }, { role: 'owner' }]) {
    expect((await patch(request, { theme: 'dark', glass: false, ...extra })).status(), JSON.stringify(extra)).toBe(400)
  }

  expect(await me(owner)).toMatchObject({ theme: 'light', glass: true })
  expect(await me(request)).toMatchObject({ theme: 'dark', glass: false })
  expect(await saved()).toEqual([
    { role: 'member', theme: 'dark', glass: false },
    { role: 'owner', theme: 'light', glass: true },
  ])
  await owner.dispose()
})

test('refuses another origin and whatever is not a valid change', async ({ request }) => {
  await signIn(request)
  expect((await patch(request, { theme: 'light', glass: true })).status()).toBe(204)
  const valid = { theme: 'dark', glass: false }

  const foreign: Record<string, string>[] = [{}, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `${WEB}.evil.example` }]
  for (const headers of foreign) {
    expect((await patch(request, valid, headers)).status(), JSON.stringify(headers)).toBe(403)
  }
  const invalid: unknown[] = [
    {},
    { colour: 'dark' },
    { theme: 'dark', colour: 'red' },
    { theme: 'system', glass: null },
    { theme: 'DARK', glass: null },
    { theme: '', glass: null },
    { theme: 1, glass: null },
    { theme: 'dark', glass: 'false' },
    { theme: 'dark', glass: 0 },
    [valid],
  ]
  for (const data of invalid) {
    expect((await patch(request, data)).status(), JSON.stringify(data)).toBe(400)
  }
  for (const [type, data, status] of [
    ['application/json', '{"theme":', 400],
    ['application/json', 'null', 400],
    ['text/plain', JSON.stringify(valid), 400],
    ['application/x-www-form-urlencoded', 'theme=dark&glass=false', 400],
    ['application/json', JSON.stringify({ ...valid, pad: 'x'.repeat(200_000) }), 413],
  ] as const) {
    const response = await request.patch(URL_APPEARANCE, {
      headers: { ...origin, 'content-type': type },
      data: Buffer.from(data),
    })
    expect(response.status(), `${type} ${data.slice(0, 30)}`).toBe(status)
  }
  expect(await saved()).toEqual([{ role: 'owner', theme: 'light', glass: true }])

  // Only the field sent changes.
  expect((await patch(request, { theme: 'dark' })).status()).toBe(204)
  expect(await saved()).toEqual([{ role: 'owner', theme: 'dark', glass: true }])
  expect((await patch(request, { glass: false })).status()).toBe(204)
  expect(await saved()).toEqual([{ role: 'owner', theme: 'dark', glass: false }])
})

test('deleting the account deletes the appearance with it', async ({ request }) => {
  await signIn(request)
  expect((await patch(request, { theme: 'dark', glass: false })).status()).toBe(204)

  expect((await request.delete(ME, { headers: origin })).status()).toBe(204)
  expect(await saved()).toEqual([])
  await signIn(request)

  expect(await me(request)).not.toHaveProperty('theme')
  expect(await me(request)).not.toHaveProperty('glass')
})
