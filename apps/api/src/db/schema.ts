import type { SetSettings } from '@setcraft/shared'
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'

/** Rate limit counters: serverless functions do not share memory. */
export const usageCounters = pgTable(
  'usage_counters',
  {
    /** Simultaneous requests may share a time, so it cannot identify a row. */
    id: uuid('id').primaryKey().defaultRandom(),
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (table) => [index('usage_counters_key_window_start_index').on(table.key, table.windowStart)],
)

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  spotifyId: text('spotify_id').notNull().unique(),
  role: text('role', { enum: ['owner', 'member'] }).notNull(),
  /** Appearance chosen by the person. Null follows the system. */
  theme: text('theme', { enum: ['light', 'dark'] }),
  glass: boolean('glass'),
  /** Since when Spotify refuses the permission. The daily task deletes the account a few days later. */
  permissionLostAt: timestamp('permission_lost_at', { withTimezone: true }),
})

/** Both tokens are stored encrypted with AES-256-GCM. */
export const spotifyTokens = pgTable('spotify_tokens', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  accessExpiresAt: timestamp('access_expires_at', { withTimezone: true }).notNull(),
  /** Spotify ends the permission six months after this date. */
  authorizedAt: timestamp('authorized_at', { withTimezone: true }).notNull(),
  /** Permissions granted. Null in those stored before it was kept: they have to sign in again to export. */
  scope: text('scope'),
})

/** The status is derived from the dates and the user, not stored. */
export const invitations = pgTable('invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** HMAC of the code of the link, which is never stored. */
  tokenHash: text('token_hash').notNull().unique(),
  label: text('label').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  usedAt: timestamp('used_at', { withTimezone: true }),
  /** Last time Spotify refused the account of whoever tried the link. Nothing else is kept of it. */
  rejectedAt: timestamp('rejected_at', { withTimezone: true }),
  /** Emptied when the person deletes their data: the invitation stays, without them. */
  userId: uuid('user_id')
    .unique()
    .references(() => users.id, { onDelete: 'set null' }),
})

export const webSessions = pgTable(
  'web_sessions',
  {
    /** HMAC, keyed by APP_SECRET, of the identifier in the cookie, which is never stored. */
    idHash: text('id_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('web_sessions_user_id_index').on(table.userId)],
)

/** Catalog, shared by every user. Artists of a track that was never loaded have no date. */
export const artists = pgTable('artists', {
  spotifyId: text('spotify_id').primaryKey(),
  name: text('name').notNull(),
  loadedAt: timestamp('loaded_at', { withTimezone: true }),
})

export const tracks = pgTable(
  'tracks',
  {
    spotifyId: text('spotify_id').primaryKey(),
    isrc: text('isrc'),
    title: text('title').notNull(),
    /** Title without what tells versions of a song apart. */
    titleKey: text('title_key').notNull(),
    durationMs: integer('duration_ms'),
    bpm: real('bpm'),
    /** Pitch class (0 is C) and mode (1 is major). */
    key: integer('key'),
    mode: integer('mode'),
    energy: real('energy'),
    popularity: integer('popularity').notNull(),
    source: text('source', { enum: ['reccobeats'] }).notNull(),
    /** When the source last gave its data. It expires 30 days later. */
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    /** Last time it was asked for again, or held for a set, once expired. */
    triedAt: timestamp('tried_at', { withTimezone: true }),
  },
  (table) => [index('tracks_fetched_at_index').on(table.fetchedAt)],
)

export const trackArtists = pgTable(
  'track_artists',
  {
    trackId: text('track_id')
      .notNull()
      .references(() => tracks.spotifyId, { onDelete: 'cascade' }),
    artistId: text('artist_id')
      .notNull()
      .references(() => artists.spotifyId, { onDelete: 'cascade' }),
    /** Order in which the track credits them. */
    position: integer('position').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.trackId, table.artistId] }),
    index('track_artists_artist_id_index').on(table.artistId),
  ],
)

export const sets = pgTable(
  'sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    profile: text('profile', { enum: ['house', 'techno'] }).notNull(),
    duration: integer('duration').notNull(),
    bpm: integer('bpm').notNull(),
    seed: integer('seed').notNull(),
    /** What was tuned. Null in sets made before it could be. */
    settings: jsonb('settings').$type<SetSettings>(),
    /** Spotify IDs of the artists asked for, and of those the catalog did not give. */
    artistIds: text('artist_ids').array().notNull(),
    missingArtistIds: text('missing_artist_ids').array().notNull(),
    /** Grows with each edit of its entries: an edit made over an older one is refused. */
    revision: integer('revision').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('sets_user_id_index').on(table.userId)],
)

/**
 * The artists a user chose for a profile. Without rows, the initial ones. No foreign
 * key to the catalog: an initial artist may not be loaded yet.
 */
