// Spotify does not tell when someone removes the permission, and its terms ask to delete
// their data within 5 days: the daily task renews every permission to find out.
import { and, eq, exists, isNull, ne, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { spotifyTokens, users } from '../../db/schema'
import { describeError } from '../../errors'
import type { MusicService } from './music-service'
import type { AuthConfig } from './router'
import { spotifyMusicService } from './spotify'
import { permissionCheck } from './user-music'

/** Accounts checked at once. */
const AT_ONCE = 4

/**
 * Three days from the first refusal, less the hour Vercel may be late or early, so that
 * the run of the third day is not left for the next one.
 */
const lostLongEnough = sql`${users.permissionLostAt} <= now() - interval '71 hours'`

/**
 * Spotify ends a permission after six months, and answers as if it had been removed.
 * Refused for the first time within a week of that, or later, it is taken as expired.
 */
const expired = sql<boolean>`coalesce(${users.permissionLostAt}, now())
  >= ${spotifyTokens.authorizedAt} + interval '6 months' - interval '7 days'`

/**
 * Renews the permission of everyone, notes since when each one is refused and deletes the
 * accounts refused for days. No account is started past `until`. Returns counts only.
 */
export async function checkPermissions(
  db: NodePgDatabase,
  auth: AuthConfig,
  until: number,
  music: Pick<MusicService, 'refreshTokens'> = spotifyMusicService(auth),
) {
  const check = permissionCheck(db, auth, music)
  const accounts = await db
    .select({
      id: users.id,
      lostAt: users.permissionLostAt,
      owner: sql<boolean>`${users.role} = 'owner' or ${users.spotifyId} = ${auth.ownerSpotifyId}`,
      expired,
    })
    .from(users)
    .innerJoin(spotifyTokens, eq(spotifyTokens.userId, users.id))
    // Those waiting to be deleted go first, in case the time is not enough.
    .orderBy(sql`${users.permissionLostAt} asc nulls last`, users.id)

  const counts = { accounts: accounts.length, renewed: 0, refused: 0, failed: 0, skipped: 0, marked: 0, deleted: 0, held: 0 }
  const fail = (error: unknown) => {
    counts.failed++
    console.error('Permission check failed:', describeError(error))
  }
  const refused: ((typeof accounts)[number] & { token: string })[] = []

  for (let start = 0; start < accounts.length; start += AT_ONCE) {
    if (Date.now() >= until) {
      counts.skipped = accounts.length - start
      break
    }
    await Promise.all(
      accounts.slice(start, start + AT_ONCE).map(async (account) => {
        try {
          const token = await check(account.id)
          if (token) {
            counts.refused++
            if (!account.expired) refused.push({ ...account, token })
            return
          }
          counts.renewed++
          if (account.lostAt) await db.update(users).set({ permissionLostAt: null }).where(eq(users.id, account.id))
        } catch (error) {
          fail(error)
        }
      }),
    )
  }

  // Several new refusals and not one permission that works: more likely a fault of Spotify
  // or of this installation than people leaving at once. Nothing is marked nor deleted.
  // With one that works, they count: otherwise two people leaving the same day would never
  // be deleted, being new every run. The owner, never deleted, does not count.
  const fresh = refused.filter((account) => !account.lostAt && !account.owner).length
  if (fresh >= 2 && !counts.renewed) {
    counts.held = refused.length
    console.error(`Permission check held: ${fresh} new refusals and no permission renewed`)
    return counts
  }

  // Never the owner.
  const member = (id: string) =>
    and(eq(users.id, id), ne(users.role, 'owner'), ne(users.spotifyId, auth.ownerSpotifyId))
  for (const account of refused) {
    try {
      if (!account.lostAt) {
        const marked = await db.transaction(async (tx) => {
          // Locked first: a sign-in under way is waited for, and the next statement sees
          // what it saved. Then only the authorization that was refused is marked.
          await tx.select({ id: users.id }).from(users).where(eq(users.id, account.id)).for('no key update')
          const stillStored = tx
            .select({ id: spotifyTokens.userId })
            .from(spotifyTokens)
            .where(and(eq(spotifyTokens.userId, account.id), eq(spotifyTokens.refreshToken, account.token)))
          return tx
            .update(users)
            .set({ permissionLostAt: sql`now()` })
            .where(and(eq(users.id, account.id), isNull(users.permissionLostAt), exists(stillStored)))
            .returning({ id: users.id })
        })
        counts.marked += marked.length
        continue
      }
      // Checked again by the delete itself: signing in meanwhile clears the mark.
      const deleted = await db
        .delete(users)
        .where(and(member(account.id), lostLongEnough))
        .returning({ id: users.id })
      counts.deleted += deleted.length
    } catch (error) {
      fail(error)
    }
  }
  return counts
}
