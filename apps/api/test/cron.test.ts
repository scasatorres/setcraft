import { randomBytes } from 'node:crypto'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app'
import { loadConfig } from '../src/config'
import { runMigrations } from '../src/db/migrate'
import { createPool } from '../src/db/pool'
import { MusicServiceError, type MusicService } from '../src/modules/identity'

// Its own database: the task goes over every user and empties expired tracks.
const name = `setcraft_cron_${randomBytes(4).toString('hex')}`
const url = new URL(process.env.DATABASE_URL!)
url.pathname = `/${name}`

const PUBLIC_URL = 'https://setcraft.example'
const SECRET = 'a-cron-secret-of-32-characters!!'
const env = {
  DATABASE_URL: url.href,
  SPOTIFY_CLIENT_ID: 'client',
  OWNER_SPOTIFY_ID: 'owner-id',
  APP_SECRET: 'x'.repeat(48),
  PUBLIC_URL,
  CRON_SECRET: SECRET,
}

/** The fake Spotify: the refresh token of each account says who it is. */
let signingIn = 'owner-id'
let answers: Record<string, 'invalid_grant' | 'down'> = {}
const refreshed: string[] = []
/** What happens while Spotify is answering about an account, once. */
let during: Record<string, () => Promise<unknown>> = {}
const music: MusicService = {
  authorizationUrl: ({ state }) => `https://music.example/authorize?${new URLSearchParams({ state })}`,
  exchangeCode: async () => ({
    accessToken: 'access',
    refreshToken: signingIn,
    accessExpiresAt: new Date(Date.now() + 3600_000),
  }),
  currentUserId: async () => signingIn,
  refreshTokens: async (token) => {
    refreshed.push(token)
    const who = token.replace(/\+.*/, '')
    // Decided on arrival.
    const answer = answers[who]
    const meanwhile = during[who]
    delete during[who]
    await meanwhile?.()
    if (answer === 'invalid_grant') throw new MusicServiceError('revoked', 'answered 400')
    if (answer === 'down') throw new MusicServiceError('unavailable', 'answered 500')
    // It rotates the refresh token each time.
    return { accessToken: 'access', refreshToken: `${token}+`, accessExpiresAt: new Date(Date.now() + 3600_000) }
  },
  searchArtists: async () => [],
}

let pool: pg.Pool
let base: string
const servers: Server[] = []

async function listen(options: Parameters<typeof createApp>[1]) {
  const server = createApp(pool, options).listen(0, '127.0.0.1')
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
  await pool.query('delete from invitations; delete from users; delete from tracks; delete from cron_runs')
  answers = {}
  during = {}
  refreshed.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const { auth, cronSecret } = loadConfig(env)
  base = await listen({ auth, cronSecret, music })
})
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))))
})

const daily = async (authorization: string | null = `Bearer ${SECRET}`, at = base) => {
  const response = await fetch(`${at}/api/cron/daily`, { headers: authorization ? { authorization } : {} })
  return { status: response.status, body: await response.json() }
}

/** Signs in through the app, as a member invited here unless it is the owner. */
async function signIn(who: string) {
  signingIn = who
  const headers = { origin: PUBLIC_URL, 'content-type': 'application/json' }
  let invitation: string | undefined
  const known = await pool.query('select 1 from users where spotify_id = $1', [who])
  if (who !== 'owner-id' && !known.rowCount) {
    const owner = await signIn('owner-id')
    signingIn = who
    const created = await fetch(`${base}/api/invitations`, {
      method: 'POST',
      headers: { ...headers, cookie: owner },
      body: JSON.stringify({ label: who }),
    })
    invitation = ((await created.json()) as { link: string }).link.split('#')[1]
  }
  await pool.query('delete from usage_counters')
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ invitation }) })
  const state = new URL(((await login.json()) as { url: string }).url).searchParams.get('state')
  const callback = await fetch(`${base}/api/auth/callback?code=c&state=${state}`, {
    redirect: 'manual',
    headers: { cookie: login.headers.getSetCookie()[0]!.split(';')[0]! },
  })
  expect(callback.headers.get('location')).toBe('/')
  return callback.headers
    .getSetCookie()
    .find((line) => line.startsWith('setcraft_session='))!
    .split(';')[0]!
}

