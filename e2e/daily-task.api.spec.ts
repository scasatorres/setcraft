// Acceptance criteria of the daily task, through the built API.
import { readFileSync } from 'node:fs'
import { request as playwright } from '@playwright/test'
import {
  accounts, bearer, DAILY, forgetRefreshes, marked, markedAgo, people, refreshes, runDaily,
} from './daily-task'
import { CRON_SECRET, WEB } from './env'
import { count, expect, origin, signIn, spotifyMode, sql, test } from './helpers'
import { enter } from './invitations'
import { ban, songs } from './set-bans'
import { createSet, flatten } from './set-edit'

test.beforeEach(async () => {
  await forgetRefreshes()
})
test.afterEach(() => spotifyMode())

const NOTHING_DONE = { runs: 0, refreshed: [] as string[] }
const done = async () => ({ runs: await count('cron_runs'), refreshed: await refreshes() })

test('1: only the exact secret opens the task, and no cookie is needed', async ({ request }) => {
  await signIn(request)
  const refused: Record<string, string>[] = [
    {},
    { authorization: '' },
    { authorization: CRON_SECRET },
    { authorization: 'Bearer' },
    { authorization: 'Bearer wrong-secret' },
    { authorization: `Bearer ${CRON_SECRET}x` },
    { authorization: `Bearer ${CRON_SECRET.slice(0, -1)}` },
    { authorization: `Bearer ${CRON_SECRET.toUpperCase()}` },
    { authorization: `Basic ${CRON_SECRET}` },
    { authorization: `Bearer ${CRON_SECRET} ${CRON_SECRET}` },
  ]
  // With the owner's session cookie, which must not count.
  for (const headers of refused) {
    const response = await request.get(DAILY, { headers })
    expect(response.status(), JSON.stringify(headers)).toBe(401)
  }
  expect((await request.get(`${DAILY}?secret=${CRON_SECRET}`)).status()).toBe(401)
  expect(await done()).toEqual(NOTHING_DONE)

  await runDaily()
  expect(await count('cron_runs')).toBe(1)
})

test('1: without a configured secret nobody gets in', async ({ request }) => {
  // The API on 3101 has every setting of Spotify and the secret empty.
  for (const headers of [{}, { authorization: 'Bearer ' }, { authorization: 'Bearer undefined' }, bearer]) {
    const response = await request.get('http://127.0.0.1:3101/api/cron/daily', { headers })
    expect(response.status(), JSON.stringify(headers)).toBe(401)
  }
  expect(await done()).toEqual(NOTHING_DONE)
})

test('1: the deployed build calls the task once a day', () => {
  const config = JSON.parse(readFileSync(new URL('../.vercel/output/config.json', import.meta.url), 'utf8')) as {
    crons?: { path: string; schedule: string }[]
  }
  expect(config.crons).toEqual([{ path: '/api/cron/daily', schedule: expect.stringMatching(/^\d{1,2} \d{1,2} \* \* \*$/) }])
})

test('2: a working permission clears the mark and the rotated token is the one used next', async () => {
  await people('ana-id')
  await markedAgo('ana-id', '10 days')
  await spotifyMode({ rotate: true })
  await forgetRefreshes()

  await runDaily()
  expect(await marked()).toEqual([])
  expect(await accounts()).toEqual(['ana-id', 'owner-id'])
  await runDaily()

  expect((await refreshes()).filter((token) => token.includes('ana-id'))).toEqual([
    'fake-refresh-token:ana-id',
    'fake-refresh-token:ana-id+',
  ])
})

