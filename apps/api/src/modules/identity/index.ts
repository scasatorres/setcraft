// Public interface of the identity module. Other modules import only from here.
export {
  MusicServiceError,
  type FoundArtist,
  type FoundTrack,
  type MusicPlaylists,
  type MusicService,
  type MusicTokens,
  type MusicTracks,
  type RefreshedTokens,
} from './music-service'
export { artistSearch, trackSearch, userPlaylists } from './user-music'
export { identityRouter, type AuthConfig, type IdentityOptions } from './router'
export { spotifyMusicService, SPOTIFY_ACCOUNTS_URL, SPOTIFY_API_URL } from './spotify'
export { requireUser } from './authentication'
export { checkPermissions } from './permissions'
export { generationLimit, userLimit, type UsageLimit } from './rate-limit'