const rows = async (query: string) => (await pool.query(query)).rows
const accounts = async () =>
  (await rows('select spotify_id from users order by spotify_id')).map((row) => row.spotify_id)
const marked = async () =>
  (await rows('select spotify_id from users where permission_lost_at is not null order by spotify_id')).map(
    (row) => row.spotify_id,
  )
const markedFor = (interval: string, who: string) =>
  pool.query(`update users set permission_lost_at = now() - interval '${interval}' where spotify_id = $1`, [who])
const authorizedFor = (interval: string, who: string) =>
  pool.query(
    `update spotify_tokens set authorized_at = now() - interval '${interval}'
     where user_id = (select id from users where spotify_id = $1)`,
    [who],
  )

describe('daily task: who may run it', () => {
  it.each([null, '', SECRET, 'Bearer', `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(1)}`, `bearer ${SECRET}`])(
    'answers 401 to %j and does nothing',
    async (authorization) => {
      await signIn('ana')

      expect(await daily(authorization)).toEqual({ status: 401, body: { error: 'unauthenticated' } })
      expect(refreshed).toEqual([])
      expect(await rows('select 1 from cron_runs')).toEqual([])
    },
  )

  it.each([undefined, '', 'too-short'])('answers 401 to anyone with the secret set to %j', async (secret) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { auth, cronSecret } = loadConfig({ ...env, CRON_SECRET: secret })
    const other = await listen({ auth, cronSecret, music })

    for (const authorization of [null, 'Bearer ', `Bearer ${secret}`, 'Bearer undefined']) {
      expect((await daily(authorization, other)).status).toBe(401)
    }
  })
})

