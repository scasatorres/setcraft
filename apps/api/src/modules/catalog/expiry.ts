// ReccoBeats data comes from Spotify, whose terms do not let it be kept for good: a track
// expires after 30 days. One in use is fetched again; any other is deleted.
import { and, eq, exists, inArray, isNotNull, isNull, lt, not, notExists, or, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { artists, bans, referenceArtists, sets, setTracks, trackArtists, trackOverrides, tracks, trackVotes } from '../../db/schema'

export type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** Rows of each table that one purge may delete. */
export const PURGE_BATCH = 500
/** Tracks one request may fetch again: as many as the longest set holds. */
const REFRESH_BATCH = 120

const expired = lt(tracks.fetchedAt, sql`now() - interval '30 days'`)
/** Not asked for, nor held, in the last day. */
const idle = or(isNull(tracks.triedAt), lt(tracks.triedAt, sql`now() - interval '1 day'`))

/**
 * Deletes a batch of expired tracks that nobody uses, and the artists left without any.
 * Says whether there may be more.
 */
export function purge(db: NodePgDatabase) {
  return db.transaction(async (tx) => {
    // A track banned, voted or corrected is in use too: it must still be there to apply and list.
    const old = and(
      expired,
      idle,
      notExists(tx.select({ id: setTracks.setId }).from(setTracks).where(eq(setTracks.trackId, tracks.spotifyId))),
      notExists(
        tx.select({ id: bans.id }).from(bans).where(and(eq(bans.kind, 'track'), eq(bans.spotifyId, tracks.spotifyId))),
      ),
      notExists(tx.select({ id: trackVotes.userId }).from(trackVotes).where(eq(trackVotes.trackId, tracks.spotifyId))),
      notExists(
        tx.select({ id: trackOverrides.userId }).from(trackOverrides).where(eq(trackOverrides.trackId, tracks.spotifyId)),
      ),
    )
    // Locked first, skipping what a set being saved holds; then checked again by the delete,
    // which sees whatever was committed before the lock.
    const victims = await tx
      .select({ id: tracks.spotifyId })
      .from(tracks)
      .where(old)
      .limit(PURGE_BATCH)
      .for('update', { skipLocked: true })
    if (victims.length) {
      // An artist loaded long ago no longer has all their tracks here: load them anew, or say
      // they cannot be had. One being written right now is skipped: that load brings them all.
      const partial = await tx
        .select({ id: artists.spotifyId })
        .from(artists)
        .where(
          and(
            lt(artists.loadedAt, sql`now() - interval '30 days'`),
            inArray(
              artists.spotifyId,
              tx
                .select({ id: trackArtists.artistId })
                .from(trackArtists)
                .where(inArray(trackArtists.trackId, victims.map((row) => row.id))),
            ),
          ),
        )
        .for('no key update', { skipLocked: true })
      if (partial.length) {
        await tx.update(artists).set({ loadedAt: null }).where(inArray(artists.spotifyId, partial.map((row) => row.id)))
      }
      await tx.delete(tracks).where(and(inArray(tracks.spotifyId, victims.map((row) => row.id)), old))
    }

    const empty = notExists(
      tx.select({ id: trackArtists.trackId }).from(trackArtists).where(eq(trackArtists.artistId, artists.spotifyId)),
    )
    /** Somebody's list names them: their row stays, to show the name, but not as loaded. */
    const listed = or(
      exists(
        tx.select({ id: referenceArtists.userId }).from(referenceArtists).where(eq(referenceArtists.artistId, artists.spotifyId)),
      ),
      exists(
        tx
          .select({ id: sets.id })
          .from(sets)
          .where(sql`${artists.spotifyId} = any(${sets.artistIds} || ${sets.missingArtistIds})`),
      ),
    )!
    const orphans = await tx
      .select({ id: artists.spotifyId })
      .from(artists)
      .where(and(empty, or(isNotNull(artists.loadedAt), not(listed))))
      .limit(PURGE_BATCH)
      .for('update', { skipLocked: true })
    if (orphans.length) {
      const these = and(inArray(artists.spotifyId, orphans.map((row) => row.id)), empty)
      await tx.update(artists).set({ loadedAt: null }).where(and(these, listed))
      await tx.delete(artists).where(and(these, not(listed)))
    }
    return victims.length === PURGE_BATCH || orphans.length === PURGE_BATCH
  })
}

/** Purges batch after batch, at least one, until nothing is left or the time is up. Says whether it finished. */
export async function purgeAll(db: NodePgDatabase, until: number) {
  do {
    if (!(await purge(db))) return true
  } while (Date.now() < until)
  return false
}

/** Of these, the expired ones this request must fetch again: no other gets them for a day. */
export function claimExpired(db: NodePgDatabase, ids: string[]) {
  const due = db
    .select({ id: tracks.spotifyId })
    .from(tracks)
    .where(and(inArray(tracks.spotifyId, ids), expired, idle))
    .limit(REFRESH_BATCH)
    .for('no key update', { skipLocked: true })
  return db
    .update(tracks)
    .set({ triedAt: sql`now()` })
    .where(inArray(tracks.spotifyId, due))
    .returning({ id: tracks.spotifyId, isrc: tracks.isrc })
}

/** Gives back a claim that was not used. */
export async function release(db: NodePgDatabase, ids: string[]) {
  if (!ids.length) return
  await db.update(tracks).set({ triedAt: null }).where(inArray(tracks.spotifyId, ids))
}

/** Keeps the purge away, for a day, from expired tracks someone is about to use. */
export async function hold(db: NodePgDatabase, ids: string[]) {
  if (!ids.length) return
  await db.update(tracks).set({ triedAt: sql`now()` }).where(and(inArray(tracks.spotifyId, ids), expired))
}

/**
 * Of these tracks, those still there, locked until the transaction ends: a purge cannot
 * delete them before they are saved in a set.
 */
export async function keep<T extends { id: string }>(tx: Transaction, list: T[]) {
  if (!list.length) return list
  const rows = await tx
    .select({ id: tracks.spotifyId })
    .from(tracks)
    .where(inArray(tracks.spotifyId, list.map((track) => track.id)))
    .for('key share')
  const there = new Set(rows.map((row) => row.id))
  return list.filter((track) => there.has(track.id))
}
