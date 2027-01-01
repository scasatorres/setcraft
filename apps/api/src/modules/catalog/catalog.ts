import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { artists, trackArtists, tracks } from '../../db/schema'
import { describeError } from '../../errors'
import type {
  CandidateSource,
  Deadline,
  Features,
  FoundSourceTrack,
  SourceArtist,
  SourceTrack,
  TrackFeatures,
  TrackLookup,
} from './ports'
import { claimExpired, hold, keep, purge, release } from './expiry'
import { titleKey } from './title'

/** After this the set is made with the artists already there. */
export const LOAD_DEADLINE = 45_000
const MAX_AGE = 30 * 24 * 60 * 60 * 1000
const MAX_TRACKS = 100
const ARTISTS_AT_ONCE = 2
/** How long opening a set may wait for its expired tracks. */
const REFRESH_DEADLINE = 2000
const PURGE_EVERY = 60 * 60 * 1000
const LOOKUP_BATCH = 40

export interface CatalogTrack {
  id: string
  title: string
  titleKey: string
  isrc: string | null
  artistIds: string[]
  artistNames: string[]
  bpm: number | null
  key: number | null
  mode: number | null
  energy: number | null
  popularity: number
}

/** No artist could be loaded, now or before. */
export class CatalogUnavailableError extends Error {
  constructor() {
    super('The catalog did not answer for any artist')
  }
}

/** The source has no tracks of the artist that a set could use. */
class NoTracksError extends Error {}

const byId = <T>(list: T[], id: (item: T) => string) => [...new Map(list.map((item) => [id(item), item])).values()]
// The same order in every writer, so two of them cannot lock each other.
const sorted = <T>(list: T[], id: (item: T) => string) => list.sort((a, b) => id(a).localeCompare(id(b)))

