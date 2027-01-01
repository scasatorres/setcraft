// The daily task, which Vercel calls (see scripts/build-vercel.mjs). It may be late, run
// twice or not at all: every step is safe to repeat.
import { createHash, timingSafeEqual } from 'node:crypto'
import { desc, notInArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Router } from 'express'
import type { Pool } from 'pg'
import { cronRuns } from './db/schema'
import { describeError } from './errors'
import { purgeAll } from './modules/catalog'
import { checkPermissions, type IdentityOptions } from './modules/identity'

// The function is cut at 60 s: one account may take 20 s more once started.
const ACCOUNTS_TIME = 25_000
const RUN_TIME = 45_000
/** Runs whose result is kept. */
const KEPT_RUNS = 30

const digest = (value: string) => createHash('sha256').update(value).digest()

export function cronRouter(pool: Pool, options: IdentityOptions & { cronSecret?: string }) {
  const { auth, cronSecret, music } = options
  const db = drizzle(pool)
  const router = Router()

  router.get('/daily', async (request, response) => {
    response.set('Cache-Control', 'no-store')
    // Digests have one length, as the constant-time comparison asks.
    const given = request.get('authorization') ?? ''
    if (!cronSecret || !timingSafeEqual(digest(given), digest(`Bearer ${cronSecret}`))) {
      response.status(401).json({ error: 'unauthenticated' })
      return
    }

    const started = Date.now()
    let counts: Record<string, number> = {}
    let ok = true
    // One failing does not stop the other.
    const step = async (name: string, run: () => Promise<Record<string, number>>) => {
      try {
        counts = { ...counts, ...(await run()) }
      } catch (error) {
        ok = false
        console.error(`Daily ${name} failed:`, describeError(error))
      }
    }
    // Without the login there are no permissions to check.
    if (auth) await step('permission check', () => checkPermissions(db, auth, started + ACCOUNTS_TIME, music))
    await step('catalog purge', async () => ({ purgeFinished: Number(await purgeAll(db, started + RUN_TIME)) }))

    // Held, or not one permission renewed nor refused: removed ones are not being dealt with.
    if (counts.held || (counts.failed && !counts.renewed && !counts.refused)) ok = false

    await db.insert(cronRuns).values({ counts })
    const kept = db.select({ id: cronRuns.id }).from(cronRuns).orderBy(desc(cronRuns.ranAt)).limit(KEPT_RUNS)
    await db.delete(cronRuns).where(notInArray(cronRuns.id, kept))
    console.log('Daily task:', JSON.stringify(counts))
    response.status(ok ? 200 : 500).json(counts)
  })

  return router
}
