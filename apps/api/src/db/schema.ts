import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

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
