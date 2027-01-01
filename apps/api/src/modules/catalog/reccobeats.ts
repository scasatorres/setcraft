import { z } from 'zod'
import type { CandidateSource, Deadline, Features, SourceTrack, TrackFeatures, TrackLookup } from './ports'

export const RECCOBEATS_URL = 'https://api.reccobeats.com/v1'

/** ReccoBeats cuts off bursts: more than this at once gets a 429. */
const AT_ONCE = 2
const REQUEST_TIMEOUT = 8000
/** Identifiers each request of artists or audio features may carry. */
const BATCH = 40
const PAGE = 50
/** Up to 100 tracks per artist. */
const PAGES = 2

const spotifyLink = (kind: 'artist' | 'track') =>
  z
    .string()
    .regex(new RegExp(`^https://open\\.spotify\\.com/${kind}/[A-Za-z0-9]+([/?#].*)?$`))
    .transform((url) => new URL(url).pathname.split('/')[2]!)

const artistSchema = z.object({ id: z.string().min(1), name: z.string().min(1), href: spotifyLink('artist') })
const trackSchema = z.object({
  trackTitle: z.string().trim().min(1),
  href: spotifyLink('track'),
  artists: z.array(z.unknown()),
  isrc: z.string().nullish().catch(null),
  durationMs: z.number().int().positive().nullish().catch(null),
  popularity: z.number().int().min(0).catch(0),
})
const featuresSchema = z.object({
  href: spotifyLink('track'),
  tempo: z.number().positive().nullish().catch(null),
  key: z.number().int().min(0).max(11).nullish().catch(null),
  mode: z.number().int().min(0).max(1).nullish().catch(null),
  energy: z.number().min(0).max(1).nullish().catch(null),
})
const pageSchema = z.object({ content: z.array(z.unknown()), totalPages: z.number().optional() })

/** The entries that can be read; an incomplete one is left out, not the whole answer. */
const readable = <T>(schema: z.ZodType<T>, entries: unknown[]) =>
  entries.flatMap((entry) => {
    const result = schema.safeParse(entry)
    return result.success ? [result.data] : []
  })

const chunks = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

/** Resolves after `ms`, or rejects as soon as `signal` aborts. */
function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted()
    const timer = setTimeout(done, ms)
    function done() {
      signal.removeEventListener('abort', abort)
      resolve()
    }
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

function sourceTrack(track: z.infer<typeof trackSchema>): SourceTrack {
  return {
    spotifyId: track.href,
    title: track.trackTitle,
    isrc: track.isrc ?? null,
    durationMs: track.durationMs ?? null,
    popularity: track.popularity,
    artists: readable(artistSchema.omit({ id: true }), track.artists).map((artist) => ({
      spotifyId: artist.href,
      name: artist.name,
    })),
  }
}

const featuresOf = ({ tempo, key, mode, energy }: z.infer<typeof featuresSchema>): Features => ({
  bpm: tempo ?? null,
  key: key ?? null,
  mode: mode ?? null,
  energy: energy ?? null,
})

export function reccoBeats(baseUrl: string): CandidateSource & TrackFeatures & TrackLookup {
  let running = 0
  const queue: (() => void)[] = []
  /** Time until which ReccoBeats asked not to be called. */
  let quietUntil = 0

  async function get(path: string, { signal, at }: Deadline) {
    if (running >= AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve))
    else running++
    try {
      for (;;) {
        signal.throwIfAborted()
        // Waiting that long would only end at the deadline: give up now.
        if (quietUntil >= at) throw new Error('ReccoBeats asks to wait past the deadline')
        const wait = quietUntil - Date.now()
        if (wait > 0) await pause(wait, signal)
        const response = await fetch(`${baseUrl}${path}`, {
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)]),
        })
        if (response.status === 429) {
          await response.body?.cancel()
          const seconds = Number(response.headers.get('retry-after')) || 5
          quietUntil = Math.max(quietUntil, Date.now() + seconds * 1000)
          continue
        }
        if (!response.ok) {
          await response.body?.cancel()
          throw new Error(`ReccoBeats answered ${response.status}`)
        }
        return pageSchema.parse(await response.json())
      }
    } finally {
      // The place passes to whoever waits.
      const next = queue.shift()
      if (next) next()
      else running--
    }
  }

  return {
    async artists(spotifyIds, deadline) {
      const found = []
      for (const ids of chunks(spotifyIds, BATCH)) {
        const { content } = await get(`/artist?ids=${ids.map(encodeURIComponent).join(',')}`, deadline)
        found.push(...readable(artistSchema, content))
      }
      return found.map(({ id, name, href }) => ({ spotifyId: href, sourceId: id, name }))
    },

    async tracks(sourceId, deadline) {
      const found: SourceTrack[] = []
      for (let page = 0; page < PAGES; page++) {
        const { content, totalPages = 1 } = await get(
          `/artist/${encodeURIComponent(sourceId)}/track?size=${PAGE}&page=${page}`,
          deadline,
        )
        found.push(...readable(trackSchema, content).map(sourceTrack))
        if (page + 1 >= totalPages) break
      }
      return found
    },

    async track(ref, deadline) {
      const { content } = await get(`/track?ids=${encodeURIComponent(ref)}`, deadline)
      // By ISRC it answers with whichever release it has: one of another recording is not it.
      const byId = /^[0-9A-Za-z]{22}$/.test(ref)
      const found = readable(trackSchema, content).find((track) =>
        byId ? track.href === ref : !track.isrc || track.isrc.toUpperCase() === ref.toUpperCase(),
      )
      if (!found) return null
      // A track without audio data is one too.
      const data = await get(`/audio-features?ids=${found.href}`, deadline)
      const features = readable(featuresSchema, data.content).find((entry) => entry.href === found.href)
      return { ...sourceTrack(found), features: features ? featuresOf(features) : null }
    },

    async lookup(spotifyIds, deadline) {
      const found = []
      for (const ids of chunks(spotifyIds, BATCH)) {
        const list = ids.map(encodeURIComponent).join(',')
        const { content } = await get(`/track?ids=${list}`, deadline)
        const known = readable(trackSchema, content).filter((track) => ids.includes(track.href))
        if (!known.length) continue
        const data = await get(`/audio-features?ids=${list}`, deadline)
        const features = new Map(readable(featuresSchema, data.content).map((f) => [f.href, featuresOf(f)]))
        found.push(...known.map((track) => ({ ...sourceTrack(track), features: features.get(track.href) ?? null })))
      }
      return found
    },

    async features(trackIds, deadline) {
      const found = new Map()
      for (const ids of chunks(trackIds, BATCH)) {
        const { content } = await get(`/audio-features?ids=${ids.map(encodeURIComponent).join(',')}`, deadline)
        const entries = readable(featuresSchema, content)
        // A full batch without data is a failed answer, not tracks without data.
        if (!entries.length && ids.length === BATCH) throw new Error('A batch of audio features came back empty')
        for (const entry of entries) found.set(entry.href, featuresOf(entry))
      }
      // A last, shorter batch may well be of tracks without data, but not all of them.
      if (trackIds.length && !found.size) throw new Error('The audio features came back empty')
      return found
    },
  }
}
