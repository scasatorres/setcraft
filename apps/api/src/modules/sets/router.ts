import { randomInt, randomUUID } from 'node:crypto'
import {
  addMustHaveSchema,
  ALTERNATIVES_PER_PAGE,
  askAlternativesSchema,
  banEntrySchema,
  correctEntrySchema,
  createSetSchema,
  editEntrySchema,
  MAX_MUST_HAVES,
  regenerateSchema,
  renameSetSchema,
  resolvePhases,
  SET_LIMITS,
  undoMustHaveSchema,
  type Alternatives,
  type MustHaveAdded,
  type SetDetail,
  type SetEntry,
  type setListSchema,
} from '@setcraft/shared'
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import express, { Router, type RequestHandler, type Response } from 'express'
import { z } from 'zod'
import {
  artists,
  bans,
  setPhases,
  sets,
  setTracks,
  trackArtists,
  trackOverrides,
  tracks,
} from '../../db/schema'
import { CatalogUnavailableError, type CatalogTrack, type createCatalog } from '../catalog'
import { exportOf } from '../export'
import type { UsageLimit } from '../identity'
import {
  banned,
  corrected,
  correctTracks,
  generateSet,
  moveEntry,
  placeInSet,
  placeMustHaves,
  rankAlternatives,
  remainingMinutes,
  transition,
  uncorrected,
  type Correction,
  type FixedTrack,
  type ProposedPhase,
  type SongRef,
} from './engine'
import { chosenIds, currentArtists, initialIds, keepArtists, named } from './reference'

export interface SetsDependencies {
  db: NodePgDatabase
  catalog: ReturnType<typeof createCatalog>
  /** Leaves the user in `response.locals.userId`, or answers 401. */
  requireUser: RequestHandler
  generations: UsageLimit
  /** Counts a copy of a user: 0 if admitted, or the seconds to wait. */
  copyLimit: (userId: string) => Promise<number>
}

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

type SongRow = Omit<SongRef, 'artistIds'> & { artistId: string }

/** One per song, with all its artists. */
function grouped(rows: SongRow[]) {
  const songs = new Map<string, SongRef>()
  for (const { artistId, ...row } of rows) {
    const song = songs.get(row.id) ?? { ...row, artistIds: [] }
    // A set may hold a track twice: one a ban took out, and the same one again once lifted.
    if (!song.artistIds.includes(artistId)) song.artistIds.push(artistId)
    songs.set(row.id, song)
  }
  return [...songs.values()]
}

const songColumns = {
  id: tracks.spotifyId,
  titleKey: tracks.titleKey,
  isrc: tracks.isrc,
  artistId: trackArtists.artistId,
}

/** Songs of the other sets of the user. */
async function usedSongs(tx: Transaction, userId: string, but?: string) {
  const rows = await tx
    .select(songColumns)
    .from(sets)
    .innerJoin(setTracks, eq(setTracks.setId, sets.id))
    .innerJoin(tracks, eq(tracks.spotifyId, setTracks.trackId))
    .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
    .where(and(eq(sets.userId, userId), eq(setTracks.removed, false), but ? ne(sets.id, but) : undefined))
  return grouped(rows)
}

/** Whether a track is banned by this user. */
async function bannedBy(tx: Transaction, userId: string) {
  const songs = await tx
    .select(songColumns)
    .from(bans)
    .innerJoin(tracks, eq(tracks.spotifyId, bans.spotifyId))
    .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
    .where(and(eq(bans.userId, userId), eq(bans.kind, 'track')))
  const artistIds = await tx
    .select({ id: bans.spotifyId })
    .from(bans)
    .where(and(eq(bans.userId, userId), eq(bans.kind, 'artist')))
  return banned({ songs: grouped(songs), artistIds: artistIds.map((row) => row.id) })
}

/** What this user wrote over the data of tracks, by track. */
async function correctionsOf(db: Transaction | NodePgDatabase, userId: string) {
  const rows = await db.select().from(trackOverrides).where(eq(trackOverrides.userId, userId))
  return new Map<string, Correction>(rows.map(({ trackId, bpm, camelot }) => [trackId, { bpm, camelot }]))
}

/** The proposed entries as they are kept: with the data of the catalog, not the corrected ones. */
function asCatalogued(phases: ProposedPhase[], catalogued: CatalogTrack[], corrections: Map<string, Correction>) {
  const byId = new Map(catalogued.map((track) => [track.id, track]))
  return phases.map((phase) => ({
    ...phase,
    entries: phase.entries.map((entry) =>
      'gap' in entry || !corrections.has(entry.trackId)
        ? entry
        : { trackId: entry.trackId, ...uncorrected(byId.get(entry.trackId)!, entry.bpm) },
    ),
  }))
}

