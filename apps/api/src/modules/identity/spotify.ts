import { z } from 'zod'
import { MusicServiceError, type MusicService } from './music-service'

export const SPOTIFY_ACCOUNTS_URL = 'https://accounts.spotify.com'
export const SPOTIFY_API_URL = 'https://api.spotify.com'

const SCOPE = 'playlist-modify-private'

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
})
// A refresh may keep the same refresh token, and then none comes back.
const refreshSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional().catch(undefined),
  expires_in: z.number().positive(),
})
const searchSchema = z.object({ artists: z.object({ items: z.array(z.unknown()) }) })
const artistSchema = z.object({ id: z.string().regex(/^[0-9A-Za-z]{22}$/), name: z.string().trim().min(1) })
/** Spotify admits no more per request. */
const SEARCH_LIMIT = '10'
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
        : step === 'search' && response.status === 401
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

export function spotifyMusicService(options: {
  clientId: string
  accountsUrl: string
  apiUrl: string
}): MusicService {
  const { clientId, accountsUrl, apiUrl } = options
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
      }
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
  }
}