test('2: invalid_grant marks; three days later the account goes with all that is theirs', async () => {
  const { owner, members } = await people('ana-id')
  const ana = members['ana-id']!
  const id = await createSet(ana)
  await createSet(ana, { name: 'Otra' })
  await flatten(id)
  await ban(ana, id, (await songs(id))[0]!.entry)
  const kept = await createSet(owner)
  await spotifyMode({ removed: ['ana-id'] })

  expect(await runDaily()).toMatchObject({ marked: 1, deleted: 0 })
  expect(await marked()).toEqual(['ana-id'])
  const since = await sql("select permission_lost_at::text from users where spotify_id = 'ana-id'")

  await markedAgo('ana-id', '2 days')
  expect(await runDaily()).toMatchObject({ deleted: 0 })
  expect(await accounts()).toEqual(['ana-id', 'owner-id'])
  expect(since).toHaveLength(1)

  await markedAgo('ana-id', '3 days')
  expect(await runDaily()).toMatchObject({ deleted: 1 })

  expect(await accounts()).toEqual(['owner-id'])
  expect(await sql('select id from sets')).toEqual([{ id: kept }])
  for (const table of ['bans', 'spotify_tokens', 'web_sessions', 'reference_artists']) {
    expect(await sql(`select 1 from ${table} where user_id not in (select id from users)`), table).toEqual([])
  }
  expect(await count('bans')).toBe(0)
  expect((await ana.get(`${WEB}/api/sets`)).status()).toBe(401)
  expect((await owner.get(`${WEB}/api/sets/${kept}`)).status()).toBe(200)
})

test('2: a later refusal does not restart the three days', async () => {
  await people('ana-id')
  await spotifyMode({ removed: ['ana-id'] })
  await markedAgo('ana-id', '1 day')
  const before = await sql("select permission_lost_at::text from users where spotify_id = 'ana-id'")

  await runDaily()

  expect(await sql("select permission_lost_at::text from users where spotify_id = 'ana-id'")).toEqual(before)
})

for (const status of [400, 401, 403, 429, 500, 503]) {
  test(`2: a ${status} that is not invalid_grant changes nothing`, async () => {
    await people('ana-id', 'bea-id')
    await markedAgo('ana-id', '10 days')
    const before = await sql('select spotify_id, permission_lost_at::text from users order by 1')
    await spotifyMode({ failing: { 'ana-id': status, 'bea-id': status } })

    expect(await runDaily()).toMatchObject({ renewed: 1, failed: 2, marked: 0, deleted: 0 })

    expect(await sql('select spotify_id, permission_lost_at::text from users order by 1')).toEqual(before)
  })
}

test('2 and 5: a renewal that never answers changes nothing and the others are still done', async () => {
  await people('ana-id', 'bea-id')
  await markedAgo('ana-id', '10 days')
  await markedAgo('bea-id', '10 days')
  await spotifyMode({ hanging: ['ana-id'] })

  expect(await runDaily()).toMatchObject({ renewed: 2, failed: 1, deleted: 0 })

  expect(await marked()).toEqual(['ana-id'])
  expect(await accounts()).toEqual(['ana-id', 'bea-id', 'owner-id'])
})

test('3: the owner is never deleted', async () => {
  await people('ana-id')
  await markedAgo('owner-id', '30 days')
  await spotifyMode({ removed: ['owner-id'] })

  expect(await runDaily()).toMatchObject({ deleted: 0 })
  expect(await runDaily()).toMatchObject({ deleted: 0 })

  expect(await accounts()).toEqual(['ana-id', 'owner-id'])
})

test('3: an authorization six months old is not deleted nor marked', async () => {
  await people('ana-id', 'bea-id')
  await sql(`update spotify_tokens set authorized_at = now() - interval '6 months'
    where user_id in (select id from users where spotify_id <> 'owner-id')`)
  await markedAgo('bea-id', '1 day')
  await spotifyMode({ removed: ['ana-id'] })

  expect(await runDaily()).toMatchObject({ marked: 0, deleted: 0 })

  expect(await accounts()).toEqual(['ana-id', 'bea-id', 'owner-id'])
  expect(await marked()).toEqual([])
})

test('3: two new rejections and no success mark and delete nothing, not even an old mark', async () => {
  await people('ana-id', 'bea-id', 'eva-id')
  await markedAgo('eva-id', '10 days')
  const before = await sql('select spotify_id, permission_lost_at::text from users order by 1')
  await spotifyMode({ removed: ['ana-id', 'bea-id', 'eva-id'], failing: { 'owner-id': 500 } })

  // A held run answers 500, to be seen.
  expect(await runDaily(500)).toMatchObject({ renewed: 0, marked: 0, deleted: 0 })

  expect(await sql('select spotify_id, permission_lost_at::text from users order by 1')).toEqual(before)
  expect(await accounts()).toHaveLength(4)
})

