// Public interface of the identity module. Other modules import only from here.
export {
  MusicServiceError,
  type FoundArtist,
  type MusicService,
  type MusicTokens,
  type RefreshedTokens,
} from './music-service'
export { artistSearch } from './artist-search'
export { identityRouter, type AuthConfig, type IdentityOptions } from './router'
export { spotifyMusicService, SPOTIFY_ACCOUNTS_URL, SPOTIFY_API_URL } from './spotify'
export { requireUser } from './authentication'
export { generationLimit, userLimit, type UsageLimit } from './rate-limit'
