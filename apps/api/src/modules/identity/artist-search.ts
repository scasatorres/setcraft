import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { spotifyTokens } from '../../db/schema'
import { createVault } from './crypto'
import { MusicServiceError, type FoundArtist, type MusicService } from './music-service'
import type { AuthConfig } from './router'
import { spotifyMusicService } from './spotify'

/** A token this close to its end is renewed before using it. */
const MARGIN = 60_000
/** How long a request waits for the renewal another one is doing. */
const PATIENCE = 12_000

/**
 * Searches the provider as a user. The tokens never leave this module: an expired
 * one is renewed here.
 */
export function artistSearch(db: NodePgDatabase, auth: AuthConfig, music: MusicService = spotifyMusicService(auth)) {
  const vault = createVault(auth.appSecret)
  const ended = () => new MusicServiceError('revoked', 'No usable permission is stored')

  /** The stored token, unless it is over or the provider has just rejected it. */
  function usable(userId: string, row: typeof spotifyTokens.$inferSelect, rejected?: string) {
    if (row.accessExpiresAt.getTime() - MARGIN <= Date.now()) return null
    const token = vault.open('token', row.accessToken, userId)
    return token === rejected ? null : token
  }

  async function accessToken(userId: string, rejected?: string) {
    const own = eq(spotifyTokens.userId, userId)
    for (const until = Date.now() + PATIENCE; Date.now() < until; ) {
      const [row] = await db.select().from(spotifyTokens).where(own)
      if (!row) throw ended()
      const current = usable(userId, row, rejected)
      if (current) return current

      // One renewal at a time per user: the provider may replace the refresh token,
      // and using the old one twice ends the permission. Nobody waits on the lock,
      // which would outlast the time limit of a query.
      const renewed = await db.transaction(async (tx) => {
        const [locked] = await tx.select().from(spotifyTokens).where(own).for('update', { skipLocked: true })
        if (!locked) return null
        const already = usable(userId, locked, rejected)
        if (already) return already
        const refreshToken = vault.open('token', locked.refreshToken, userId)
        if (!refreshToken) throw ended()
        const tokens = await music.refreshTokens(refreshToken)
        // The date of the authorization stays: a renewal does not extend it.
        await tx
          .update(spotifyTokens)
          .set({
            accessToken: vault.seal('token', tokens.accessToken, userId),
            accessExpiresAt: tokens.accessExpiresAt,
            ...(tokens.refreshToken && { refreshToken: vault.seal('token', tokens.refreshToken, userId) }),
          })
          .where(own)
        return tokens.accessToken
      })
      if (renewed) return renewed
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new MusicServiceError('unavailable', 'The renewal of the token is taking too long')
  }

  return async function search(userId: string, query: string): Promise<FoundArtist[]> {
    const token = await accessToken(userId)
    try {
      return await music.searchArtists(token, query)
    } catch (error) {
      if (!(error instanceof MusicServiceError) || error.reason !== 'unauthorized') throw error
      // Rejected before its time: renew it once. This also finds out if the permission ended.
      return music.searchArtists(await accessToken(userId, token), query)
    }
  }
}