test('3: with one success, two new rejections are marked and an old one deleted', async () => {
  await people('ana-id', 'bea-id', 'eva-id')
  await markedAgo('eva-id', '10 days')
  await spotifyMode({ removed: ['ana-id', 'bea-id', 'eva-id'] })

  expect(await runDaily()).toMatchObject({ renewed: 1, marked: 2, deleted: 1 })

  expect(await marked()).toEqual(['ana-id', 'bea-id'])
})

test('4: signing in again clears the mark, and the next run keeps the account', async () => {
  const { members } = await people('ana-id')
  await markedAgo('ana-id', '10 days')
  await spotifyMode({ user: 'ana-id' })

  expect(await enter(members['ana-id']!)).toBe('/')

  expect(await marked()).toEqual([])
  await spotifyMode({ removed: ['ana-id'] })
  expect(await runDaily()).toMatchObject({ marked: 1, deleted: 0 })
})

test('4 and 5: signing in while a run is asking Spotify keeps the account, unmarked', async () => {
  await people('ana-id')
  await markedAgo('ana-id', '10 days')
  await spotifyMode({ user: 'ana-id', removed: ['ana-id'], slow: 2000 })
  await forgetRefreshes()

  const run = runDaily()
  await expect.poll(async () => (await refreshes()).some((t) => t.includes('ana-id'))).toBe(true)
  const again = await playwright.newContext()
  expect(await enter(again)).toBe('/')
  await run

  expect(await accounts()).toEqual(['ana-id', 'owner-id'])
  expect(await marked()).toEqual([])
  expect((await again.get(`${WEB}/api/sets`)).status()).toBe(200)
  await again.dispose()
})

test('4 and 5: signing in while a run is finding the first refusal ends unmarked', async () => {
  await people('ana-id')
  await spotifyMode({ user: 'ana-id', removed: ['ana-id'], slow: 2000 })
  await forgetRefreshes()

  const run = runDaily()
  await expect.poll(async () => (await refreshes()).some((t) => t.includes('ana-id'))).toBe(true)
  const again = await playwright.newContext()
  expect(await enter(again)).toBe('/')
  await run

  expect(await marked()).toEqual([])
  await again.dispose()
})

test('4: signing in works while a run waits for a slow Spotify', async () => {
  await people('ana-id')
  await markedAgo('ana-id', '1 day')
  // Under the 8 s the app gives Spotify before giving up.
  await spotifyMode({ user: 'ana-id', slow: 5000 })
  await forgetRefreshes()

  const run = runDaily()
  await expect.poll(async () => (await refreshes()).some((t) => t.includes('ana-id'))).toBe(true)
  const again = await playwright.newContext()
  expect(await enter(again)).toBe('/')
  await run

  expect(await marked()).toEqual([])
  await again.dispose()
})

test('5: two overlapping runs do the work once and neither fails', async () => {
  await people('ana-id', 'bea-id')
  await markedAgo('bea-id', '10 days')
  await spotifyMode({ removed: ['bea-id'], rotate: true, slow: 500 })
  await forgetRefreshes()

  const [first, second] = await Promise.all([runDaily(), runDaily()])

  expect(first.deleted! + second.deleted!).toBe(1)
  expect(await accounts()).toEqual(['ana-id', 'owner-id'])
  expect(await marked()).toEqual([])
  // Bea's refused token is never replaced, so only those that rotate must not be repeated.
  const used = (await refreshes()).filter((token) => !token.includes('bea-id'))
  expect(used).toHaveLength(4)
  expect(new Set(used).size, used.join()).toBe(used.length)
  // Nothing was left locked.
  await spotifyMode()
  expect(await runDaily()).toMatchObject({ accounts: 2, renewed: 2, skipped: 0 })
})

