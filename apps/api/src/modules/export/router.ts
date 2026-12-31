import { exportRequestSchema, type Exported } from '@setcraft/shared'
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import express, { Router, type RequestHandler } from 'express'
import { z } from 'zod'
import { setExports, sets, setTracks } from '../../db/schema'
import { describeError } from '../../errors'
import { MusicServiceError, type userPlaylists } from '../identity'

export interface ExportDependencies {
  db: NodePgDatabase
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
  playlists: ReturnType<typeof userPlaylists>
}

/** Longer than the function of the API may live: after this, the one who claimed is gone. */
const running = sql<boolean>`coalesce(${setExports.claimedAt} > now() - interval '90 seconds', false)`

const playlistUrl = (id: string) => `https://open.spotify.com/playlist/${id}`

/** The tracks of a set in order. Gaps have no track; what was removed or banned is not in it. */
async function tracksOf(db: NodePgDatabase, setId: string) {
  const rows = await db
    .select({ trackId: setTracks.trackId })
    .from(setTracks)
    .where(
      and(
        eq(setTracks.setId, setId),
        eq(setTracks.removed, false),
        eq(setTracks.banned, false),
        isNotNull(setTracks.trackId),
      ),
    )
    .orderBy(asc(setTracks.position))
  return rows.map((row) => row.trackId!)
}

/** What is known of the playlist of a set, without asking Spotify. */
export async function exportOf(db: NodePgDatabase, setId: string) {
  const [row] = await db
    .select({ playlistId: setExports.playlistId, state: setExports.state, trackIds: setExports.trackIds, running })
    .from(setExports)
    .where(eq(setExports.setId, setId))
  if (!row) return null
  const url = row.playlistId ? playlistUrl(row.playlistId) : null
  if (row.running) return { state: 'exporting' as const, url }
  if (!url) return null
  const sent = row.state === 'done' ? row.trackIds : null
  const changed = !!sent && sent.join() !== (await tracksOf(db, setId)).join()
  return { state: row.state, url, ...(changed && { changed }) }
}

/** Mounted under a set: `POST /api/sets/:id/export`. */
export function exportRouter({ db, requireUser, playlists }: ExportDependencies) {
  const router = Router({ mergeParams: true })
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)

  router.post('/', express.json({ limit: '1kb' }), async (request, response) => {
    const input = exportRequestSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const userId: string = response.locals.userId
    const id = z.uuid().safeParse((request.params as { id?: string }).id)
    const [set] = id.success
      ? await db.select().from(sets).where(and(eq(sets.id, id.data), eq(sets.userId, userId)))
      : []
    if (!set) {
      response.status(404).json({ error: 'not_found' })
      return
    }
    const trackIds = await tracksOf(db, set.id)
    if (!trackIds.length) {
      response.status(422).json({ error: 'nothing_to_export' })
      return
    }

    const own = eq(setExports.setId, set.id)
    // In one statement: of two at once, one gets no row.
    const [claimed] = await db
      .insert(setExports)
      .values({ setId: set.id, claimedAt: sql`now()` })
      .onConflictDoUpdate({ target: setExports.setId, set: { claimedAt: sql`now()` }, setWhere: sql`not ${running}` })
      .returning()
    if (!claimed) {
      response.status(409).json({ error: 'export_running' })
      return
    }
    const save = (values: Partial<typeof setExports.$inferInsert>) => db.update(setExports).set(values).where(own)

    interface Answer {
      status: number
      body: object
      retryAfter?: number
    }
    const refusal = (status: number, error: string, more?: object) => ({ status, body: { error, ...more } })

    async function send(): Promise<Answer> {
      let playlistId = claimed!.playlistId
      /** Something of the playlist may have changed. */
      let writing = false
      try {
        const spotify = await playlists(userId)
        if (playlistId && !(await spotify.exists(playlistId))) {
          if (!input.data!.createNew) return refusal(409, 'playlist_gone')
          playlistId = null
        }
        // Completing a half export needs no agreement; replacing a whole one does.
        if (playlistId && claimed!.state === 'done' && !input.data!.confirmUpdate) {
          return refusal(409, 'confirm_update')
        }
        const created = !playlistId
        if (!playlistId) {
          playlistId = await spotify.create(input.data!.name ?? set!.name)
          // Before the tracks: whatever fails next, trying again uses this one.
          try {
            await save({ playlistId, state: 'partial', exportedAt: null })
          } catch (error) {
            // Created and not remembered: trying again would create a second one.
            console.error('Export failed:', describeError(error))
            return refusal(502, 'create_unconfirmed')
          }
          writing = true
        } else {
          writing = true
          await save({ state: 'partial' })
          // One never completed keeps the name it was created with.
          const name = input.data!.name ?? (claimed!.exportedAt ? set!.name : undefined)
          if (name) await spotify.rename(playlistId, name)
        }
        await spotify.replace(playlistId, trackIds)
        await save({ state: 'done', exportedAt: new Date(), trackIds })
        const body: Exported = { url: playlistUrl(playlistId), total: trackIds.length, created }
        return { status: 200, body }
      } catch (error) {
        if (!(error instanceof MusicServiceError)) throw error
        console.error('Export failed:', describeError(error))
        const { reason, details } = error
        /** What the playlist is missing, for whatever stopped the writing. */
        const missing = writing ? { added: details.added ?? 0, total: trackIds.length } : undefined
        if (reason === 'revoked' || reason === 'unauthorized' || reason === 'forbidden') {
          return refusal(403, 'spotify_permission', missing)
        }
        if (reason === 'limited') {
          const limit = refusal(429, 'spotify_limit', { quota: !!details.quota, ...missing })
          return { ...limit, retryAfter: details.retryAfter }
        }
        if (missing) return refusal(502, 'export_partial', missing)
        // Without a playlist yet, only its creation may have left something behind.
        return refusal(502, !playlistId && details.unsure ? 'create_unconfirmed' : 'spotify_unavailable')
      }
    }

    let answer: Answer
    try {
      answer = await send()
    } finally {
      // Released before answering: whoever asks next must find it free. A claim
      // without a playlist leaves nothing to remember.
      // A release that fails must not hide the answer: the claim runs out by itself.
      await db
        .delete(setExports)
        .where(and(own, isNull(setExports.playlistId)))
        .then(() => save({ claimedAt: null }))
        .catch((error) => console.error('Export not released:', describeError(error)))
    }
    if (answer.retryAfter !== undefined) response.set('Retry-After', String(answer.retryAfter))
    response.status(answer.status).json(answer.body)
  })

  return router
}