/** The entries of a set in order, and the songs they name, removed ones too. */
async function contents(tx: Transaction, setId: string) {
  const rows = await tx.select().from(setTracks).where(eq(setTracks.setId, setId)).orderBy(setTracks.position)
  const songs = await tx
    .select(songColumns)
    .from(setTracks)
    .innerJoin(tracks, eq(tracks.spotifyId, setTracks.trackId))
    .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
    .where(eq(setTracks.setId, setId))
  return { rows, songs: new Map(grouped(songs).map((song) => [song.id, song])) }
}

/** The name, numbered from the second time on. */
function freeName(base: string, taken: string[]) {
  let name = base
  for (let n = 2; taken.includes(name); n++) {
    const suffix = ` (${n})`
    // The cut may fall in the middle of an emoji: its first half is dropped.
    name = `${base.slice(0, 60 - suffix.length).replace(/[\uD800-\uDBFF]$/, '')}${suffix}`
  }
  return name
}

/** How a proposed entry is stored. */
const stored = (entry: ProposedPhase['entries'][number]) =>
  'gap' in entry ? { gapReason: entry.gap, gapBpmFrom: entry.bpmFrom, gapBpmTo: entry.bpmTo } : entry

async function save(tx: Transaction, set: typeof sets.$inferInsert, phases: ProposedPhase[], mustHaves: Set<string>) {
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
      mustHave: 'trackId' in entry && mustHaves.has(entry.trackId),
      ...stored(entry),
    })),
  )
  return setId
}

/** Why an edit was not made: what it had already done is undone. */
class Refused extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 503,
    readonly code: string,
  ) {
    super(code)
  }
}

/** The must-haves in sight. */
const askedFor = (rows: (typeof setTracks.$inferSelect)[]) =>
  rows.filter((row) => row.mustHave && row.trackId && !row.removed).length

/** Writes the entries again as a whole, in this order: positions are the key. */
async function rewrite(tx: Transaction, setId: string, entries: Omit<typeof setTracks.$inferInsert, 'position'>[]) {
  await tx.delete(setTracks).where(eq(setTracks.setId, setId))
  await tx.insert(setTracks).values(entries.map((entry, position) => ({ ...entry, position })))
}

/** The minutes a phase was made with grow, or shrink, by those of one track. */
async function stretch(tx: Transaction, setId: string, phase: number, minutes: number) {
  // The same whole minutes both ways, or a half would not come back.
  const whole = Math.sign(minutes) * Math.round(Math.abs(minutes))
  await tx
    .update(setPhases)
    .set({ minutes: sql`greatest(0, ${setPhases.minutes} + ${whole}::int)` })
    .where(and(eq(setPhases.setId, setId), eq(setPhases.position, phase)))
}

