// Steps shared by the invitation tests.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { WEB } from './env'
import { expect, origin, signIn, spotifyMode, sql } from './helpers'

export async function invite(request: APIRequestContext, label = 'Lucía') {
  const response = await request.post(`${WEB}/api/invitations`, { headers: origin, data: { label } })
  expect(response.ok(), await response.text()).toBe(true)
  const link = new URL(((await response.json()) as { link: string }).link)
  return { link: link.href, code: link.hash.slice(1) }
}

/** A signed-in fictitious owner, apart from the context of the test. */
export async function ownerApi() {
  const owner = await playwright.newContext()
  await spotifyMode()
  await signIn(owner)
  return owner
}

/** Logs in with a link and returns where the callback sends the browser. */
export async function enter(request: APIRequestContext, invitation?: string) {
  await sql('delete from usage_counters')
  const login = await request.post(`${WEB}/api/auth/login`, {
    headers: origin,
    data: invitation === undefined ? {} : { invitation },
  })
  expect(login.status()).toBe(200)
  const authorize = await request.get((await login.json()).url, { maxRedirects: 0 })
  const back = await request.get(authorize.headers().location!, { maxRedirects: 0 })
  return back.headers().location!
}
