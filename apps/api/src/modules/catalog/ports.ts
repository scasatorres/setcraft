/** How long a request may take: the signal aborts at `at`. */
export interface Deadline {
  signal: AbortSignal
  at: number
}

/** Where the candidates come from. ReccoBeats is the only adapter. */
export interface CandidateSource {
  /** Those it knows of the given Spotify artists. */
  artists(spotifyIds: string[], deadline: Deadline): Promise<SourceArtist[]>
  tracks(sourceId: string, deadline: Deadline): Promise<SourceTrack[]>
}

export interface TrackFeatures {
  /** By Spotify track ID. A track may be missing. */
  features(trackIds: string[], deadline: Deadline): Promise<Map<string, Features>>
}

export interface TrackLookup {
  /** The track the source knows by that Spotify ID or ISRC, or null. */
  track(ref: string, deadline: Deadline): Promise<FoundSourceTrack | null>
  /** Those it knows of these Spotify IDs, asked for in batches. */
  lookup(spotifyIds: string[], deadline: Deadline): Promise<FoundSourceTrack[]>
}

export type FoundSourceTrack = SourceTrack & { features: Features | null }

export interface SourceArtist {
  spotifyId: string
  /** Identifier of the source, needed to ask it for the tracks. */
  sourceId: string
  name: string
}

export interface SourceTrack {
  spotifyId: string
  title: string
  isrc: string | null
  durationMs: number | null
  popularity: number
  artists: { spotifyId: string; name: string }[]
}

export interface Features {
  bpm: number | null
  key: number | null
  mode: number | null
  energy: number | null
}
