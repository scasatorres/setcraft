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
    const features = await source.features(list.map((track) => track.spotifyId), until)
    const credited = list.map((track) => ({
      ...track,
      artists: byId(track.artists, (a) => a.spotifyId),
    }))
    const others = sorted(
      byId(
        credited.flatMap((track) => track.artists),
        (a) => a.spotifyId,
      ).filter((a) => a.spotifyId !== artist.spotifyId),
      (a) => a.spotifyId,
    )

    await db.transaction(async (tx) => {
      if (others.length) await tx.insert(artists).values(others).onConflictDoNothing()
      const loaded = { name: artist.name, loadedAt: new Date() }
      await tx
        .insert(artists)
        .values({ spotifyId: artist.spotifyId, ...loaded })
        .onConflictDoUpdate({ target: artists.spotifyId, set: loaded })
      if (!credited.length) return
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
            bpm: excluded('bpm'),
            key: excluded('key'),
            mode: excluded('mode'),
            energy: excluded('energy'),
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

  /** Loads those never loaded or out of date. A failure leaves what was there. */
  async function refresh(ids: string[]) {
    const known = await db.select().from(artists).where(inArray(artists.spotifyId, ids))
    const fresh = new Set(
      known.filter((a) => a.loadedAt && Date.now() - a.loadedAt.getTime() < MAX_AGE).map((a) => a.spotifyId),
    )
    const stale = ids.filter((id) => !fresh.has(id))
    if (!stale.length) return

    const until = { signal: AbortSignal.timeout(deadline), at: Date.now() + deadline }
    const failed = (error: unknown) => console.error('Catalog load failed:', describeError(error))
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