test('5: an account deleted by hand while the run is asking about it does not break the run', async () => {
  const { members } = await people('ana-id', 'bea-id')
  await spotifyMode({ slow: 1500 })
  await forgetRefreshes()

  const run = runDaily()
  await expect.poll(async () => (await refreshes()).some((t) => t.includes('ana-id'))).toBe(true)
  const gone = await members['ana-id']!.delete(`${WEB}/api/me`, { headers: origin })
  expect(gone.status(), await gone.text()).toBeLessThan(300)
  await run

  expect(await accounts()).toEqual(['bea-id', 'owner-id'])
  expect(await count('spotify_tokens')).toBe(2)
})

test('5: an account that cannot be deleted does not stop the others, and goes on a later run', async () => {
  await people('ana-id', 'bea-id')
  await markedAgo('ana-id', '10 days')
  await markedAgo('bea-id', '10 days')
  await spotifyMode({ removed: ['ana-id', 'bea-id'] })
  await sql(`create or replace function keep_ana() returns trigger language plpgsql as
    $$ begin if old.spotify_id = 'ana-id' then raise exception 'fictitious failure'; end if; return old; end $$`)
  await sql('create trigger keep_ana before delete on users for each row execute function keep_ana()')
  try {
    expect(await runDaily()).toMatchObject({ deleted: 1, failed: 1 })
    expect(await accounts()).toEqual(['ana-id', 'owner-id'])
  } finally {
    await sql('drop trigger keep_ana on users')
    await sql('drop function keep_ana')
  }

  expect(await runDaily()).toMatchObject({ deleted: 1, failed: 0 })
  expect(await accounts()).toEqual(['owner-id'])
})

test('6: a run stores its date and counts, and nothing about anyone', async () => {
  await people('ana-id', 'bea-id')
  await markedAgo('bea-id', '10 days')
  await spotifyMode({ removed: ['bea-id'] })

  const answered = await runDaily()

  const [row, ...others] = await sql('select * from cron_runs')
  expect(others).toEqual([])
  expect(Object.keys(row!).sort()).toEqual(['counts', 'id', 'ran_at'])
  expect(Date.now() - new Date(row!.ran_at as string).getTime()).toBeLessThan(60_000)
  expect(row!.counts).toEqual(answered)
  for (const value of Object.values(answered)) expect(Number.isInteger(value)).toBe(true)
  expect(JSON.stringify([row!.counts, answered])).not.toMatch(/ana|bea|owner|token/)
})

test('7: the task purges the expired tracks nobody uses, and only those', async () => {
  const { owner, members } = await people('ana-id')
  const id = await createSet(owner)
  await flatten(id)
  const list = await songs(id)
  await ban(owner, id, list[0]!.entry)
  await createSet(members['ana-id']!)
  await sql("update tracks set fetched_at = now() - interval '31 days'")
  await sql(`insert into tracks (spotify_id, title, title_key, popularity, source) values ('fresh-unused', 't', 't', 0, 'reccobeats')`)
  await sql(`insert into tracks (spotify_id, title, title_key, popularity, source, fetched_at)
    select 'old-' || n, 't', 't', 0, 'reccobeats', now() - interval '31 days' from generate_series(1, 1500) n`)
  const used = async () =>
    (await sql(`select track_id as id from set_tracks where track_id is not null
      union select spotify_id from bans where kind = 'track' union select track_id from track_overrides`)).map((r) => r.id as string)
  const ownerUses = (await sql(`select track_id as id from set_tracks where set_id = '${id}' and track_id is not null`)).map((r) => r.id)
  // Ana leaves in this same run: what only she used is unused from then on.
  await markedAgo('ana-id', '10 days')
  await spotifyMode({ removed: ['ana-id'] })

  await runDaily()

  const left = (await sql('select spotify_id from tracks')).map((r) => r.spotify_id as string)
  expect(left.sort()).toEqual([...new Set([...(await used()), 'fresh-unused'])].sort())
  expect(left).toEqual(expect.arrayContaining(ownerUses as string[]))
  expect(left).toContain(list[0]!.track)
})
