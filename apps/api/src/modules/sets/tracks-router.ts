import { addTrackSchema, searchTracksSchema, type TrackRef, type TrackSearch } from '@setcraft/shared'
import express, { Router, type RequestHandler, type Response } from 'express'
import { describeError } from '../../errors'
import { CatalogUnavailableError, type createCatalog } from '../catalog'
import { MusicServiceError, type FoundTrack } from '../identity'

export interface TracksDependencies {
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
  search: (userId: string, query: string) => Promise<FoundTrack[]>
  isrc: (userId: string, trackId: string) => Promise<string | null>
  /** Each counts an attempt and returns 0, or the seconds to wait. */
  searchLimit: (userId: string) => Promise<number>
  addLimit: (userId: string) => Promise<number>
}

export function tracksRouter({ catalog, requireUser, search, isrc, searchLimit, addLimit }: TracksDependencies) {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)

  async function limited(response: Response, limit: (userId: string) => Promise<number>) {
    const wait = await limit(response.locals.userId)
    if (wait) response.status(429).set('Retry-After', String(wait)).json({ error: 'too_many_attempts' })
    return wait > 0
  }

  function musicFailed(response: Response, error: unknown, step: string) {
    if (!(error instanceof MusicServiceError)) throw error
    console.error(`${step} failed:`, describeError(error))
    if (error.reason === 'revoked') response.status(403).json({ error: 'spotify_permission_ended' })
    else response.status(503).json({ error: 'spotify_unavailable' })
  }

  // Nothing of what Spotify answers is kept.
  router.get('/', async (request, response) => {
    const input = searchTracksSchema.safeParse(request.query)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    if (await limited(response, searchLimit)) return
    try {
      const body: TrackSearch = { tracks: await search(response.locals.userId, input.data.q) }
      response.json(body)
    } catch (error) {
      musicFailed(response, error, 'Track search')
    }
  })

  router.post('/', express.json({ limit: '1kb' }), async (request, response) => {
    const input = addTrackSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    if (await limited(response, addLimit)) return
    const { id } = input.data
    try {
      const track = await catalog.addTrack(id, () => isrc(response.locals.userId, id))
      if (!track) {
        response.status(422).json({ error: 'track_without_data' })
        return
      }
      const body: TrackRef = { id, title: track.title, artists: track.artistNames }
      response.json(body)
    } catch (error) {
      if (error instanceof CatalogUnavailableError) response.status(503).json({ error: 'catalog_unavailable' })
      else musicFailed(response, error, 'Track lookup')
    }
  })

  return router
}
