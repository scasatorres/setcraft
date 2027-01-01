import type { ProfileId } from '@setcraft/shared'
import { and, eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { referenceArtists as table } from '../../db/schema'
import { referenceArtists } from './artists'

type Database = Pick<NodePgDatabase, 'select' | 'insert' | 'delete'>

const own = (userId: string, profile: ProfileId) => and(eq(table.userId, userId), eq(table.profile, profile))

export const initialIds = (profile: ProfileId) => referenceArtists[profile].map((artist) => artist.id)

/** The artists a user starts a set of this profile with: their last ones, or the initial ones. */
export async function currentArtists(db: Database, userId: string, profile: ProfileId) {
  const rows = await db.select().from(table).where(own(userId, profile)).orderBy(table.position)
  return rows.length ? rows.map((row) => row.artistId) : initialIds(profile)
}

/** Those the user has chosen, for any profile. */
export async function chosenIds(db: Database, userId: string) {
  const rows = await db.select({ id: table.artistId }).from(table).where(eq(table.userId, userId))
  return rows.map((row) => row.id)
}

/**
 * Keeps the list of the profile. The initial one is not stored, so whoever has it
 * follows it if it changes. One at a time per user: call it inside their lock.
 */
export async function keepArtists(db: Database, userId: string, profile: ProfileId, ids: string[]) {
  await db.delete(table).where(own(userId, profile))
  const initial = initialIds(profile)
  if (ids.length === initial.length && initial.every((id) => ids.includes(id))) return
  await db.insert(table).values(ids.map((artistId, position) => ({ userId, profile, artistId, position })))
}

/** With the names of the initial list and, for the rest, those of the catalog. */
export function named(ids: string[], profile: ProfileId, loaded: Map<string, string>) {
  return ids.map((id) => ({
    id,
    name: referenceArtists[profile].find((artist) => artist.id === id)?.name ?? loaded.get(id) ?? id,
  }))
}
