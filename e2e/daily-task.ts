// Steps shared by the daily task tests.
import { request as playwright, type APIRequestContext } from '@playwright/test'
import { CRON_SECRET, SPOTIFY, WEB } from './env'
import { expect, spotifyMode, sql } from './helpers'
import { enter, invite, ownerApi } from './invitations'

export const DAILY = `${WEB}/api/cron/daily`
export const bearer = { authorization: `Bearer ${CRON_SECRET}` }

export type Counts = Record<string, number>

/** One run of the daily task, as Vercel calls it: no cookie. */
export async function runDaily(status = 200) {
  const cron = await playwright.newContext()
  try {
    // A renewal may be waited for 8 s before it is given up.
    const response = await cron.get(DAILY, { headers: bearer, timeout: 30_000 })
    expect(response.status(), await response.text()).toBe(status)
    return (await response.json()) as Counts
  } finally {
    await cron.dispose()
  }
}

/** A fictitious owner and the invited people asked for, each with its own session. */
export async function people(...ids: string[]) {
  const owner = await ownerApi()
  const members: Record<string, APIRequestContext> = {}
  for (const id of ids) {
    const { code } = await invite(owner, id)
    const context = await playwright.newContext()
    await spotifyMode({ user: id })
    expect(await enter(context, code)).toBe('/')
    members[id] = context
  }
  await spotifyMode()
  await sql('delete from usage_counters')
  return { owner, members }
}

/** As if Spotify had first refused the permission that long ago. */
export const markedAgo = (id: string, interval: string) =>
  sql(`update users set permission_lost_at = now() - interval '${interval}' where spotify_id = '${id}'`)

const column = async (query: string) => (await sql(query)).map((row) => Object.values(row)[0] as string)
export const accounts = () => column('select spotify_id from users order by spotify_id')
export const marked = () =>
  column('select spotify_id from users where permission_lost_at is not null order by spotify_id')

export async function refreshes() {
  return (await (await fetch(`${SPOTIFY}/_refreshes`)).json()) as string[]
}
export async function forgetRefreshes() {
  await fetch(`${SPOTIFY}/_refreshes`, { method: 'POST' })
}
