import { and, eq, like, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { usageCounters } from '../../db/schema'

const ATTEMPTS = 10
const windowStillOpen = sql`${usageCounters.windowStart} > now() - interval '10 minutes'`

/**
 * Sliding window of 10 attempts in 10 minutes, one row per admitted attempt.
 * Returns 0 if admitted, or the seconds to wait. Each attempt is stored before
 * counting, so simultaneous ones cannot slip past the limit.
 */
export async function countLoginAttempt(db: NodePgDatabase, ipHash: string) {
  const key = `login:${ipHash}`
  const [own] = await db
    .insert(usageCounters)
    .values({ key, windowStart: sql`clock_timestamp()`, count: 1 })
    .returning({ at: sql<string>`${usageCounters.windowStart}::text` })
  const [window] = await db
    .select({
      attempts: sql<number>`count(*)::int`,
      wait: sql<number>`ceil(extract(epoch from min(${usageCounters.windowStart}) + interval '10 minutes' - now()))::int`,
    })
    .from(usageCounters)
    .where(and(eq(usageCounters.key, key), windowStillOpen))
  if (window!.attempts <= ATTEMPTS) return 0
  await db
    .delete(usageCounters)
    .where(and(eq(usageCounters.key, key), sql`${usageCounters.windowStart} = ${own!.at}::timestamptz`))
  return Math.max(window!.wait, 1)
}

export async function deleteExpiredAttempts(db: NodePgDatabase) {
  await db
    .delete(usageCounters)
    .where(and(like(usageCounters.key, 'login:%'), sql`not (${windowStillOpen})`))
}
