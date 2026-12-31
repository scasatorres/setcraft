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

/** What choosing single tracks needs from it. */
export interface MusicTracks {
  searchTracks(accessToken: string, query: string): Promise<FoundTrack[]>
  /** The recording code of a track, which other catalogs also know it by. */
  trackIsrc(accessToken: string, trackId: string): Promise<string | null>
}

/** What exporting needs from it. */
export interface MusicPlaylists {
  /** A new, empty and private playlist of the user; returns its identifier. */
  createPlaylist(accessToken: string, name: string): Promise<string>
  renamePlaylist(accessToken: string, playlistId: string, name: string): Promise<void>
  /** Leaves exactly these tracks, in this order. It can be repeated whole after a failure. */
  replacePlaylist(accessToken: string, playlistId: string, trackIds: string[]): Promise<void>
  /** False once the user has deleted it, which for the provider is to stop following it. */
  hasPlaylist(accessToken: string, playlistId: string): Promise<boolean>
}

export interface MusicTokens {
  accessToken: string
  refreshToken: string
  accessExpiresAt: Date
  /** The permissions granted, separated by spaces. */
  scope?: string
}

export interface RefreshedTokens {
  accessToken: string
  refreshToken?: string
  /** Only when the provider says it. */
  scope?: string
  accessExpiresAt: Date
}

export interface FoundArtist {
  id: string
  name: string
}

export interface FoundTrack {
  id: string
  title: string
  artists: string[]
}

/**
 * `not_registered`: the provider does not admit this account in the app yet.
 * `unauthorized`: the access token is no longer good. `revoked`: the permission
 * ended, so the user has to sign in again. `forbidden`: the permission does not
 * cover what was asked. `limited`: too many requests.
 */
export class MusicServiceError extends Error {
  constructor(
    readonly reason: 'not_registered' | 'unavailable' | 'unauthorized' | 'revoked' | 'forbidden' | 'limited',
    message: string,
    readonly details: {
      /** Seconds to wait before trying again. */
      retryAfter?: number
      /** The quota of the app is used up, which waits longer than a rate limit. */
      quota?: boolean
      /** No answer says whether the provider did it. */
      unsure?: boolean
      /** Tracks confirmed in the playlist before the failure. */
      added?: number
    } = {},
  ) {
    super(message)
  }
}
