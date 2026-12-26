// Public interface of the sets module. Other modules import only from here.
export { referenceArtists } from './artists'
export { artistsRouter, type ArtistsDependencies } from './artists-router'
export {
  camelot,
  generateSet,
  moveEntry,
  rankAlternatives,
  remainingMinutes,
  transition,
  type AlternativesInput,
  type Candidate,
  type EngineInput,
  type FixedTrack,
  type ProposedEntry,
} from './engine'
export { setsRouter, type SetsDependencies } from './router'
