import type { Ban } from '@setcraft/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { bans } from '../../db/schema'
import type { createCatalog } from '../catalog'

export interface BansDependencies {
  db: NodePgDatabase
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
}

/** The list of what a user banned. Bans are made from a set. */
export function bansRouter({ db, catalog, requireUser }: BansDependencies) {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)

  router.get('/', async (_request, response) => {
    // Other versions of a banned track are told by its data, which expires.
    const banned = await db
      .select({ id: bans.spotifyId })
      .from(bans)
      .where(and(eq(bans.userId, response.locals.userId), eq(bans.kind, 'track')))
    await catalog.refreshTracks(banned.map((row) => row.id))
    const list: Ban[] = await db
      .select({ id: bans.id, kind: bans.kind, name: bans.name, artists: bans.artists })
      .from(bans)
      .where(eq(bans.userId, response.locals.userId))
      .orderBy(desc(bans.createdAt), bans.id)
    response.json({ bans: list })
  })

  router.delete('/:id', async (request, response) => {
    const id = z.uuid().safeParse(request.params.id)
    const lifted = id.success
      ? await db
          .delete(bans)
          .where(and(eq(bans.id, id.data), eq(bans.userId, response.locals.userId)))
          .returning({ id: bans.id })
      : []
    if (!lifted.length) {
      response.status(404).json({ error: 'not_found' })
      return
    }
    response.status(204).end()
  })

  return router
}