export function setsRouter({ db, catalog, requireUser, generations, copyLimit }: SetsDependencies) {
  const router = Router()
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  })
  router.use(requireUser)
  // There is no scheduler: ordinary requests purge what has expired.
  router.use(async (_request, _response, next) => {
    await catalog.purgeExpired()
    next()
  })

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
      // Those already chosen were, though their tracks may have expired since.
      const loaded = await catalog.loadedNames(chosen)
      const known = [...initialIds(profile), ...(await chosenIds(db, userId))]
      if (!chosen.every((id) => loaded.has(id) || known.includes(id))) {
        response.status(400).json({ error: 'unknown_artist' })
        return
      }
    }
    const mustHaveIds = input.data.mustHaveIds ?? []
    // Only those checked when they were added, as with the artists.
    await catalog.hold(mustHaveIds)
    const asked = await catalog.tracks(mustHaveIds)
    if (asked.length !== mustHaveIds.length) {
      response.status(400).json({ error: 'unknown_track' })
      return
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
      await lockUser(tx, userId)
      const wait = await generations.wait(userId, tx)
      if (wait) return { wait }
      const seed = randomInt(2 ** 31)
      const used = allowRepeated ? [] : await usedSongs(tx, userId)
      const isBanned = await bannedBy(tx, userId)
      const corrections = await correctionsOf(tx, userId)
      // A purge may have taken some since they were read.
      const there = await catalog.keep(tx, loaded.tracks)
      const kept = await catalog.keep(tx, asked)
      if (kept.length !== asked.length) return { gone: true as const }
      const candidates = correctTracks(there.filter((track) => !isBanned(track)), corrections)
      // Choosing by hand wins: neither bans nor other sets leave one out.
      const mustHaves = correctTracks(asked, corrections)
      const shape = { ...settings, profile, duration, bpm, candidates }
      const placed = mustHaves.length ? placeMustHaves({ ...shape, mustHaves }) : undefined
      const proposed = generateSet({ ...shape, ...placed, seed, used })
      const phases = asCatalogued(proposed, [...loaded.tracks, ...asked], corrections)
      const names = await tx.select({ name: sets.name }).from(sets).where(eq(sets.userId, userId))
      const made = { userId, profile, duration, bpm, seed, settings }
      const set = { ...made, artistIds, missingArtistIds: loaded.missing }
      const named = { ...set, name: freeName(name, names.map((row) => row.name)) }
      const id = await save(tx, named, phases, new Set(mustHaveIds))
      if (chosen) await keepArtists(tx, userId, profile, chosen)
      // Only a set that was made counts: both are kept, or neither.
      await generations.record(userId, tx)
      return { id }
    })
    if ('gone' in result) {
      response.status(400).json({ error: 'unknown_track' })
      return
    }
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

  const trackMinutes = (set: typeof sets.$inferSelect) =>
    set.settings?.trackMinutes ?? SET_LIMITS.trackMinutes.default

  const remaining = (
    set: typeof sets.$inferSelect,
    phases: (typeof setPhases.$inferSelect)[],
    entries: (typeof setTracks.$inferSelect)[],
  ) => remainingMinutes(phases.map((phase) => phase.minutes), entries, trackMinutes(set))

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
    const entries = list.length
      ? await db
          .select()
          .from(setTracks)
          .where(inArray(setTracks.setId, list.map((set) => set.id)))
      : []
    const body: z.infer<typeof setListSchema> = {
      sets: list.map((set) => {
        const own = phases.filter((phase) => phase.setId === set.id)
        const minutes = remaining(set, own, entries.filter((entry) => entry.setId === set.id))
        return {
          ...summary(set),
          duration: minutes.reduce((a, b) => a + b, 0),
          phases: own.map(({ key }, i) => ({ key, minutes: minutes[i]! })),
        }
      }),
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

  /** The set as it is shown: what was removed is not there. */
  async function detail(set: typeof sets.$inferSelect): Promise<SetDetail> {
    const phases = await db.select().from(setPhases).where(eq(setPhases.setId, set.id)).orderBy(setPhases.position)
    const entries = await db
      .select()
      .from(setTracks)
      .leftJoin(tracks, eq(tracks.spotifyId, setTracks.trackId))
      .where(eq(setTracks.setId, set.id))
      .orderBy(setTracks.position)
    const minutes = remaining(set, phases, entries.map((row) => row.set_tracks))
    const credits = await db
      .select({ trackId: trackArtists.trackId, artistId: artists.spotifyId, name: artists.name })
      .from(trackArtists)
      .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
      .where(
        inArray(
          trackArtists.trackId,
          db.select({ id: setTracks.trackId }).from(setTracks).where(eq(setTracks.setId, set.id)),
        ),
      )
      .orderBy(trackArtists.position)

    const corrections = await correctionsOf(db, set.userId)
    let previous: { bpm: number | null; camelot: string | null } | null = null
    const toEntry = ({ set_tracks: row, tracks: track }: (typeof entries)[number]): SetEntry => {
      const at = { id: row.id, position: row.position }
      if (!track) {
        previous = null
        return { ...at, type: 'gap', reason: row.gapReason!, bpmFrom: row.gapBpmFrom!, bpmTo: row.gapBpmTo! }
      }
      const written = corrections.get(track.spotifyId)
      const sounds = corrected(row, written, set.bpm)
      const from = previous
      previous = sounds
      const credited = credits.filter((c) => c.trackId === track.spotifyId)
      return {
        ...at,
        type: 'track',
        pinned: row.pinned,
        mustHave: row.mustHave,
        title: track.title,
        artists: credited.map((c) => c.name),
        artistIds: credited.map((c) => c.artistId),
        ...sounds,
        correction: written ? { ...written, original: { bpm: row.bpm, camelot: row.camelot } } : null,
        energy: track.energy,
        url: `https://open.spotify.com/track/${track.spotifyId}`,
        transition: from && transition(from, sounds),
      }
    }
    // In order: each transition looks at the entry before it.
    const shown = entries
      .filter((row) => !row.set_tracks.removed)
      .map((row) => ({ phase: row.set_tracks.phasePosition, entry: toEntry(row) }))

    const names = await catalog.names([...set.missingArtistIds, ...set.artistIds])
    return {
      ...summary(set),
      duration: minutes.reduce((a, b) => a + b, 0),
      askedDuration: set.duration,
      revision: set.revision,
      trackMinutes: trackMinutes(set),
      settings: set.settings ?? {},
      missingArtists: named(set.missingArtistIds, set.profile, names).map((artist) => artist.name),
      referenceArtists: named(set.artistIds, set.profile, names),
      export: await exportOf(db, set.id),
      phases: phases.map(({ position, key, bpmFrom, bpmTo }, i) => ({
        key,
        minutes: minutes[i]!,
        bpmFrom,
        bpmTo,
        entries: shown.filter((item) => item.phase === position).map((item) => item.entry),
      })),
    }
  }

  router.get('/:id', async (request, response) => {
    const where = own(request.params.id, response.locals.userId)
    const [set] = where ? await db.select().from(sets).where(where) : []
    if (!set) {
      notFound(response)
      return
    }
    const rows = await db.select({ id: setTracks.trackId }).from(setTracks).where(eq(setTracks.setId, set.id))
    await catalog.refreshTracks(rows.flatMap((row) => row.id ?? []))
    response.json(await detail(set))
  })

  /** The set of the address, if it is of this user and has not changed since `revision`. */
  async function current(id: unknown, userId: string, revision: number) {
    const where = own(id, userId)
    const [set] = where ? await db.select().from(sets).where(where) : []
    if (!set) throw new Refused(404, 'not_found')
    if (set.revision !== revision) throw new Refused(409, 'stale_revision')
    return set
  }

  /** Takes the row of the set: edits of one set wait for each other. */
  async function claim(tx: Transaction, where: NonNullable<ReturnType<typeof own>>, revision: number) {
    const [set] = await tx
      .update(sets)
      .set({ revision: sql`${sets.revision} + 1` })
      .where(and(where, eq(sets.revision, revision)))
      .returning()
    if (!set) {
      const [there] = await tx.select({ id: sets.id }).from(sets).where(where)
      throw there ? new Refused(409, 'stale_revision') : new Refused(404, 'not_found')
    }
    return set
  }

  /** One at a time per user: two at once would not see each other's songs, names and count. */
  const lockUser = (tx: Transaction, userId: string) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sets:${userId}`}))`)

  /** Every track that can take the place of an entry in sight, the best first. */
  async function alternativesOf(
    tx: Transaction,
    set: typeof sets.$inferSelect,
    entryId: unknown,
    candidates: CatalogTrack[],
  ) {
    const { rows, songs } = await contents(tx, set.id)
    const inSight = rows.filter((row) => !row.removed)
    const at = inSight.findIndex((row) => row.id === entryId)
    const entry = inSight[at]
    if (!entry) throw new Refused(404, 'not_found')
    const phases = await tx.select().from(setPhases).where(eq(setPhases.setId, set.id)).orderBy(setPhases.position)
    const phase = phases[entry.phasePosition]!
    const asked = resolvePhases(set.profile, set.bpm, set.settings ?? {}).find((p) => p.key === phase.key)!
    const inPhase = inSight.filter((row) => row.phasePosition === entry.phasePosition)
    const corrections = await correctionsOf(tx, set.userId)
    const neighbour = (row: (typeof rows)[number] | undefined) =>
      row?.trackId
        ? { ...songs.get(row.trackId)!, ...corrected(row, corrections.get(row.trackId), set.bpm) }
        : null
    const others = set.settings?.allowRepeated ? [] : await usedSongs(tx, set.userId, set.id)
    const isBanned = await bannedBy(tx, set.userId)
    const ranked = rankAlternatives({
      profile: set.profile,
      phase: { ...phase, popularity: asked.popularity },
      index: inPhase.indexOf(entry),
      positions: inPhase.length,
      previous: neighbour(inSight[at - 1]),
      next: neighbour(inSight[at + 1]),
      others: inSight.flatMap((row) => (row !== entry && row.trackId ? [songs.get(row.trackId)!] : [])),
      // A purge may have taken some since they were read.
      candidates: correctTracks((await catalog.keep(tx, candidates)).filter((track) => !isBanned(track)), corrections),
      // What was removed too: it can still be brought back, unless a ban took it out.
      used: [...others, ...rows.flatMap((row) => (row.trackId && !row.banned ? [songs.get(row.trackId)!] : []))],
    })
    return ranked.map((found) => ({ ...found, corrected: corrections.has(found.trackId) }))
  }

  /** The catalog of the artists of a set, or a refusal if it gives none. */
  async function catalogOf(set: typeof sets.$inferSelect) {
    try {
      return await catalog.load(set.artistIds)
    } catch (error) {
      if (!(error instanceof CatalogUnavailableError)) throw error
      throw new Refused(503, 'catalog_unavailable')
    }
  }

  const refusal = (response: Response, error: unknown) => {
    if (!(error instanceof Refused)) throw error
    response.status(error.status).json({ error: error.code })
  }

  const answer = async (response: Response, where: NonNullable<ReturnType<typeof own>>) => {
    const [set] = await db.select().from(sets).where(where)
    if (!set) {
      notFound(response)
      return
    }
    response.json(await detail(set))
  }

  /**
   * A new set of `userId` with what `source` has in sight: neither what was removed nor its
   * export. Returns its ID.
   */
  async function copySet(tx: Transaction, source: typeof sets.$inferSelect, userId: string) {
    const phases = await tx.select().from(setPhases).where(eq(setPhases.setId, source.id)).orderBy(setPhases.position)
    const rows = await tx.select().from(setTracks).where(eq(setTracks.setId, source.id)).orderBy(setTracks.position)
    // What was removed shortened the set: the copy stays that long.
    const minutes = remaining(source, phases, rows)
    const names = await tx.select({ name: sets.name }).from(sets).where(eq(sets.userId, userId))
    const name = freeName(source.name, names.map((row) => row.name))
    // What is left undefined takes its default: a copy is a new row, made now and never edited.
    const fresh = { id: undefined, createdAt: undefined, revision: 0 }
    const [created] = await tx.insert(sets).values({ ...source, ...fresh, userId, name }).returning({ id: sets.id })
    const setId = created!.id
    await tx.insert(setPhases).values(phases.map((phase, i) => ({ ...phase, setId, minutes: minutes[i]! })))
    const entries = rows
      .filter((row) => !row.removed)
      // New IDs; and no phase to go back to, as the minutes already count where each one is.
      .map((row, position) => ({ ...row, id: undefined, homePhase: null, setId, position }))
    if (entries.length) await tx.insert(setTracks).values(entries)
    return setId
  }

  // Makes nothing new: it does not count as a generation.
  router.post('/:id/duplicate', async (request, response) => {
    const userId: string = response.locals.userId
    const wait = await copyLimit(userId)
    if (wait) {
      response.status(429).set('Retry-After', String(wait)).json({ error: 'too_many_copies' })
      return
    }
    const where = own(request.params.id, userId)
    const id =
      where &&
      (await db.transaction(async (tx) => {
        await lockUser(tx, userId)
        // Held: an edit meanwhile would leave the copy with half of it.
        const [source] = await tx.select().from(sets).where(where).for('share')
        return source && copySet(tx, source, userId)
      }))
    if (!id) {
      notFound(response)
      return
    }
    response.status(201).json({ id })
  })

  // Takes nothing out and does not count as a generation.
  router.post('/:id/must-haves', express.json({ limit: '1kb' }), async (request, response) => {
    const input = addMustHaveSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const userId: string = response.locals.userId
    const { revision, trackId, entryId: gapId } = input.data
    try {
      const found = await current(request.params.id, userId, revision)
      const where = own(found.id, userId)!
      // Read before the transaction: the revision tells whether the entries are still these.
      const inSet = await db.select({ id: setTracks.trackId }).from(setTracks).where(eq(setTracks.setId, found.id))
      // Only one checked when it was added, as when the set is made.
      await catalog.hold([trackId])
      const loaded = await catalog.tracks([...new Set([trackId, ...inSet.flatMap((row) => row.id ?? [])])])
      const track = loaded.find((t) => t.id === trackId)
      if (!track) throw new Refused(400, 'unknown_track')
      const made = await db.transaction(async (tx) => {
        // Another set made meanwhile must see the song taken.
        await lockUser(tx, userId)
        const set = await claim(tx, where, revision)
        const { rows, songs } = await contents(tx, set.id)
        const inSight = rows.filter((row) => !row.removed)
        if (gapId) {
          const gap = inSight.find((row) => row.id === gapId)
          if (!gap) throw new Refused(404, 'not_found')
          if (gap.trackId) throw new Refused(400, 'bad_request')
        }
        // The same recording under another ID is already there too; another version is not.
        const there =
          inSight.find((row) => row.trackId === trackId) ??
          inSight.find((row) => row.trackId && track.isrc && songs.get(row.trackId)!.isrc === track.isrc)
        if (there?.mustHave) throw new Refused(409, 'already_must_have')
        if (askedFor(rows) >= MAX_MUST_HAVES) throw new Refused(409, 'too_many_must_haves')
        const one = (id: string) => and(eq(setTracks.setId, set.id), eq(setTracks.id, id))
        if (there) {
          await tx.update(setTracks).set({ mustHave: true }).where(one(there.id))
          return { done: 'marked' as const, entryId: there.id }
        }

        const corrections = await correctionsOf(tx, userId)
        const kept = await catalog.keep(tx, loaded)
        if (!kept.some((t) => t.id === trackId)) throw new Refused(400, 'unknown_track')
        const sounding = correctTracks(kept, corrections)
        const phases = await tx.select().from(setPhases).where(eq(setPhases.setId, set.id)).orderBy(setPhases.position)
        const place = placeInSet({
          profile: set.profile,
          phases,
          entries: inSight.map((row) => ({
            id: row.id,
            phase: row.phasePosition,
            track: row.trackId ? songs.get(row.trackId)! : null,
            gap: row.trackId ? null : { bpmFrom: row.gapBpmFrom!, bpmTo: row.gapBpmTo! },
          })),
          track: sounding.find((t) => t.id === trackId)!,
          others: sounding.filter((t) => t.id !== trackId),
          gapId,
        })
        // Kept as the catalog has it, not as corrected.
        const values = { trackId, ...uncorrected(track, place.bpm), mustHave: true, pinned: false }
        if (place.entryId !== undefined) {
          // What the gap said stays in the row, to bring it back.
          await tx.update(setTracks).set(values).where(one(place.entryId))
          return { done: 'filled' as const, entryId: place.entryId }
        }
        const id = randomUUID()
        const inPhase = inSight.filter((row) => row.phasePosition === place.phase)
        const after = rows.findIndex((row) => row.phasePosition > place.phase)
        const at = place.index < inPhase.length ? rows.indexOf(inPhase[place.index]!) : after < 0 ? rows.length : after
        const added = { ...values, id, setId: set.id, phasePosition: place.phase }
        await rewrite(tx, set.id, [...rows.slice(0, at), added, ...rows.slice(at)])
        await stretch(tx, set.id, place.phase, trackMinutes(set))
        return { done: 'inserted' as const, entryId: id }
      })
      const [set] = await db.select().from(sets).where(where)
      if (!set) {
        notFound(response)
        return
      }
      const body: MustHaveAdded = { ...made, set: await detail(set) }
      response.json(body)
    } catch (error) {
      refusal(response, error)
    }
  })

  // Leaves what there was before adding it: the gap, the set without it or the track without the mark.
  router.post('/:id/must-haves/:entryId/undo', express.json({ limit: '1kb' }), async (request, response) => {
    const input = undoMustHaveSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const userId: string = response.locals.userId
    const where = own(request.params.id, userId)
    if (!where) {
      notFound(response)
      return
    }
    const { revision, done } = input.data
    try {
      await db.transaction(async (tx) => {
        await lockUser(tx, userId)
        const set = await claim(tx, where, revision)
        const rows = await tx.select().from(setTracks).where(eq(setTracks.setId, set.id)).orderBy(setTracks.position)
        const entry = rows.find((row) => row.id === request.params.entryId && !row.removed)
        if (!entry) throw new Refused(404, 'not_found')
        // Only a row that was filled keeps what its gap said.
        if (!entry.trackId || !entry.mustHave || (done !== 'marked' && (done === 'filled') !== !!entry.gapReason)) {
          throw new Refused(400, 'bad_request')
        }
        const one = and(eq(setTracks.setId, set.id), eq(setTracks.id, entry.id))
        if (done === 'marked') await tx.update(setTracks).set({ mustHave: false }).where(one)
        else if (done === 'filled') {
          const empty = { trackId: null, bpm: null, camelot: null, mustHave: false, pinned: false }
          await tx.update(setTracks).set(empty).where(one)
        } else {
          await rewrite(tx, set.id, rows.filter((row) => row !== entry))
          await stretch(tx, set.id, entry.homePhase ?? entry.phasePosition, -trackMinutes(set))
        }
      })
      await answer(response, where)
    } catch (error) {
      refusal(response, error)
    }
  })

  // Changes nothing and does not count as a generation.
  router.post('/:id/entries/:entryId/alternatives', express.json({ limit: '2kb' }), async (request, response) => {
    const input = askAlternativesSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const { revision, page } = input.data
    try {
      const set = await current(request.params.id, response.locals.userId, revision)
      const loaded = await catalogOf(set)
      const ranked = await db.transaction((tx) => alternativesOf(tx, set, request.params.entryId, loaded.tracks))
      const from = page * ALTERNATIVES_PER_PAGE
      const byId = new Map(loaded.tracks.map((track) => [track.id, track]))
      const names = await catalog.names(loaded.missing)
      const body: Alternatives = {
        alternatives: ranked.slice(from, from + ALTERNATIVES_PER_PAGE).map(({ trackId, ...found }) => ({
          ...found,
          trackId,
          title: byId.get(trackId)!.title,
          artists: byId.get(trackId)!.artistNames,
          url: `https://open.spotify.com/track/${trackId}`,
        })),
        more: ranked.length > from + ALTERNATIVES_PER_PAGE,
        missingArtists: named(loaded.missing, set.profile, names).map((artist) => artist.name),
      }
      response.json(body)
    } catch (error) {
      refusal(response, error)
    }
  })

  router.post('/:id/regenerate', express.json({ limit: '2kb' }), async (request, response) => {
    const input = regenerateSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const userId: string = response.locals.userId
    const refuse = (wait: number) =>
      response.status(429).set('Retry-After', String(wait)).json({ error: 'too_many_sets' })
    const { revision } = input.data
    try {
      const found = await current(request.params.id, userId, revision)
      const where = own(found.id, userId)!
      await generations.deleteExpired()
      const early = await generations.wait(userId)
      if (early) {
        refuse(early)
        return
      }
      const loaded = await catalogOf(found)
      const wait = await db.transaction(async (tx) => {
        await lockUser(tx, userId)
        const wait = await generations.wait(userId, tx)
        if (wait) return wait
        const set = await claim(tx, where, revision)
        const { rows, songs } = await contents(tx, set.id)
        const phases = await tx.select().from(setPhases).where(eq(setPhases.setId, set.id)).orderBy(setPhases.position)
        const inSight = rows.filter((row) => !row.removed)
        const keeps = (row: (typeof rows)[number]) => row.pinned || row.mustHave
        if (inSight.every(keeps)) throw new Refused(400, 'nothing_to_regenerate')
        // What was removed shortened the set: it stays that long.
        const minutes = remaining(set, phases, rows)
        const slots = phases.map(({ position }) => inSight.filter((row) => row.phasePosition === position))
        const songsOf = (list: typeof rows) => list.flatMap((row) => (row.trackId ? [songs.get(row.trackId)!] : []))
        const settings = set.settings ?? {}
        const others = settings.allowRepeated ? [] : await usedSongs(tx, userId, set.id)
        const seed = randomInt(2 ** 31)
        // A pinned or asked for track stays even if banned from another set: keeping is not proposing.
        const isBanned = await bannedBy(tx, userId)
        const corrections = await correctionsOf(tx, userId)
        const there = await catalog.keep(tx, loaded.tracks)
        const made = generateSet({
          ...settings,
          profile: set.profile,
          duration: set.duration,
          bpm: set.bpm,
          seed,
          candidates: correctTracks(there.filter((track) => !isBanned(track)), corrections),
          used: [...others, ...songsOf(rows.filter((row) => row.removed && !row.banned))],
          avoid: songsOf(inSight.filter((row) => !keeps(row))),
          slots: slots.map((list) =>
            list.map((row): FixedTrack | null =>
              keeps(row)
                ? { ...songs.get(row.trackId!)!, ...corrected(row, corrections.get(row.trackId!), set.bpm) }
                : null,
            ),
          ),
        })
        const proposed = asCatalogued(made, loaded.tracks, corrections)
        const entries = slots.flatMap((list, phasePosition) =>
          list.map((row, i) =>
            keeps(row)
              ? { ...row, homePhase: null }
              : { setId: set.id, phasePosition, ...stored(proposed[phasePosition]!.entries[i]!) },
          ),
        )
        await tx.delete(setTracks).where(eq(setTracks.setId, set.id))
        await tx.insert(setTracks).values(entries.map((entry, position) => ({ ...entry, position })))
        for (const { position } of phases) {
          await tx
            .update(setPhases)
            .set({ minutes: minutes[position]! })
            .where(and(eq(setPhases.setId, set.id), eq(setPhases.position, position)))
        }
        await tx.update(sets).set({ seed, missingArtistIds: loaded.missing }).where(where)
        await generations.record(userId, tx)
        return 0
      })
      if (wait) {
        refuse(wait)
        return
      }
      await answer(response, where)
    } catch (error) {
      refusal(response, error)
    }
  })

  // Takes what is banned out of this set, pinned or not. The other saved sets stay as they are.
  router.post('/:id/entries/:entryId/ban', express.json({ limit: '2kb' }), async (request, response) => {
    const input = banEntrySchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const where = own(request.params.id, response.locals.userId)
    if (!where) {
      notFound(response)
      return
    }
    const asked = input.data
    const userId: string = response.locals.userId
    try {
      await db.transaction(async (tx) => {
        // A set being made meanwhile must see the ban.
        await lockUser(tx, userId)
        const set = await claim(tx, where, asked.revision)
        const { rows, songs } = await contents(tx, set.id)
        const entry = rows.find((row) => row.id === request.params.entryId && !row.removed)
        if (!entry) throw new Refused(404, 'not_found')
        if (!entry.trackId) throw new Refused(400, 'bad_request')
        const song = songs.get(entry.trackId)!
        const spotifyId = asked.kind === 'artist' ? asked.artistId : song.id
        if (asked.kind === 'artist' && !song.artistIds.includes(spotifyId)) throw new Refused(400, 'bad_request')
        const credited = await tx
          .select({ id: artists.spotifyId, name: artists.name, title: tracks.title })
          .from(trackArtists)
          .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
          .innerJoin(tracks, eq(tracks.spotifyId, trackArtists.trackId))
          .where(eq(trackArtists.trackId, song.id))
          .orderBy(trackArtists.position)
        const named =
          asked.kind === 'artist'
            ? { name: credited.find((artist) => artist.id === spotifyId)!.name, artists: [] }
            : { name: credited[0]!.title, artists: credited.map((artist) => artist.name) }
        await tx.insert(bans).values({ userId, kind: asked.kind, spotifyId, ...named }).onConflictDoNothing()

        const isBanned = banned(
          asked.kind === 'artist' ? { songs: [], artistIds: [spotifyId] } : { songs: [song], artistIds: [] },
        )
        const out = rows.filter((row) => row.trackId && isBanned(songs.get(row.trackId)!)).map((row) => row.id)
        await tx
          .update(setTracks)
          .set({ removed: true, banned: true, pinned: false })
          .where(and(eq(setTracks.setId, set.id), inArray(setTracks.id, out)))
      })
      await answer(response, where)
    } catch (error) {
      refusal(response, error)
    }
  })

  // What a user writes about a track is theirs, and counts in all their sets.
  router.put('/:id/entries/:entryId/correction', express.json({ limit: '2kb' }), async (request, response) => {
    const input = correctEntrySchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const where = own(request.params.id, response.locals.userId)
    if (!where) {
      notFound(response)
      return
    }
    const { revision, camelot } = input.data
    const bpm = input.data.bpm === null ? null : Math.round(input.data.bpm * 10) / 10
    const userId: string = response.locals.userId
    try {
      await db.transaction(async (tx) => {
        // Over the revision read: the entry may hold another track by now.
        const set = await claim(tx, where, revision)
        const rows = await tx.select().from(setTracks).where(eq(setTracks.setId, set.id))
        const entry = rows.find((row) => row.id === request.params.entryId && !row.removed)
        if (!entry) throw new Refused(404, 'not_found')
        if (!entry.trackId) throw new Refused(400, 'bad_request')
        if (bpm === null && camelot === null) {
          await tx
            .delete(trackOverrides)
            .where(and(eq(trackOverrides.userId, userId), eq(trackOverrides.trackId, entry.trackId)))
          return
        }
        await tx
          .insert(trackOverrides)
          .values({ userId, trackId: entry.trackId, bpm, camelot })
          .onConflictDoUpdate({ target: [trackOverrides.userId, trackOverrides.trackId], set: { bpm, camelot } })
      })
      await answer(response, where)
    } catch (error) {
      refusal(response, error)
    }
  })

  router.patch('/:id/entries/:entryId', express.json({ limit: '2kb' }), async (request, response) => {
    const input = editEntrySchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const where = own(request.params.id, response.locals.userId)
    if (!where) {
      notFound(response)
      return
    }
    const { revision, ...change } = input.data
    const userId: string = response.locals.userId
    try {
      // Before the transaction: it may take long, and a failure changes nothing.
      const loaded =
        'trackId' in change ? await catalogOf(await current(request.params.id, userId, revision)) : undefined
      await db.transaction(async (tx) => {
        // Another set made meanwhile may take the song.
        if (loaded) await lockUser(tx, userId)
        const set = await claim(tx, where, revision)
        if ('trackId' in change) {
          const ranked = await alternativesOf(tx, set, request.params.entryId, loaded!.tracks)
          const chosen = ranked.find((c) => c.trackId === change.trackId)
          if (!chosen) throw new Refused(409, 'track_unavailable')
          const { trackId } = chosen
          // As that ranking read it: a correction restored meanwhile must not leave its values in the set.
          const { bpm, camelot } = chosen.corrected
            ? uncorrected(loaded!.tracks.find((track) => track.id === trackId)!, chosen.bpm)
            : chosen
          await tx
            .update(setTracks)
            .set({ trackId, bpm, camelot, pinned: false, mustHave: false, gapReason: null, gapBpmFrom: null, gapBpmTo: null })
            .where(and(eq(setTracks.setId, set.id), eq(setTracks.id, String(request.params.entryId))))
          return
        }
        const rows = await tx.select().from(setTracks).where(eq(setTracks.setId, set.id)).orderBy(setTracks.position)
        const entry = rows.find((row) => row.id === request.params.entryId)
        if (!entry) throw new Refused(404, 'not_found')
        const one = and(eq(setTracks.setId, set.id), eq(setTracks.id, entry.id))
        if ('removed' in change) {
          if (!change.removed && entry.trackId) {
            const isBanned = await bannedBy(tx, userId)
            const song = (await contents(tx, set.id)).songs.get(entry.trackId)!
            // Chosen by hand wins over a ban, unless it was this ban that took it out of the set.
            if (entry.banned || (!entry.mustHave && isBanned(song))) throw new Refused(409, 'banned')
            // Added again since it was taken out: bringing this one back would repeat it.
            if (entry.removed && rows.some((row) => !row.removed && row.trackId === entry.trackId)) {
              throw new Refused(409, 'already_must_have')
            }
            // Another may have taken its place among those a set can hold.
            if (entry.removed && entry.mustHave && askedFor(rows) >= MAX_MUST_HAVES) {
              throw new Refused(409, 'too_many_must_haves')
            }
          }
          await tx.update(setTracks).set({ removed: change.removed }).where(one)
        } else if ('pinned' in change) {
          // A gap has nothing to keep.
          if (!entry.trackId || entry.removed) throw new Refused(400, 'bad_request')
          await tx.update(setTracks).set({ pinned: change.pinned }).where(one)
        } else {
          const { phase, index, pinned } = change.move
          const moved = entry.trackId ? moveEntry(rows, entry.id, phase, index) : null
          const phases = await tx.select().from(setPhases).where(eq(setPhases.setId, set.id))
          if (!moved || phase >= phases.length) throw new Refused(400, 'bad_request')
          // Left where it was, it was not moved: that pins nothing.
          const there = rows.filter((row) => row.phasePosition === entry.phasePosition && !row.removed)
          const stays = phase === entry.phasePosition && index === there.indexOf(entry)
          // What was asked for stays when made again as it is: moving it pins nothing.
          const mark = pinned ?? (stays || entry.mustHave ? entry.pinned : true)
          const marked = moved.map((row) => (row.id === entry.id ? { ...row, pinned: mark } : row))
          // Written again as a whole: positions cannot be swapped one by one, as they are the key.
          await rewrite(tx, set.id, marked)
        }
      })
      await answer(response, where)
    } catch (error) {
      refusal(response, error)
    }
  })

  return router
}
