import { voteSchema, type TrackVote } from '@setcraft/shared'
import { and, desc, eq, exists, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import express, { Router, type RequestHandler } from 'express'
import { artists, sets, setTracks, trackArtists, tracks, trackVotes } from '../../db/schema'
import type { createCatalog } from '../catalog'

export interface VotesDependencies {
  db: NodePgDatabase
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
}

/** The votes of a user. A vote edits no set: it has no revision. */
export function votesRouter({ db, catalog, requireUser }: VotesDependencies) {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)

  /** Whether some set of this user has the track. */
  const inASet = (userId: string, trackId: typeof trackVotes.trackId | string) =>
    exists(
      db
        .select({ id: setTracks.id })
        .from(setTracks)
        .innerJoin(sets, eq(sets.id, setTracks.setId))
        .where(and(eq(sets.userId, userId), eq(setTracks.trackId, trackId))),
    ) as SQL<boolean>

  router.get('/', async (_request, response) => {
    const userId: string = response.locals.userId
    // Voted tracks are in use: their data is kept up, as that of banned ones.
    const voted = await db.select({ id: trackVotes.trackId }).from(trackVotes).where(eq(trackVotes.userId, userId))
    await catalog.refreshTracks(voted.map((row) => row.id))
    const list: TrackVote[] = await db
      .select({
        trackId: trackVotes.trackId,
        value: trackVotes.value,
        title: trackVotes.name,
        artists: trackVotes.artists,
        // Only those can be voted again.
        restorable: inASet(userId, trackVotes.trackId),
      })
      .from(trackVotes)
      .where(eq(trackVotes.userId, userId))
      .orderBy(desc(trackVotes.createdAt), trackVotes.trackId)
    response.json({ votes: list })
  })

  // Sets or changes the vote of a song of one of the sets of the user.
  router.put('/:trackId', express.json({ limit: '1kb' }), async (request, response) => {
    const input = voteSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const userId: string = response.locals.userId
    const trackId = String(request.params.trackId)
    const credited = await db
      .select({ title: tracks.title, artistId: artists.spotifyId, artist: artists.name })
      .from(tracks)
      .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
      .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
      .where(and(eq(tracks.spotifyId, trackId), inASet(userId, trackId)))
      .orderBy(trackArtists.position)
    if (!credited.length) {
      response.status(404).json({ error: 'not_found' })
      return
    }
    const vote = {
      value: input.data.value,
      name: credited[0]!.title,
      artists: credited.map((row) => row.artist),
      artistIds: credited.map((row) => row.artistId),
    }
    await db
      .insert(trackVotes)
      .values({ userId, trackId, ...vote })
      .onConflictDoUpdate({ target: [trackVotes.userId, trackVotes.trackId], set: vote })
    response.status(204).end()
  })

  router.delete('/:trackId', async (request, response) => {
    const removed = await db
      .delete(trackVotes)
      .where(and(eq(trackVotes.userId, response.locals.userId), eq(trackVotes.trackId, request.params.trackId)))
      .returning({ id: trackVotes.trackId })
    if (!removed.length) {
      response.status(404).json({ error: 'not_found' })
      return
    }
    response.status(204).end()
  })

  return router
}