describe('daily task: removed permissions', () => {
  it('keeps the rotated token of each account, run after run', async () => {
    await signIn('ana')

    expect(await daily()).toMatchObject({ status: 200, body: { accounts: 2, renewed: 2, deleted: 0 } })
    await daily()

    expect(refreshed.filter((token) => token.startsWith('ana'))).toEqual(['ana', 'ana+'])
  })

  it('marks a refused account, and deletes it with its data once three days old', async () => {
    await signIn('ana')
    answers.ana = 'invalid_grant'

    expect((await daily()).body).toMatchObject({ refused: 1, marked: 1, deleted: 0 })
    await markedFor('2 days', 'ana')
    expect((await daily()).body).toMatchObject({ marked: 0, deleted: 0 })
    expect(await marked()).toEqual(['ana'])
    // Vercel may run the task of the third day a bit before the hour it marked at.
    await markedFor('71 hours 1 minute', 'ana')
    expect((await daily()).body).toMatchObject({ deleted: 1 })

    expect(await accounts()).toEqual(['owner-id'])
    expect(await rows('select count(*)::int as n from spotify_tokens')).toEqual([{ n: 1 }])
    // The invitation stays, without them.
    expect(await rows('select label, user_id from invitations')).toEqual([{ label: 'ana', user_id: null }])
    expect((await daily()).body).toMatchObject({ accounts: 1, deleted: 0 })
  })

  it('clears the mark when the permission works again', async () => {
    await signIn('ana')
    await markedFor('10 days', 'ana')

    await daily()

    expect(await marked()).toEqual([])
    expect(await accounts()).toEqual(['ana', 'owner-id'])
  })

  it('clears the mark when the person signs in again, owner or not', async () => {
    await signIn('ana')
    await markedFor('10 days', 'ana')
    await markedFor('10 days', 'owner-id')

    await signIn('ana')
    await signIn('owner-id')

    expect(await marked()).toEqual([])
  })

  it('changes nothing on any other failure, and goes on with the rest', async () => {
    await signIn('ana')
    await signIn('bea')
    await markedFor('10 days', 'ana')
    answers.ana = 'down'
    answers.bea = 'invalid_grant'

    expect((await daily()).body).toMatchObject({ renewed: 1, failed: 1, marked: 1, deleted: 0 })

    expect(await marked()).toEqual(['ana', 'bea'])
    expect(await accounts()).toEqual(['ana', 'bea', 'owner-id'])
  })

  it('does not take a token it cannot read as a removed permission', async () => {
    await signIn('ana')
    await markedFor('10 days', 'ana')
    await pool.query(
      `update spotify_tokens set refresh_token = 'unreadable'
       where user_id = (select id from users where spotify_id = 'ana')`,
    )

    expect((await daily()).body).toMatchObject({ failed: 1, refused: 0, deleted: 0 })
    expect(await accounts()).toEqual(['ana', 'owner-id'])
  })

  it('never deletes the owner', async () => {
    await signIn('owner-id')
    await markedFor('10 days', 'owner-id')
    answers['owner-id'] = 'invalid_grant'

    expect((await daily()).body).toMatchObject({ refused: 1, deleted: 0 })
    expect(await accounts()).toEqual(['owner-id'])
  })

  it.each(['6 months', '5 months 27 days', '2 years'])(
    'keeps an account whose permission, %s old, has expired',
    async (age) => {
      await signIn('ana')
      await authorizedFor(age, 'ana')
      answers.ana = 'invalid_grant'

      expect((await daily()).body).toMatchObject({ refused: 1, marked: 0, deleted: 0 })
      expect(await accounts()).toEqual(['ana', 'owner-id'])
    },
  )

  it('deletes one removed well before it would have expired', async () => {
    await signIn('ana')
    await authorizedFor('6 months', 'ana')
    await markedFor('30 days', 'ana')
    answers.ana = 'invalid_grant'

    expect((await daily()).body).toMatchObject({ deleted: 1 })
  })

  it('holds the whole run when several are newly refused and no permission works', async () => {
    await signIn('ana')
    await signIn('bea')
    await signIn('eva')
    await markedFor('10 days', 'eva')
    answers = { ana: 'invalid_grant', bea: 'invalid_grant', eva: 'invalid_grant', 'owner-id': 'invalid_grant' }

    expect((await daily()).body).toMatchObject({ refused: 4, held: 4, marked: 0, deleted: 0 })

    expect(await marked()).toEqual(['eva'])
    expect(await accounts()).toEqual(['ana', 'bea', 'eva', 'owner-id'])
  })

  // The owner is never deleted, but their refusal is still a sign of a fault.
  it('counts the owner to hold a run', async () => {
    await signIn('owner-id')
    await signIn('ana')
    answers = { ana: 'invalid_grant', 'owner-id': 'invalid_grant' }

    const run = await daily()

    expect(run.status).toBe(500)
    expect(run.body).toMatchObject({ refused: 2, held: 2, marked: 0 })
  })

  it('answers 500, and stores the run, when no permission can be checked', async () => {
    await signIn('ana')
    answers = { ana: 'down', 'owner-id': 'down' }

    expect((await daily()).status).toBe(500)
    expect(await rows('select 1 from cron_runs')).toHaveLength(1)
  })

  it('deletes two who leave the same day while another permission works', async () => {
    await signIn('ana')
    await signIn('bea')
    answers = { ana: 'invalid_grant', bea: 'invalid_grant' }

    expect((await daily()).body).toMatchObject({ held: 0, marked: 2 })
    await markedFor('3 days', 'ana')
    await markedFor('3 days', 'bea')
    expect((await daily()).body).toMatchObject({ deleted: 2 })
  })

  it('is safe when two runs overlap', async () => {
    await signIn('ana')
    await signIn('bea')
    await markedFor('4 days', 'bea')
    answers.bea = 'invalid_grant'

    const runs = await Promise.all([daily(), daily()])

    expect(runs.map((run) => run.status)).toEqual([200, 200])
    expect(await accounts()).toEqual(['ana', 'owner-id'])
    expect(await marked()).toEqual([])
    // One renewal after the other, never twice with the same token.
    const used = refreshed.filter((token) => token.startsWith('ana'))
    expect(used).toEqual(['ana', 'ana+'])
  })

  it('checks every account, more than one group of them', async () => {
    for (const who of ['ana', 'bea', 'eva', 'ivo', 'oto']) await signIn(who)

    expect((await daily()).body).toMatchObject({ accounts: 6, renewed: 6, skipped: 0 })
  })
})

