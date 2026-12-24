import { integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/** Rate limit counters: serverless functions do not share memory. */
export const usageCounters = pgTable(
  'usage_counters',
  {
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.key, table.windowStart] })],
)
