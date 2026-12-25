import {
  createInvitationSchema,
  type CreatedInvitation,
  type InvitationList,
  type InvitationStatus,
  type LinkStatus,
} from '@setcraft/shared'
import { and, count, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import express, { Router } from 'express'
import { z } from 'zod'
import { invitations, users } from '../../db/schema'
import { randomId } from './crypto'

/** Spotify admits the owner and this many people more. */
const MAX_SEATS = 5

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

/** For small bodies only: a label or the code of a link. */
export const jsonBody = express.json({ limit: '1kb' })

// The time of the check, not `now()`: that is when the transaction began, maybe
// before waiting for its turn, and another may have given the seat away since.
const stillPending = sql`${invitations.usedAt} is null and ${invitations.revokedAt} is null and ${invitations.expiresAt} > clock_timestamp()`

const status = sql<InvitationStatus>`case
  when ${invitations.usedAt} is not null then case when ${invitations.userId} is null then 'left' else 'used' end
  when ${invitations.revokedAt} is not null then 'revoked'
  when ${invitations.expiresAt} <= clock_timestamp() then 'expired'
  else 'pending' end`

/** Order of the list: what can still be acted on goes first. */
const order: InvitationStatus[] = ['pending', 'used', 'left', 'expired', 'revoked']

/**
 * One at a time, until the transaction ends: whoever takes a seat or a link sees
 * what the previous one did.
 */
export async function lockInvitations(tx: Transaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('setcraft:invitations'))`)
}

/** Whether the link with this hash lets someone in, without spending it. */
export async function findLink(db: NodePgDatabase | Transaction, tokenHash: string) {
  const [found] = await db
    .select({ id: invitations.id, status, expiresAt: invitations.expiresAt })
    .from(invitations)
    .where(eq(invitations.tokenHash, tokenHash))
  if (!found) return { status: 'invalid' as const }
  const link: LinkStatus =
    found.status === 'pending' ? 'valid' : found.status === 'left' ? 'used' : found.status
  return { id: found.id, status: link, expiresAt: found.expiresAt }
}

async function countSeats(db: NodePgDatabase | Transaction) {
  const [people] = await db.select({ n: count() }).from(users).where(eq(users.role, 'member'))
  const [pending] = await db.select({ n: count() }).from(invitations).where(stillPending)
  return { people: people!.n, pending: pending!.n, max: MAX_SEATS }
}

/** Notes on a link still pending that Spotify refused the account of whoever tried it. */
export async function markRejected(db: NodePgDatabase, tokenHash: string) {
  await db
    .update(invitations)
    .set({ rejectedAt: sql`now()` })
    .where(and(eq(invitations.tokenHash, tokenHash), stillPending))
}

const waiting = and(isNotNull(invitations.rejectedAt), stillPending)

/** How many accounts the owner has to add in Spotify. */
export async function countWaiting(db: NodePgDatabase) {
  const [found] = await db.select({ n: count() }).from(invitations).where(waiting)
  return found!.n
}

/** Routes of the owner: whoever mounts them must have checked who is asking. */
export function invitationsRouter(
  db: NodePgDatabase,
  { hash, publicUrl }: { hash: (code: string) => string; publicUrl: string },
) {
  const router = Router()

  router.get('/', async (_request, response) => {
    const rows = await db
      .select({
        id: invitations.id,
        label: invitations.label,
        status,
        createdAt: invitations.createdAt,
        expiresAt: invitations.expiresAt,
        revokedAt: invitations.revokedAt,
        usedAt: invitations.usedAt,
        rejectedAt: invitations.rejectedAt,
      })
      .from(invitations)
      .orderBy(sql`coalesce(${invitations.usedAt}, ${invitations.createdAt}) desc`)
    rows.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
    const body: InvitationList = {
      seats: await countSeats(db),
      invitations: rows.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        revokedAt: row.revokedAt?.toISOString() ?? null,
        usedAt: row.usedAt?.toISOString() ?? null,
        // Once it no longer serves, there is nothing left to do about it.
        rejectedAt: row.status === 'pending' ? (row.rejectedAt?.toISOString() ?? null) : null,
      })),
    }
    response.json(body)
  })

  router.post('/', jsonBody, async (request, response) => {
    const input = createInvitationSchema.safeParse(request.body)
    if (!input.success) {
      response.status(400).json({ error: 'bad_request' })
      return
    }
    const code = randomId()
    const created = await db.transaction(async (tx) => {
      await lockInvitations(tx)
      const { people, pending } = await countSeats(tx)
      if (people + pending >= MAX_SEATS) return null
      const [row] = await tx
        .insert(invitations)
        .values({
          tokenHash: hash(code),
          label: input.data.label,
          expiresAt: sql`now() + interval '7 days'`,
        })
        .returning({
          id: invitations.id,
          label: invitations.label,
          expiresAt: invitations.expiresAt,
        })
      return row!
    })
    if (!created) {
      response.status(409).json({ error: 'no_seats' })
      return
    }
    // After `#`, so the code never reaches a server nor its logs.
    const body: CreatedInvitation = {
      id: created.id,
      link: `${publicUrl}/invitacion#${code}`,
      label: created.label,
      expiresAt: created.expiresAt.toISOString(),
    }
    response.status(201).json(body)
  })

  /** Runs a change that only applies to invitations in some state: 409 for the rest. */
  async function change(id: unknown, apply: (tx: Transaction, byId: SQL) => Promise<unknown[]>) {
    const parsed = z.uuid().safeParse(id)
    if (!parsed.success) return 404
    const changed = await db.transaction(async (tx) => {
      await lockInvitations(tx)
      return apply(tx, eq(invitations.id, parsed.data))
    })
    return changed.length ? 204 : 409
  }

  const refusals = { 404: 'not_found', 409: 'conflict' }

  router.post('/:id/revoke', async (request, response) => {
    const result = await change(request.params.id, (tx, byId) =>
      tx
        .update(invitations)
        .set({ revokedAt: sql`now()` })
        .where(and(byId, stillPending))
        .returning({ id: invitations.id }),
    )
    if (result === 204) response.status(204).end()
    else response.status(result).json({ error: refusals[result] })
  })

  // The owner says the account is now in Spotify: if it is refused again, it comes back.
  router.post('/:id/registered', async (request, response) => {
    const result = await change(request.params.id, (tx, byId) =>
      tx
        .update(invitations)
        .set({ rejectedAt: null })
        .where(and(byId, waiting))
        .returning({ id: invitations.id }),
    )
    if (result === 204) response.status(204).end()
    else response.status(result).json({ error: refusals[result] })
  })

  // Someone's access ends: their user, with tokens and sessions (cascade), and the invitation.
  router.post('/:id/withdraw', async (request, response) => {
    const result = await change(request.params.id, async (tx, byId) => {
      const holder = tx.select({ id: invitations.userId }).from(invitations).where(byId)
      const gone = await tx
        .delete(users)
        // Never the owner.
        .where(and(eq(users.role, 'member'), inArray(users.id, holder)))
        .returning({ id: users.id })
      if (gone.length) await tx.delete(invitations).where(byId)
      return gone
    })
    if (result === 204) response.status(204).end()
    else response.status(result).json({ error: refusals[result] })
  })

  router.delete('/:id', async (request, response) => {
    const result = await change(request.params.id, (tx, byId) =>
      tx
        .delete(invitations)
        // Neither pending nor in use.
        .where(and(byId, isNull(invitations.userId), sql`not (${stillPending})`))
        .returning({ id: invitations.id }),
    )
    if (result === 204) response.status(204).end()
    else response.status(result).json({ error: refusals[result] })
  })

  return router
}
