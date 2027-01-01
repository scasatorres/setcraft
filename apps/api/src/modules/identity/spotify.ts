import { z } from 'zod'
import { MusicServiceError, type MusicPlaylists, type MusicService, type MusicTracks } from './music-service'

export const SPOTIFY_ACCOUNTS_URL = 'https://accounts.spotify.com'
export const SPOTIFY_API_URL = 'https://api.spotify.com'

/** To write private playlists, and to know whether the user still has one. */
export const SCOPE = 'playlist-modify-private playlist-read-private'

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string().optional().catch(undefined),
})
// A refresh may keep the same refresh token, and then none comes back.
const refreshSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional().catch(undefined),
  expires_in: z.number().positive(),
  scope: z.string().optional().catch(undefined),
})
const searchSchema = z.object({ artists: z.object({ items: z.array(z.unknown()) }) })
const artistSchema = z.object({ id: z.string().regex(/^[0-9A-Za-z]{22}$/), name: z.string().trim().min(1) })
const trackSearchSchema = z.object({ tracks: z.object({ items: z.array(z.unknown()) }) })
const trackSchema = z.object({
  id: z.string().regex(/^[0-9A-Za-z]{22}$/),
  name: z.string().trim().min(1),
  artists: z.array(z.object({ name: z.string().trim().min(1) })).min(1),
})
const isrcSchema = z.object({
  external_ids: z.object({ isrc: z.string().optional().catch(undefined) }).optional().catch(undefined),
})
/** Spotify admits no more per request. */
const SEARCH_LIMIT = '10'
const playlistSchema = z.object({ id: z.string().regex(/^[0-9A-Za-z]+$/) })
// A list may carry entries that cannot be read; only the identifiers matter.
const playlistPageSchema = z.object({
  items: z.array(z.object({ id: z.string() }).nullable().catch(null)),
  next: z.string().nullable(),
})
const PLAYLIST_PAGE = 50
/**
 * Past these, one not seen is taken as still there, so as not to duplicate it: a user
 * with more lists than this is never told that one was deleted.
 */
const PLAYLIST_PAGES = 20
/** Spotify takes no more tracks per request. */
const BATCH = 100
/** A rate limit that asks for a short wait is waited out, a few times; a longer one is told to the user. */
const MAX_WAIT_SECONDS = 5
const ATTEMPTS = 3
// Only the identifier is read from the profile; the rest is dropped.
const profileSchema = z.object({ id: z.string().min(1) })

/** Errors name the step and the status, never the body: it may hold tokens or personal data. */
async function call<T>(step: string, schema: z.ZodType<T>, url: string, init: RequestInit) {
  let response: Response
  let body: unknown
  try {
    response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8000) })
    // Of a refused refresh, only the code of the error is looked at.
    if (response.ok) body = await response.json()
    else if (step === 'token refresh' && response.status === 400) body = await response.json().catch(() => null)
    else await response.body?.cancel()
  } catch {
    throw new MusicServiceError('unavailable', `Spotify ${step} failed without a valid answer`)
  }
  if (!response.ok) {
    // Spotify answers 403 to the profile of an account not added in the dashboard.
    const reason =
      step === 'profile' && response.status === 403
        ? 'not_registered'
        : (step === 'search' || step === 'track') && response.status === 401
          ? 'unauthorized'
          : (body as { error?: unknown } | null | undefined)?.error === 'invalid_grant'
            ? 'revoked'
            : 'unavailable'
    throw new MusicServiceError(reason, `Spotify ${step} answered ${response.status}`)
  }
  const result = schema.safeParse(body)
  if (!result.success) {
    throw new MusicServiceError('unavailable', `Spotify ${step} answer is incomplete`)
  }
  return result.data
}

/**
 * A request about playlists. A 429 means it was not done, so it may be sent again,
 * unless the quota is used up. Nothing else is repeated here.
 */