export const referenceArtists = pgTable(
  'reference_artists',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    profile: text('profile', { enum: ['house', 'techno'] }).notNull(),
    /** Spotify ID. */
    artistId: text('artist_id').notNull(),
    position: integer('position').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.profile, table.artistId] })],
)

/**
 * Tracks and artists a user never wants again. No foreign key to the catalog: a ban
 * outlasts whatever is loaded. The names are those of ReccoBeats, to list them.
 */
export const bans = pgTable(
  'bans',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['track', 'artist'] }).notNull(),
    spotifyId: text('spotify_id').notNull(),
    /** Title of the track, or name of the artist. */
    name: text('name').notNull(),
    /** Those of a banned track, as titles repeat. Empty for an artist. */
    artists: text('artists').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique('bans_user_id_kind_spotify_id_unique').on(table.userId, table.kind, table.spotifyId)],
)

/**
 * Songs a user likes (1) or not (-1): they weigh on what is proposed, never excluding. No
 * foreign key to the catalog, and the names kept to list them, as for bans.
 */
export const trackVotes = pgTable(
  'track_votes',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Spotify ID. */
    trackId: text('track_id').notNull(),
    value: integer('value').$type<1 | -1>().notNull(),
    name: text('name').notNull(),
    artists: text('artists').array().notNull(),
    artistIds: text('artist_ids').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.trackId] })],
)

/**
 * BPM and key a user wrote over those of a track, to read it with in their sets. A null
 * one keeps the original. No foreign key to the catalog, as for bans.
 */
export const trackOverrides = pgTable(
  'track_overrides',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Spotify ID. */
    trackId: text('track_id').notNull(),
    bpm: doublePrecision('bpm'),
    camelot: text('camelot'),
  },
  (table) => [primaryKey({ columns: [table.userId, table.trackId] })],
)

export const setPhases = pgTable(
  'set_phases',
  {
    setId: uuid('set_id')
      .notNull()
      .references(() => sets.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    key: text('key', { enum: ['warm', 'rise', 'known', 'peak', 'close'] }).notNull(),
    minutes: integer('minutes').notNull(),
    bpmFrom: integer('bpm_from').notNull(),
    bpmTo: integer('bpm_to').notNull(),
  },
  (table) => [primaryKey({ columns: [table.setId, table.position] })],
)

/** A track of a set, or a gap: then there is no track and there is a reason. */
export const setTracks = pgTable(
  'set_tracks',
  {
    setId: uuid('set_id')
      .notNull()
      .references(() => sets.id, { onDelete: 'cascade' }),
    /** Keeps naming the entry when it moves; the position does not. */
    id: uuid('id').notNull().defaultRandom().unique(),
    position: integer('position').notNull(),
    phasePosition: integer('phase_position').notNull(),
    /** The phase it was made in, once it has been moved to another. */
    homePhase: integer('home_phase'),
    pinned: boolean('pinned').notNull().default(false),
    /** Asked for by the user. */
    mustHave: boolean('must_have').notNull().default(false),
    /** Kept in its place, to be able to bring it back. */
    removed: boolean('removed').notNull().default(false),
    /** Removed by a ban: it cannot be brought back, and once the ban is lifted it can be proposed again. */
    banned: boolean('banned').notNull().default(false),
    trackId: text('track_id').references(() => tracks.spotifyId),
    /** As proposed: a later reload of the catalog does not change the set. */
    bpm: real('bpm'),
    camelot: text('camelot'),
    gapReason: text('gap_reason', { enum: ['bpm', 'used', 'artist', 'transition'] }),
    gapBpmFrom: integer('gap_bpm_from'),
    gapBpmTo: integer('gap_bpm_to'),
  },
  (table) => [
    primaryKey({ columns: [table.setId, table.position] }),
    index('set_tracks_track_id_index').on(table.trackId),
  ],
)

/** The Spotify playlist of a set. Of Spotify, only its identifier. */
export const setExports = pgTable('exports', {
  setId: uuid('set_id')
    .primaryKey()
    .references(() => sets.id, { onDelete: 'cascade' }),
  /** Null while the first one is being created. */
  playlistId: text('playlist_id'),
  /** `partial` from before writing until all is written. */
  state: text('state', { enum: ['partial', 'done'] }).notNull().default('partial'),
  /** Set while an export is in course, so that there is only one at a time. */
  claimedAt: timestamp('claimed_at', { withTimezone: true }),
  exportedAt: timestamp('exported_at', { withTimezone: true }),
  /** What was last written whole to it, to tell whether the set changed. Null in older exports. */
  trackIds: text('track_ids').array(),
})

/** What each run of the daily task did: its date and counts, never whom. Only the last ones are kept. */
export const cronRuns = pgTable('cron_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  ranAt: timestamp('ran_at', { withTimezone: true }).notNull().defaultNow(),
  counts: jsonb('counts').$type<Record<string, number>>().notNull(),
})
