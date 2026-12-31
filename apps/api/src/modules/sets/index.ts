// Public interface of the sets module. Other modules import only from here.
export { referenceArtists } from './artists'
export { artistsRouter, type ArtistsDependencies } from './artists-router'
export { tracksRouter, type TracksDependencies } from './tracks-router'
export { bansRouter, type BansDependencies } from './bans'
export { correctionsRouter, type CorrectionsDependencies } from './corrections'
export {
  banned,
  camelot,
  corrected,
  correctTracks,
  generateSet,
  moveEntry,
  placeInSet,
  placeMustHaves,
  rankAlternatives,
  remainingMinutes,
  transition,
  uncorrected,
  type AlternativesInput,
  type Bans,
  type Candidate,
  type Correction,
  type EngineInput,
  type FixedTrack,
  type MustHaveInput,
  type PlaceInSetInput,
  type SetPlace,
  type ProposedEntry,
} from './engine'
export { setsRouter, type SetsDependencies } from './router'
