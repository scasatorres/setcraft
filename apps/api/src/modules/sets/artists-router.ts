import {
  addArtistSchema,
  profileIdSchema,
  searchArtistsSchema,
  type ArtistSearch,
  type ReferenceArtists,
} from '@setcraft/shared'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import express, { Router, type RequestHandler, type Response } from 'express'
import { describeError } from '../../errors'
import { CatalogUnavailableError, type createCatalog } from '../catalog'
import { MusicServiceError, type FoundArtist } from '../identity'
import { currentArtists, initialIds, named } from './reference'

export interface ArtistsDependencies {
  db: NodePgDatabase
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
  search: (userId: string, query: string) => Promise<FoundArtist[]>
  /** Each counts an attempt and returns 0, or the seconds to wait. */
  searchLimit: (userId: string) => Promise<number>
  addLimit: (userId: string) => Promise<number>
}

export function artistsRouter({ db, catalog, requireUser, search, searchLimit, addLimit }: ArtistsDependencies) {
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

  // Nothing of what Spotify answers is kept.
  router.get('/', async (request, response) => {
    const input = searchArtistsSchema.safeParse(request.query)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    if (await limited(response, searchLimit)) return
    try {
      const body: ArtistSearch = { artists: await search(response.locals.userId, input.data.q) }
      response.json(body)
    } catch (error) {
      if (!(error instanceof MusicServiceError)) throw error
      console.error('Artist search failed:', describeError(error))
      if (error.reason === 'revoked') response.status(403).json({ error: 'spotify_permission_ended' })
      else response.status(503).json({ error: 'spotify_unavailable' })
    }
  })

  router.post('/', express.json({ limit: '1kb' }), async (request, response) => {
    const input = addArtistSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    if (await limited(response, addLimit)) return
    const { id } = input.data
    try {
      const name = await catalog.add(id)
      if (name === null) response.status(422).json({ error: 'artist_without_tracks' })
      else response.json({ id, name })
    } catch (error) {
      if (!(error instanceof CatalogUnavailableError)) throw error
      response.status(503).json({ error: 'catalog_unavailable' })
    }
  })

  router.get('/reference/:profile', async (request, response) => {
    const profile = profileIdSchema.safeParse(request.params.profile)
    if (!profile.success) {
      response.status(404).json({ error: 'not_found' })
      return
    }
    const current = await currentArtists(db, response.locals.userId, profile.data)
    const initial = initialIds(profile.data)
    const names = await catalog.loadedNames([...current, ...initial])
    const body: ReferenceArtists = {
      artists: named(current, profile.data, names),
      initial: named(initial, profile.data, names),
    }
    response.json(body)
  })

  return router
}
