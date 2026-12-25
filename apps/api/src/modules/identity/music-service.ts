/** What setcraft needs from a music provider. Spotify is the only adapter. */
export interface MusicService {
  /** Page where the user signs in and grants the permission (Authorization Code with PKCE). */
  authorizationUrl(request: { state: string; codeChallenge: string; redirectUri: string }): string
  exchangeCode(grant: { code: string; codeVerifier: string; redirectUri: string }): Promise<MusicTokens>
  currentUserId(accessToken: string): Promise<string>
  /** A new access token; the refresh token only when the provider replaces it. */
  refreshTokens(refreshToken: string): Promise<RefreshedTokens>
  searchArtists(accessToken: string, query: string): Promise<FoundArtist[]>
}

export interface MusicTokens {
  accessToken: string
  refreshToken: string
  accessExpiresAt: Date
}

export interface RefreshedTokens {
  accessToken: string
  refreshToken?: string
  accessExpiresAt: Date
}

export interface FoundArtist {
  id: string
  name: string
}

/**
 * `not_registered`: the provider does not admit this account in the app yet.
 * `unauthorized`: the access token is no longer good. `revoked`: the permission
 * ended, so the user has to sign in again.
 */
export class MusicServiceError extends Error {
  constructor(
    readonly reason: 'not_registered' | 'unavailable' | 'unauthorized' | 'revoked',
    message: string,
  ) {
    super(message)
  }
}