export function createCatalog(
  db: NodePgDatabase,
  source: CandidateSource & TrackFeatures & TrackLookup,
  deadline = LOAD_DEADLINE,
) {
  async function store(artist: SourceArtist, found: SourceTrack[], until: Deadline) {
    const list = sorted(byId(found, (track) => track.spotifyId).slice(0, MAX_TRACKS), (t) => t.spotifyId)
    // Not loaded without tracks or their data: that would keep them that way for 30 days.
    if (!list.length) throw new NoTracksError('No readable tracks for an artist')
    const features = await source.features(list.map((track) => track.spotifyId), until)
    if (!features.size) throw new Error('No readable audio features for an artist')
    if (![...features.values()].some((f) => f.bpm !== null)) throw new NoTracksError('No track of an artist has BPM')
    const credited = list.map((track) => ({
      ...track,
      artists: byId(track.artists, (a) => a.spotifyId),
    }))
    await write(credited, features, { spotifyId: artist.spotifyId, name: artist.name })
  }

  /**
   * Stores tracks, their data and whom they credit. `loaded` is the artist whose tracks they
   * are, when it is a load of one: they count as theirs and the artist as loaded. `renaming`
   * takes the names of the credits for artists without a recent load.
   */
  async function write(
    credited: SourceTrack[],
    features: Map<string, Features>,
    loaded?: { spotifyId: string; name: string },
    renaming = false,
  ) {
    const rows = byId(
      [
        ...(loaded ? [{ ...loaded, loadedAt: new Date() }] : []),
        ...credited.flatMap((track) => track.artists.map((other) => ({ ...other, loadedAt: null }))),
      ].reverse(),
      (a) => a.spotifyId,
    )

    await db.transaction(async (tx) => {
      // Every artist in one statement and in order: two loads that credit each other cannot deadlock.
      const recent = sql`coalesce(${artists.loadedAt} > now() - interval '30 days', false)`
      await tx
        .insert(artists)
        .values(sorted(rows, (a) => a.spotifyId))
        .onConflictDoUpdate({
          target: artists.spotifyId,
          // A credit does not load an artist, and renames one only when refreshing.
          set: {
            name: sql`case when excluded.loaded_at is null and (${!renaming}::boolean or ${recent}) then ${artists.name} else excluded.name end`,
            loadedAt: sql`coalesce(excluded.loaded_at, ${artists.loadedAt})`,
          },
        })
      const excluded = (column: string) => sql.raw(`excluded.${column}`)
      await tx
        .insert(tracks)
        .values(
          credited.map((track) => ({
            spotifyId: track.spotifyId,
            isrc: track.isrc,
            title: track.title,
            titleKey: titleKey(track.title),
            durationMs: track.durationMs,
            popularity: track.popularity,
            source: 'reccobeats' as const,
            ...features.get(track.spotifyId),
          })),
        )
        .onConflictDoUpdate({
          target: tracks.spotifyId,
          set: {
            isrc: sql`coalesce(excluded.isrc, ${tracks.isrc})`,
            title: excluded('title'),
            titleKey: excluded('title_key'),
            durationMs: excluded('duration_ms'),
            popularity: excluded('popularity'),
            fetchedAt: sql`now()`,
            triedAt: null,
            // A reload that omits them keeps what was known.
            bpm: sql`coalesce(excluded.bpm, ${tracks.bpm})`,
            key: sql`coalesce(excluded.key, ${tracks.key})`,
            mode: sql`coalesce(excluded.mode, ${tracks.mode})`,
            energy: sql`coalesce(excluded.energy, ${tracks.energy})`,
          },
        })
      const credits = credited.flatMap((track) => {
        const list = track.artists.map((a, position) => ({ trackId: track.spotifyId, artistId: a.spotifyId, position }))
        // It was listed as theirs, so it counts as theirs even if the credit is unreadable.
        return !loaded || list.some((c) => c.artistId === loaded.spotifyId)
          ? list
          : [...list, { trackId: track.spotifyId, artistId: loaded.spotifyId, position: list.length }]
      })
      await tx.insert(trackArtists).values(credits).onConflictDoNothing()
    })
  }

  const timeLimit = () => ({ signal: AbortSignal.timeout(deadline), at: Date.now() + deadline })
  const failed = (error: unknown) => console.error('Catalog load failed:', describeError(error))

  /** The names of those already in the catalog, by Spotify ID. */
  async function loadedNames(ids: string[]) {
    const found = await db.select().from(artists).where(inArray(artists.spotifyId, ids))
    return new Map(found.filter((a) => a.loadedAt).map((a) => [a.spotifyId, a.name]))
  }

  /**
   * Makes sure an artist is in the catalog. Returns their name there, or null if the
   * source has nothing of theirs to use.
   */
  async function add(id: string) {
    const known = (await loadedNames([id])).get(id)
    if (known !== undefined) return known
    const until = timeLimit()
    try {
      const artist = (await source.artists([id], until)).find((a) => a.spotifyId === id)
      if (!artist) return null
      await store(artist, await source.tracks(artist.sourceId, until), until)
      return artist.name
    } catch (error) {
      if (error instanceof NoTracksError) return null
      failed(error)
      throw new CatalogUnavailableError()
    }
  }

  /** Loads those never loaded or out of date. A failure leaves what was there. */
  async function refresh(ids: string[]) {
    const known = await db.select().from(artists).where(inArray(artists.spotifyId, ids))
    const fresh = new Set(
      known.filter((a) => a.loadedAt && Date.now() - a.loadedAt.getTime() < MAX_AGE).map((a) => a.spotifyId),
    )
    const stale = ids.filter((id) => !fresh.has(id))
    if (!stale.length) return

    const until = timeLimit()
    let queue: SourceArtist[]
    try {
      queue = (await source.artists(stale, until)).filter((a) => stale.includes(a.spotifyId))
    } catch (error) {
      return failed(error)
    }
    const worker = async () => {
      for (let artist = queue.shift(); artist && !until.signal.aborted; artist = queue.shift()) {
        try {
          await store(artist, await source.tracks(artist.sourceId, until), until)
        } catch (error) {
          failed(error)
        }
      }
    }
    await Promise.all(Array.from({ length: ARTISTS_AT_ONCE }, worker))
  }

  /** Fetches again and stores, under the same IDs, what the source still knows of them. */
  async function fetchAgain(due: { id: string; isrc: string | null }[], until: Deadline, asked: Set<string>) {
    const save = async (found: FoundSourceTrack[]) => {
      // A set cannot hold a track without artists.
      const list = sorted(byId(found, (t) => t.spotifyId).filter((t) => t.artists.length), (t) => t.spotifyId)
      if (!list.length) return
      await write(
        list.map((track) => ({ ...track, artists: byId(track.artists, (a) => a.spotifyId) })),
        new Map(list.flatMap((t) => (t.features ? [[t.spotifyId, t.features] as const] : []))),
        undefined,
        true,
      )
    }
    const unknown: typeof due = []
    for (let from = 0; from < due.length; from += LOOKUP_BATCH) {
      const batch = due.slice(from, from + LOOKUP_BATCH)
      until.signal.throwIfAborted()
      for (const { id } of batch) asked.add(id)
      const found = await source.lookup(batch.map((t) => t.id), until)
      await save(found)
      unknown.push(...batch.filter((t) => !found.some((f) => f.spotifyId === t.id)))
    }
    // One found by its ISRC when added is not known by its Spotify ID.
    for (const { id, isrc } of unknown) {
      if (!isrc) continue
      const found = await source.track(isrc, until)
      if (found) await save([{ ...found, spotifyId: id }])
    }
  }

  /**
   * Fetches again those of these tracks that have expired. It never fails and does not
   * wait long: what could not be had stays as it was, and is not asked for again in a day.
   */
  async function refreshTracks(ids: string[]) {
    if (!ids.length) return
    let due: { id: string; isrc: string | null }[] = []
    const asked = new Set<string>()
    try {
      due = await claimExpired(db, ids)
      if (!due.length) return
      const time = Math.min(deadline, REFRESH_DEADLINE)
      const until = { signal: AbortSignal.timeout(time), at: Date.now() + time }
      const late = new Promise<never>((_, reject) =>
        until.signal.addEventListener('abort', () => reject(until.signal.reason), { once: true }),
      )
      // The source may be busy with a load, whose queue does not watch the signal.
      await Promise.race([fetchAgain(due, until, asked), late])
    } catch (error) {
      console.error('Catalog refresh failed:', describeError(error))
      // Those never asked for have not had their try of the day.
      const unasked = due.flatMap((track) => (asked.has(track.id) ? [] : [track.id]))
      await release(db, unasked).catch((failure) => console.error('Catalog release failed:', describeError(failure)))
    }
  }

  let nextPurge = 0
  /** Deletes a batch of what expired unused, once in a while. It never fails. */
  async function purgeExpired() {
    if (Date.now() < nextPurge) return
    nextPurge = Date.now() + PURGE_EVERY
    try {
      // More left: the next request goes on.
      if (await purge(db)) nextPurge = 0
    } catch (error) {
      console.error('Catalog purge failed:', describeError(error))
    }
  }

  /** The tracks that match, with their artists in the order they are credited. */
  async function read(where: SQL): Promise<CatalogTrack[]> {
    const rows = await db
      .select()
      .from(tracks)
      .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
      .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
      .where(where)
      .orderBy(tracks.spotifyId, trackArtists.position)
    const found = new Map<string, CatalogTrack>()
    for (const { tracks: track, artists: artist } of rows) {
      const { spotifyId: id, title, titleKey, isrc, bpm, key, mode, energy, popularity } = track
      const entry = found.get(id) ?? {
        ...{ id, title, titleKey, isrc, bpm, key, mode, energy, popularity },
        artistIds: [],
        artistNames: [],
      }
      entry.artistIds.push(artist.spotifyId)
      entry.artistNames.push(artist.name)
      found.set(id, entry)
    }
    return [...found.values()]
  }

  /** Those of these that are in the catalog. */
  const byIds = (ids: string[]) => (ids.length ? read(inArray(tracks.spotifyId, ids)) : Promise.resolve([]))

  /**
   * Makes sure a track is in the catalog, asking for it by its Spotify ID and then by its
   * ISRC. It is kept under that ID. Null if the source does not know it; one without audio
   * data is taken too.
   */
  async function addTrack(id: string, isrcOf: () => Promise<string | null>): Promise<CatalogTrack | null> {
    // An expired one is fetched again, and held either way: it is about to be chosen.
    await refreshTracks([id])
    await hold(db, [id])
    const [known] = await byIds([id])
    if (known) return known
    const until = timeLimit()
    const ask = async (ref: string) => {
      try {
        const found = await source.track(ref, until)
        // A set cannot hold a track without artists.
        return found?.artists.length ? found : null
      } catch (error) {
        failed(error)
        throw new CatalogUnavailableError()
      }
    }
    let found = await ask(id)
    let isrc: string | null = null
    if (!found) {
      isrc = (await isrcOf())?.replaceAll('-', '') ?? null
      if (isrc && /^[0-9A-Za-z]{12}$/.test(isrc)) found = await ask(isrc)
    }
    if (!found) return null
    const { features, ...track } = found
    await write(
      [{ ...track, spotifyId: id, isrc: track.isrc ?? isrc, artists: byId(track.artists, (a) => a.spotifyId) }],
      new Map(features ? [[id, features]] : []),
    )
    return (await byIds([id]))[0]!
  }

  return {
    add,
    addTrack,
    tracks: byIds,
    loadedNames,
    /** The names of those there is a row of, loaded or not, by Spotify ID. */
    async names(ids: string[]) {
      const found = await db.select().from(artists).where(inArray(artists.spotifyId, ids))
      return new Map(found.map((a) => [a.spotifyId, a.name]))
    },
    refreshTracks,
    purgeExpired,
    hold: (ids: string[]) => hold(db, ids),
    keep,
    /** Tracks of those artists, and which of them could not be had. */
    async load(artistIds: string[]) {
      await refresh(artistIds)
      const loaded = (await db.select().from(artists).where(inArray(artists.spotifyId, artistIds)))
        .filter((a) => a.loadedAt)
        .map((a) => a.spotifyId)
      if (!loaded.length) throw new CatalogUnavailableError()

      const theirs = db
        .select({ id: trackArtists.trackId })
        .from(trackArtists)
        .where(inArray(trackArtists.artistId, loaded))
      const found = await read(inArray(tracks.spotifyId, theirs))
      return { tracks: found, missing: artistIds.filter((id) => !loaded.includes(id)) }
    },
  }
}
