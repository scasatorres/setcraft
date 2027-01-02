import type { Health } from '@setcraft/shared'
import { drizzle } from 'drizzle-orm/node-postgres'
import express from 'express'
import helmet from 'helmet'
import type { Pool } from 'pg'
import { cronRouter } from './cron'
import { errorHandler, notFound } from './errors'
import { createCatalog, reccoBeats, RECCOBEATS_URL } from './modules/catalog'
import { exportRouter } from './modules/export'
import {
  artistSearch,
  generationLimit,
  identityRouter,
  requireUser,
  trackSearch,
  userLimit,
  userPlaylists,
  type IdentityOptions,
  type MusicService,
  type MusicTracks,
} from './modules/identity'
import { artistsRouter, bansRouter, correctionsRouter, setsRouter, tracksRouter, votesRouter } from './modules/sets'

const safeMethods = ['GET', 'HEAD', 'OPTIONS']

export interface AppOptions extends IdentityOptions {
  reccoBeatsUrl?: string
  /** What the caller of the daily task must show. Without it, nobody may run it. */
  cronSecret?: string
  /** Replaces Spotify in the search of single tracks, in tests. */
  musicTracks?: MusicTracks & Pick<MusicService, 'refreshTokens'>
}

export function createApp(pool: Pool, options: AppOptions = {}) {
  const app = express()
  app.use(helmet())

  // Every write must come from the web of this app. Without PUBLIC_URL there is
  // nothing to write: the login is off.
  const origin = options.auth?.publicUrl
  app.use((request, response, next) => {
    if (!origin || safeMethods.includes(request.method) || request.headers.origin === origin) {
      return next()
    }
    response.status(403).json({ error: 'forbidden_origin' })
  })

  app.get('/api/health', async (_request, response) => {
    let database: Health['database'] = 'up'
    try {
      await pool.query('select 1')
    } catch (error) {
      database = 'down'
      console.error('Database check failed:', error instanceof Error ? error.message : 'unknown')
    }
    const body: Health = { api: 'up', database }
    response
      .status(database === 'up' ? 200 : 503)
      .set('Cache-Control', 'no-store')
      .json(body)
  })

  app.use('/api/cron', cronRouter(pool, options))
  app.use('/api', identityRouter(pool, options))

  const { auth } = options
  if (auth) {
    const db = drizzle(pool)
    // One for both: it paces the calls to ReccoBeats.
    const catalog = createCatalog(db, reccoBeats(options.reccoBeatsUrl ?? RECCOBEATS_URL))
    const signedIn = requireUser(db, auth)
    const playlists = userPlaylists(db, auth)
    app.use('/api/sets/:id/export', exportRouter({ db, requireUser: signedIn, playlists }))
    app.use('/api/sets', setsRouter({ db, catalog, requireUser: signedIn, generations: generationLimit(db) }))
    app.use('/api/bans', bansRouter({ db, catalog, requireUser: signedIn }))
    app.use('/api/votes', votesRouter({ db, catalog, requireUser: signedIn }))
    app.use('/api/corrections', correctionsRouter({ db, catalog, requireUser: signedIn }))
    const { search, isrc } = trackSearch(db, auth, options.musicTracks)
    app.use(
      '/api/tracks',
      tracksRouter({
        catalog,
        requireUser: signedIn,
        search,
        isrc,
        searchLimit: userLimit(db, 'trackSearch'),
        addLimit: userLimit(db, 'track'),
      }),
    )
    app.use(
      '/api/artists',
      artistsRouter({
        db,
        catalog,
        requireUser: signedIn,
        search: artistSearch(db, auth, options.music),
        searchLimit: userLimit(db, 'search'),
        addLimit: userLimit(db, 'artist'),
      }),
    )
  } else {
    app.use(['/api/sets', '/api/tracks', '/api/artists', '/api/bans', '/api/votes', '/api/corrections'], (_request, response) => {
      response.status(503).json({ error: 'login_unavailable' })
    })
  }

  app.use(notFound)
  app.use(errorHandler)
  return app
}
