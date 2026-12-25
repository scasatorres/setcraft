import { eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { artists, trackArtists, tracks } from '../../db/schema'
import { describeError } from '../../errors'
import type { CandidateSource, Deadline, SourceArtist, SourceTrack, TrackFeatures } from './ports'
import { titleKey } from './title'

/** After this the set is made with the artists already there. */
export const LOAD_DEADLINE = 45_000
const MAX_AGE = 30 * 24 * 60 * 60 * 1000
const MAX_TRACKS = 100
const ARTISTS_AT_ONCE = 2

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
  source: CandidateSource & TrackFeatures,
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
    const rows = byId(
      [
        { spotifyId: artist.spotifyId, name: artist.name, loadedAt: new Date() },
        ...credited.flatMap((track) => track.artists.map((other) => ({ ...other, loadedAt: null }))),
      ].reverse(),
      (a) => a.spotifyId,
    )

    await db.transaction(async (tx) => {
      // Every artist in one statement and in order: two loads that credit each other cannot deadlock.
      await tx
        .insert(artists)
        .values(sorted(rows, (a) => a.spotifyId))
        .onConflictDoUpdate({
          target: artists.spotifyId,
          // A credit neither loads an artist nor renames one.
          set: {
            name: sql`case when excluded.loaded_at is null then ${artists.name} else excluded.name end`,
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
            isrc: excluded('isrc'),
            title: excluded('title'),
            titleKey: excluded('title_key'),
            durationMs: excluded('duration_ms'),
            popularity: excluded('popularity'),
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
        return list.some((c) => c.artistId === artist.spotifyId)
          ? list
          : [...list, { trackId: track.spotifyId, artistId: artist.spotifyId, position: list.length }]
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

  return {
    add,
    loadedNames,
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
      const rows = await db
        .select()
        .from(tracks)
        .innerJoin(trackArtists, eq(trackArtists.trackId, tracks.spotifyId))
        .innerJoin(artists, eq(artists.spotifyId, trackArtists.artistId))
        .where(inArray(tracks.spotifyId, theirs))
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
      return { tracks: [...found.values()], missing: artistIds.filter((id) => !loaded.includes(id)) }
    },
  }
}
