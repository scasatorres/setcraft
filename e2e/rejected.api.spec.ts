// Invited people whose account Spotify does not admit: the API of the production build.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, spotifyMode, sql, test } from './helpers'
import { enter, invite, ownerApi } from './invitations'

interface Entry { id: string; label: string; status: string; rejectedAt: string | null }

const list = async (owner: APIRequestContext) =>
  ((await (await owner.get(`${WEB}/api/invitations`)).json()) as { invitations: Entry[] }).invitations
const me = async (who: APIRequestContext) => (await who.get(`${WEB}/api/me`)).json()
const registered = (who: APIRequestContext, id: string) =>
  who.post(`${WEB}/api/invitations/${id}/registered`, { headers: origin })
const marks = async () => Number((await sql('select count(rejected_at) as n from invitations'))[0]!.n)

async function visit(code?: string, mode: { user?: string; profileStatus?: number; deny?: boolean } = {}) {
  const visitor = await playwright.newContext()
  await spotifyMode({ user: 'friend-id', profileStatus: 403, ...mode })
  const to = await enter(visitor, code)
  await spotifyMode()
  return { visitor, to }
}

test('1, 3, 5: a rejection is dated, leaves the link usable, is cleared once and comes back', async () => {
  const owner = await ownerApi()
  const { code } = await invite(owner)
  expect(await me(owner)).toEqual({ role: 'owner', waiting: 0 })
  const before = Date.now()

  expect((await visit(code)).to).toBe('/entrar?estado=sin-alta')

  const [entry] = await list(owner)
  expect(entry!.status).toBe('pending')
  expect(Date.parse(entry!.rejectedAt!)).toBeGreaterThanOrEqual(before - 1000)
  expect(Date.parse(entry!.rejectedAt!)).toBeLessThanOrEqual(Date.now() + 1000)
  expect(await me(owner)).toEqual({ role: 'owner', waiting: 1 })

  expect((await registered(owner, entry!.id)).status()).toBe(204)
  expect(await me(owner)).toEqual({ role: 'owner', waiting: 0 })
  expect((await list(owner))[0]!.rejectedAt).toBeNull()

  await visit(code)
  expect(await me(owner)).toEqual({ role: 'owner', waiting: 1 })
})

test('2: the number is one per pending invitation rejected, not per attempt, up to all the seats', async () => {
  const owner = await ownerApi()
  const codes: string[] = []
  for (const n of [1, 2, 3, 4, 5]) codes.push((await invite(owner, `p${n}`)).code)
  for (const [index, code] of codes.entries()) {
    await visit(code, { user: `friend-${index}` })
    await visit(code, { user: `friend-${index}` })
    expect(await me(owner)).toEqual({ role: 'owner', waiting: index + 1 })
  }
})

for (const end of ['the person gets in', 'it expires', 'it is revoked'] as const) {
  test(`4: stops counting when ${end}`, async () => {
    const owner = await ownerApi()
    const { code } = await invite(owner)
    await visit(code)
    const [entry] = await list(owner)

    if (end === 'the person gets in') expect((await visit(code, { profileStatus: 200 })).to).toBe('/')
    else if (end === 'it expires') await sql("update invitations set expires_at = now() - interval '1 second'")
    else expect((await owner.post(`${WEB}/api/invitations/${entry!.id}/revoke`, { headers: origin })).ok()).toBe(true)

    expect(await me(owner)).toEqual({ role: 'owner', waiting: 0 })
    expect((await list(owner))[0]!.rejectedAt).toBeNull()
    expect((await registered(owner, entry!.id)).status()).toBe(409)
  })
}

