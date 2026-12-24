/** What setcraft needs from a music provider. Spotify is the only adapter. */
export interface MusicService {
  /** Page where the user signs in and grants the permission (Authorization Code with PKCE). */
  authorizationUrl(request: { state: string; codeChallenge: string; redirectUri: string }): string
  exchangeCode(grant: { code: string; codeVerifier: string; redirectUri: string }): Promise<MusicTokens>
  currentUserId(accessToken: string): Promise<string>
}

export interface MusicTokens {
  accessToken: string
  refreshToken: string
  accessExpiresAt: Date
}

/** `not_registered`: the provider does not admit this account in the app yet. */
export class MusicServiceError extends Error {
  constructor(
    readonly reason: 'not_registered' | 'unavailable',
    message: string,
  ) {
    super(message)
  }
}
