// Withdrawing an access, seen from outside the app: two cookie jars, the API and the tables.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { count, expect, origin, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

const list = async (owner: APIRequestContext) => (await owner.get(`${WEB}/api/invitations`)).json()
const withdraw = (context: APIRequestContext, id: string, headers: Record<string, string> = origin) =>
  context.post(`${WEB}/api/invitations/${id}/withdraw`, { headers })
const me = async (context: APIRequestContext) => (await context.get(`${WEB}/api/me`)).status()
const everything = async () => [
  await count('users'),
  await count('spotify_tokens'),
  await count('web_sessions'),
  await count('invitations'),
]

async function join(owner: APIRequestContext, user: string, label: string) {
  const { code } = await invite(owner, label)
  const context = await playwright.newContext()
  await spotifyMode({ user })
  expect(await enter(context, code)).not.toContain('estado=')
  const invitations = (await list(owner)).invitations as { id: string; label: string }[]
  return { context, code, id: invitations.find((i) => i.label === label)!.id }
}

async function returning(user: string, code?: string) {
  const context = await playwright.newContext()
  await spotifyMode({ user })
  return { context, to: await enter(context, code) }
}

test('1, 2: everything of that person goes, and they need another invitation to come back', async () => {
  const owner = await ownerApi()
  const friend = await join(owner, 'friend-to-withdraw', 'Lucía')
  const phone = await returning('friend-to-withdraw')
  const other = await join(owner, 'other-id', 'Otra')
  const before = await everything()

  expect((await withdraw(owner, friend.id)).status()).toBe(204)

  // One user, one token set, two sessions and one invitation less: nothing of anybody else.
  expect(await everything()).toEqual([before[0]! - 1, before[1]! - 1, before[2]! - 2, before[3]! - 1])
  for (const { table_name } of await sql("select table_name from information_schema.tables where table_schema = 'public'")) {
    expect(JSON.stringify(await sql(`select * from "${table_name}"`)), String(table_name)).not.toContain('friend-to-withdraw')
  }
  const after = await list(owner)
  expect(after.seats).toMatchObject({ people: 1, pending: 0 })
  expect(after.invitations.map((i: { label: string }) => i.label)).toEqual(['Otra'])
  expect(await me(friend.context)).toBe(401)
  expect(await me(phone.context)).toBe(401)
  expect(await me(other.context)).toBe(200)
  expect(await me(owner)).toBe(200)

  for (const code of [undefined, friend.code, other.code]) {
    const again = await returning('friend-to-withdraw', code)
    expect(again.to, String(code)).toContain('estado=')
    expect(await me(again.context)).toBe(401)
  }
  const invited = await returning('friend-to-withdraw', (await invite(owner, 'De nuevo')).code)
  expect(invited.to).not.toContain('estado=')
  expect(await me(invited.context)).toBe(200)
})

test('2: a login already on its way when the access is withdrawn lets nobody back in', async () => {
  const owner = await ownerApi()
  const friend = await join(owner, 'friend-id', 'Lucía')
  await sql('delete from usage_counters')
  const late = await playwright.newContext()
  await spotifyMode({ user: 'friend-id' })
  const login = await late.post(`${WEB}/api/auth/login`, { headers: origin })
  const authorize = await late.get((await login.json()).url, { maxRedirects: 0 })

  expect((await withdraw(owner, friend.id)).status()).toBe(204)
  const back = await late.get(authorize.headers().location!, { maxRedirects: 0 })

  expect(back.headers().location).toContain('estado=sin-invitacion')
  expect(await me(late)).toBe(401)
  expect(await count('users')).toBe(1)
})

test('4: an invited person, an anonymous one and a foreign site cannot withdraw anyone', async () => {
  const owner = await ownerApi()
  const friend = await join(owner, 'friend-id', 'Lucía')
  const other = await join(owner, 'other-id', 'Otra')
  const anonymous = await playwright.newContext()
  const before = await everything()

  expect((await withdraw(friend.context, other.id)).status()).toBe(403)
  expect((await withdraw(friend.context, friend.id)).status()).toBe(403)
  expect((await withdraw(anonymous, other.id)).status()).toBe(401)
  expect((await withdraw(owner, other.id, { origin: 'https://elsewhere.example' })).status()).toBe(403)

  expect(await everything()).toEqual(before)
  expect(await me(other.context)).toBe(200)
})

test('4: the owner is not listed, and their own user id withdraws nothing', async () => {
  const owner = await ownerApi()
  await join(owner, 'friend-id', 'Lucía')
  const [{ id }] = (await sql("select id from users where role = 'owner'")) as [{ id: string }]
  const before = await everything()

  expect((await list(owner)).invitations).toHaveLength(1)
  expect((await withdraw(owner, id)).status()).toBeGreaterThanOrEqual(400)
  expect((await withdraw(owner, id)).status()).toBeLessThan(500)

  expect(await everything()).toEqual(before)
  expect(await me(owner)).toBe(200)
})

test('5: repeating the request, later or at once, deletes nothing else and never fails with 500', async () => {
  const owner = await ownerApi()
  const friend = await join(owner, 'friend-id', 'Lucía')
  await join(owner, 'other-id', 'Otra')
  const before = await everything()

  const statuses = (await Promise.all(Array.from({ length: 6 }, () => withdraw(owner, friend.id)))).map((r) => r.status())
  statuses.push((await withdraw(owner, friend.id)).status())
  // The same person again, with a new invitation: the old request must not reach them.
  const again = await returning('friend-id', (await invite(owner, 'Lucía otra vez')).code)
  statuses.push((await withdraw(owner, friend.id)).status())

  expect(statuses.filter((status) => status === 204)).toHaveLength(1)
  expect(statuses.filter((status) => status >= 500)).toEqual([])
  expect(await me(again.context)).toBe(200)
  expect(await everything()).toEqual(before)
  for (const id of ['00000000-0000-4000-8000-000000000000', 'not-an-id', "1' or '1'='1"]) {
    const status = (await withdraw(owner, encodeURIComponent(id))).status()
    expect(status, id).toBeGreaterThanOrEqual(400)
    expect(status, id).toBeLessThan(500)
  }
  expect(await everything()).toEqual(before)
})
