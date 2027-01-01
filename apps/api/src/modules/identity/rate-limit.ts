import { and, eq, like, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { usageCounters } from '../../db/schema'

/** Each thing limited has its own counter, per address or per user. */
const limits = {
  login: { attempts: 10, window: sql`interval '10 minutes'` },
  invitation: { attempts: 10, window: sql`interval '10 minutes'` },
  generation: { attempts: 20, window: sql`interval '24 hours'` },
  search: { attempts: 60, window: sql`interval '1 minute'` },
  // Adding an artist may load it from the catalog.
  artist: { attempts: 40, window: sql`interval '10 minutes'` },
  trackSearch: { attempts: 60, window: sql`interval '1 minute'` },
  // Adding a track may ask the catalog and the provider.
  track: { attempts: 40, window: sql`interval '10 minutes'` },
  copy: { attempts: 30, window: sql`interval '10 minutes'` },
}
type Scope = keyof typeof limits

const stillOpen = (scope: Scope) => sql`${usageCounters.windowStart} > now() - ${limits[scope].window}`

type Database = Pick<NodePgDatabase, 'select' | 'insert'>

/** What is left of the window of a key, and how long until its oldest row leaves it. */
async function openWindow(db: Database, scope: Scope, key: string) {
  const [window] = await db
    .select({
      attempts: sql<number>`count(*)::int`,
      wait: sql<number>`ceil(extract(epoch from min(${usageCounters.windowStart}) + ${limits[scope].window} - now()))::int`,
    })
    .from(usageCounters)
    .where(and(eq(usageCounters.key, key), stillOpen(scope)))
  return window!
}

const addRow = (db: Database, key: string) =>
  db.insert(usageCounters).values({ key, windowStart: sql`clock_timestamp()`, count: 1 })

/**
 * Sliding window, one row per admitted attempt. Returns 0 if admitted, or the
 * seconds to wait. Each attempt is stored before counting, so simultaneous ones
 * cannot slip past the limit.
 */
export async function countAttempt(db: NodePgDatabase, scope: Scope, subject: string) {
  const key = `${scope}:${subject}`
  const [own] = await addRow(db, key).returning({ id: usageCounters.id })
  const window = await openWindow(db, scope, key)
  if (window.attempts <= limits[scope].attempts) return 0
  await db.delete(usageCounters).where(eq(usageCounters.id, own!.id))
  return Math.max(window.wait, 1)
}

export async function deleteExpiredAttempts(db: NodePgDatabase) {
  const expired = (Object.keys(limits) as Scope[]).map((scope) =>
    and(like(usageCounters.key, `${scope}:%`), sql`not (${stillOpen(scope)})`),
  )
  await db.delete(usageCounters).where(or(...expired))
}

/** Counts an attempt of a user: returns 0 if admitted, or the seconds to wait. */
export function userLimit(db: NodePgDatabase, scope: 'search' | 'artist' | 'trackSearch' | 'track' | 'copy') {
  return async (userId: string) => {
    const wait = await countAttempt(db, scope, userId)
    if (!wait) await deleteExpiredAttempts(db)
    return wait
  }
}

/**
 * The sets a user may make. Only those made count, so there is nothing to give
 * back: `record` goes in the transaction that saves the set, after checking
 * `wait` again, one transaction at a time per user.
 */
export function generationLimit(db: NodePgDatabase) {
  const key = (userId: string) => `generation:${userId}`
  return {
    /** Returns 0 if there is room, or the seconds to wait. */
    async wait(userId: string, tx: Database = db) {
      const window = await openWindow(tx, 'generation', key(userId))
      return window.attempts < limits.generation.attempts ? 0 : Math.max(window.wait, 1)
    },
    async record(userId: string, tx: Database) {
      await addRow(tx, key(userId))
    },
    deleteExpired: () => deleteExpiredAttempts(db),
  }
}

export type UsageLimit = ReturnType<typeof generationLimit>
