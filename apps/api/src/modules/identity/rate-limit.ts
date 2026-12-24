import { and, eq, like, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { usageCounters } from '../../db/schema'

const ATTEMPTS = 10
/** Each thing limited has its own counter per address. */
const scopes = ['login', 'invitation'] as const
const windowStillOpen = sql`${usageCounters.windowStart} > now() - interval '10 minutes'`

/**
 * Sliding window of 10 attempts in 10 minutes, one row per admitted attempt.
 * Returns 0 if admitted, or the seconds to wait. Each attempt is stored before
 * counting, so simultaneous ones cannot slip past the limit.
 */
export async function countAttempt(db: NodePgDatabase, scope: (typeof scopes)[number], ipHash: string) {
  const key = `${scope}:${ipHash}`
  const [own] = await db
    .insert(usageCounters)
    .values({ key, windowStart: sql`clock_timestamp()`, count: 1 })
    .returning({ id: usageCounters.id })
  const [window] = await db
    .select({
      attempts: sql<number>`count(*)::int`,
      wait: sql<number>`ceil(extract(epoch from min(${usageCounters.windowStart}) + interval '10 minutes' - now()))::int`,
    })
    .from(usageCounters)
    .where(and(eq(usageCounters.key, key), windowStillOpen))
  if (window!.attempts <= ATTEMPTS) return 0
  await db.delete(usageCounters).where(eq(usageCounters.id, own!.id))
  return Math.max(window!.wait, 1)
}

export async function deleteExpiredAttempts(db: NodePgDatabase) {
  await db
    .delete(usageCounters)
    .where(
      and(or(...scopes.map((scope) => like(usageCounters.key, `${scope}:%`))), sql`not (${windowStillOpen})`),
    )
}