async function playlistCall(step: string, accessToken: string, url: string, method: string, body?: object) {
  for (let attempt = 1; ; attempt++) {
    let response: Response
    try {
      response = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${accessToken}`, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
    } catch {
      throw new MusicServiceError('unavailable', `Spotify ${step} failed without a valid answer`, { unsure: true })
    }
    // A body that cannot be read leaves it undefined, for whoever needs it to refuse.
    if (response.ok) return response.json().catch(() => undefined) as Promise<unknown>
    const message = `Spotify ${step} answered ${response.status}`
    if (response.status === 429) {
      const answer = (await response.json().catch(() => null)) as { error?: { reason?: unknown } } | null
      const quota = answer?.error?.reason === 'QUOTA_EXCEEDED'
      const header = response.headers.get('retry-after')
      const wait = header && Number.isFinite(Number(header)) ? Number(header) : null
      if (!quota && wait !== null && wait <= MAX_WAIT_SECONDS && attempt < ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, wait * 1000))
        continue
      }
      throw new MusicServiceError('limited', message, { retryAfter: wait || 60, quota })
    }
    await response.body?.cancel()
    const reason = response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'unavailable'
    throw new MusicServiceError(reason, message, { unsure: response.status >= 500 })
  }
}

export function spotifyMusicService(options: {
  clientId: string
  accountsUrl: string
  apiUrl: string
}): MusicService & MusicPlaylists & MusicTracks {
  const { clientId, accountsUrl, apiUrl } = options
  const playlist = (id: string) => `${apiUrl}/v1/playlists/${encodeURIComponent(id)}`
  return {
    authorizationUrl({ state, codeChallenge, redirectUri }) {
      const url = new URL('/authorize', accountsUrl)
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        scope: SCOPE,
        redirect_uri: redirectUri,
        state,
        code_challenge_method: 'S256',
        code_challenge: codeChallenge,
        // Lets the user change account instead of reusing the one open in the browser.
        show_dialog: 'true',
      }).toString()
      return url.toString()
    },

    async exchangeCode({ code, codeVerifier, redirectUri }) {
      const tokens = await call('token exchange', tokenSchema, `${accountsUrl}/api/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: codeVerifier,
        }),
      })
      return {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        accessExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
        // Left out, it is what was asked for.
        scope: tokens.scope ?? SCOPE,
      }
    },

    async currentUserId(accessToken) {
      const profile = await call('profile', profileSchema, `${apiUrl}/v1/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      return profile.id
    },

    async refreshTokens(refreshToken) {
      const tokens = await call('token refresh', refreshSchema, `${accountsUrl}/api/token`, {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }),
      })
      return {
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        accessExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
        scope: tokens.scope,
      }
    },

    async createPlaylist(accessToken, name) {
      const answer = await playlistCall('playlist creation', accessToken, `${apiUrl}/v1/me/playlists`, 'POST', {
        name,
        public: false,
      })
      const created = playlistSchema.safeParse(answer)
      if (!created.success) {
        throw new MusicServiceError('unavailable', 'Spotify playlist creation answer is incomplete', { unsure: true })
      }
      return created.data.id
    },

    async renamePlaylist(accessToken, playlistId, name) {
      await playlistCall('playlist rename', accessToken, playlist(playlistId), 'PUT', { name })
    },

    async replacePlaylist(accessToken, playlistId, trackIds) {
      const uris = trackIds.map((id) => `spotify:track:${id}`)
      let added = 0
      try {
        // The first batch overwrites what there was; the rest are appended, one after another.
        do {
          await playlistCall(
            'playlist tracks',
            accessToken,
            `${playlist(playlistId)}/items`,
            added ? 'POST' : 'PUT',
            { uris: uris.slice(added, added + BATCH) },
          )
          added = Math.min(added + BATCH, uris.length)
        } while (added < uris.length)
      } catch (error) {
        if (!(error instanceof MusicServiceError)) throw error
        throw new MusicServiceError(error.reason, error.message, { ...error.details, added })
      }
    },

    // Not `/me/library/contains`: Spotify refuses it with the permissions asked here.
    async hasPlaylist(accessToken, playlistId) {
      for (let page = 0; page < PLAYLIST_PAGES; page++) {
        const query = new URLSearchParams({ limit: String(PLAYLIST_PAGE), offset: String(page * PLAYLIST_PAGE) })
        const answer = await playlistCall('library check', accessToken, `${apiUrl}/v1/me/playlists?${query}`, 'GET')
        const found = playlistPageSchema.safeParse(answer)
        // Only a clear answer says it is gone.
        if (!found.success) throw new MusicServiceError('unavailable', 'Spotify library check answer is incomplete')
        if (found.data.items.some((item) => item?.id === playlistId)) return true
        if (!found.data.next) return false
      }
      return true
    },

    async searchArtists(accessToken, query) {
      const search = new URLSearchParams({ q: query, type: 'artist', limit: SEARCH_LIMIT })
      const found = await call('search', searchSchema, `${apiUrl}/v1/search?${search}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      return found.artists.items.flatMap((item) => {
        const artist = artistSchema.safeParse(item)
        return artist.success ? [artist.data] : []
      })
    },

    async searchTracks(accessToken, query) {
      const search = new URLSearchParams({ q: query, type: 'track', limit: SEARCH_LIMIT })
      const found = await call('search', trackSearchSchema, `${apiUrl}/v1/search?${search}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      return found.tracks.items.flatMap((item) => {
        const track = trackSchema.safeParse(item)
        if (!track.success) return []
        const { id, name, artists } = track.data
        return [{ id, title: name, artists: artists.map((artist) => artist.name) }]
      })
    },

    async trackIsrc(accessToken, trackId) {
      const found = await call('track', isrcSchema, `${apiUrl}/v1/tracks/${encodeURIComponent(trackId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      return found.external_ids?.isrc ?? null
    },
  }
}