for (const [when, sent, mode] of [
  ['there is no invitation', false, {}],
  ['Spotify answers 500', true, { profileStatus: 500 }],
  ['Spotify answers 401', true, { profileStatus: 401 }],
  ['Spotify answers 429', true, { profileStatus: 429 }],
  ['the permission is denied', true, { deny: true, profileStatus: 200 }],
] as const) {
  test(`6: notes nothing when ${when}`, async () => {
    const owner = await ownerApi()
    const { code } = await invite(owner)

    await visit(sent ? code : undefined, mode)

    expect(await marks()).toBe(0)
    expect(await me(owner)).toEqual({ role: 'owner', waiting: 0 })
  })
}

for (const [state, change] of [
  ['used', 'used_at = now()'],
  ['revoked', 'revoked_at = now()'],
  ['expired', "expires_at = now() - interval '1 second'"],
] as const) {
  for (const when of ['before the login starts', 'while the person is at Spotify']) {
    test(`6: notes nothing on a link ${state} ${when}`, async () => {
      const { code } = await invite(await ownerApi())
      const visitor = await playwright.newContext()
      if (when === 'before the login starts') await sql(`update invitations set ${change}`)
      await spotifyMode({ user: 'friend-id', profileStatus: 403 })
      const login = await visitor.post(`${WEB}/api/auth/login`, { headers: origin, data: { invitation: code } })
      // An unusable link may be refused already here; if not, the callback must note nothing.
      if (login.ok()) {
        const authorize = await visitor.get((await login.json()).url, { maxRedirects: 0 })
        if (when !== 'before the login starts') await sql(`update invitations set ${change}`)
        expect((await visitor.get(authorize.headers().location!, { maxRedirects: 0 })).status()).toBe(303)
      }
      expect(await marks()).toBe(0)
    })
  }
}

test('7: the new route is for the owner; an invited person sees no number; repeating gives 409', async () => {
  const owner = await ownerApi()
  const waiting = await invite(owner, 'Espera')
  const joining = await invite(owner, 'Dentro')
  await visit(waiting.code)
  const { visitor: member } = await visit(joining.code, { user: 'member-id', profileStatus: 200 })
  const entry = (await list(owner)).find((e) => e.label === 'Espera')!

  expect(await me(member)).toEqual({ role: 'member' })
  expect((await registered(member, entry.id)).status()).toBe(403)
  expect((await registered(await playwright.newContext(), entry.id)).status()).toBe(401)
  const foreign = await owner.post(`${WEB}/api/invitations/${entry.id}/registered`, {
    headers: { origin: 'https://elsewhere.example' },
  })
  expect(foreign.status()).toBe(403)
  expect(await marks()).toBe(1)

  const twice = await Promise.all([registered(owner, entry.id), registered(owner, entry.id)])
  expect(twice.map((r) => r.status()).sort()).toEqual([204, 409])
  expect((await registered(owner, entry.id)).status()).toBe(409)
  for (const id of ['00000000-0000-4000-8000-000000000000', 'not-an-id', "1'%20or%201=1"]) {
    const status = (await registered(owner, id)).status()
    expect(status, id).toBeGreaterThanOrEqual(400)
    expect(status, id).toBeLessThan(500)
  }
})

test('8: of the rejected account only the date is stored', async () => {
  const owner = await ownerApi()
  const { code } = await invite(owner)
  const dump = async () => {
    const tables = await sql("select table_name from information_schema.tables where table_schema = 'public'")
    const rows: Record<string, unknown[]> = {}
    for (const { table_name } of tables) {
      // The rate limit counters change with every login and hold nothing of the account.
      if (table_name !== 'usage_counters') rows[String(table_name)] = await sql(`select * from "${String(table_name)}"`)
    }
    return rows
  }
  const before = await dump()

  await visit(code, { user: 'rejected-account-id' })

  const after = await dump()
  expect(JSON.stringify(await sql('select * from usage_counters'))).not.toContain('rejected-account-id')
  expect(JSON.stringify(after)).not.toContain('rejected-account-id')
  const invitation = after.invitations![0] as Record<string, unknown>
  expect(invitation.rejected_at).toBeInstanceOf(Date)
  expect({ ...after, invitations: [{ ...invitation, rejected_at: null }] }).toEqual(before)
})
