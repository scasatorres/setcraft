import { and, eq, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { spotifyTokens } from '../../db/schema'
import { createVault } from './crypto'
import {
  MusicServiceError,
  type FoundArtist,
  type MusicPlaylists,
  type MusicService,
  type MusicTracks,
} from './music-service'
import type { AuthConfig } from './router'
import { SCOPE, spotifyMusicService } from './spotify'

/** A token this close to its end is renewed before using it. */
const MARGIN = 60_000
/** How long a request waits for the renewal another one is doing. */
const PATIENCE = 12_000

/**
 * Calls the provider as a user. The tokens never leave this module: an expired one
 * is renewed here.
 */
function asUser(
  db: NodePgDatabase,
  auth: AuthConfig,
  music: Pick<MusicService, 'refreshTokens'>,
  /** Told which stored refresh token, as sealed, the provider says to be over. */
  onRefused?: (sealed: string) => void,
) {
  const vault = createVault(auth.appSecret)
  const ended = () => new MusicServiceError('revoked', 'No usable permission is stored')

  /** The stored token, unless it is over or the provider has just rejected it. */
  function usable(userId: string, row: typeof spotifyTokens.$inferSelect, rejected?: string) {
    if (row.accessExpiresAt.getTime() - MARGIN <= Date.now()) return null
    const token = vault.open('token', row.accessToken, userId)
    return token === rejected ? null : token
  }

  /** `renew` asks the provider for another one even if the stored token is still good. */
  async function accessToken(userId: string, rejected?: string, renew = false) {
    const own = eq(spotifyTokens.userId, userId)
    for (const until = Date.now() + PATIENCE; Date.now() < until; ) {
      const [row] = await db.select().from(spotifyTokens).where(own)
      if (!row) throw ended()
      const current = !renew && usable(userId, row, rejected)
      if (current) return current

      // One renewal at a time per user: the provider may replace the refresh token,
      // and using the old one twice ends the permission. Nobody waits on the lock,
      // which would outlast the time limit of a query. It is not a lock on the row,
      // so that signing in and deleting the account do not wait for the provider.
      const renewed = await db.transaction(async (tx) => {
        const lock = await tx.execute<{ taken: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtext('spotify_tokens'), hashtext(${userId})) as taken`,
        )
        if (!lock.rows[0]?.taken) return null
        const [stored] = await tx.select().from(spotifyTokens).where(own)
        if (!stored) throw ended()
        const already = !renew && usable(userId, stored, rejected)
        if (already) return already
        const refreshToken = vault.open('token', stored.refreshToken, userId)
        if (!refreshToken) throw ended()
        // What the provider answers is only about this token: signing in may store
        // another one meanwhile. The sealed text differs on every write.
        const unchanged = and(own, eq(spotifyTokens.refreshToken, stored.refreshToken))
        const tokens = await music.refreshTokens(refreshToken).catch(async (error) => {
          if (!(error instanceof MusicServiceError) || error.reason !== 'revoked') throw error
          const [same] = await tx.select({ id: spotifyTokens.userId }).from(spotifyTokens).where(unchanged)
          if (!same) return null
          onRefused?.(stored.refreshToken)
          throw error
        })
        // The date of the authorization stays: a renewal does not extend it.
        const saved =
          tokens &&
          (await tx
            .update(spotifyTokens)
            .set({
              accessToken: vault.seal('token', tokens.accessToken, userId),
              accessExpiresAt: tokens.accessExpiresAt,
              ...(tokens.refreshToken && { refreshToken: vault.seal('token', tokens.refreshToken, userId) }),
              ...(tokens.scope !== undefined && { scope: tokens.scope }),
            })
            .where(unchanged)
            .returning({ id: spotifyTokens.userId }))
        if (saved?.length) return tokens!.accessToken
        // Replaced or gone: what is stored now, if anything, is the one to use.
        renew = false
        return null
      })
      if (renewed) return renewed
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new MusicServiceError('unavailable', 'The renewal of the token is taking too long')
  }

  async function run<T>(userId: string, call: (accessToken: string) => Promise<T>): Promise<T> {
    const token = await accessToken(userId)
    try {
      return await call(token)
    } catch (error) {
      if (!(error instanceof MusicServiceError) || error.reason !== 'unauthorized') throw error
      // Rejected before its time: renew it once. This also finds out if the permission ended.
      // What it rejected was not done, and what was done before is overwritten again.
      const renewed = await accessToken(userId, token).catch((failure) => {
        if (!(failure instanceof MusicServiceError)) throw failure
        // What had already reached the provider is still to be told.
        throw new MusicServiceError(failure.reason, failure.message, { ...failure.details, added: error.details.added })
      })
      return call(renewed)
    }
  }

  return Object.assign(run, { renew: (userId: string) => accessToken(userId, undefined, true) })
}

/**
 * Renews the permission of a user, to find out whether they still give it. Returns null
 * if they do; if the provider itself says it is over, the refresh token it refused, as
 * stored. Any other failure throws.
 */
export function permissionCheck(db: NodePgDatabase, auth: AuthConfig, music: Pick<MusicService, 'refreshTokens'>) {
  return async (userId: string): Promise<string | null> => {
    // A token that cannot be read is also told as `revoked`, and says nothing of the permission.
    let refused: string | undefined
    const run = asUser(db, auth, music, (sealed) => (refused = sealed))
    try {
      await run.renew(userId)
      return null
    } catch (error) {
      if (refused) return refused
      throw error
    }
  }
}

export function artistSearch(db: NodePgDatabase, auth: AuthConfig, music: MusicService = spotifyMusicService(auth)) {
  const run = asUser(db, auth, music)
  return (userId: string, query: string): Promise<FoundArtist[]> =>
    run(userId, (token) => music.searchArtists(token, query))
}

export function trackSearch(
  db: NodePgDatabase,
  auth: AuthConfig,
  music: MusicTracks & Pick<MusicService, 'refreshTokens'> = spotifyMusicService(auth),
) {
  const run = asUser(db, auth, music)
  return {
    search: (userId: string, query: string) => run(userId, (token) => music.searchTracks(token, query)),
    isrc: (userId: string, trackId: string) => run(userId, (token) => music.trackIsrc(token, trackId)),
  }
}

/**
 * The playlists of a user. Refused as `revoked`, before any call, if the permission
 * they gave does not cover all this needs.
 */
export function userPlaylists(db: NodePgDatabase, auth: AuthConfig) {
  const music: MusicService & MusicPlaylists = spotifyMusicService(auth)
  const run = asUser(db, auth, music)
  return async (userId: string) => {
    const [row] = await db
      .select({ scope: spotifyTokens.scope })
      .from(spotifyTokens)
      .where(eq(spotifyTokens.userId, userId))
    const granted = row?.scope?.split(' ') ?? []
    if (!SCOPE.split(' ').every((scope) => granted.includes(scope))) {
      throw new MusicServiceError('revoked', 'The permission given does not cover playlists')
    }
    return {
      exists: (id: string) => run(userId, (token) => music.hasPlaylist(token, id)),
      create: (name: string) => run(userId, (token) => music.createPlaylist(token, name)),
      rename: (id: string, name: string) => run(userId, (token) => music.renamePlaylist(token, id, name)),
      replace: (id: string, trackIds: string[]) => run(userId, (token) => music.replacePlaylist(token, id, trackIds)),
    }
  }
}