describe('daily task: while Spotify is answering', () => {
  it.each(['invalid_grant', undefined] as const)(
    'lets the person sign in, and keeps what that saved, when the answer is %s',
    async (answer) => {
      await signIn('ana')
      if (answer) answers.ana = answer
      during.ana = async () => {
        answers = {}
        await signIn('ana')
      }

      expect((await daily()).body).toMatchObject({ renewed: 2, refused: 0, failed: 0, marked: 0 })
      expect(await marked()).toEqual([])
      // The next run uses the token of the sign-in, not one renewed from the older one.
      await daily()
      expect(refreshed.filter((token) => token.startsWith('ana'))).toEqual(['ana', 'ana'])
    },
  )

  it('does not mark who signs in after being refused and before the run ends', async () => {
    await signIn('ana')
    await signIn('bea')
    answers.ana = 'invalid_grant'
    // Both are checked at once: bea's slow answer holds the run back.
    during.bea = async () => {
      await vi.waitFor(() => expect(refreshed).toContain('ana'))
      await new Promise((resolve) => setTimeout(resolve, 300))
      await signIn('ana')
    }

    expect((await daily()).body).toMatchObject({ refused: 1, marked: 0 })
    expect(await marked()).toEqual([])
  })

  it('lets the person delete their account', async () => {
    const session = await signIn('ana')
    let status = 0
    during.ana = async () => {
      const response = await fetch(`${base}/api/me`, {
        method: 'DELETE',
        headers: { origin: PUBLIC_URL, cookie: session },
      })
      status = response.status
    }

    expect((await daily()).status).toBe(200)

    expect(status).toBe(204)
    expect(await accounts()).toEqual(['owner-id'])
    expect(await rows('select count(*)::int as n from spotify_tokens')).toEqual([{ n: 1 }])
  })
})

describe('daily task: record and catalog', () => {
  it('stores only the date and counts of the last 30 runs', async () => {
    await signIn('ana')
    await pool.query(
      `insert into cron_runs (ran_at, counts) select now() - n * interval '1 day', '{}' from generate_series(1, 35) n`,
    )

    const { body } = await daily()

    const kept = await rows('select * from cron_runs order by ran_at desc')
    expect(kept).toHaveLength(30)
    expect(Object.keys(kept[0]).sort()).toEqual(['counts', 'id', 'ran_at'])
    expect(kept[0].counts).toEqual(body)
    expect(body).toEqual({
      ...{ accounts: 2, renewed: 2, refused: 0, failed: 0, skipped: 0, marked: 0, deleted: 0, held: 0 },
      purgeFinished: 1,
    })
  })

  it('purges every expired track nobody uses, beyond one batch', async () => {
    await pool.query(
      `insert into tracks (spotify_id, title, title_key, popularity, source, fetched_at)
       select 't' || n, 't', 't', 1, 'reccobeats', now() - interval '31 days' from generate_series(1, 1201) n`,
    )
    await pool.query(
      `insert into tracks (spotify_id, title, title_key, popularity, source) values ('fresh', 't', 't', 1, 'reccobeats')`,
    )

    expect((await daily()).body).toMatchObject({ purgeFinished: 1 })

    expect(await rows('select spotify_id from tracks')).toEqual([{ spotify_id: 'fresh' }])
  })
})
