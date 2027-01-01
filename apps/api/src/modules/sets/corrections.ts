import type { TrackCorrection } from '@setcraft/shared'
import { and, asc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Router, type RequestHandler } from 'express'
import { artists, trackArtists, trackOverrides, tracks } from '../../db/schema'
import type { createCatalog } from '../catalog'

export interface CorrectionsDependencies {
  db: NodePgDatabase
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
}

/**
 * The corrections of a user, to undo them even when no set holds the track any more.
 * They are made from a set.
 */
export function correctionsRouter({ db, catalog, requireUser }: CorrectionsDependencies) {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)

  router.get('/', async (_request, response) => {
    const corrected = await db
      .select({ id: trackOverrides.trackId })
      .from(trackOverrides)
      .where(eq(trackOverrides.userId, response.locals.userId))
    await catalog.refreshTracks(corrected.map((row) => row.id))
    const rows = await db
      .select({
        trackId: trackOverrides.trackId,
        title: tracks.title,
        artist: artists.name,
        bpm: trackOverrides.bpm,
        camelot: trackOverrides.camelot,
      })
      .from(trackOverrides)
      .innerJoin(tracks, eq(tracks.spotifyId, trackOverrides.trackId))
      .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
      .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
      .where(eq(trackOverrides.userId, response.locals.userId))
      .orderBy(asc(tracks.title), trackOverrides.trackId, trackArtists.position)
    const found = new Map<string, TrackCorrection>()
    for (const { artist, ...row } of rows) {
      const correction = found.get(row.trackId) ?? { ...row, artists: [] }
      correction.artists.push(artist)
      found.set(row.trackId, correction)
    }
    response.json({ corrections: [...found.values()] })
  })

  router.delete('/:trackId', async (request, response) => {
    const restored = await db
      .delete(trackOverrides)
      .where(
        and(eq(trackOverrides.userId, response.locals.userId), eq(trackOverrides.trackId, request.params.trackId)),
      )
      .returning({ trackId: trackOverrides.trackId })
    if (!restored.length) {
      response.status(404).json({ error: 'not_found' })
      return
    }
    response.status(204).end()
  })

  return router
}
