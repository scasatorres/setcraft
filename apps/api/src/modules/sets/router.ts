import { randomInt } from 'node:crypto'
import {
  createSetSchema,
  renameSetSchema,
  SET_LIMITS,
  type SetDetail,
  type SetEntry,
  type setListSchema,
} from '@setcraft/shared'
import { and, asc, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import express, { Router, type RequestHandler, type Response } from 'express'
import { z } from 'zod'
import { artists, setPhases, sets, setTracks, trackArtists, tracks } from '../../db/schema'
import { CatalogUnavailableError, type CatalogTrack, type createCatalog } from '../catalog'
import type { UsageLimit } from '../identity'
import { generateSet, transition, type ProposedPhase, type SongRef } from './engine'
import { currentArtists, initialIds, keepArtists, named } from './reference'

export interface SetsDependencies {
  db: NodePgDatabase
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
  generations: UsageLimit
}

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** Songs of the other sets of the user. */
async function usedSongs(tx: Transaction, userId: string): Promise<SongRef[]> {
  const rows = await tx
    .select({
      id: tracks.spotifyId,
      titleKey: tracks.titleKey,
      isrc: tracks.isrc,
      artistId: trackArtists.artistId,
    })
    .from(sets)
    .innerJoin(setTracks, eq(setTracks.setId, sets.id))
    .innerJoin(tracks, eq(tracks.spotifyId, setTracks.trackId))
    .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
    .where(eq(sets.userId, userId))
  const songs = new Map<string, SongRef>()
  for (const { artistId, ...row } of rows) {
    const song = songs.get(row.id) ?? { ...row, artistIds: [] }
    song.artistIds.push(artistId)
    songs.set(row.id, song)
  }
  return [...songs.values()]
}

/** The name, numbered from the second time on. */
function freeName(base: string, taken: string[]) {
  let name = base
  for (let n = 2; taken.includes(name); n++) {
    const suffix = ` (${n})`
    name = `${base.slice(0, 60 - suffix.length)}${suffix}`
  }
  return name
}

async function save(tx: Transaction, set: typeof sets.$inferInsert, phases: ProposedPhase[]) {
  const [created] = await tx.insert(sets).values(set).returning({ id: sets.id })
  const setId = created!.id
  await tx.insert(setPhases).values(
    phases.map(({ key, minutes, bpmFrom, bpmTo }, position) => ({ setId, position, key, minutes, bpmFrom, bpmTo })),
  )
  const entries = phases.flatMap((phase, phasePosition) => phase.entries.map((entry) => ({ entry, phasePosition })))
  await tx.insert(setTracks).values(
    entries.map(({ entry, phasePosition }, position) => ({
      setId,
      position,
      phasePosition,
      ...('gap' in entry
        ? { gapReason: entry.gap, gapBpmFrom: entry.bpmFrom, gapBpmTo: entry.bpmTo }
        : entry),
    })),
  )
  return setId
}

export function setsRouter({ db, catalog, requireUser, generations }: SetsDependencies) {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)

  router.post('/', express.json({ limit: '4kb' }), async (request, response) => {
    const input = createSetSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const userId: string = response.locals.userId
    const refuse = (wait: number) =>
      response.status(429).set('Retry-After', String(wait)).json({ error: 'too_many_sets' })
    await generations.deleteExpired()
    // Before the catalog, to spare the work to whoever has no sets left.
    const early = await generations.wait(userId)
    if (early) {
      refuse(early)
      return
    }

    const { profile, duration, bpm, name, popularity, trackMinutes, phases: tuned, allowRepeated } = input.data
    const settings = { popularity, trackMinutes, phases: tuned, allowRepeated }
    const chosen = input.data.artistIds
    if (chosen) {
      // Only those checked when they were added: this does not load whatever is asked.
      const loaded = await catalog.loadedNames(chosen)
      const initial = initialIds(profile)
      if (!chosen.every((id) => loaded.has(id) || initial.includes(id))) {
        response.status(400).json({ error: 'unknown_artist' })
        return
      }
    }
    const artistIds = chosen ?? (await currentArtists(db, userId, profile))
    let loaded: { tracks: CatalogTrack[]; missing: string[] }
    try {
      loaded = await catalog.load(artistIds)
    } catch (error) {
      if (!(error instanceof CatalogUnavailableError)) throw error
      response.status(503).json({ error: 'catalog_unavailable' })
      return
    }
    const result = await db.transaction(async (tx) => {
      // One at a time per user: two at once would not see each other's songs, names and count.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sets:${userId}`}))`)
      const wait = await generations.wait(userId, tx)
      if (wait) return { wait }
      const seed = randomInt(2 ** 31)
      const used = allowRepeated ? [] : await usedSongs(tx, userId)
      const phases = generateSet({ ...settings, profile, duration, bpm, seed, candidates: loaded.tracks, used })
      const names = await tx.select({ name: sets.name }).from(sets).where(eq(sets.userId, userId))
      const made = { userId, profile, duration, bpm, seed, settings }
      const set = { ...made, artistIds, missingArtistIds: loaded.missing }
      const id = await save(tx, { ...set, name: freeName(name, names.map((row) => row.name)) }, phases)
      if (chosen) await keepArtists(tx, userId, profile, chosen)
      // Only a set that was made counts: both are kept, or neither.
      await generations.record(userId, tx)
      return { id }
    })
    if ('wait' in result) {
      refuse(result.wait!)
      return
    }
    response.status(201).json({ id: result.id })
  })

  const summary = (set: typeof sets.$inferSelect) => ({
    id: set.id,
    name: set.name,
    profile: set.profile,
    duration: set.duration,
    bpm: set.bpm,
    createdAt: set.createdAt.toISOString(),
  })

  router.get('/', async (_request, response) => {
    const list = await db
      .select()
      .from(sets)
      .where(eq(sets.userId, response.locals.userId))
      .orderBy(desc(sets.createdAt), sets.id)
    const phases = list.length
      ? await db
          .select()
          .from(setPhases)
          .where(inArray(setPhases.setId, list.map((set) => set.id)))
          .orderBy(asc(setPhases.position))
      : []
    const body: z.infer<typeof setListSchema> = {
      sets: list.map((set) => ({
        ...summary(set),
        phases: phases.filter((phase) => phase.setId === set.id).map(({ key, minutes }) => ({ key, minutes })),
      })),
    }
    response.json(body)
  })

  /** The set of the address if it is of this user; undefined for an ID that cannot be one. */
  const own = (id: unknown, userId: string) => {
    const parsed = z.uuid().safeParse(id)
    return parsed.success ? and(eq(sets.id, parsed.data), eq(sets.userId, userId)) : undefined
  }
  const notFound = (response: Response) => response.status(404).json({ error: 'not_found' })

  router.patch('/:id', express.json({ limit: '2kb' }), async (request, response) => {
    const input = renameSetSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const where = own(request.params.id, response.locals.userId)
    const renamed = where ? await db.update(sets).set(input.data).where(where).returning({ id: sets.id }) : []
    if (!renamed.length) {
      notFound(response)
      return
    }
    response.status(204).end()
  })

  // Its phases and tracks go with it, which frees the songs. The generation stays counted.
  router.delete('/:id', async (request, response) => {
    const where = own(request.params.id, response.locals.userId)
    const deleted = where ? await db.delete(sets).where(where).returning({ id: sets.id }) : []
    if (!deleted.length) {
      notFound(response)
      return
    }
    response.status(204).end()
  })

  router.get('/:id', async (request, response) => {
    const where = own(request.params.id, response.locals.userId)
    const [set] = where ? await db.select().from(sets).where(where) : []
    if (!set) {
      notFound(response)
      return
    }
    const phases = await db.select().from(setPhases).where(eq(setPhases.setId, set.id)).orderBy(setPhases.position)
    const entries = await db
      .select()
      .from(setTracks)
      .leftJoin(tracks, eq(tracks.spotifyId, setTracks.trackId))
      .where(eq(setTracks.setId, set.id))
      .orderBy(setTracks.position)
    const credits = await db
      .select({ trackId: trackArtists.trackId, name: artists.name })
      .from(trackArtists)
      .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
      .innerJoin(setTracks, eq(setTracks.trackId, trackArtists.trackId))
      .where(and(eq(setTracks.setId, set.id), isNotNull(setTracks.trackId)))
      .orderBy(trackArtists.position)

    let previous: { bpm: number | null; camelot: string | null } | null = null
    const toEntry = ({ set_tracks: row, tracks: track }: (typeof entries)[number]): SetEntry => {
      const at = { position: row.position }
      if (!track) {
        previous = null
        return { ...at, type: 'gap', reason: row.gapReason!, bpmFrom: row.gapBpmFrom!, bpmTo: row.gapBpmTo! }
      }
      const from = previous
      previous = row
      return {
        ...at,
        type: 'track',
        title: track.title,
        artists: credits.filter((c) => c.trackId === track.spotifyId).map((c) => c.name),
        bpm: row.bpm,
        camelot: row.camelot,
        energy: track.energy,
        url: `https://open.spotify.com/track/${track.spotifyId}`,
        transition: from && transition(from, row),
      }
    }
    // In order: each transition looks at the entry before it.
    const shown = entries.map((row) => ({ phase: row.set_tracks.phasePosition, entry: toEntry(row) }))

    const names = await catalog.loadedNames(set.missingArtistIds)
    const body: SetDetail = {
      ...summary(set),
      trackMinutes: set.settings?.trackMinutes ?? SET_LIMITS.trackMinutes.default,
      settings: set.settings ?? {},
      missingArtists: named(set.missingArtistIds, set.profile, names).map((artist) => artist.name),
      phases: phases.map(({ position, key, minutes, bpmFrom, bpmTo }) => ({
        key,
        minutes,
        bpmFrom,
        bpmTo,
        entries: shown.filter((item) => item.phase === position).map((item) => item.entry),
      })),
    }
    response.json(body)
  })

  return router
}
